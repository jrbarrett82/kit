// Shared PDF helpers for Kit's PDF tools (pdf-basic, pdf-server, pdf-edit).
import { h, clear, lib, openPdfJs, renderPage, readBytes, fmtBytes, toast, note, download, zip, baseName } from '/ui.js';

export const isPdf = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
export const isImage = f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(f.name);

/** Load a PDF with pdf-lib. Encrypted files: refuse with a pointer to Unlock PDF, unless
 *  opts.allowEncrypted (read-only uses like metadata), which loads with ignoreEncryption. */
export async function loadPdfLib(bytes, opts = {}) {
  const { PDFDocument } = await lib.pdfLib();
  try {
    return await PDFDocument.load(bytes.slice(), { updateMetadata: false });
  } catch (e) {
    if (/encrypt/i.test(e.message || '') || e.name === 'EncryptedPDFError') {
      if (opts.allowEncrypted) {
        const doc = await PDFDocument.load(bytes.slice(), { updateMetadata: false, ignoreEncryption: true });
        doc.__kitEncrypted = true;
        return doc;
      }
      const err = new Error('This PDF is password-protected or encrypted. Remove the protection with Unlock PDF first.');
      err.encrypted = true;
      throw err;
    }
    throw new Error(`Could not read this PDF: ${e.message}`);
  }
}

export function encryptedNote() {
  return note(h('span', null, 'This PDF is encrypted. Open it in ', h('a', { href: '#/pdf-unlock' }, 'Unlock PDF'),
    ' first, then come back.'), 'warn');
}

/** Show an error from loadPdfLib in `el` (with an Unlock link for encrypted files). */
export function showLoadError(el, e) {
  clear(el, e.encrypted ? encryptedNote() : note(e.message || String(e), 'bad'));
}

export async function savePdf(doc) {
  return doc.save({ useObjectStreams: true });
}

export function downloadPdf(bytes, name) {
  download(new Blob([bytes], { type: 'application/pdf' }), /\.pdf$/i.test(name) ? name : `${name}.pdf`);
}

/** Run async tasks with a concurrency limit. */
export function limiter(n = 3) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= n || !queue.length) return;
    active++;
    const { fn, res, rej } = queue.shift();
    fn().then(res, rej).finally(() => { active--; next(); });
  };
  return fn => new Promise((res, rej) => { queue.push({ fn, res, rej }); next(); });
}

/** Lazily render a pdf.js page into `canvas` when it scrolls into view. Returns a cancel function. */
export function lazyThumb(pdf, pageNum, canvas, { width = 120, run = limiter(3), rotation = 0 } = {}) {
  let done = false;
  const io = new IntersectionObserver(entries => {
    if (!entries.some(e => e.isIntersecting) || done) return;
    done = true;
    io.disconnect();
    run(async () => {
      const page = await pdf.getPage(pageNum);
      const vp = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 });
      const scale = width / vp.width;
      const v = page.getViewport({ scale, rotation: (page.rotate + rotation) % 360 });
      canvas.width = Math.ceil(v.width);
      canvas.height = Math.ceil(v.height);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport: v }).promise;
    }).catch(err => console.warn('thumb', err));
  }, { rootMargin: '300px' });
  io.observe(canvas);
  return () => io.disconnect();
}

/** Reorderable file list. items: [{file, ...}]. render(item) -> extra nodes for the row.
 *  Returns {el, items, set(items), onchange}. */
export function fileList({ render, onchange } = {}) {
  const el = h('div', { class: 'file-list' });
  const api = { el, items: [], onchange };
  let dragIdx = null;
  api.set = items => { api.items = items; draw(); api.onchange && api.onchange(api.items); };
  function move(from, to) {
    if (to < 0 || to >= api.items.length || from === to) return;
    const [it] = api.items.splice(from, 1);
    api.items.splice(to, 0, it);
    api.set(api.items);
  }
  function draw() {
    clear(el, api.items.map((it, i) => {
      const row = h('div', {
        class: 'file-item', draggable: 'true',
        ondragstart: e => { dragIdx = i; row.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); },
        ondragend: () => { row.classList.remove('dragging'); dragIdx = null; },
        ondragover: e => { if (dragIdx != null) e.preventDefault(); },
        ondrop: e => { e.preventDefault(); if (dragIdx != null) move(dragIdx, i); },
      },
      h('span', { class: 'drag-handle', title: 'Drag to reorder', html: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>' }),
      h('span', { class: 'fi-name', title: it.file.name }, it.file.name),
      render ? render(it, i) : null,
      h('span', { class: 'fi-meta' }, fmtBytes(it.file.size)),
      h('button', { class: 'icon-btn', type: 'button', title: 'Move up', disabled: i === 0, onclick: () => move(i, i - 1) }, '↑'),
      h('button', { class: 'icon-btn', type: 'button', title: 'Move down', disabled: i === api.items.length - 1, onclick: () => move(i, i + 1) }, '↓'),
      h('button', { class: 'icon-btn', type: 'button', title: 'Remove', onclick: () => { api.items.splice(i, 1); api.set(api.items); } }, '✕'));
      return row;
    }));
  }
  return api;
}

/** Decode an image file to a bitmap honoring EXIF orientation. */
export async function imageBitmap(file) {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }
}

