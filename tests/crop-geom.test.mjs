// node tests/crop-geom.test.mjs
import assert from 'node:assert/strict';
import { fitAspect, applyAspect, moveRect, resizeTo, rectFromDrag, hitTest, roundRect, parseRatio } from '../web/tools/lib/crop-geom.js';

const near = (a, b, msg) => { for (const k of Object.keys(b)) assert.ok(Math.abs(a[k] - b[k]) < 1e-6, `${msg}: ${k} ${a[k]} != ${b[k]}`); };
const inside = (r, W, H, msg) => assert.ok(r.x >= -1e-9 && r.y >= -1e-9 && r.x + r.w <= W + 1e-9 && r.y + r.h <= H + 1e-9, `${msg} outside: ${JSON.stringify(r)}`);

near(fitAspect(400, 200, null), { x: 0, y: 0, w: 400, h: 200 }, 'fit free');
near(fitAspect(400, 200, 1), { x: 100, y: 0, w: 200, h: 200 }, 'fit 1:1');
near(fitAspect(400, 200, 4), { x: 0, y: 50, w: 400, h: 100 }, 'fit 4:1');

const sq = applyAspect({ x: 0, y: 0, w: 400, h: 200 }, 400, 200, 1);
near({ r: sq.w / sq.h }, { r: 1 }, 'applyAspect ratio'); inside(sq, 400, 200, 'applyAspect');

near(moveRect({ x: 10, y: 10, w: 50, h: 50 }, 500, -500, 100, 100), { x: 50, y: 0 }, 'move clamps');

// free resize
near(resizeTo({ x: 10, y: 10, w: 50, h: 50 }, 'se', 80, 90, 100, 100), { x: 10, y: 10, w: 70, h: 80 }, 'se free');
near(resizeTo({ x: 10, y: 10, w: 50, h: 50 }, 'nw', -20, 0, 100, 100), { x: 0, y: 0, w: 60, h: 60 }, 'nw clamps to 0');
near(resizeTo({ x: 10, y: 10, w: 50, h: 50 }, 'e', 12, 0, 100, 100, null, 8), { x: 10, w: 8 }, 'min width');
near(resizeTo({ x: 10, y: 10, w: 50, h: 50 }, 'n', 0, 30, 100, 100), { y: 30, h: 30, w: 50 }, 'n free');

// ratio resize stays in bounds and on ratio
for (const [h, px, py] of [['se', 400, 400], ['nw', -50, -50], ['ne', 999, -9], ['sw', -9, 999], ['e', 999, 0], ['w', -99, 0], ['n', 0, -99], ['s', 0, 999], ['se', 30, 30]]) {
  const r = resizeTo({ x: 40, y: 30, w: 32, h: 18 }, h, px, py, 200, 100, 16 / 9);
  inside(r, 200, 100, `ratio ${h}`);
  assert.ok(Math.abs(r.w / r.h - 16 / 9) < 1e-6, `ratio kept on ${h}`);
}
// corner anchors the opposite corner
const c = resizeTo({ x: 10, y: 10, w: 20, h: 20 }, 'se', 50, 40, 100, 100, 1);
near(c, { x: 10, y: 10, w: 40, h: 40 }, 'se 1:1 takes the larger side');

near(rectFromDrag(50, 50, 10, 20, 100, 100), { x: 10, y: 20, w: 40, h: 30 }, 'drag up-left');
const d = rectFromDrag(50, 50, 90, 60, 100, 100, 1);
near(d, { x: 50, y: 50, w: 40, h: 40 }, 'drag 1:1');

const R = { x: 10, y: 10, w: 50, h: 50 };
assert.equal(hitTest(R, 10, 10, 3), 'nw');
assert.equal(hitTest(R, 60, 35, 3), 'e');
assert.equal(hitTest(R, 35, 59, 3), 's');
assert.equal(hitTest(R, 35, 35, 3), 'move');
assert.equal(hitTest(R, 90, 90, 3), null);

assert.deepEqual(roundRect({ x: 99.6, y: -2, w: 10, h: 0.2 }, 100, 100), { x: 99, y: 0, w: 1, h: 1 });
assert.equal(parseRatio('16:9'), 16 / 9);
assert.equal(parseRatio('4x5'), 0.8);
assert.equal(parseRatio('1.5'), 1.5);
assert.equal(parseRatio('0:1'), null);
assert.equal(parseRatio('wide'), null);
console.log('crop-geom: all tests passed');
