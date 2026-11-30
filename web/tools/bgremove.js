// Background remover: BRIA RMBG-1.4 in a Web Worker (WebGPU when available, else WASM), then
// threshold/softness, erase/restore brush, transparent/colour/blur background, crop to subject.
// The image never leaves the browser; the model is served by Kit and cached by the browser.
import {
  h, card, field, row, stack, select, checkbox, button, note, fileDrop, download, clear, zip,
  baseName, busy, toast, segmented, fmtBytes,
} from '/ui.js';

const SIZE = 1024;          // model input
const MAX_SIDE = 6000;      // working resolution cap
const MODEL_MB = { webgpu: 88, wasm: 44 };

(function css() {
  if (document.getElementById('kit-bg-css')) return;
  document.head.append(h('style', { id: 'kit-bg-css' }, `
.bg-checker { background-color: #fff; background-image: linear-gradient(45deg, #ccc 25%, transparent 25%, transparent 75%, #ccc 75%), linear-gradient(45deg, #ccc 25%, transparent 25%, transparent 75%, #ccc 75%); background-size: 16px 16px; background-position: 0 0, 8px 8px; }
.bg-stage { position: relative; display: flex; justify-content: center; }
.bg-stage canvas { max-width: 100%; max-height: 70vh; border-radius: 8px; touch-action: none; display: block; }
.bg-stage.brush canvas { cursor: none; }
.bg-thumbs { display: flex; flex-wrap: wrap; gap: 8px; }
.bg-thumb { position: relative; width: 84px; height: 84px; border: 2px solid var(--border); border-radius: 8px; overflow: hidden; cursor: pointer; padding: 0; background: none; }
.bg-thumb.on { border-color: var(--accent); }
.bg-thumb img { width: 100%; height: 100%; object-fit: contain; display: block; }
.bg-thumb .st { position: absolute; left: 0; right: 0; bottom: 0; font-size: 10.5px; padding: 2px 4px; background: rgba(0,0,0,.6); color: #fff; text-align: center; }
.bg-progress { height: 6px; border-radius: 3px; background: var(--panel-2); overflow: hidden; }
.bg-progress > div { height: 100%; width: 0; background: var(--accent); transition: width .2s; }
`));
})();

function canvas(w, hh) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(hh));
  return c;
}

async function decodeFile(file) {
  let img;
  try { img = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch {
    const url = URL.createObjectURL(file);
    try { img = new Image(); img.src = url; await img.decode(); } finally { URL.revokeObjectURL(url); }
  }
  const w0 = img.width || img.naturalWidth, h0 = img.height || img.naturalHeight;
  if (!w0 || !h0) throw new Error("Couldn't read this image");
  const s = Math.min(1, MAX_SIDE / Math.max(w0, h0));
  const c = canvas(w0 * s, h0 * s);
  const x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(img, 0, 0, c.width, c.height);
  if (img.close) img.close();
  return { src: c, scaled: s < 1, w0, h0 };
}

/** threshold/softness (0-100) -> 256-entry alpha lookup. Softness 50 + threshold 50 = raw mask; the default 40 drops the faint haze below 10%. */
function alphaLut(threshold, softness) {
  const t = threshold / 100, s = Math.max(0.004, softness / 100);
  const lo = t - s, hi = t + s;
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) lut[i] = Math.round(Math.min(1, Math.max(0, (i / 255 - lo) / (hi - lo))) * 255);
  return lut;
}

