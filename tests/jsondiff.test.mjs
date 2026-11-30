// node tests/jsondiff.test.mjs
import assert from 'node:assert/strict';
import { jsonDiff, parseJson, keyPath } from '../web/tools/lib/jsondiff.js';

const a = { name: 'web', ports: ['80:80', '443:443'], env: { A: 1, B: 2 }, 'odd key': true, tags: [1, 2, 3], n: null };
const b = { env: { B: 3, A: 1, C: 4 }, name: 'web', ports: ['80:80'], 'odd key': 'true', tags: [3, 2, 1], n: null, extra: [] };
assert.deepEqual(jsonDiff(a, b), [
  { op: 'removed', path: '$.ports[1]', from: '443:443' },
  { op: 'changed', path: '$.env.B', from: 2, to: 3 },
  { op: 'added', path: '$.env.C', to: 4 },
  { op: 'changed', path: '$["odd key"]', from: true, to: 'true' },
  { op: 'changed', path: '$.tags[0]', from: 1, to: 3 },
  { op: 'changed', path: '$.tags[2]', from: 3, to: 1 },
  { op: 'added', path: '$.extra', to: [] },
]);
// unordered primitive arrays
assert.deepEqual(jsonDiff({ t: [1, 2, 2, 'x'] }, { t: [2, 'x', 1, 5] }, { unordered: true }), [
  { op: 'removed', path: '$.t[*]', from: 2 },
  { op: 'added', path: '$.t[*]', to: 5 },
]);
assert.deepEqual(jsonDiff([1, '1'], ['1', 1], { unordered: true }), []);
assert.deepEqual(jsonDiff([{ a: 1 }], [{ a: 2 }], { unordered: true }), [{ op: 'changed', path: '$[0].a', from: 1, to: 2 }]);
// type changes and identical docs
assert.deepEqual(jsonDiff({ x: [1] }, { x: { 0: 1 } }), [{ op: 'changed', path: '$.x', from: [1], to: { 0: 1 } }]);
assert.deepEqual(jsonDiff(a, structuredClone(a)), []);
assert.deepEqual(jsonDiff(1, 1), []);
assert.equal(keyPath('$', 'a-b'), '$["a-b"]');
assert.throws(() => parseJson('{\n  "a": 1,\n}', 'Left'), /Left: .*line 3, column 1/);
console.log('jsondiff: all tests passed');
