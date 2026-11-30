// Acrobat's built-in form helpers (AFSimple_Calculate, AFNumber_Format, AFNumber_Keystroke,
// AFPercent_*), re-implemented as plain functions. A PDF's form scripts are never executed:
// they are pattern-matched against these well-known calls, and anything custom is ignored.

const STR = String.raw`"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'`;

function strings(src) {
  const out = [];
  const re = new RegExp(STR, 'g');
  let m;
  while ((m = re.exec(src))) out.push((m[1] ?? m[2]).replace(/\\(.)/g, '$1'));
  return out;
}

function numArgs(src) {
  return src.split(',').map(s => s.trim());
}

/** Read a field's calculate / format / keystroke scripts. Returns only what it recognises. */
export function parseFieldScripts({ calc = '', format = '', keystroke = '' } = {}) {
  const out = {};
  const c = /AFSimple_Calculate\s*\(\s*["'](SUM|PRD|AVG|MIN|MAX)["']\s*,\s*(?:new\s+Array\s*\(([^)]*)\)|\[([^\]]*)\])/i.exec(calc);
  if (c) {
    const fields = strings(c[2] ?? c[3] ?? '');
    if (fields.length) out.calc = { op: c[1].toUpperCase(), fields };
  }
  let f = /AFNumber_Format\s*\(([^)]*)\)/.exec(format);
  if (f) {
    const a = numArgs(f[1]);
    const cur = strings(f[1])[0] || '';
    out.num = { dec: Math.max(0, Math.min(10, parseInt(a[0], 10) || 0)), sep: parseInt(a[1], 10) || 0,
      cur, curPrepend: !/false/i.test(a[5] ?? 'true') };
  } else if ((f = /AFPercent_Format\s*\(([^)]*)\)/.exec(format))) {
    const a = numArgs(f[1]);
    out.num = { dec: Math.max(0, Math.min(10, parseInt(a[0], 10) || 0)), sep: parseInt(a[1], 10) || 0, percent: true };
  }
  if (/AF(Number|Percent)_Keystroke\s*\(/.test(keystroke)) {
    const a = numArgs((/AF(?:Number|Percent)_Keystroke\s*\(([^)]*)\)/.exec(keystroke) || [])[1] || '');
    out.numeric = { sep: parseInt(a[1], 10) || 0 };
    out.num ??= { dec: parseInt(a[0], 10) || 0, sep: out.numeric.sep, cur: '', curPrepend: true };
  }
  return out;
}

// sep styles: 0 "1,234.56"  1 "1234.56"  2 "1.234,56"  3 "1234,56"
const commaDecimal = sep => sep === 2 || sep === 3;

/** Text in a field -> number, or null when it isn't one (empty counts as null). */
export function toNumber(text, sep = 0) {
  if (text == null) return null;
  let s = String(text).trim();
  if (!s) return null;
  const neg = /^\(.*\)$/.test(s) || /-/.test(s);
  s = s.replace(/[^0-9.,]/g, '');
  if (commaDecimal(sep)) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  if (!s || s === '.') return null;
  const n = Number(s);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

export function formatNumber(n, num) {
  if (n == null || !Number.isFinite(n)) return '';
  if (!num) return String(+n.toFixed(10));
  const v = num.percent ? n * 100 : n;
  let [int, frac] = Math.abs(v).toFixed(num.dec).split('.');
  const group = num.sep === 0 ? ',' : num.sep === 2 ? '.' : '';
  if (group) int = int.replace(/\B(?=(\d{3})+(?!\d))/g, group);
  let s = frac ? int + (commaDecimal(num.sep) ? ',' : '.') + frac : int;
  if (num.cur) s = num.curPrepend ? num.cur + s : s + num.cur;
  if (num.percent) s += '%';
  return v < 0 ? '-' + s : s;
}

/** Drop characters a numeric field would refuse as you type. */
export function filterNumeric(text, sep = 0) {
  return String(text).replace(commaDecimal(sep) ? /[^0-9,.\-]/g : /[^0-9.,\-]/g, '');
}

export function calculate(op, values) {
  const nums = values.map(v => v ?? 0);
  if (!nums.length) return 0;
  switch (op) {
    case 'SUM': return nums.reduce((a, b) => a + b, 0);
    case 'PRD': return nums.reduce((a, b) => a * b, 1);
    case 'AVG': return nums.reduce((a, b) => a + b, 0) / nums.length;
    case 'MIN': return Math.min(...nums);
    case 'MAX': return Math.max(...nums);
    default: return null;
  }
}

// ---- validation (the field's /V "validate" script) --------------------------------------
// Two shapes are recognised:
//   AFRange_Validate(bGreater, nGreater, bLess, nLess)            Acrobat's built-in range check
//   var re = /.../;  if (re.test(event.value) == false) {...}     a custom pattern check
// For the second, only the regular expression is taken; the surrounding code never runs.

const REGEX_LIT = String.raw`\/((?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^\/\\\n\[])+)\/([gimsuy]*)`;

export function parseValidation(script = '') {
  const range = /AFRange_Validate\s*\(\s*(true|false)\s*,\s*(-?[\d.]+)\s*,\s*(true|false)\s*,\s*(-?[\d.]+)\s*\)/.exec(script);
  if (range) {
    return { range: { min: range[1] === 'true' ? +range[2] : null, max: range[3] === 'true' ? +range[4] : null } };
  }
  const vars = new Map();
  const decl = new RegExp(String.raw`(?:var|let|const)\s+(\w+)\s*=\s*` + REGEX_LIT, 'g');
  let m;
  while ((m = decl.exec(script))) vars.set(m[1], [m[2], m[3]]);
  // the regex actually used against event.value
  const used = new RegExp(String.raw`(?:(\w+)|` + REGEX_LIT + String.raw`)\.test\(\s*event\.value\s*\)`).exec(script);
  if (!used) return {};
  const [src, flags] = used[1] ? vars.get(used[1]) || [] : [used[2], used[3]];
  if (!src) return {};
  try {
    const re = new RegExp(src, flags.replace(/[gy]/g, ''));
    return { pattern: re };
  } catch {
    return {};
  }
}

/** null when the value is fine (or empty), otherwise a short reason. */
export function validateValue(rule, value, sep = 0) {
  const v = value == null ? '' : String(value);
  if (!v || !rule) return null;
  if (rule.pattern) return rule.pattern.test(v.slice(0, 500)) ? null : `"${v}" isn't in the format this field expects`;
  if (rule.range) {
    const n = toNumber(v, sep);
    if (n == null) return `"${v}" isn't a number`;
    if (rule.range.min != null && n < rule.range.min) return `Must be at least ${rule.range.min}`;
    if (rule.range.max != null && n > rule.range.max) return `Must be at most ${rule.range.max}`;
  }
  return null;
}
