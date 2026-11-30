// Pure image helpers (no DOM): SVG sizing, fit geometry, PNG header, ICO packing.
// Tested by tests/imgutil.test.mjs.

const UNIT_PX = { px: 1, pt: 96 / 72, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6 };

/** "12.5mm" -> px. Percentages, em/ex and garbage -> null (no intrinsic size). */
export function cssLength(v) {
  const m = String(v ?? '').trim().match(/^([+]?\d*\.?\d+(?:e[+-]?\d+)?)\s*(px|pt|pc|in|cm|mm|q)?$/i);
  if (!m) return null;
  const n = parseFloat(m[1]) * UNIT_PX[(m[2] || 'px').toLowerCase()];
  return n > 0 && isFinite(n) ? n : null;
}

/** Read the root <svg> element's attributes from source text (no DOM needed). */
export function svgRootAttrs(text) {
  const m = String(text).match(/<svg\b([^>]*)>/i);
  if (!m) return null;
  const attrs = {};
  for (const a of m[1].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1].toLowerCase()] = a[2] ?? a[3];
  return attrs;
}

/** Intrinsic size of an SVG: {w, h, from: 'size'|'viewBox'|'default'}. Mirrors browsers:
 *  explicit width/height win, a missing one follows the viewBox ratio, no size at all = viewBox,
 *  nothing = 300x150. */
export function svgSize(text) {
  const a = svgRootAttrs(text);
  if (!a) throw new Error('No <svg> element found');
  let vb = null;
  if (a.viewbox) {
    const p = a.viewbox.trim().split(/[\s,]+/).map(Number);
    if (p.length === 4 && p.every(isFinite) && p[2] > 0 && p[3] > 0) vb = { w: p[2], h: p[3] };
  }
  const w = cssLength(a.width), h = cssLength(a.height);
  if (w && h) return { w, h, from: 'size' };
  if (vb) {
    if (w) return { w, h: w * vb.h / vb.w, from: 'size' };
    if (h) return { w: h * vb.w / vb.h, h, from: 'size' };
    return { w: vb.w, h: vb.h, from: 'viewBox' };
  }
  return { w: w || 300, h: h || 150, from: 'default' };
}

/** Output size from a source size and requested width/height (0 = auto). Keeps the ratio when
 *  one side is auto. */
export function targetSize(w0, h0, w, h) {
  if (w && h) return { w: Math.round(w), h: Math.round(h) };
  if (w) return { w: Math.round(w), h: Math.max(1, Math.round(w * h0 / w0)) };
  if (h) return { w: Math.max(1, Math.round(h * w0 / h0)), h: Math.round(h) };
  return { w: Math.round(w0), h: Math.round(h0) };
}

/** Where to draw a w0 x h0 image into a W x H canvas.
 *  mode: 'stretch' fills, distorting; 'cover' fills, cropping the centre; 'contain' fits inside,
 *  leaving bands. pad (0-0.5) shrinks the box on every side first. Returns {sx, sy, sw, sh,
 *  dx, dy, dw, dh} for ctx.drawImage. */
export function fitRect(w0, h0, W, H, mode = 'contain', pad = 0) {
  const px = W * pad, py = H * pad, bw = W - 2 * px, bh = H - 2 * py;
  if (mode === 'stretch') return { sx: 0, sy: 0, sw: w0, sh: h0, dx: px, dy: py, dw: bw, dh: bh };
  if (mode === 'cover') {
    const s = Math.max(bw / w0, bh / h0), sw = bw / s, sh = bh / s;
    return { sx: (w0 - sw) / 2, sy: (h0 - sh) / 2, sw, sh, dx: px, dy: py, dw: bw, dh: bh };
  }
  const s = Math.min(bw / w0, bh / h0), dw = w0 * s, dh = h0 * s;
  return { sx: 0, sy: 0, sw: w0, sh: h0, dx: px + (bw - dw) / 2, dy: py + (bh - dh) / 2, dw, dh };
}

/** Width/height of a PNG from its IHDR, or null. */
export function pngSize(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 24 || b[0] !== 0x89 || b[1] !== 0x50 || b[2] !== 0x4e || b[3] !== 0x47) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { w: dv.getUint32(16), h: dv.getUint32(20) };
}

/** Pack PNG images into an .ico (PNG-in-ICO, supported by every browser and Windows Vista+).
 *  images: [{size, png: Uint8Array}], size 1-256. */
export function buildIco(images) {
  if (!images.length) throw new Error('No images for the .ico');
  const head = 6 + 16 * images.length;
  const total = head + images.reduce((a, i) => a + i.png.length, 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, 0, true); dv.setUint16(2, 1, true); dv.setUint16(4, images.length, true);
  let off = head;
  images.forEach((img, i) => {
    const d = 6 + 16 * i, s = img.size;
    if (!(s >= 1 && s <= 256)) throw new Error(`ICO sizes must be 1-256 px, not ${s}`);
    out[d] = s === 256 ? 0 : s; out[d + 1] = s === 256 ? 0 : s; // 0 means 256
    out[d + 2] = 0; out[d + 3] = 0; // palette, reserved
    dv.setUint16(d + 4, 1, true); dv.setUint16(d + 6, 32, true); // planes, bpp
    dv.setUint32(d + 8, img.png.length, true); dv.setUint32(d + 12, off, true);
    out.set(img.png, off); off += img.png.length;
  });
  return out;
}

/** Parse an .ico header -> [{w, h, bytes, offset}] (for tests and sanity checks). */
export function readIco(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint16(0, true) !== 0 || dv.getUint16(2, true) !== 1) throw new Error('Not an .ico');
  return Array.from({ length: dv.getUint16(4, true) }, (_, i) => {
    const d = 6 + 16 * i;
    return { w: bytes[d] || 256, h: bytes[d + 1] || 256, bytes: dv.getUint32(d + 8, true), offset: dv.getUint32(d + 12, true) };
  });
}
