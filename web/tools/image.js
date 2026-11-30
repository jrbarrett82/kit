// Image tools: batch convert/compress, resize, SVG to PNG, favicon generator, and an EXIF
// viewer/stripper. All in the browser.
import {
  h, card, field, row, stack, input, textarea, select, checkbox, button, badge, kv, table, note, fileDrop,
  download, fmtBytes, fmtDate, clear, lib, zip, baseName, busy, readBytes, output, debounce, toast,
} from '/ui.js';
import { svgSize, targetSize, fitRect, buildIco } from '/tools/lib/imgutil.js';

(function css() {
  if (document.getElementById('kit-image-css')) return;
  document.head.append(h('style', { id: 'kit-image-css' }, `
.img-row { display: grid; grid-template-columns: 56px 1fr auto; gap: 12px; align-items: center; padding: 8px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--panel); }
.img-row img { width: 56px; height: 56px; object-fit: cover; border-radius: 6px; background: var(--panel-2); }
.img-row .name { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.exif-preview { max-width: 100%; max-height: 320px; border-radius: 8px; display: block; }
.checker { background-color: #fff; background-image: linear-gradient(45deg, #ccc 25%, transparent 25%, transparent 75%, #ccc 75%), linear-gradient(45deg, #ccc 25%, transparent 25%, transparent 75%, #ccc 75%); background-size: 10px 10px; background-position: 0 0, 5px 5px; }
.img-row img.checker { object-fit: contain; }
.fav-grid { display: flex; flex-wrap: wrap; gap: 10px; }
.fav-tile { display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 6px; padding: 12px; border: 1px solid var(--border); border-radius: 8px; min-width: 84px; }
.fav-tile.light { background: #ffffff; color: #333; }
.fav-tile.dark { background: #202124; color: #ddd; }
.fav-tile .hint { color: inherit; opacity: .7; }
.fav-tab { display: inline-flex; align-items: center; gap: 8px; padding: 7px 14px; border-radius: 8px 8px 0 0; font-size: 12.5px; max-width: 220px; }
.fav-tab.light { background: #ffffff; color: #202124; border: 1px solid #dadce0; border-bottom: 0; }
.fav-tab.dark { background: #35363a; color: #e8eaed; }
.fav-tab span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`));
})();

export const MIME = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };
export const EXT = { png: 'png', jpeg: 'jpg', webp: 'webp' };

export async function decode(file) {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    // Some formats (e.g. SVG) don't go through createImageBitmap; fall back to <img>.
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally { URL.revokeObjectURL(url); }
  }
}