export function mount(el) {
  const items = [];
  let cur = null, worker = null, ready = null, seq = 0;
  const pending = new Map();

  // ---- settings
  const devSel = select([['auto', 'Auto'], ['webgpu', 'GPU (WebGPU)'], ['wasm', 'CPU']], 'auto');
  const thr = h('input', { type: 'range', min: 1, max: 99, value: 50 });
  const soft = h('input', { type: 'range', min: 0, max: 50, value: 40 });
  const bgMode = segmented([['none', 'Transparent'], ['color', 'Colour'], ['blur', 'Blur']], 'none', () => { syncBg(); refresh(); });
  const bgColor = h('input', { type: 'color', value: '#ffffff' });
  const blurPx = h('input', { type: 'range', min: 2, max: 60, value: 16 });
  const crop = checkbox('Crop to subject', false);
  const margin = h('input', { type: 'number', min: 0, max: 50, value: 4, style: { width: '80px' } });
  const format = select([['png', 'PNG'], ['webp', 'WebP'], ['jpeg', 'JPEG']], 'png');
  const colorField = field('Colour', bgColor), blurField = field('Blur', blurPx);
  const syncBg = () => { colorField.hidden = bgMode.value !== 'color'; blurField.hidden = bgMode.value !== 'blur'; };
  syncBg();

  // ---- brush
  let tool = 'none';
  const brushSize = h('input', { type: 'range', min: 4, max: 200, value: 40 });
  const toolSeg = segmented([['none', 'View'], ['erase', 'Erase'], ['restore', 'Restore']], 'none', v => { tool = v; stageWrap.classList.toggle('brush', v !== 'none'); render(); });

  // ---- status / stage
  const status = h('div', { class: 'hint' });
  const bar = h('div', { class: 'bg-progress', hidden: true }, h('div'));
  const thumbs = h('div', { class: 'bg-thumbs' });
  const view = canvas(1, 1);
  const stageWrap = h('div', { class: 'bg-stage' }, view);
  let showOriginal = false;
  const compareBtn = button('Hold to compare', null, 'small');
  const holdOn = e => { e.preventDefault(); showOriginal = true; render(); };
  const holdOff = () => { if (showOriginal) { showOriginal = false; render(); } };
  compareBtn.addEventListener('pointerdown', holdOn);
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => compareBtn.addEventListener(ev, holdOff));
  const undoBtn = button('Undo stroke', () => { if (cur?.strokes.length) { cur.strokes.pop(); rebuild(cur); render(); } }, 'small');
  const resetBtn = button('Reset edits', () => { if (cur) { cur.strokes = []; rebuild(cur); render(); } }, 'small');
  const saveBtn = button('Download', () => busy(saveBtn, async () => {
    if (!cur?.maskC) throw new Error('Nothing finished yet');
    const b = await exportItem(cur);
    download(b, outName(cur));
  }), 'primary');
  const zipBtn = button('Download all (.zip)', () => busy(zipBtn, async () => {
    const done = items.filter(i => i.maskC);
    if (!done.length) throw new Error('Nothing finished yet');
    if (done.length === 1) return download(await exportItem(done[0]), outName(done[0]));
    const names = new Set(), entries = [];
    for (const it of done) {
      let n = outName(it), k = 2;
      while (names.has(n)) n = outName(it).replace(/(\.\w+)$/, `-${k++}$1`);
      names.add(n);
      entries.push({ name: n, data: new Uint8Array(await (await exportItem(it)).arrayBuffer()) });
    }
    download(await zip(entries), 'no-background.zip');
  }));
  const editor = card('Result', stack(
    stageWrap,
    row(field('Tool', toolSeg), field('Brush size', brushSize), h('div', { class: 'btn-row' }, compareBtn, undoBtn, resetBtn)),
    h('div', { class: 'btn-row' }, saveBtn, zipBtn)));
  editor.hidden = true;

  const outName = it => `${baseName(it.file.name)}-nobg.${format.value === 'jpeg' ? 'jpg' : format.value}`;

  // ---- worker
  function getWorker() {
    if (ready) return ready;
    ready = modelInstalled().then(startWorker);
    ready.catch(() => { ready = null; });
    return ready;
  }
  async function modelInstalled() {
    const r = await fetch('/models/briaai/RMBG-1.4/config.json', { method: 'GET', cache: 'no-cache' });
    if (!r.ok) throw new Error('The background-remover model is not installed on this Kit. Rebuild with WITH_BG_MODEL=1 (non-commercial use only; see the README).');
  }
  function startWorker() {
    worker = new Worker('/tools/lib/bg-worker.js', { type: 'module' });
    worker.onmessage = ({ data: m }) => {
      if (m.type === 'progress') {
        bar.hidden = false;
        if (m.total) bar.firstChild.style.width = `${(100 * m.loaded / m.total).toFixed(1)}%`;
        if (/\.onnx$/.test(m.file || '')) status.textContent = `Downloading the model (first use only): ${fmtBytes(m.loaded)} of ${fmtBytes(m.total)}`;
      } else if (m.type === 'mask' || (m.type === 'error' && m.id != null)) {
        const p = pending.get(m.id); pending.delete(m.id);
        if (p) m.type === 'mask' ? p.res(m) : p.rej(new Error(m.message));
      }
    };
    const want = devSel.value === 'auto' ? ('gpu' in navigator ? 'webgpu' : 'wasm') : devSel.value;
    status.textContent = `Loading the model (${MODEL_MB[want]} MB the first time)…`;
    return new Promise((res, rej) => {
      const on = ({ data: m }) => {
        if (m.type === 'ready') { worker.removeEventListener('message', on); bar.hidden = true; res(m.device); }
        else if (m.type === 'error' && m.id == null) { worker.removeEventListener('message', on); rej(new Error(m.message)); }
      };
      worker.addEventListener('message', on);
      worker.onerror = e => rej(new Error(e.message || 'The model worker failed to start'));
      worker.postMessage({ type: 'load', device: want });
    }).then(d => { status.textContent = `Model ready on ${d === 'webgpu' ? 'the GPU (WebGPU)' : 'the CPU (WebAssembly)'}.`; return d; },
      e => { stopWorker(); status.textContent = ''; throw e; });
  }
  function stopWorker() {
    if (worker) worker.terminate();
    worker = null; ready = null;
    for (const p of pending.values()) p.rej(new Error('Stopped'));
    pending.clear();
  }
  devSel.addEventListener('change', stopWorker);

  async function infer(it) {
    await getWorker();
    const c = canvas(SIZE, SIZE), x = c.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingQuality = 'high';
    x.drawImage(it.src, 0, 0, SIZE, SIZE);
    const rgba = x.getImageData(0, 0, SIZE, SIZE).data;
    const id = ++seq;
    const r = await new Promise((res, rej) => { pending.set(id, { res, rej }); worker.postMessage({ type: 'run', id, rgba }, [rgba.buffer]); });
    return r;
  }

  // ---- mask + composite
  function rebuild(it) {
    if (!it.mask) return;
    const lut = alphaLut(+thr.value, +soft.value);
    const small = canvas(SIZE, SIZE), sx = small.getContext('2d');
    const id = sx.createImageData(SIZE, SIZE);
    for (let i = 0; i < SIZE * SIZE; i++) id.data[i * 4 + 3] = lut[it.mask[i]];
    sx.putImageData(id, 0, 0);
    const W = it.src.width, H = it.src.height;
    it.maskC = it.maskC || canvas(W, H);
    const m = it.maskC.getContext('2d');
    m.globalCompositeOperation = 'source-over';
    m.clearRect(0, 0, W, H);
    m.imageSmoothingQuality = 'high';
    m.drawImage(small, 0, 0, W, H);
    for (const s of it.strokes) paint(m, s, 0);
    composeSubject(it);
  }
  function paint(m, s, from) {
    m.globalCompositeOperation = s.mode === 'erase' ? 'destination-out' : 'source-over';
    m.strokeStyle = m.fillStyle = '#000';
    m.lineWidth = s.r * 2; m.lineCap = 'round'; m.lineJoin = 'round';
    const p = s.pts;
    if (p.length === 1 || from >= p.length - 1) {
      const [x, y] = p[p.length - 1];
      m.beginPath(); m.arc(x, y, s.r, 0, Math.PI * 2); m.fill();
    }
    if (p.length > 1) {
      m.beginPath();
      m.moveTo(...p[Math.max(0, from - 1)]);
      for (let i = Math.max(1, from); i < p.length; i++) m.lineTo(...p[i]);
      m.stroke();
    }
    m.globalCompositeOperation = 'source-over';
  }
  function composeSubject(it) {
    const W = it.src.width, H = it.src.height;
    it.subj = it.subj || canvas(W, H);
    const s = it.subj.getContext('2d');
    s.globalCompositeOperation = 'source-over';
    s.clearRect(0, 0, W, H);
    s.drawImage(it.src, 0, 0);
    s.globalCompositeOperation = 'destination-in';
    s.drawImage(it.maskC, 0, 0);
    s.globalCompositeOperation = 'source-over';
  }
  function drawBackground(x, it, W, H, ox = 0, oy = 0, k = 1, forceFill = false) {
    const mode = bgMode.value;
    if (mode === 'color' || (forceFill && mode === 'none')) {
      x.fillStyle = mode === 'color' ? bgColor.value : '#ffffff'; x.fillRect(0, 0, W, H);
    } else if (mode === 'blur') {
      const sw = it.src.width * k, sh = it.src.height * k, grow = 1.06;
      x.save();
      x.filter = `blur(${+blurPx.value * k * Math.max(1, it.src.width / 1600)}px)`;
      x.drawImage(it.src, -ox * k - sw * (grow - 1) / 2, -oy * k - sh * (grow - 1) / 2, sw * grow, sh * grow);
      x.restore();
    }
  }

  // ---- preview
  let ring = null, raf = 0;
  function render() {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      if (!cur) return;
      const W = cur.src.width, H = cur.src.height;
      const k = Math.min(1, 1600 / Math.max(W, H));
      if (view.width !== Math.round(W * k) || view.height !== Math.round(H * k)) { view.width = Math.round(W * k); view.height = Math.round(H * k); }
      const x = view.getContext('2d');
      x.clearRect(0, 0, view.width, view.height);
      x.imageSmoothingQuality = 'high';
      view.classList.toggle('bg-checker', bgMode.value === 'none' && !showOriginal && !!cur.subj);
      if (showOriginal || !cur.subj) {
        x.drawImage(cur.src, 0, 0, view.width, view.height);
        if (!cur.subj) { x.fillStyle = 'rgba(0,0,0,.35)'; x.fillRect(0, 0, view.width, view.height); }
      } else {
        drawBackground(x, cur, view.width, view.height, 0, 0, k);
        x.drawImage(cur.subj, 0, 0, view.width, view.height);
      }
      if (ring && tool !== 'none') {
        x.beginPath(); x.arc(ring[0] * k, ring[1] * k, brushR() * k, 0, Math.PI * 2);
        x.lineWidth = 1.5; x.strokeStyle = tool === 'erase' ? '#e5484d' : '#30a46c'; x.stroke();
      }
    });
  }
  const refresh = () => { for (const it of items) if (it.mask) rebuild(it); render(); };
  thr.addEventListener('input', refresh); soft.addEventListener('input', refresh);
  [bgColor, blurPx].forEach(c => c.addEventListener('input', render));

  // brush pointer handling (image coordinates)
  let stroke = null;
  const toImg = e => {
    const r = view.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width * cur.src.width, (e.clientY - r.top) / r.height * cur.src.height];
  };
  // Brush size is in screen pixels, so it feels the same at any image size or zoom.
  const brushR = () => +brushSize.value / 2 * cur.src.width / (view.getBoundingClientRect().width || 1);
  view.addEventListener('pointerdown', e => {
    if (tool === 'none' || !cur?.maskC) return;
    try { view.setPointerCapture(e.pointerId); } catch { /* synthetic or already-released pointer */ }
    stroke = { mode: tool, r: brushR(), pts: [toImg(e)] };
    cur.strokes.push(stroke);
    paint(cur.maskC.getContext('2d'), stroke, 0);
    composeSubject(cur); ring = stroke.pts[0]; render();
  });
  view.addEventListener('pointermove', e => {
    if (!cur) return;
    const p = toImg(e);
    ring = p;
    if (stroke) {
      stroke.pts.push(p);
      paint(cur.maskC.getContext('2d'), stroke, stroke.pts.length - 1);
      composeSubject(cur);
    }
    if (tool !== 'none') render();
  });
  const endStroke = () => { stroke = null; };
  view.addEventListener('pointerup', endStroke);
  view.addEventListener('pointercancel', endStroke);
  view.addEventListener('pointerleave', () => { ring = null; if (tool !== 'none') render(); });

  // ---- export
  function bbox(it) {
    const W = it.maskC.width, H = it.maskC.height;
    const a = it.maskC.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (a[(y * W + x) * 4 + 3] > 96) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    if (x1 < 0) throw new Error('Nothing is left after removing the background');
    const m = Math.round(Math.max(x1 - x0, y1 - y0) * (+margin.value || 0) / 100);
    return { x: Math.max(0, x0 - m), y: Math.max(0, y0 - m), w: Math.min(W, x1 + m + 1) - Math.max(0, x0 - m), h: Math.min(H, y1 + m + 1) - Math.max(0, y0 - m) };
  }
  async function exportItem(it) {
    const b = crop.input.checked ? bbox(it) : { x: 0, y: 0, w: it.src.width, h: it.src.height };
    const out = canvas(b.w, b.h), x = out.getContext('2d');
    drawBackground(x, it, b.w, b.h, b.x, b.y, 1, format.value === 'jpeg');
    x.drawImage(it.subj, -b.x, -b.y);
    const mime = { png: 'image/png', webp: 'image/webp', jpeg: 'image/jpeg' }[format.value];
    const blob = await new Promise(res => out.toBlob(res, mime, 0.92));
    if (!blob || blob.type !== mime) throw new Error(`This browser can't encode ${format.value.toUpperCase()}`);
    return blob;
  }

  // ---- items
  function select_(it) { cur = it; tool = toolSeg.value; editor.hidden = false; renderThumbs(); render(); }
  function renderThumbs() {
    clear(thumbs, items.map((it, i) => {
      const im = h('img', { alt: it.file.name, src: it.thumb });
      return h('button', { type: 'button', class: `bg-thumb bg-checker ${it === cur ? 'on' : ''}`, title: it.file.name, onclick: () => select_(it) }, im,
        h('div', { class: 'st' }, it.error ? 'failed' : it.mask ? `${it.ms} ms` : 'working…'));
    }));
  }
  const thumbOf = it => { const k = 168 / Math.max(it.src.width, it.src.height), c = canvas(it.src.width * k, it.src.height * k); c.getContext('2d').drawImage(it.subj || it.src, 0, 0, c.width, c.height); return c.toDataURL(); };

  let queue = Promise.resolve();
  async function add(files) {
    for (const file of files) {
      let d;
      try { d = await decodeFile(file); } catch (e) { toast(`${file.name}: ${e.message}`, 'error'); continue; }
      const it = { file, src: d.src, scaled: d.scaled, strokes: [], mask: null, maskC: null, subj: null };
      it.thumb = thumbOf(it);
      items.push(it);
      if (!cur) select_(it); else renderThumbs();
      if (d.scaled) toast(`${file.name} is ${d.w0}×${d.h0}; working at ${it.src.width}×${it.src.height}`);
      queue = queue.then(async () => {
        try {
          const r = await infer(it);
          it.mask = r.mask; it.ms = r.ms;
          rebuild(it); it.thumb = thumbOf(it);
        } catch (e) { it.error = e.message; toast(`${file.name}: ${e.message}`, 'error'); }
        renderThumbs(); if (it === cur) render();
      });
    }
  }

  const drop = fileDrop({ accept: 'image/*', multiple: true, label: 'Drop photos (JPEG, PNG, WebP…)', onFiles: add });
  el.append(stack(
    drop, status, bar, thumbs, editor,
    card('Settings', stack(
      row(field('Background', bgMode), colorField, blurField),
      row(field('Edge cut-off', thr), field('Edge softness', soft)),
      row(crop, field('Margin (%)', margin), field('Format', format), field('Run on', devSel)),
      h('div', { class: 'hint' }, 'Runs BRIA RMBG-1.4 in your browser; photos are never uploaded. The model downloads from Kit once and is then cached. Raise the cut-off to drop haze around the subject, lower softness for harder edges. Use Erase / Restore to fix what the model missed. RMBG-1.4 is licensed for non-commercial use.'))),
  ));
  return () => { stopWorker(); cancelAnimationFrame(raf); };
}
