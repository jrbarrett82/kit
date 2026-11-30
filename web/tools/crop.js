// Image cropper: drag a crop box (free or fixed ratio), rotate/flip, optional round mask and
// output size, then save or copy. Entirely in the browser.
import {
  h, card, field, row, stack, input, select, checkbox, button, fileDrop, download, baseName, busy,
  toast, fmtBytes,
} from '/ui.js';
import { EXT, newCanvas, drawScaled, canvasBlob, loadImage, drawable, sameFormat } from '/tools/image.js';
import { fitAspect, applyAspect, moveRect, resizeTo, rectFromDrag, hitTest, roundRect, parseRatio } from '/tools/lib/crop-geom.js';

(function css() {
  if (document.getElementById('kit-crop-css')) return;
  document.head.append(h('style', { id: 'kit-crop-css' }, `
.crop-stage { display: flex; justify-content: center; user-select: none; }
.crop-stage canvas { max-width: 100%; max-height: 70vh; display: block; touch-action: none; border-radius: 6px; outline: none; }
.crop-stage canvas:focus-visible { box-shadow: 0 0 0 2px var(--accent); }
.crop-nums input { width: 92px; }
`));
})();

const RATIOS = [
  ['free', 'Free'], ['orig', 'Original'], ['1', '1:1 square'], ['4/3', '4:3'], ['3/4', '3:4'], ['3/2', '3:2'], ['2/3', '2:3'],
  ['16/9', '16:9'], ['9/16', '9:16'], ['4/5', '4:5 (Instagram portrait)'], ['1.91', '1.91:1 (link preview)'], ['3', '3:1 (banner)'], ['custom', 'Custom…'],
];
const CURSORS = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize', move: 'move' };

