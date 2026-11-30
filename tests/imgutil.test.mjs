// node tests/imgutil.test.mjs
import assert from 'node:assert/strict';
import { cssLength, svgSize, targetSize, fitRect, pngSize, buildIco, readIco } from '../web/tools/lib/imgutil.js';

assert.equal(cssLength('24'), 24);
assert.equal(cssLength('1in'), 96);
assert.ok(Math.abs(cssLength('25.4mm') - 96) < 1e-9);
assert.equal(cssLength('100%'), null);
assert.equal(cssLength('2em'), null);

assert.deepEqual(svgSize('<svg width="48" height="24"/>'), { w: 48, h: 24, from: 'size' });
assert.deepEqual(svgSize('<svg viewBox="0 0 24 12">'), { w: 24, h: 12, from: 'viewBox' });
assert.deepEqual(svgSize('<svg viewBox="0,0,24,12" width="48">'), { w: 48, h: 24, from: 'size' });
assert.deepEqual(svgSize("<?xml version='1.0'?><svg height='6' viewBox='0 0 24 12'>"), { w: 12, h: 6, from: 'size' });
assert.deepEqual(svgSize('<svg width="100%" height="100%" viewBox="0 0 10 20">'), { w: 10, h: 20, from: 'viewBox' });
assert.deepEqual(svgSize('<svg>'), { w: 300, h: 150, from: 'default' });
assert.throws(() => svgSize('<html>'), /No <svg>/);

assert.deepEqual(targetSize(400, 200, 100, 0), { w: 100, h: 50 });
assert.deepEqual(targetSize(400, 200, 0, 100), { w: 200, h: 100 });
assert.deepEqual(targetSize(400, 200, 30, 30), { w: 30, h: 30 });

// contain: 400x200 into 100x100 -> 100x50 centred
assert.deepEqual(fitRect(400, 200, 100, 100, 'contain'), { sx: 0, sy: 0, sw: 400, sh: 200, dx: 0, dy: 25, dw: 100, dh: 50 });
// cover: crop the centre 200x200 of the source
assert.deepEqual(fitRect(400, 200, 100, 100, 'cover'), { sx: 100, sy: 0, sw: 200, sh: 200, dx: 0, dy: 0, dw: 100, dh: 100 });
assert.deepEqual(fitRect(400, 200, 100, 100, 'stretch'), { sx: 0, sy: 0, sw: 400, sh: 200, dx: 0, dy: 0, dw: 100, dh: 100 });
// 10% padding shrinks the box to 80x80
assert.deepEqual(fitRect(100, 100, 100, 100, 'contain', 0.1), { sx: 0, sy: 0, sw: 100, sh: 100, dx: 10, dy: 10, dw: 80, dh: 80 });

const fakePng = (w, h, extra = 0) => {
  const b = new Uint8Array(33 + extra);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const dv = new DataView(b.buffer); dv.setUint32(16, w); dv.setUint32(20, h);
  return b;
};
assert.deepEqual(pngSize(fakePng(32, 16)), { w: 32, h: 16 });
assert.equal(pngSize(new Uint8Array(30)), null);

const pngs = [16, 32, 256].map((s, i) => ({ size: s, png: fakePng(s, s, i * 5) }));
const ico = buildIco(pngs);
assert.equal(ico.length, 6 + 16 * 3 + 33 + 38 + 43);
const dir = readIco(ico);
assert.deepEqual(dir.map(d => [d.w, d.h, d.bytes]), [[16, 16, 33], [32, 32, 38], [256, 256, 43]]);
assert.equal(dir[0].offset, 54);
for (const [i, d] of dir.entries()) assert.deepEqual(pngSize(ico.slice(d.offset, d.offset + d.bytes)), { w: pngs[i].size, h: pngs[i].size });
assert.throws(() => buildIco([{ size: 300, png: fakePng(300, 300) }]), /1-256/);
assert.throws(() => buildIco([]), /No images/);
console.log('imgutil: all tests passed');