/** Read the EXIF orientation of a JPEG (1 if absent/unknown). */
export function jpegOrientation(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (v.byteLength < 4 || v.getUint16(0) !== 0xFFD8) return 1;
  let off = 2;
  while (off + 4 < v.byteLength) {
    const marker = v.getUint16(off);
    const len = v.getUint16(off + 2);
    if (marker === 0xFFE1 && v.getUint32(off + 4) === 0x45786966) {
      const t = off + 10;
      const le = v.getUint16(t) === 0x4949;
      const ifd = t + v.getUint32(t + 4, le);
      const n = v.getUint16(ifd, le);
      for (let i = 0; i < n; i++) {
        const e = ifd + 2 + i * 12;
        if (e + 10 > v.byteLength) break;
        if (v.getUint16(e, le) === 0x0112) return v.getUint16(e + 8, le);
      }
      return 1;
    }
    if ((marker & 0xFF00) !== 0xFF00) break;
    off += 2 + len;
  }
  return 1;
}

/** Embed an image file into a pdf-lib doc. JPEG/PNG go in directly (JPEG only when
 *  upright); anything else is drawn to a canvas first. Returns the PDFImage. */
export async function embedImageFile(doc, file) {
  const bytes = await readBytes(file);
  const isJpg = bytes[0] === 0xFF && bytes[1] === 0xD8;
  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50;
  if (isJpg && jpegOrientation(bytes) === 1) return doc.embedJpg(bytes);
  if (isPng) return doc.embedPng(bytes);
  const bmp = await imageBitmap(file);
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  const ctx = c.getContext('2d');
  // JPEG output has no alpha: paint white under transparent images.
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
  return doc.embedJpg(new Uint8Array(await blob.arrayBuffer()));
}

/** Count pages with pdf-lib (cheap); returns null on failure, 'locked' if encrypted. */
export async function pageCount(file) {
  try {
    const doc = await loadPdfLib(await readBytes(file));
    return doc.getPageCount();
  } catch (e) {
    return e.encrypted ? 'locked' : null;
  }
}

/** Render a pdf.js page to a Blob of the given type. */
export async function pageToBlob(page, scale, type = 'image/png', quality = 0.9) {
  const c = await renderPage(page, scale);
  if (type === 'image/jpeg') {
    const ctx = c.getContext('2d');
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
  }
  return new Promise(r => c.toBlob(r, type, quality));
}

export { openPdfJs, renderPage, zip, baseName, toast };

let styled = false;
export function pdfStyles() {
  if (styled) return;
  styled = true;
  document.head.append(h('style', null, `
.pdf-toolbar { display:flex; flex-wrap:wrap; gap:6px; align-items:center; position:sticky; top:calc(var(--top-h) + 6px); z-index:5; background:var(--panel); padding:8px; border:1px solid var(--border); border-radius:var(--radius); margin-bottom:12px; box-shadow:var(--shadow); }
.thumb canvas { cursor:pointer; }
.thumb.blank .blank-page { width:100px; height:130px; background:#fff; border:1px dashed var(--border-strong); display:grid; place-items:center; color:#888; font-size:11px; }
.preview-strip { display:flex; gap:10px; overflow-x:auto; padding:6px 0; }
.preview-strip canvas, .preview-strip img { height:150px; box-shadow:0 1px 3px rgba(0,0,0,.25); background:#fff; flex:none; }
.stamp-preview { max-width:100%; box-shadow:0 1px 4px rgba(0,0,0,.3); background:#fff; }
.page-text { white-space:pre-wrap; word-break:break-word; }
.fi-range { width:110px; flex:none; padding:4px 8px; }
.size-compare { display:flex; gap:24px; align-items:baseline; flex-wrap:wrap; }
.size-compare .big-verdict { font-size:24px; }
`));
}
