// Crop rectangle geometry (pure, no DOM). Rects are {x, y, w, h} in image pixels inside a
// W x H image. `ratio` is width/height or null for free. Tested by tests/crop-geom.test.mjs.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Largest rect with this ratio, centred in the image (whole image when ratio is null). */
export function fitAspect(W, H, ratio) {
  if (!ratio) return { x: 0, y: 0, w: W, h: H };
  let w = W, h = W / ratio;
  if (h > H) { h = H; w = H * ratio; }
  return { x: (W - w) / 2, y: (H - h) / 2, w, h };
}

/** Same centre, nearest rect with the new ratio that fits the image. */
export function applyAspect(r, W, H, ratio) {
  if (!ratio) return { ...r };
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  const area = r.w * r.h;
  let w = Math.sqrt(area * ratio), h = w / ratio;
  const maxW = 2 * Math.min(cx, W - cx), maxH = 2 * Math.min(cy, H - cy);
  const s = Math.min(1, maxW / w, maxH / h);
  w *= s; h *= s;
  if (w < 1 || h < 1) return fitAspect(W, H, ratio);
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

/** Move by dx, dy, kept inside the image. */
export function moveRect(r, dx, dy, W, H) {
  return { ...r, x: clamp(r.x + dx, 0, W - r.w), y: clamp(r.y + dy, 0, H - r.h) };
}

/** Drag `handle` (n s e w ne nw se sw) to image point (px, py). */
export function resizeTo(r, handle, px, py, W, H, ratio = null, min = 8) {
  const x1 = r.x, y1 = r.y, x2 = r.x + r.w, y2 = r.y + r.h;
  const hasE = handle.includes('e'), hasW = handle.includes('w');
  const hasN = handle.includes('n'), hasS = handle.includes('s');
  if (!ratio) {
    const nx1 = hasW ? clamp(px, 0, x2 - min) : x1;
    const nx2 = hasE ? clamp(px, x1 + min, W) : x2;
    const ny1 = hasN ? clamp(py, 0, y2 - min) : y1;
    const ny2 = hasS ? clamp(py, y1 + min, H) : y2;
    return { x: nx1, y: ny1, w: nx2 - nx1, h: ny2 - ny1 };
  }
  const minW = Math.max(min, min * ratio), minH = minW / ratio;
  if ((hasE || hasW) && (hasN || hasS)) {
    // Corner: the opposite corner stays put.
    const ax = hasE ? x1 : x2, ay = hasS ? y1 : y2;
    let w = Math.abs((hasE ? Math.max(px, ax) : Math.min(px, ax)) - ax);
    let h = Math.abs((hasS ? Math.max(py, ay) : Math.min(py, ay)) - ay);
    if (w / ratio > h) h = w / ratio; else w = h * ratio;
    const maxW = hasE ? W - ax : ax, maxH = hasS ? H - ay : ay;
    const s = Math.min(1, maxW / w, maxH / h);
    w = Math.max(minW, w * s); h = w / ratio;
    return { x: hasE ? ax : ax - w, y: hasS ? ay : ay - h, w, h };
  }
  if (hasE || hasW) {
    // Side: width follows the pointer, height follows the ratio around the same centre.
    const ax = hasE ? x1 : x2, cy = (y1 + y2) / 2;
    let w = Math.max(minW, hasE ? px - ax : ax - px);
    const maxW = Math.min(hasE ? W - ax : ax, 2 * Math.min(cy, H - cy) * ratio);
    w = Math.min(w, maxW);
    const h = w / ratio;
    return { x: hasE ? ax : ax - w, y: cy - h / 2, w, h };
  }
  const ay = hasS ? y1 : y2, cx = (x1 + x2) / 2;
  let h = Math.max(minH, hasS ? py - ay : ay - py);
  const maxH = Math.min(hasS ? H - ay : ay, 2 * Math.min(cx, W - cx) / ratio);
  h = Math.min(h, maxH);
  const w = h * ratio;
  return { x: cx - w / 2, y: hasS ? ay : ay - h, w, h };
}

/** A rect from two drag points, constrained to ratio and the image. */
export function rectFromDrag(ax, ay, px, py, W, H, ratio = null) {
  ax = clamp(ax, 0, W); ay = clamp(ay, 0, H);
  const handle = (py >= ay ? 's' : 'n') + (px >= ax ? 'e' : 'w');
  return resizeTo({ x: ax, y: ay, w: 0, h: 0 }, handle, px, py, W, H, ratio, 1);
}

/** Which handle (or 'move', or null) is at image point (px, py); tol in image px. */
export function hitTest(r, px, py, tol) {
  const x2 = r.x + r.w, y2 = r.y + r.h;
  const nearX1 = Math.abs(px - r.x) <= tol, nearX2 = Math.abs(px - x2) <= tol;
  const nearY1 = Math.abs(py - r.y) <= tol, nearY2 = Math.abs(py - y2) <= tol;
  const inX = px >= r.x - tol && px <= x2 + tol, inY = py >= r.y - tol && py <= y2 + tol;
  if (!inX || !inY) return null;
  const v = nearY1 ? 'n' : nearY2 ? 's' : '', hz = nearX1 ? 'w' : nearX2 ? 'e' : '';
  if (v || hz) return v + hz;
  return 'move';
}

/** Integer pixel rect for drawing/export, kept inside the image. */
export function roundRect(r, W, H) {
  const x = clamp(Math.round(r.x), 0, W - 1), y = clamp(Math.round(r.y), 0, H - 1);
  return { x, y, w: clamp(Math.round(r.w), 1, W - x), h: clamp(Math.round(r.h), 1, H - y) };
}

/** "16:9", "1.5", "4x5" -> ratio, or null. */
export function parseRatio(s) {
  const m = String(s).trim().match(/^(\d*\.?\d+)\s*(?:[:x×/]\s*(\d*\.?\d+))?$/i);
  if (!m) return null;
  const v = m[2] ? +m[1] / +m[2] : +m[1];
  return v > 0 && isFinite(v) ? v : null;
}