/** Re-encode an image file. opts: {format, quality (0-1), maxW, maxH, background} */
async function encodeImage(file, opts) {
  const src = await decode(file);
  const w0 = src.width || src.naturalWidth, h0 = src.height || src.naturalHeight;
  const scale = Math.min(1, opts.maxW ? opts.maxW / w0 : 1, opts.maxH ? opts.maxH / h0 : 1);
  const w = Math.max(1, Math.round(w0 * scale)), hh = Math.max(1, Math.round(h0 * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = hh;
  const c = canvas.getContext('2d');
  if (opts.format === 'jpeg') { c.fillStyle = opts.background || '#ffffff'; c.fillRect(0, 0, w, hh); }
  c.imageSmoothingQuality = 'high';
  c.drawImage(src, 0, 0, w, hh);
  if (src.close) src.close();
  const blob = await new Promise(res => canvas.toBlob(res, MIME[opts.format], opts.quality));
  if (!blob) throw new Error(`This browser can't encode ${opts.format.toUpperCase()}`);
  if (opts.format === 'webp' && blob.type !== 'image/webp') throw new Error("This browser can't encode WebP");
  return { blob, w, h: hh, w0, h0 };
}

// ------------------------------------------------------------------ convert
export function convert(el) {
  let files = [];
  const results = new Map();
  const format = select([['webp', 'WebP'], ['jpeg', 'JPEG'], ['png', 'PNG']], 'webp');
  const quality = h('input', { type: 'range', min: 10, max: 100, value: 82 });
  const qLabel = h('span', { class: 'hint' }, '82');
  const maxW = input({ type: 'number', min: 1, placeholder: 'any', style: { width: '110px' } });
  const maxH = input({ type: 'number', min: 1, placeholder: 'any', style: { width: '110px' } });
  const list = h('div', { class: 'stack' });
  const summary = h('div');
  quality.oninput = () => { qLabel.textContent = quality.value; };
  const drop = fileDrop({ accept: 'image/*', multiple: true, label: 'Drop images (PNG, JPEG, WebP, GIF, BMP, AVIF…)', onFiles: fs => { files = files.concat(fs); results.clear(); renderList(); } });
  const renderList = () => {
    clear(list, files.map((f, i) => {
      const r = results.get(f);
      const thumb = h('img', { alt: '' });
      const url = URL.createObjectURL(f);
      thumb.src = url; thumb.onload = () => URL.revokeObjectURL(url);
      return h('div', { class: 'img-row' }, thumb,
        h('div', { style: { minWidth: 0 } }, h('div', { class: 'name' }, f.name),
          h('div', { class: 'hint' }, fmtBytes(f.size),
            r?.error ? h('span', { style: { color: 'var(--bad)' } }, ` · ${r.error}`)
              : r ? [` → ${fmtBytes(r.blob.size)} · ${r.w}×${r.h}`, ' ', badge(`${r.blob.size <= f.size ? '−' : '+'}${Math.abs(Math.round((1 - r.blob.size / f.size) * 100))}%`, r.blob.size <= f.size ? 'ok' : 'warn')] : '')),
        h('div', { class: 'btn-row' },
          r && !r.error ? button('Save', () => download(r.blob, r.name), 'small') : null,
          button('✕', () => { files.splice(i, 1); results.delete(f); renderList(); }, 'small', { title: 'Remove' })));
    }));
    clear(summary);
    const done = [...results.values()].filter(r => !r.error);
    if (done.length) {
      const before = files.reduce((a, f) => a + (results.get(f) && !results.get(f).error ? f.size : 0), 0);
      const after = done.reduce((a, r) => a + r.blob.size, 0);
      summary.append(note(`${done.length} image${done.length > 1 ? 's' : ''}: ${fmtBytes(before)} → ${fmtBytes(after)}`, after <= before ? 'ok' : 'warn'));
    }
  };
  const goBtn = button('Convert', () => busy(goBtn, async () => {
    if (!files.length) throw new Error('Add some images first');
    results.clear();
    const opts = { format: format.value, quality: +quality.value / 100, maxW: +maxW.value || 0, maxH: +maxH.value || 0 };
    for (const f of files) {
      try {
        const r = await encodeImage(f, opts);
        results.set(f, { ...r, name: `${baseName(f.name)}.${EXT[opts.format]}` });
      } catch (e) { results.set(f, { error: e.message }); }
      renderList();
    }
  }), 'primary');
  const zipBtn = button('Download all (.zip)', () => busy(zipBtn, async () => {
    const done = files.map(f => results.get(f)).filter(r => r && !r.error);
    if (!done.length) throw new Error('Convert first');
    if (done.length === 1) return download(done[0].blob, done[0].name);
    const names = new Set();
    const entries = [];
    for (const r of done) {
      let n = r.name, i = 2;
      while (names.has(n)) n = r.name.replace(/(\.\w+)$/, `-${i++}$1`);
      names.add(n);
      entries.push({ name: n, data: new Uint8Array(await r.blob.arrayBuffer()) });
    }
    download(await zip(entries), 'images.zip');
  }));
  el.append(stack(
    card('Settings', stack(row(field('Format', format), field('Quality', h('div', { class: 'btn-row' }, h('div', { style: { flex: 1, minWidth: '140px' } }, quality), qLabel)),
      field('Max width', maxW), field('Max height', maxH)),
    h('div', { class: 'hint' }, 'Keeps the aspect ratio and never upscales. Re-encoding drops EXIF (camera, GPS) metadata. PNG ignores quality.'))),
    drop, list, summary, h('div', { class: 'btn-row' }, goBtn, zipBtn, button('Clear', () => { files = []; results.clear(); renderList(); }))));
}

// ------------------------------------------------------------------ shared raster helpers
const MAX_SIDE = 16384, MAX_PIXELS = 16384 * 8192;
const SVG_NS = 'http://www.w3.org/2000/svg';
const isSvgFile = f => f.type === 'image/svg+xml' || /\.svgz?$/i.test(f.name);

export function newCanvas(w, h) {
  if (w > MAX_SIDE || h > MAX_SIDE || w * h > MAX_PIXELS) throw new Error(`${w}×${h} is too big for a browser canvas`);
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(w)); cv.height = Math.max(1, Math.round(h));
  return cv;
}

/** drawImage with stepwise halving, so big reductions don't alias (a 4000px photo to 32px). */
export function drawScaled(c, src, r) {
  let s = src, { sx, sy, sw, sh } = r;
  while (sw / 2 >= r.dw && sh / 2 >= r.dh && sw > 2 && sh > 2) {
    const t = newCanvas(Math.round(sw / 2), Math.round(sh / 2));
    const tc = t.getContext('2d');
    tc.imageSmoothingQuality = 'high';
    tc.drawImage(s, sx, sy, sw, sh, 0, 0, t.width, t.height);
    s = t; sx = 0; sy = 0; sw = t.width; sh = t.height;
  }
  c.imageSmoothingQuality = 'high';
  c.drawImage(s, sx, sy, sw, sh, r.dx, r.dy, r.dw, r.dh);
}

export async function canvasBlob(cv, format, quality) {
  const blob = await new Promise(res => cv.toBlob(res, MIME[format], quality));
  if (!blob || (format !== 'png' && blob.type !== MIME[format])) throw new Error(`This browser can't encode ${format.toUpperCase()}`);
  return blob;
}

/** Make SVG source renderable as an <img> at w x h: adds missing namespaces, a viewBox so the
 *  drawing scales instead of being clipped, and explicit pixel width/height. */
function withNamespaces(text) {
  const t = String(text).replace(/^﻿/, '');
  const open = t.match(/<svg\b[^>]*>/i);
  if (!open) throw new Error('No <svg> element found');
  let tag = open[0];
  if (!/\sxmlns\s*=/.test(tag)) tag = tag.replace(/^<svg\b/i, `<svg xmlns="${SVG_NS}"`);
  if (/\bxlink:/.test(t) && !/\sxmlns:xlink\s*=/.test(tag)) tag = tag.replace(/^<svg\b/i, '<svg xmlns:xlink="http://www.w3.org/1999/xlink"');
  return t.replace(open[0], tag);
}

function sizedSvg(text, w, h) {
  const t = withNamespaces(text);
  const doc = new DOMParser().parseFromString(t, 'image/svg+xml');
  const root = doc.documentElement;
  if (doc.querySelector('parsererror') || root.localName !== 'svg') throw new Error("That SVG isn't valid XML");
  const s = svgSize(t);
  if (!root.hasAttribute('viewBox')) root.setAttribute('viewBox', `0 0 ${s.w} ${s.h}`);
  root.setAttribute('width', w); root.setAttribute('height', h);
  root.setAttribute('preserveAspectRatio', root.getAttribute('preserveAspectRatio') || 'xMidYMid meet');
  return new XMLSerializer().serializeToString(doc);
}

async function svgImage(text, w, h) {
  const url = URL.createObjectURL(new Blob([sizedSvg(text, w, h)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.width = w; img.height = h;
    img.src = url;
    await img.decode();
    return img;
  } catch { throw new Error("The browser couldn't render this SVG"); }
  finally { URL.revokeObjectURL(url); }
}

/** SVG warnings: things a sandboxed <img> render won't load. */
function svgWarnings(text) {
  const w = [];
  if (/(?:xlink:)?href\s*=\s*["'](?:https?:)?\/\//i.test(text) || /url\(\s*["']?(?:https?:)?\/\//i.test(text)) w.push('external images or fonts are not loaded');
  if (/@import|@font-face/i.test(text) || /font-family/i.test(text)) w.push('text uses fonts installed on this computer');
  if (/<foreignObject/i.test(text)) w.push('foreignObject (HTML inside SVG) may not render');
  return w;
}

/** Load any image file into something drawable plus its natural size. SVGs are kept as source
 *  so they can be rendered sharp at any size. */
export async function loadImage(file) {
  if (isSvgFile(file)) {
    const text = await file.text();
    const s = svgSize(text);
    return { svg: text, w: s.w, h: s.h, from: s.from };
  }
  const img = await decode(file);
  return { img, w: img.width || img.naturalWidth, h: img.height || img.naturalHeight };
}

/** Drawable for a loaded image at (about) w x h; SVG is rasterized at that size. */
export async function drawable(src, w, h) {
  if (src.svg) return svgImage(src.svg, Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
  return src.img;
}

export const sameFormat = f => (f.type === 'image/jpeg' ? 'jpeg' : f.type === 'image/webp' ? 'webp' : 'png');

/** Generic batch list: drop files, process each, save one or all. process(file) ->
 *  {blob, w, h, name, detail?}. info(file) -> Promise<string> shown before processing. */
function batch({ accept, label, process, info, runLabel = 'Convert', zipName = 'images.zip' }) {
  let files = [];
  const results = new Map(), infos = new Map();
  const list = h('div', { class: 'stack' });
  const summary = h('div');
  const add = fs => {
    files = files.concat(fs); results.clear(); renderList();
    if (info) for (const f of fs) info(f).then(t => { infos.set(f, t); renderList(); }, e => { infos.set(f, e.message); renderList(); });
  };
  const drop = fileDrop({ accept, multiple: true, label, onFiles: add });
  const renderList = () => {
    clear(list, files.map((f, i) => {
      const r = results.get(f);
      const thumb = h('img', { alt: '', class: 'checker' });
      const url = URL.createObjectURL(r && !r.error ? r.blob : f);
      thumb.src = url; thumb.onload = thumb.onerror = () => URL.revokeObjectURL(url);
      return h('div', { class: 'img-row' }, thumb,
        h('div', { style: { minWidth: 0 } }, h('div', { class: 'name' }, f.name),
          h('div', { class: 'hint' }, fmtBytes(f.size), infos.get(f) ? ` · ${infos.get(f)}` : '',
            r?.error ? h('span', { style: { color: 'var(--bad)' } }, ` · ${r.error}`)
              : r ? ` → ${r.name} · ${r.w}×${r.h} · ${fmtBytes(r.blob.size)}${r.detail ? ` · ${r.detail}` : ''}` : '')),
        h('div', { class: 'btn-row' },
          r && !r.error ? button('Save', () => download(r.blob, r.name), 'small') : null,
          button('✕', () => { files.splice(i, 1); results.delete(f); renderList(); }, 'small', { title: 'Remove' })));
    }));
    clear(summary);
    const done = [...results.values()].filter(r => !r.error);
    if (done.length) summary.append(note(`${done.length} of ${files.length} done · ${fmtBytes(done.reduce((a, r) => a + r.blob.size, 0))}`, done.length === files.length ? 'ok' : 'warn'));
  };
  const run = async () => {
    if (!files.length) throw new Error('Add some images first');
    results.clear();
    for (const f of files) {
      try { results.set(f, await process(f)); } catch (e) { results.set(f, { error: e.message }); }
      renderList();
    }
  };
  const goBtn = button(runLabel, () => busy(goBtn, run), 'primary');
  const zipBtn = button('Download all (.zip)', () => busy(zipBtn, async () => {
    const done = files.map(f => results.get(f)).filter(r => r && !r.error);
    if (!done.length) throw new Error(`${runLabel} first`);
    if (done.length === 1) return download(done[0].blob, done[0].name);
    const names = new Set(), entries = [];
    for (const r of done) {
      let n = r.name, i = 2;
      while (names.has(n)) n = r.name.replace(/(\.\w+)$/, `-${i++}$1`);
      names.add(n);
      entries.push({ name: n, data: new Uint8Array(await r.blob.arrayBuffer()) });
    }
    download(await zip(entries), zipName);
  }));
  const ui = stack(drop, list, summary, h('div', { class: 'btn-row' }, goBtn, zipBtn, button('Clear', () => { files = []; results.clear(); renderList(); })));
  return { ui, add, rerunIfDone: () => { if (results.size) busy(goBtn, run); } };
}

function qualityControl(initial = 82) {
  const range = h('input', { type: 'range', min: 10, max: 100, value: initial });
  const lbl = h('span', { class: 'hint' }, String(initial));
  range.oninput = () => { lbl.textContent = range.value; };
  return { range, el: h('div', { class: 'btn-row' }, h('div', { style: { flex: 1, minWidth: '140px' } }, range), lbl) };
}

// ------------------------------------------------------------------ resize
export function resize(el) {
  const unit = select([['px', 'Pixels'], ['pct', 'Percent']], 'px');
  const W = input({ type: 'number', min: 1, placeholder: 'auto', style: { width: '110px' } });
  const H = input({ type: 'number', min: 1, placeholder: 'auto', style: { width: '110px' } });
  const pct = input({ type: 'number', min: 1, max: 1000, value: 50, style: { width: '110px' } });
  const fit = select([['contain', 'Fit inside (keep ratio)'], ['cover', 'Fill and crop'], ['pad', 'Fit and pad'], ['stretch', 'Stretch']], 'contain');
  const noUp = checkbox("Don't enlarge smaller images", false);
  const format = select([['same', 'Same as original'], ['png', 'PNG'], ['jpeg', 'JPEG'], ['webp', 'WebP']], 'same');
  const q = qualityControl(90);
  const bg = h('input', { type: 'color', value: '#ffffff' });
  const transparent = checkbox('Transparent padding (PNG/WebP)', true);
  const pxFields = h('div', { class: 'row' }, field('Width', W), field('Height', H), field('When both are set', fit));
  const pctFields = h('div', { class: 'row' }, field('Scale (%)', pct));
  const padFields = h('div', { class: 'row' }, field('Padding colour', bg), transparent);
  const sync = () => {
    pxFields.hidden = unit.value !== 'px'; pctFields.hidden = unit.value !== 'pct';
    padFields.hidden = !(unit.value === 'px' && fit.value === 'pad' && +W.value && +H.value);
  };
  [unit, fit, W, H].forEach(c => c.addEventListener('input', sync));
  unit.addEventListener('change', sync); fit.addEventListener('change', sync);

  const process = async file => {
    const src = await loadImage(file);
    const fmt = format.value === 'same' ? sameFormat(file) : format.value;
    let outW, outH, r, canvasW, canvasH;
    if (unit.value === 'pct') {
      const p = +pct.value;
      if (!(p > 0)) throw new Error('Enter a percentage');
      outW = Math.max(1, Math.round(src.w * p / 100)); outH = Math.max(1, Math.round(src.h * p / 100));
      r = fitRect(src.w, src.h, outW, outH, 'stretch'); canvasW = outW; canvasH = outH;
    } else {
      const w = +W.value || 0, hh = +H.value || 0;
      if (!w && !hh) throw new Error('Enter a width, a height or both');
      if (w && hh && fit.value !== 'stretch') {
        if (fit.value === 'contain') {
          const s = Math.min(w / src.w, hh / src.h);
          canvasW = Math.max(1, Math.round(src.w * s)); canvasH = Math.max(1, Math.round(src.h * s));
          r = fitRect(src.w, src.h, canvasW, canvasH, 'stretch');
        } else {
          canvasW = w; canvasH = hh;
          r = fitRect(src.w, src.h, w, hh, fit.value === 'cover' ? 'cover' : 'contain');
        }
      } else {
        ({ w: canvasW, h: canvasH } = targetSize(src.w, src.h, w, hh));
        r = fitRect(src.w, src.h, canvasW, canvasH, 'stretch');
      }
    }
    if (noUp.input.checked && (r.dw > r.sw + 0.5 || r.dh > r.sh + 0.5)) {
      return { blob: file, w: Math.round(src.w), h: Math.round(src.h), name: file.name, detail: 'already smaller, kept as is' };
    }
    const cv = newCanvas(canvasW, canvasH);
    const c = cv.getContext('2d');
    const padded = unit.value === 'px' && fit.value === 'pad';
    if (fmt === 'jpeg' || (padded && !transparent.input.checked)) { c.fillStyle = padded ? bg.value : '#ffffff'; c.fillRect(0, 0, cv.width, cv.height); }
    // SVGs are rendered at the drawn size, so they stay sharp.
    const d = await drawable(src, src.svg ? r.dw * src.w / r.sw : src.w, src.svg ? r.dh * src.h / r.sh : src.h);
    const k = src.svg ? (d.width / src.w) : 1;
    drawScaled(c, d, { ...r, sx: r.sx * k, sy: r.sy * k, sw: r.sw * k, sh: r.sh * k });
    if (d.close) d.close();
    const blob = await canvasBlob(cv, fmt, +q.range.value / 100);
    return { blob, w: cv.width, h: cv.height, name: `${baseName(file.name)}-${cv.width}x${cv.height}.${EXT[fmt]}` };
  };
  const b = batch({
    accept: 'image/*,.svg', label: 'Drop images (PNG, JPEG, WebP, GIF, AVIF, SVG…)', runLabel: 'Resize', zipName: 'resized.zip', process,
    info: async f => { const s = await loadImage(f); if (s.img?.close) s.img.close(); return `${Math.round(s.w)}×${Math.round(s.h)}`; },
  });
  sync();
  el.append(stack(
    card('Size', stack(row(field('Resize by', unit)), pxFields, pctFields, padFields,
      row(field('Format', format), field('Quality (JPEG/WebP)', q.el)), noUp,
      h('div', { class: 'hint' }, 'One side blank keeps the aspect ratio. Fit inside scales to fit the box; Fill and crop fills it exactly and trims the edges; Fit and pad fills it exactly with bands. Re-encoding drops EXIF metadata.'))),
    b.ui));
}

// ------------------------------------------------------------------ SVG -> PNG
export function svgToPng(el, ctx) {
  const scale = select([['1', '1×'], ['2', '2×'], ['3', '3×'], ['4', '4×'], ['8', '8×']], '2');
  const W = input({ type: 'number', min: 1, placeholder: 'auto', style: { width: '110px' } });
  const H = input({ type: 'number', min: 1, placeholder: 'auto', style: { width: '110px' } });
  const format = select([['png', 'PNG'], ['webp', 'WebP'], ['jpeg', 'JPEG']], 'png');
  const transparent = checkbox('Transparent background', true);
  const bg = h('input', { type: 'color', value: '#ffffff' });
  const code = textarea({ rows: 6, placeholder: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">…</svg>' });
  let pasted = 0;
  const process = async file => {
    const text = await file.text();
    const s = svgSize(text);
    const w = +W.value || 0, hh = +H.value || 0;
    const t = w || hh ? targetSize(s.w, s.h, w, hh) : { w: Math.round(s.w * +scale.value), h: Math.round(s.h * +scale.value) };
    const cv = newCanvas(t.w, t.h);
    const c = cv.getContext('2d');
    const fmt = format.value;
    if (!transparent.input.checked || fmt === 'jpeg') { c.fillStyle = transparent.input.checked ? '#ffffff' : bg.value; c.fillRect(0, 0, t.w, t.h); }
    const img = await svgImage(text, t.w, t.h);
    c.drawImage(img, 0, 0, t.w, t.h);
    const warn = svgWarnings(text);
    return { blob: await canvasBlob(cv, fmt, 0.92), w: t.w, h: t.h, name: `${baseName(file.name)}.${EXT[fmt]}`, detail: warn.length ? `note: ${warn.join('; ')}` : '' };
  };
  const b = batch({
    accept: '.svg,image/svg+xml', label: 'Drop SVG files', runLabel: 'Convert', zipName: 'svg-png.zip', process,
    info: async f => { const s = svgSize(await f.text()); return `${+s.w.toFixed(2)}×${+s.h.toFixed(2)}${s.from === 'default' ? ' (no size set, using 300×150)' : s.from === 'viewBox' ? ' (from viewBox)' : ''}`; },
  });
  const addCode = () => {
    const text = code.value.trim();
    if (!text) return toast('Paste some SVG code first', 'error');
    try { svgSize(text); } catch (e) { return toast(e.message, 'error'); }
    pasted++;
    b.add([new File([text], `pasted${pasted > 1 ? `-${pasted}` : ''}.svg`, { type: 'image/svg+xml' })]);
    code.value = '';
  };
  if (ctx?.q && /<svg[\s>]/i.test(ctx.q)) { code.value = ctx.q; setTimeout(addCode); }
  el.append(stack(
    card('Output', stack(row(field('Scale', scale), field('Width (px)', W), field('Height (px)', H), field('Format', format)),
      row(transparent, field('Background', bg)),
      h('div', { class: 'hint' }, 'Width or height overrides the scale; one side blank keeps the ratio. Scale multiplies the SVG\'s own size (its width/height, else its viewBox). Text renders with fonts on this computer, and external images are not fetched.'))),
    card('Paste SVG code', stack(code, h('div', { class: 'btn-row' }, button('Add to list', addCode)))),
    b.ui));
}

// ------------------------------------------------------------------ favicon
const FAV_PNGS = [
  { name: 'favicon-16x16.png', size: 16 }, { name: 'favicon-32x32.png', size: 32 },
  { name: 'favicon-48x48.png', size: 48 },
  { name: 'apple-touch-icon.png', size: 180, opaque: true },
  { name: 'android-chrome-192x192.png', size: 192 }, { name: 'android-chrome-512x512.png', size: 512 },
];
const ICO_SIZES = [16, 32, 48];

export function favicon(el) {
  let src = null, file = null, outputs = null, gen = 0;
  const fit = select([['contain', 'Fit (whole image)'], ['cover', 'Fill (crop to square)']], 'contain');
  const pad = h('input', { type: 'range', min: 0, max: 30, value: 0 });
  const padLbl = h('span', { class: 'hint' }, '0%');
  const shape = select([['square', 'Square'], ['rounded', 'Rounded'], ['circle', 'Circle']], 'square');
  const bgOn = checkbox('Background colour', false);
  const bg = h('input', { type: 'color', value: '#ffffff' });
  const appName = input({ placeholder: 'My site', value: '' });
  const theme = h('input', { type: 'color', value: '#ffffff' });
  const withSvg = checkbox('Include favicon.svg (your SVG; padding and background are not applied)', true);
  const svgRow = h('div', { hidden: true }, withSvg);
  const preview = h('div', { class: 'stack' });
  const snippet = output({ label: 'Paste into <head>', wrap: false });
  const files = h('div', { class: 'stack' });
  const result = h('div', { class: 'stack', hidden: true });

  const drop = fileDrop({ accept: 'image/*,.svg', label: 'Drop a logo or image (SVG or a square PNG of 512px+ works best)', onFiles: async ([f]) => {
    try {
      const s = await loadImage(f);
      // Rasterize SVGs once at high resolution; every icon is drawn down from it.
      if (s.svg) {
        const k = 1024 / Math.max(s.w, s.h);
        s.img = await svgImage(s.svg, Math.round(s.w * k), Math.round(s.h * k));
        s.w = s.img.width; s.h = s.img.height;
      }
      src = s; file = f;
      if (!appName.value) appName.value = baseName(f.name);
      svgRow.hidden = !s.svg;
      render();
    } catch (e) { toast(e.message, 'error'); }
  } });

  const icon = (size, opaque) => {
    const cv = newCanvas(size, size);
    const c = cv.getContext('2d');
    const shp = opaque ? 'square' : shape.value;
    if (shp !== 'square') {
      c.beginPath();
      if (shp === 'circle') c.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
      else if (c.roundRect) c.roundRect(0, 0, size, size, size * 0.22);
      else c.rect(0, 0, size, size);
      c.clip();
    }
    const fill = bgOn.input.checked ? bg.value : opaque ? '#ffffff' : null;
    if (fill) { c.fillStyle = fill; c.fillRect(0, 0, size, size); }
    drawScaled(c, src.img, fitRect(src.w, src.h, size, size, fit.value, +pad.value / 100));
    return cv;
  };

  const render = debounce(async () => {
    if (!src) return;
    const my = ++gen;
    padLbl.textContent = `${pad.value}%`;
    const out = [];
    const canv = {};
    for (const p of FAV_PNGS) {
      const cv = icon(p.size, p.opaque);
      canv[p.name] = cv;
      out.push({ name: p.name, blob: await canvasBlob(cv, 'png') });
    }
    const icoParts = [];
    for (const s of ICO_SIZES) icoParts.push({ size: s, png: new Uint8Array(await (out.find(o => o.name === `favicon-${s}x${s}.png`).blob).arrayBuffer()) });
    out.unshift({ name: 'favicon.ico', blob: new Blob([buildIco(icoParts)], { type: 'image/x-icon' }) });
    const svg = src.svg && withSvg.input.checked;
    if (svg) out.push({ name: 'favicon.svg', blob: new Blob([withNamespaces(src.svg)], { type: 'image/svg+xml' }) });
    const name = appName.value.trim() || 'My site';
    const manifest = JSON.stringify({
      name, short_name: name.length > 12 ? name.slice(0, 12) : name,
      icons: [192, 512].map(s => ({ src: `/android-chrome-${s}x${s}.png`, sizes: `${s}x${s}`, type: 'image/png' })),
      theme_color: theme.value, background_color: bgOn.input.checked ? bg.value : '#ffffff', display: 'standalone',
    }, null, 2);
    out.push({ name: 'site.webmanifest', blob: new Blob([manifest + '\n'], { type: 'application/manifest+json' }) });
    if (my !== gen) return;
    outputs = out;

    snippet.set([
      '<link rel="icon" href="/favicon.ico" sizes="32x32">',
      svg ? '<link rel="icon" href="/favicon.svg" type="image/svg+xml">' : null,
      '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">',
      '<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">',
      '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">',
      '<link rel="manifest" href="/site.webmanifest">',
      `<meta name="theme-color" content="${theme.value}">`,
    ].filter(Boolean).join('\n'));

    const show = (cv, px) => { const im = h('img', { alt: '', width: px, height: px, src: cv.toDataURL() }); return im; };
    const tab = mode => h('div', { class: `fav-tab ${mode}` }, show(canv['favicon-32x32.png'], 16), h('span', null, name));
    const tiles = mode => h('div', { class: 'fav-grid' }, [
      ['favicon-16x16.png', 16, '16'], ['favicon-32x32.png', 32, '32'], ['favicon-48x48.png', 48, '48'],
      ['apple-touch-icon.png', 90, '180 Apple'], ['android-chrome-192x192.png', 96, '192'], ['android-chrome-512x512.png', 128, '512'],
    ].map(([n, px, l]) => h('div', { class: `fav-tile ${mode}` }, show(canv[n], px), h('span', { class: 'hint' }, l))));
    clear(preview, h('div', { class: 'row', style: { gap: '0' } }, tab('light'), tab('dark')), tiles('light'), tiles('dark'),
      src.w !== src.h && fit.value === 'contain' && !bgOn.input.checked ? note('The image is not square, so the icons have transparent bands. Fill crops it square, or add a background colour.', 'info') : null,
      Math.max(src.w, src.h) < 256 && !src.svg ? note(`The source is only ${src.w}×${src.h}, so the 192 and 512 icons are upscaled and will look soft.`, 'warn') : null);
    clear(files, table(['File', 'Size', ''], out.map(o => [o.name, fmtBytes(o.blob.size), button('Save', () => download(o.blob, o.name), 'small')])));
    result.hidden = false;
  }, 120);

  pad.oninput = render;
  [fit, shape, bgOn, bg, theme, withSvg].forEach(c => c.addEventListener('input', render));
  [fit, shape].forEach(c => c.addEventListener('change', render));
  bgOn.addEventListener('change', render); withSvg.addEventListener('change', render);
  appName.addEventListener('input', render);

  const zipBtn = button('Download all (.zip)', () => busy(zipBtn, async () => {
    if (!outputs) throw new Error('Add an image first');
    const entries = [];
    for (const o of outputs) entries.push({ name: o.name, data: new Uint8Array(await o.blob.arrayBuffer()) });
    entries.push({ name: 'head.html', data: snippet.pre.textContent + '\n' });
    download(await zip(entries), 'favicon.zip');
  }), 'primary');

  el.append(stack(
    drop,
    card('Options', stack(
      row(field('Fit', fit), field('Shape', shape), field('Padding', h('div', { class: 'btn-row' }, h('div', { style: { flex: 1, minWidth: '140px' } }, pad), padLbl))),
      row(bgOn, field('Colour', bg)),
      row(field('Site name (manifest)', appName), field('Theme colour', theme)), svgRow,
      h('div', { class: 'hint' }, 'favicon.ico holds 16, 32 and 48 px. The Apple touch icon is always square and opaque (iOS rounds the corners itself and turns transparency black), so it uses the background colour, or white.'))),
    result));
  result.append(card('Preview', preview), card('Files', stack(files, h('div', { class: 'btn-row' }, zipBtn))), snippet);
}

// ------------------------------------------------------------------ EXIF
const fmtExposure = v => (typeof v === 'number' ? (v >= 1 ? `${v}s` : `1/${Math.round(1 / v)}s`) : v);

function fmtVal(v) {
  if (v == null) return '';
  if (v instanceof Date) return isNaN(v) ? '' : v.toLocaleString();
  if (v instanceof Uint8Array || ArrayBuffer.isView(v)) return `(${v.length} bytes)`;
  if (Array.isArray(v)) return v.length > 16 ? `[${v.length} values]` : v.map(fmtVal).join(', ');
  if (typeof v === 'object') return JSON.stringify(v).slice(0, 200);
  return String(v);
}

export function exif(el) {
  const res = h('div', { class: 'stack' });
  const drop = fileDrop({ accept: 'image/*,.heic,.heif', label: 'Drop a photo (JPEG, HEIC, PNG, WebP, TIFF)', onFiles: ([f]) => show(f) });
  const show = async file => {
    clear(res, h('div', { class: 'spinner-line' }, h('span', { class: 'spin' }), 'Reading metadata…'));
    const exifr = await lib.exifr();
    let tags = null;
    try {
      tags = await exifr.parse(file, { tiff: true, exif: true, gps: true, ifd1: false, interop: false, xmp: true, iptc: true, icc: false, mergeOutput: true, translateValues: true, reviveValues: true });
    } catch (e) { tags = null; }
    let gps = null;
    try { gps = await exifr.gps(file); } catch { gps = null; }
    clear(res);
    const url = URL.createObjectURL(file);
    const preview = h('img', { class: 'exif-preview', alt: file.name, src: url });
    if (!tags || !Object.keys(tags).length) {
      res.append(card(file.name, stack(preview, note('No EXIF, XMP or IPTC metadata found in this file.', 'ok'))));
      return;
    }
    const camera = [tags.Make, tags.Model].filter(Boolean).join(' ');
    const sensitive = [];
    if (gps && isFinite(gps.latitude)) sensitive.push('GPS location');
    if (tags.SerialNumber || tags.BodySerialNumber || tags.LensSerialNumber) sensitive.push('camera serial number');
    if (tags.OwnerName || tags.Artist || tags.CameraOwnerName) sensitive.push('owner name');
    const gpsRow = gps && isFinite(gps.latitude)
      ? h('span', null, `${gps.latitude.toFixed(6)}, ${gps.longitude.toFixed(6)} `,
        h('a', { href: `https://www.openstreetmap.org/?mlat=${gps.latitude}&mlon=${gps.longitude}#map=16/${gps.latitude}/${gps.longitude}`, target: '_blank', rel: 'noopener noreferrer' }, 'Open map ↗'))
      : null;
    const saveBtn = button('Save a clean copy', () => busy(saveBtn, async () => {
      const fmt = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpeg';
      const r = await encodeImage(file, { format: fmt, quality: 0.92 });
      download(r.blob, `${baseName(file.name)}-clean.${EXT[fmt]}`);
    }), 'primary');
    res.append(
      card(file.name, stack(
        row(h('div', { style: { flex: '0 1 320px' } }, preview), h('div', { style: { flex: '1 1 300px' } }, kv([
          ['Camera', camera], ['Lens', tags.LensModel || tags.Lens], ['Taken', tags.DateTimeOriginal ? fmtDate(tags.DateTimeOriginal.getTime?.() ?? tags.DateTimeOriginal) : ''],
          ['Exposure', fmtExposure(tags.ExposureTime)], ['Aperture', tags.FNumber ? `f/${tags.FNumber}` : ''], ['ISO', tags.ISO],
          ['Focal length', tags.FocalLength ? `${tags.FocalLength} mm${tags.FocalLengthIn35mmFormat ? ` (${tags.FocalLengthIn35mmFormat} mm equiv.)` : ''}` : ''],
          ['Dimensions', tags.ExifImageWidth ? `${tags.ExifImageWidth}×${tags.ExifImageHeight}` : tags.ImageWidth ? `${tags.ImageWidth}×${tags.ImageHeight}` : ''],
          ['Software', tags.Software], ['GPS', gpsRow], ['Altitude', tags.GPSAltitude != null ? `${Math.round(tags.GPSAltitude)} m` : ''],
          ['File', `${fmtBytes(file.size)} · ${file.type || 'unknown type'}`],
        ]))),
        sensitive.length ? note(`This photo reveals: ${sensitive.join(', ')}. Save a clean copy before sharing it.`, 'warn') : note('No location or serial numbers in this photo.', 'ok'),
        h('div', { class: 'btn-row' }, saveBtn, h('span', { class: 'hint' }, 'Re-encodes the pixels in your browser, which drops all metadata.')))),
      card(`All tags (${Object.keys(tags).length})`, table(['Tag', 'Value'], Object.entries(tags).map(([k, v]) => [k, fmtVal(v)]))));
  };
  el.append(stack(drop, res));
}
