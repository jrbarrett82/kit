// node tests/cronnext.test.mjs  (run with TZ=UTC for stable output)
import assert from 'node:assert/strict';
import { nextRuns, parseCron } from '../web/tools/lib/cronnext.js';
import { md5 } from '../web/tools/lib/md5.js';

const from = new Date(2026, 0, 1, 10, 30); // Thu 1 Jan 2026 10:30 local
const fmt = d => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;

assert.deepEqual(nextRuns('*/15 * * * *', 3, from).map(fmt), ['2026-1-1 10:45', '2026-1-1 11:00', '2026-1-1 11:15']);
assert.deepEqual(nextRuns('@daily', 2, from).map(fmt), ['2026-1-2 0:00', '2026-1-3 0:00']);
assert.deepEqual(nextRuns('0 9 * * MON-FRI', 3, from).map(fmt), ['2026-1-2 9:00', '2026-1-5 9:00', '2026-1-6 9:00']);
// dom OR dow: the 15th, or any Sunday
assert.deepEqual(nextRuns('0 0 15 * SUN', 3, from).map(fmt), ['2026-1-4 0:00', '2026-1-11 0:00', '2026-1-15 0:00']);
assert.deepEqual(nextRuns('30 4 1 JAN,jul *', 2, from).map(fmt), ['2026-7-1 4:30', '2027-1-1 4:30']);
assert.deepEqual(nextRuns('0 0 29 2 *', 1, from).map(fmt), ['2028-2-29 0:00']);
assert.deepEqual(nextRuns('0 0 30 2 *', 1, from), []); // never
assert.deepEqual(nextRuns('0 12 * * 7', 1, from).map(fmt), ['2026-1-4 12:00']); // 7 = Sunday
assert.deepEqual(nextRuns('5/20 * * * *', 2, from).map(fmt), ['2026-1-1 10:45', '2026-1-1 11:05']);
assert.throws(() => parseCron('* * *'), /5 fields/);
assert.throws(() => parseCron('61 * * * *'), /outside/);
assert.throws(() => parseCron('@sometimes'), /Unknown/);

assert.equal(md5(''), 'd41d8cd98f00b204e9800998ecf8427e');
assert.equal(md5('The quick brown fox jumps over the lazy dog'), '9e107d9d372bb6826bd81d3542a419d6');
assert.equal(md5('a'.repeat(1000)), 'cabe45dcc9ae5b66ba86600cca6b8ba8');
assert.equal(md5('héllo ✓'), md5(new TextEncoder().encode('héllo ✓')));
console.log('cronnext + md5: all tests passed');
