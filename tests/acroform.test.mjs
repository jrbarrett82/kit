// node tests/acroform.test.mjs
import assert from 'node:assert/strict';
import { parseFieldScripts, toNumber, formatNumber, filterNumeric, calculate } from '../web/tools/lib/acroform-js.js';

// the exact scripts from a Word-made sample form
assert.deepEqual(parseFieldScripts({ calc: 'AFSimple_Calculate("SUM", new Array ("calc1", "calc2"));' }).calc,
  { op: 'SUM', fields: ['calc1', 'calc2'] });
const n = parseFieldScripts({ format: 'AFNumber_Format(2, 0, 0, 0, "", true);', keystroke: 'AFNumber_Keystroke(2, 0, 0, 0, "", true);' });
assert.deepEqual(n.num, { dec: 2, sep: 0, cur: '', curPrepend: true });
assert.deepEqual(n.numeric, { sep: 0 });
assert.deepEqual(parseFieldScripts({ calc: "AFSimple_Calculate('AVG', ['a b', 'c']);" }).calc, { op: 'AVG', fields: ['a b', 'c'] });
assert.deepEqual(parseFieldScripts({ calc: 'event.value = this.getField("x").value * 2;' }), {}); // custom: ignored
assert.equal(parseFieldScripts({ format: 'AFNumber_Format(2, 0, 0, 0, "$", true);' }).num.cur, '$');

assert.equal(toNumber('1,234.50'), 1234.5);
assert.equal(toNumber('1.234,50', 2), 1234.5);
assert.equal(toNumber('-3'), -3);
assert.equal(toNumber(''), null);
assert.equal(toNumber('abc'), null);

assert.equal(formatNumber(3, { dec: 2, sep: 0 }), '3.00');
assert.equal(formatNumber(1234567.891, { dec: 2, sep: 0 }), '1,234,567.89');
assert.equal(formatNumber(1234.5, { dec: 2, sep: 2 }), '1.234,50');
assert.equal(formatNumber(-5, { dec: 2, sep: 1, cur: '$', curPrepend: true }), '-$5.00');
assert.equal(formatNumber(0.1 + 0.2, null), '0.3');
assert.equal(formatNumber(0.256, { dec: 1, sep: 0, percent: true }), '25.6%');

assert.equal(filterNumeric('12a.5b'), '12.5');
assert.equal(calculate('SUM', [1, null, 2.5]), 3.5);
assert.equal(calculate('PRD', [2, 3]), 6);
assert.equal(calculate('AVG', [2, 4]), 3);
assert.equal(calculate('MAX', [2, 9, 4]), 9);
console.log('acroform ok');

// validation: the exact script from the sample form (the test uses `re`, not `re2`)
import { parseValidation, validateValue } from '../web/tools/lib/acroform-js.js';
const emailJs = '\n\n(function () {  \n\n    if (!event.value) return;  \n  \n\nvar re = /^\\S+@\\S+\\.\\w{3}$/\nvar re2 = /^\\w+([-_]\\w+)*@\\w+(\\.\\w{2,3})+$/\n\nif (re.test(event.value) == false) {\napp.alert("\\"" + event.value + "\\" is not a valid email address.")\napp.beep()\n}\n\n})();  ';
const ev = parseValidation(emailJs);
assert.ok(ev.pattern instanceof RegExp);
assert.equal(validateValue(ev, 'jane@example.com'), null);
assert.match(validateValue(ev, 'not-an-email'), /format/);
assert.match(validateValue(ev, 'jane@example.io'), /format/); // the form's own rule wants a 3-letter TLD
assert.equal(validateValue(ev, ''), null);
assert.ok(parseValidation('if (!/^[0-9]{5}$/.test(event.value)) app.alert("zip");').pattern.test('12345'));
const rv = parseValidation('AFRange_Validate(true, 0, true, 100);');
assert.deepEqual(rv.range, { min: 0, max: 100 });
assert.match(validateValue(rv, '150'), /at most 100/);
assert.equal(validateValue(rv, '50'), null);
assert.deepEqual(parseValidation('this.getField("x").display = display.hidden;'), {});
console.log('validation ok');
