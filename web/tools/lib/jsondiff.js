// Structural JSON diff (pure). Object key order is ignored; arrays compare by index, or as
// unordered multisets when every item in both is a primitive and `unordered` is set.
// Tested by tests/jsondiff.test.mjs.

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPrim = v => v === null || typeof v !== 'object';
const IDENT = /^[A-Za-z_$][\w$]*$/;

export const keyPath = (base, k) => (IDENT.test(k) ? `${base}.${k}` : `${base}[${JSON.stringify(k)}]`);
export const typeOf = v => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

/** -> [{op: 'added'|'removed'|'changed', path, from?, to?}] in document order. */
export function jsonDiff(a, b, opts = {}, path = '$', out = []) {
  if (isObj(a) && isObj(b)) {
    for (const k of Object.keys(a)) {
      if (!Object.hasOwn(b, k)) out.push({ op: 'removed', path: keyPath(path, k), from: a[k] });
      else jsonDiff(a[k], b[k], opts, keyPath(path, k), out);
    }
    for (const k of Object.keys(b)) if (!Object.hasOwn(a, k)) out.push({ op: 'added', path: keyPath(path, k), to: b[k] });
    return out;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (opts.unordered && a.every(isPrim) && b.every(isPrim)) {
      const key = v => `${typeOf(v)}:${JSON.stringify(v)}`;
      const count = new Map();
      for (const v of a) count.set(key(v), (count.get(key(v)) || 0) + 1);
      const added = [];
      for (const v of b) { const k = key(v); if (count.get(k)) count.set(k, count.get(k) - 1); else added.push(v); }
      for (const v of a) { const k = key(v); if (count.get(k)) { count.set(k, count.get(k) - 1); out.push({ op: 'removed', path: `${path}[*]`, from: v }); } }
      for (const v of added) out.push({ op: 'added', path: `${path}[*]`, to: v });
      return out;
    }
    const n = Math.max(a.length, b.length);
    for (let i = 0; i < n; i++) {
      if (i >= b.length) out.push({ op: 'removed', path: `${path}[${i}]`, from: a[i] });
      else if (i >= a.length) out.push({ op: 'added', path: `${path}[${i}]`, to: b[i] });
      else jsonDiff(a[i], b[i], opts, `${path}[${i}]`, out);
    }
    return out;
  }
  if (typeOf(a) !== typeOf(b) || (isPrim(a) && !Object.is(a, b) && !(a === 0 && b === 0))) out.push({ op: 'changed', path, from: a, to: b });
  return out;
}

/** JSON.parse with a "line X, column Y" message on errors. */
export function parseJson(text, label = 'JSON') {
  try { return JSON.parse(text); } catch (e) {
    const m = String(e.message).match(/position (\d+)/);
    if (m) {
      const pos = +m[1], before = text.slice(0, pos);
      const line = before.split('\n').length, col = pos - before.lastIndexOf('\n');
      throw new Error(`${label}: ${e.message.replace(/ in JSON at position \d+.*$/s, '').replace(/^JSON\.parse: /, '')} (line ${line}, column ${col})`);
    }
    throw new Error(`${label}: ${e.message}`);
  }
}
