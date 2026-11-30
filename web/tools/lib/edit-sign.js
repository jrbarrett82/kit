// Signature / initials dialog for the PDF editor: draw, type, upload, or reuse a saved one.
// Resolves to { src: 'data:image/png;base64,…', w, h } (pixels of the trimmed PNG) or null.
import { h, clear, button, input, checkbox, fileDrop, store, toast } from '/ui.js';

const KEY = 'signatures';
const MAX_SAVED = 12;
const INK = { Black: '#111111', Blue: '#1a3a9c' };

export const savedSignatures = () => store.get(KEY, []);

function saveSignature(kind, src) {
  const list = savedSignatures().filter(s => s.src !== src);
  list.unshift({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), kind, src, at: Date.now() });
  store.set(KEY, list.slice(0, MAX_SAVED));
  if (!savedSignatures().some(s => s.src === src)) toast('Browser storage is full: this one was not saved', 'error');
}

function deleteSignature(id) {
  store.set(KEY, savedSignatures().filter(s => s.id !== id));
}

let fontPromise;
function loadSigFont() {
  fontPromise ??= (async () => {
    const ff = new FontFace('KitSignature', 'url(/vendor/dancing-script.woff2)');
    await ff.load();
    document.fonts.add(ff);
  })().catch(e => { fontPromise = null; throw e; });
  return fontPromise;
}

/** Crop a canvas to its non-transparent pixels (plus padding). Returns null if empty. */
export function trimCanvas(src, pad = 6) {
  const ctx = src.getContext('2d', { willReadFrequently: true });
  const { width: w, height: hh } = src;
  const data = ctx.getImageData(0, 0, w, hh).data;
  let minX = w, minY = hh, maxX = -1, maxY = -1;
  for (let y = 0; y < hh; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 8) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
  maxX = Math.min(w - 1, maxX + pad); maxY = Math.min(hh - 1, maxY + pad);
  const out = document.createElement('canvas');
  out.width = maxX - minX + 1; out.height = maxY - minY + 1;
  out.getContext('2d').drawImage(src, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

const result = c => c && { src: c.toDataURL('image/png'), w: c.width, h: c.height };

// ------------------------------------------------------------------ draw
function drawPane(state) {
  const canvas = h('canvas', { class: 'pe-pad', width: 1200, height: 400 });
  const ctx = canvas.getContext('2d');
  let color = INK.Black, pts = [], drawing = false;
  state.dirty = false;
  const pos = e => {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) * canvas.width / r.width, y: (e.clientY - r.top) * canvas.height / r.height,
      p: e.pressure && e.pointerType === 'pen' ? e.pressure : 0.5 };
  };
  canvas.addEventListener('pointerdown', e => {
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    drawing = true;
    pts = [pos(e)];
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(pts[0].x, pts[0].y, 2.6, 0, Math.PI * 2); ctx.fill();
    state.dirty = true;
  });
  canvas.addEventListener('pointermove', e => {
    if (!drawing) return;
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of events) {
      const p = pos(ev);
      const last = pts[pts.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) < 1.5) continue;
      pts.push(p);
      const n = pts.length;
      const a = pts[n - 3] || pts[n - 2], b = pts[n - 2], c = pts[n - 1];
      const m1 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, m2 = { x: (b.x + c.x) / 2, y: (b.y + c.y) / 2 };
      ctx.strokeStyle = color;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.lineWidth = 3.5 + 3 * b.p;
      ctx.beginPath(); ctx.moveTo(m1.x, m1.y); ctx.quadraticCurveTo(b.x, b.y, m2.x, m2.y); ctx.stroke();
    }
  });
  const end = () => { drawing = false; };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  const clearBtn = button('Clear', () => { ctx.clearRect(0, 0, canvas.width, canvas.height); state.dirty = false; }, 'small');
  const inks = h('div', { class: 'btn-row' }, Object.entries(INK).map(([name, c]) =>
    h('button', { type: 'button', class: `pe-ink ${c === color ? 'on' : ''}`, title: name, style: { background: c },
      onclick: e => { color = c; inks.querySelectorAll('.pe-ink').forEach(b => b.classList.toggle('on', b === e.currentTarget)); } })));
  state.get = () => (state.dirty ? result(trimCanvas(canvas)) : null);
  state.empty = 'Draw your signature in the box first';
  return h('div', { class: 'stack' }, h('div', { class: 'pe-pad-wrap' }, canvas, h('div', { class: 'pe-pad-line' })),
    h('div', { class: 'btn-row' }, h('span', { class: 'hint' }, 'Draw with a mouse, finger or stylus'), h('span', { class: 'right' }), inks, clearBtn));
}

