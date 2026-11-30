// Pure coordinate math for the PDF editor. No imports, so node tests can load it.
//
// "View space" = the page as the user sees it in pdf.js at scale 1: points, origin at the
// top-left, y down, already rotated by the page's /Rotate. `view` is pdf.js page.view,
// [x0, y0, x1, y1] in PDF user space (the crop box clipped to the media box).
// "PDF space" = unrotated user space, origin bottom-left, y up.
// These formulas are pdf.js PageViewport's transform at scale 1 (and its inverse).

export function normRot(r) {
  return (((Math.round((r || 0) / 90) * 90) % 360) + 360) % 360;
}

export function viewSize(view, rot) {
  const w = view[2] - view[0], h = view[3] - view[1];
  return normRot(rot) % 180 ? { w: h, h: w } : { w, h };
}

export function viewToPdf(view, rot, vx, vy) {
  const [x0, y0, x1, y1] = view;
  switch (normRot(rot)) {
    case 90: return { x: x0 + vy, y: y0 + vx };
    case 180: return { x: x1 - vx, y: y0 + vy };
    case 270: return { x: x1 - vy, y: y1 - vx };
    default: return { x: x0 + vx, y: y1 - vy };
  }
}

export function pdfToView(view, rot, px, py) {
  const [x0, y0, x1, y1] = view;
  switch (normRot(rot)) {
    case 90: return { x: py - y0, y: px - x0 };
    case 180: return { x: x1 - px, y: py - y0 };
    case 270: return { x: y1 - py, y: x1 - px };
    default: return { x: px - x0, y: y1 - py };
  }
}

/** PDF-space rect {x, y, width, height} -> view rect {x, y, w, h}. */
export function rectPdfToView(view, rot, r) {
  const a = pdfToView(view, rot, r.x, r.y);
  const b = pdfToView(view, rot, r.x + r.width, r.y + r.height);
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

/** Where to draw a box that must look upright in the view, for pdf-lib's
 *  drawImage/drawRectangle/drawText: {x, y} is the box's view-bottom-left corner in PDF
 *  space and `rotate` is the counter-clockwise angle (pdf-lib `degrees()`) that undoes
 *  the page rotation. width/height stay the view width/height. */
export function placement(view, rot, vx, vy, vw, vh) {
  const o = viewToPdf(view, rot, vx, vy + vh);
  return { x: o.x, y: o.y, rotate: normRot(rot) };
}

/** A point given in box-local coords (lx right, ly UP from the box's bottom-left, as
 *  pdf-lib would interpret after placement()) -> PDF space. */
export function localToPdf(view, rot, box, lx, ly) {
  return viewToPdf(view, rot, box.x + lx, box.y + box.h - ly);
}

export function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}