export function mount(el) {
  let file = null, base = null, img = null; // base: decoded source; img: rotated/flipped canvas we crop from
  let rot = 0, flipH = false, flipV = false, rect = null, drag = null;

  const ratioSel = select(RATIOS, 'free');
  const customRatio = input({ placeholder: 'e.g. 21:9', style: { width: '110px' } });
  const customField = field('Ratio', customRatio); customField.hidden = true;
  const nx = input({ type: 'number', min: 0 }), ny = input({ type: 'number', min: 0 });
  const nw = input({ type: 'number', min: 1 }), nh = input({ type: 'number', min: 1 });
  const outW = input({ type: 'number', min: 1, placeholder: 'crop size', style: { width: '110px' } });
  const outH = input({ type: 'number', min: 1, placeholder: 'crop size', style: { width: '110px' } });
  const round = checkbox('Round (circle / ellipse, transparent corners)', false);
  const format = select([['same', 'Same as original'], ['png', 'PNG'], ['jpeg', 'JPEG'], ['webp', 'WebP']], 'same');
  const quality = h('input', { type: 'range', min: 10, max: 100, value: 92 });
  const info = h('div', { class: 'hint' });
  const view = h('canvas', { tabindex: 0, 'aria-label': 'Crop area. Drag to move or resize; arrow keys nudge, Shift+arrows resize.' });
  const stage = h('div', { class: 'crop-stage' }, view);

  const ratio = () => {
    const v = ratioSel.value;
    if (v === 'free') return null;
    if (v === 'orig') return img ? img.width / img.height : null;
    if (v === 'custom') return parseRatio(customRatio.value);
    const [a, b] = v.split('/').map(Number);
    return b ? a / b : a;
  };

  // ---- loading and orientation
  async function load(f) {
    try {
      const s = await loadImage(f);
      // Rasterize SVGs at a usable size (longest side >= 2048).
      const k = s.svg ? Math.max(1, 2048 / Math.max(s.w, s.h)) : 1;
      const d = await drawable(s, s.w * k, s.h * k);
      const c = newCanvas(d.width || s.w, d.height || s.h);
      c.getContext('2d').drawImage(d, 0, 0, c.width, c.height);
      if (d.close) d.close();
      file = f; base = c; rot = 0; flipH = flipV = false;
      orient(); editor.hidden = false; view.focus();
    } catch (e) { toast(e.message, 'error'); }
  }
  function orient() {
    const sw = base.width, sh = base.height, swap = rot % 180 !== 0;
    const c = newCanvas(swap ? sh : sw, swap ? sw : sh), x = c.getContext('2d');
    x.translate(c.width / 2, c.height / 2);
    x.rotate(rot * Math.PI / 180);
    x.scale(flipH ? -1 : 1, flipV ? -1 : 1);
    x.drawImage(base, -sw / 2, -sh / 2);
    img = c;
    rect = fitAspect(img.width, img.height, ratio());
    syncInputs(); render();
  }

  // ---- drawing
  let k = 1;
  function render() {
    if (!img) return;
    k = Math.min(1, 1400 / Math.max(img.width, img.height));
    const W = Math.round(img.width * k), H = Math.round(img.height * k);
    if (view.width !== W || view.height !== H) { view.width = W; view.height = H; }
    const x = view.getContext('2d');
    x.clearRect(0, 0, W, H);
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, W, H);
    const r = { x: rect.x * k, y: rect.y * k, w: rect.w * k, h: rect.h * k };
    // Dim outside the crop (and outside the ellipse when round).
    x.save();
    x.fillStyle = 'rgba(0,0,0,.55)';
    x.beginPath(); x.rect(0, 0, W, H);
    if (round.input.checked) x.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2, true);
    else { x.moveTo(r.x, r.y); x.lineTo(r.x, r.y + r.h); x.lineTo(r.x + r.w, r.y + r.h); x.lineTo(r.x + r.w, r.y); x.closePath(); }
    x.fill('evenodd');
    x.restore();
    // Border, thirds, handles.
    x.strokeStyle = 'rgba(255,255,255,.95)'; x.lineWidth = 1.5;
    x.strokeRect(r.x + .5, r.y + .5, r.w - 1, r.h - 1);
    if (drag) {
      x.strokeStyle = 'rgba(255,255,255,.45)'; x.lineWidth = 1;
      x.beginPath();
      for (const t of [1 / 3, 2 / 3]) { x.moveTo(r.x + r.w * t, r.y); x.lineTo(r.x + r.w * t, r.y + r.h); x.moveTo(r.x, r.y + r.h * t); x.lineTo(r.x + r.w, r.y + r.h * t); }
      x.stroke();
    }
    x.fillStyle = '#fff'; x.strokeStyle = 'rgba(0,0,0,.5)';
    const hs = 9;
    for (const [hx, hy] of [[0, 0], [.5, 0], [1, 0], [0, .5], [1, .5], [0, 1], [.5, 1], [1, 1]]) {
      x.beginPath(); x.rect(r.x + r.w * hx - hs / 2, r.y + r.h * hy - hs / 2, hs, hs); x.fill(); x.stroke();
    }
    const R = roundRect(rect, img.width, img.height);
    const o = outSize(R);
    info.textContent = `Crop ${R.w}×${R.h} at ${R.x}, ${R.y} of ${img.width}×${img.height}` + (o.w !== R.w || o.h !== R.h ? ` → output ${o.w}×${o.h}` : '');
  }
  function syncInputs() {
    const R = roundRect(rect, img.width, img.height);
    nx.value = R.x; ny.value = R.y; nw.value = R.w; nh.value = R.h;
  }
  const update = r => { rect = r; syncInputs(); render(); };

  // ---- pointer
  const toImg = e => {
    const b = view.getBoundingClientRect();
    return [(e.clientX - b.left) / b.width * img.width, (e.clientY - b.top) / b.height * img.height];
  };
  const tol = () => 12 * img.width / (view.getBoundingClientRect().width || 1);
  view.addEventListener('pointerdown', e => {
    if (!img) return;
    try { view.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    const [px, py] = toImg(e);
    const hit = hitTest(rect, px, py, tol());
    drag = { mode: hit || 'new', sx: px, sy: py, start: { ...rect } };
    render();
  });
  view.addEventListener('pointermove', e => {
    if (!img) return;
    const [px, py] = toImg(e);
    if (!drag) { view.style.cursor = CURSORS[hitTest(rect, px, py, tol())] || 'crosshair'; return; }
    const W = img.width, H = img.height;
    if (drag.mode === 'move') update(moveRect(drag.start, px - drag.sx, py - drag.sy, W, H));
    else if (drag.mode === 'new') { if (Math.hypot(px - drag.sx, py - drag.sy) > tol() / 2) update(rectFromDrag(drag.sx, drag.sy, px, py, W, H, ratio())); }
    else update(resizeTo(drag.start, drag.mode, px, py, W, H, ratio()));
  });
  const end = () => { if (drag) { drag = null; render(); } };
  view.addEventListener('pointerup', end);
  view.addEventListener('pointercancel', end);
  view.addEventListener('dblclick', () => { if (img) update(fitAspect(img.width, img.height, ratio())); });
  view.addEventListener('keydown', e => {
    if (!img || !e.key.startsWith('Arrow')) return;
    e.preventDefault();
    const step = e.altKey ? 1 : 10, d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (e.shiftKey) update(resizeTo(rect, d[0] ? 'e' : 's', rect.x + rect.w + d[0], rect.y + rect.h + d[1], img.width, img.height, ratio()));
    else update(moveRect(rect, d[0], d[1], img.width, img.height));
  });

  // ---- numeric inputs
  const fromInputs = changed => {
    if (!img) return;
    const W = img.width, H = img.height, rt = ratio();
    let x = Math.max(0, +nx.value || 0), y = Math.max(0, +ny.value || 0);
    let w = Math.max(1, +nw.value || 1), hh = Math.max(1, +nh.value || 1);
    if (rt) { if (changed === nh) w = hh * rt; else hh = w / rt; }
    const s = Math.min(1, W / w, H / hh); w *= s; hh *= s;
    x = Math.min(x, W - w); y = Math.min(y, H - hh);
    rect = { x, y, w, h: hh };
    if (changed !== nx && changed !== ny) syncInputs();
    render();
  };
  [nx, ny, nw, nh].forEach(c => c.addEventListener('change', () => fromInputs(c)));

  ratioSel.addEventListener('change', () => {
    customField.hidden = ratioSel.value !== 'custom';
    if (img && ratio()) update(applyAspect(rect, img.width, img.height, ratio()));
  });
  customRatio.addEventListener('input', () => { if (img && ratio()) update(applyAspect(rect, img.width, img.height, ratio())); });
  round.addEventListener('change', render);
  [outW, outH].forEach(c => c.addEventListener('input', render));

  // ---- output
  function outSize(R) {
    const w = +outW.value || 0, hh = +outH.value || 0;
    if (w && hh) return { w: Math.round(w), h: Math.round(hh) };
    if (w) return { w: Math.round(w), h: Math.max(1, Math.round(w * R.h / R.w)) };
    if (hh) return { w: Math.max(1, Math.round(hh * R.w / R.h)), h: Math.round(hh) };
    return { w: R.w, h: R.h };
  }
  const fmt = () => {
    const f = format.value === 'same' ? sameFormat(file) : format.value;
    return round.input.checked && f === 'jpeg' ? 'png' : f; // JPEG has no transparency
  };
  async function render_out() {
    const R = roundRect(rect, img.width, img.height), o = outSize(R);
    const c = newCanvas(o.w, o.h), x = c.getContext('2d');
    const f = fmt();
    if (f === 'jpeg') { x.fillStyle = '#ffffff'; x.fillRect(0, 0, o.w, o.h); }
    if (round.input.checked) { x.beginPath(); x.ellipse(o.w / 2, o.h / 2, o.w / 2, o.h / 2, 0, 0, Math.PI * 2); x.clip(); }
    drawScaled(x, img, { sx: R.x, sy: R.y, sw: R.w, sh: R.h, dx: 0, dy: 0, dw: o.w, dh: o.h });
    return { blob: await canvasBlob(c, f, +quality.value / 100), f, o };
  }
  const saveBtn = button('Download', () => busy(saveBtn, async () => {
    const { blob, f, o } = await render_out();
    download(blob, `${baseName(file.name)}-crop-${o.w}x${o.h}.${EXT[f]}`);
    toast(`Saved ${o.w}×${o.h} · ${fmtBytes(blob.size)}`, 'ok');
  }), 'primary');
  const copyBtn = button('Copy image', () => busy(copyBtn, async () => {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error("This browser can't copy images");
    const c = await (async () => { const fm = format.value; format.value = 'png'; try { return await render_out(); } finally { format.value = fm; } })();
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': c.blob })]);
    toast('Copied as PNG', 'ok');
  }));
  const rotL = button('⟲ Rotate left', () => { rot = (rot + 270) % 360; orient(); }, 'small');
  const rotR = button('⟳ Rotate right', () => { rot = (rot + 90) % 360; orient(); }, 'small');
  const flH = button('⇋ Flip horizontal', () => { flipH = !flipH; orient(); }, 'small');
  const flV = button('⇵ Flip vertical', () => { flipV = !flipV; orient(); }, 'small');
  const resetBtn = button('Reset', () => { rot = 0; flipH = flipV = false; orient(); }, 'small');
  const newBtn = button('Another image', () => drop.pick(), 'small');

  const drop = fileDrop({ accept: 'image/*,.svg', label: 'Drop an image to crop (JPEG, PNG, WebP, GIF, AVIF, SVG…)', onFiles: ([f]) => load(f) });
  const editor = stack(
    card('Crop', stack(
      h('div', { class: 'btn-row' }, rotL, rotR, flH, flV, resetBtn, newBtn),
      stage, info,
      h('div', { class: 'hint' }, 'Drag inside the box to move it, its edges or corners to resize, or outside it to draw a new one. Double-click selects everything. Arrow keys nudge (Alt: 1 px), Shift+arrows resize.'))),
    card('Box', stack(
      row(field('Aspect ratio', ratioSel), customField),
      h('div', { class: 'row crop-nums' }, field('X', nx), field('Y', ny), field('Width', nw), field('Height', nh)))),
    card('Output', stack(
      row(field('Width (px)', outW), field('Height (px)', outH), field('Format', format), field('Quality (JPEG/WebP)', quality)),
      round,
      h('div', { class: 'hint' }, 'Leave the output size blank to keep the cropped pixels as they are; one side keeps the ratio. Round crops are saved as PNG/WebP. Saving re-encodes the image, which drops EXIF metadata.'),
      h('div', { class: 'btn-row' }, saveBtn, copyBtn))));
  editor.hidden = true;
  el.append(stack(drop, editor));
  return () => { file = base = img = null; };
}