// ------------------------------------------------------------------ type
function typePane(state, kind) {
  const savedName = store.get('sigName', '');
  const initialsOf = s => s.split(/\s+/).filter(Boolean).map(w => w[0].toUpperCase()).join('');
  const name = input({ placeholder: kind === 'initials' ? 'Your initials' : 'Your full name',
    value: kind === 'initials' ? initialsOf(savedName) : savedName });
  let color = INK.Black;
  const preview = h('canvas', { class: 'pe-type-preview', width: 1200, height: 260 });
  const render = async () => {
    try { await loadSigFont(); } catch { /* falls back to cursive */ }
    const ctx = preview.getContext('2d');
    ctx.clearRect(0, 0, preview.width, preview.height);
    const text = name.value.trim();
    if (!text) return;
    let size = 150;
    ctx.font = `600 ${size}px KitSignature, cursive`;
    while (ctx.measureText(text).width > preview.width - 60 && size > 30) { size -= 6; ctx.font = `600 ${size}px KitSignature, cursive`; }
    ctx.fillStyle = color;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 30, preview.height / 2);
  };
  name.addEventListener('input', render);
  const inks = h('div', { class: 'btn-row' }, Object.entries(INK).map(([n, c]) =>
    h('button', { type: 'button', class: `pe-ink ${c === color ? 'on' : ''}`, title: n, style: { background: c },
      onclick: e => { color = c; inks.querySelectorAll('.pe-ink').forEach(b => b.classList.toggle('on', b === e.currentTarget)); render(); } })));
  render();
  state.get = () => {
    const text = name.value.trim();
    if (!text) return null;
    if (kind !== 'initials') store.set('sigName', text);
    // re-render big for a crisp PNG
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d');
    ctx.font = '600 200px KitSignature, cursive';
    c.width = Math.ceil(ctx.measureText(text).width + 80);
    c.height = 320;
    ctx.font = '600 200px KitSignature, cursive';
    ctx.fillStyle = color;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 40, c.height / 2);
    return result(trimCanvas(c, 8));
  };
  state.empty = 'Type your name first';
  setTimeout(() => name.focus(), 50);
  return h('div', { class: 'stack' }, name, h('div', { class: 'pe-pad-wrap' }, preview), h('div', { class: 'btn-row' }, inks));
}

// ------------------------------------------------------------------ upload
function uploadPane(state) {
  let img = null;
  const preview = h('canvas', { class: 'pe-type-preview pe-checker', width: 10, height: 10 });
  const removeBg = checkbox('Remove white background', true);
  const thr = h('input', { type: 'range', min: 150, max: 250, value: 220 });
  const wrap = h('div', { class: 'stack', hidden: true }, h('div', { class: 'pe-pad-wrap' }, preview),
    h('div', { class: 'row' }, removeBg, h('label', { class: 'field', style: { flex: '1 1 160px' } },
      h('span', { class: 'field-label' }, 'Background threshold'), thr)));
  const render = () => {
    if (!img) return;
    const scale = Math.min(1, 1600 / img.naturalWidth);
    preview.width = Math.max(1, Math.round(img.naturalWidth * scale));
    preview.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = preview.getContext('2d', { willReadFrequently: true });
    ctx.clearRect(0, 0, preview.width, preview.height);
    ctx.drawImage(img, 0, 0, preview.width, preview.height);
    if (removeBg.input.checked) {
      const t = +thr.value;
      const d = ctx.getImageData(0, 0, preview.width, preview.height);
      for (let i = 0; i < d.data.length; i += 4) {
        const lum = Math.min(d.data[i], d.data[i + 1], d.data[i + 2]);
        if (lum >= t) d.data[i + 3] = 0;
        else if (lum > t - 30) d.data[i + 3] = Math.round(d.data[i + 3] * (t - lum) / 30); // soft edge
      }
      ctx.putImageData(d, 0, 0);
    }
  };
  removeBg.input.addEventListener('change', render);
  thr.addEventListener('input', render);
  const drop = fileDrop({ accept: 'image/*', label: 'Drop a photo or scan of your signature', onFiles: ([f]) => {
    const url = URL.createObjectURL(f);
    const im = new Image();
    im.onload = () => { img = im; wrap.hidden = false; drop.classList.add('compact'); render(); URL.revokeObjectURL(url); };
    im.onerror = () => toast('Could not read that image', 'error');
    im.src = url;
  } });
  state.get = () => (img ? result(trimCanvas(preview, 4)) : null);
  state.empty = 'Choose an image first';
  return h('div', { class: 'stack' }, drop, wrap);
}

