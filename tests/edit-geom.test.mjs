// node tests/edit-geom.test.mjs
import assert from 'node:assert/strict';
import { normRot, viewSize, viewToPdf, pdfToView, rectPdfToView, placement, localToPdf } from '../web/tools/lib/edit-geom.js';

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} != ${b}`);
const pt = (p, x, y, msg) => { near(p.x, x, msg + ' x'); near(p.y, y, msg + ' y'); };

// pdf.js PageViewport at scale 1, copied from its constructor, as the reference.
function pdfjsTransform(view, rotation) {
  const centerX = (view[2] + view[0]) / 2, centerY = (view[3] + view[1]) / 2;
  let A, B, C, D;
  switch (normRot(rotation)) {
    case 180: A = -1; B = 0; C = 0; D = 1; break;
    case 90: A = 0; B = 1; C = 1; D = 0; break;
    case 270: A = 0; B = -1; C = -1; D = 0; break;
    default: A = 1; B = 0; C = 0; D = -1;
  }
  let ox, oy;
  if (A === 0) { ox = Math.abs(centerY - view[1]); oy = Math.abs(centerX - view[0]); }
  else { ox = Math.abs(centerX - view[0]); oy = Math.abs(centerY - view[1]); }
  return [A, B, C, D, ox - A * centerX - C * centerY, oy - B * centerX - D * centerY];
}
const apply = (t, x, y) => ({ x: t[0] * x + t[2] * y + t[4], y: t[1] * x + t[3] * y + t[5] });

const views = { letter: [0, 0, 612, 792], cropped: [36, 50, 576, 742], negative: [-100, -20, 400, 600] };
let n = 0;
assert.equal(normRot(-90), 270); assert.equal(normRot(450), 90); assert.equal(normRot(undefined), 0);

for (const [vname, view] of Object.entries(views)) {
  for (const rot of [0, 90, 180, 270]) {
    const tag = `${vname}@${rot}`;
    const t = pdfjsTransform(view, rot);
    const size = viewSize(view, rot);
    for (const [px, py] of [[view[0], view[1]], [view[2], view[3]], [view[0] + 10, view[1] + 33], [200, 300]]) {
      // matches pdf.js
      const v = pdfToView(view, rot, px, py);
      pt(v, apply(t, px, py).x, apply(t, px, py).y, `${tag} pdfToView vs pdf.js (${px},${py})`);
      // round trip
      const back = viewToPdf(view, rot, v.x, v.y);
      pt(back, px, py, `${tag} round trip`);
      n += 2;
    }
    // the view's corners are [0,0] and [w,h]
    const corners = [[view[0], view[1]], [view[2], view[1]], [view[0], view[3]], [view[2], view[3]]].map(([x, y]) => pdfToView(view, rot, x, y));
    near(Math.min(...corners.map(c => c.x)), 0, `${tag} minx`); near(Math.max(...corners.map(c => c.x)), size.w, `${tag} maxx`);
    near(Math.min(...corners.map(c => c.y)), 0, `${tag} miny`); near(Math.max(...corners.map(c => c.y)), size.h, `${tag} maxy`);

    // placement: drawing a box at placement() with pdf-lib's ccw rotate lands exactly on the view box
    const box = { x: 40, y: 70, w: 120, h: 30 };
    const pl = placement(view, rot, box.x, box.y, box.w, box.h);
    const r = pl.rotate * Math.PI / 180, cos = Math.cos(r), sin = Math.sin(r);
    const drawn = (lx, ly) => ({ x: pl.x + lx * cos - ly * sin, y: pl.y + lx * sin + ly * cos });
    for (const [lx, ly] of [[0, 0], [box.w, 0], [0, box.h], [box.w, box.h], [17, 9]]) {
      const d = drawn(lx, ly);
      const v = pdfToView(view, rot, d.x, d.y);
      pt(v, box.x + lx, box.y + box.h - ly, `${tag} placement local (${lx},${ly})`);
      pt(localToPdf(view, rot, box, lx, ly), d.x, d.y, `${tag} localToPdf`);
      n += 2;
    }
    // rect round trip
    const pr = [viewToPdf(view, rot, box.x, box.y), viewToPdf(view, rot, box.x + box.w, box.y + box.h)];
    const rect = { x: Math.min(pr[0].x, pr[1].x), y: Math.min(pr[0].y, pr[1].y), width: Math.abs(pr[0].x - pr[1].x), height: Math.abs(pr[0].y - pr[1].y) };
    const vr = rectPdfToView(view, rot, rect);
    near(vr.x, box.x, `${tag} rect x`); near(vr.y, box.y, `${tag} rect y`); near(vr.w, box.w, `${tag} rect w`); near(vr.h, box.h, `${tag} rect h`);
    n += 1;
  }
}
// spot checks a human can read: Letter page, view top-left corner
pt(viewToPdf(views.letter, 0, 0, 0), 0, 792, 'rot0 top-left is PDF top-left');
pt(viewToPdf(views.letter, 90, 0, 0), 0, 0, 'rot90 top-left is PDF bottom-left');
pt(viewToPdf(views.letter, 180, 0, 0), 612, 0, 'rot180 top-left is PDF bottom-right');
pt(viewToPdf(views.letter, 270, 0, 0), 612, 792, 'rot270 top-left is PDF top-right');
pt(viewToPdf(views.cropped, 0, 0, 0), 36, 742, 'cropbox offset');
console.log(`edit-geom: ${n} checks passed`);