// ------------------------------------------------------------------ dialog
export function openSignatureDialog(kind = 'signature') {
  return new Promise(resolve => {
    const label = kind === 'initials' ? 'initials' : 'signature';
    const state = {};
    const saved = savedSignatures();
    const panes = [
      ['draw', 'Draw', () => drawPane(state)],
      ['type', 'Type', () => typePane(state, kind)],
      ['upload', 'Upload', () => uploadPane(state)],
    ];
    if (saved.length) panes.unshift(['saved', `Saved (${saved.length})`, null]);
    const body = h('div', { class: 'pe-modal-body' });
    const saveBox = checkbox('Save for next time (this browser only)', true);
    const useBtn = button(`Use ${label}`, () => {
      const r = state.get && state.get();
      if (!r) return toast(state.empty || 'Nothing to use yet', 'error');
      if (saveBox.input.checked) saveSignature(kind, r.src);
      close(r);
    }, 'primary');
    const footer = h('div', { class: 'pe-modal-foot' }, saveBox, h('span', { class: 'right' }), button('Cancel', () => close(null)), useBtn);

    const tabBar = h('div', { class: 'seg' });
    const show = id => {
      tabBar.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.id === id));
      state.get = null;
      if (id === 'saved') {
        footer.hidden = true;
        clear(body, savedPane());
      } else {
        footer.hidden = false;
        clear(body, panes.find(p => p[0] === id)[2]());
      }
    };
    panes.forEach(([id, l]) => tabBar.append(h('button', { type: 'button', dataset: { id }, onclick: () => show(id) }, l)));

    function savedPane() {
      const list = savedSignatures();
      if (!list.length) return h('div', { class: 'empty-state' }, 'Nothing saved yet.');
      const sorted = [...list.filter(s => s.kind === kind), ...list.filter(s => s.kind !== kind)];
      return h('div', { class: 'pe-saved' }, sorted.map(s => h('div', { class: 'pe-saved-item' },
        h('button', { type: 'button', class: 'pe-saved-use pe-checker', title: 'Use this',
          onclick: () => {
            const im = new Image();
            im.onload = () => close({ src: s.src, w: im.naturalWidth, h: im.naturalHeight });
            im.src = s.src;
          } }, h('img', { src: s.src, alt: s.kind })),
        h('div', { class: 'btn-row' }, h('span', { class: 'hint' }, s.kind), h('span', { class: 'right' }),
          button('Delete', e => { deleteSignature(s.id); e.currentTarget.closest('.pe-saved-item').remove(); }, 'small danger')))));
    }

    const dialog = h('div', { class: 'pe-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Add ${label}` },
      h('div', { class: 'pe-modal-head' }, h('h3', null, kind === 'initials' ? 'Add initials' : 'Add signature'),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: () => close(null), html:
          '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>' })),
      tabBar, body, footer);
    const backdrop = h('div', { class: 'pe-backdrop', onpointerdown: e => { if (e.target === backdrop) close(null); } }, dialog);
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(null); } };
    document.addEventListener('keydown', onKey, true);
    document.body.append(backdrop);
    show(panes[0][0]);

    function close(r) {
      document.removeEventListener('keydown', onKey, true);
      backdrop.remove();
      resolve(r);
    }
  });
}
