// Safe maths expression evaluator (recursive descent; never uses eval/Function).
// Grammar (lowest to highest precedence):
//   line    := [ident '='] expr
//   expr    := term (('+' | '-') term)*
//   term    := unary (('*' | '/' | '%' | 'mod') unary)*      // '%' is modulo only between operands
//   unary   := ('-' | '+') unary | power
//   power   := postfix ('^' unary)?                          // right-associative, -2^2 = -4
//   postfix := primary ('!' | '%')*                          // 15% = 0.15, 5! = 120
//   primary := number | ident | ident '(' args ')' | '(' expr ')'
// Tested by tests/everyday.test.mjs.

export class MathError extends Error {
  constructor(msg, pos) { super(pos != null ? `${msg} (at ${pos + 1})` : msg); this.pos = pos; }
}

const FUNCS = {
  sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil,
  log: Math.log10, ln: Math.log, log2: Math.log2, exp: Math.exp,
  min: Math.min, max: Math.max,
};
const TRIG = { sin: Math.sin, cos: Math.cos, tan: Math.tan };
const ATRIG = { asin: Math.asin, acos: Math.acos, atan: Math.atan };
const CONSTS = { pi: Math.PI, e: Math.E, tau: 2 * Math.PI };

function tokenize(src) {
  const toks = [];
  const parens = []; // true for a function-call bracket, where ',' separates arguments
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    const rest = src.slice(i);
    let m;
    if ((m = rest.match(/^0x[0-9a-f_]+/i))) { toks.push({ t: 'num', v: parseInt(m[0].slice(2).replace(/_/g, ''), 16), pos: i }); i += m[0].length; continue; }
    if ((m = rest.match(/^0b[01_]+/i))) { toks.push({ t: 'num', v: parseInt(m[0].slice(2).replace(/_/g, ''), 2), pos: i }); i += m[0].length; continue; }
    // Digits with optional , or _ thousands separators (only as groups of 3), decimals, exponent.
    const group = parens[parens.length - 1] ? '_' : ',_';
    const numRe = new RegExp(`^(\\d{1,3}(?:[${group}]\\d{3})+(?!\\d)|\\d[\\d_]*)?(\\.\\d[\\d_]*)?(e[+-]?\\d+)?`, 'i');
    if ((m = rest.match(numRe)) && (m[1] || m[2])) {
      const text = m[0];
      const v = Number(text.replace(/[,_]/g, ''));
      if (!isFinite(v)) throw new MathError(`Bad number "${text}"`, i);
      toks.push({ t: 'num', v, pos: i }); i += text.length; continue;
    }
    if ((m = rest.match(/^[a-z_][a-z0-9_]*/i))) { toks.push({ t: 'id', v: m[0].toLowerCase(), pos: i }); i += m[0].length; continue; }
    if (c === '(') parens.push(toks.length > 0 && toks[toks.length - 1].t === 'id');
    if (c === ')') parens.pop();
    if ('+-*/%^!(),='.includes(c)) { toks.push({ t: 'op', v: c, pos: i }); i++; continue; }
    if (c === '×' || c === '·') { toks.push({ t: 'op', v: '*', pos: i }); i++; continue; }
    if (c === '÷') { toks.push({ t: 'op', v: '/', pos: i }); i++; continue; }
    if (c === '−') { toks.push({ t: 'op', v: '-', pos: i }); i++; continue; }
    throw new MathError(`Unexpected "${c}"`, i);
  }
  toks.push({ t: 'end', pos: src.length });
  return toks;
}

function factorial(n, pos) {
  if (!Number.isInteger(n) || n < 0) throw new MathError('Factorial needs a whole number ≥ 0', pos);
  if (n > 170) return Infinity;
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

/** Evaluate one expression. opts: {vars, deg} */
export function evaluate(src, opts = {}) {
  const vars = opts.vars || {};
  const deg = !!opts.deg;
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const isOp = v => toks[p].t === 'op' && toks[p].v === v;
  const expect = v => {
    if (!isOp(v)) throw new MathError(`Expected "${v}"`, toks[p].pos);
    p++;
  };
  // A '%' is postfix (percent) unless the next token can start an operand.
  const startsOperand = tk => tk.t === 'num' || tk.t === 'id' || (tk.t === 'op' && '(-+'.includes(tk.v));

  function expr() {
    let v = term();
    while (isOp('+') || isOp('-')) {
      const op = toks[p++].v;
      // "200 + 15%" means 200 plus 15% of 200.
      const start = p;
      const r = term();
      const pct = p - start === 2 && toks[start].t === 'num' && toks[p - 1].pct;
      v = op === '+' ? v + (pct ? v * r : r) : v - (pct ? v * r : r);
    }
    return v;
  }
  function term() {
    let v = unary();
    for (;;) {
      if (isOp('*') || isOp('/')) {
        const op = toks[p++].v;
        const r = unary();
        v = op === '*' ? v * r : v / r;
      } else if ((isOp('%') && startsOperand(toks[p + 1])) || (peek().t === 'id' && peek().v === 'mod')) {
        p++;
        v %= unary();
      } else return v;
    }
  }
  function unary() {
    if (isOp('-')) { p++; return -unary(); }
    if (isOp('+')) { p++; return unary(); }
    return power();
  }
  function power() {
    const b = postfix();
    if (isOp('^')) { p++; return b ** unary(); }
    return b;
  }
  function postfix() {
    let v = primary();
    for (;;) {
      if (isOp('!')) { v = factorial(v, toks[p].pos); p++; }
      else if (isOp('%') && !startsOperand(toks[p + 1])) { v /= 100; toks[p].pct = true; p++; }
      else return v;
    }
  }
  function primary() {
    const tk = peek();
    if (tk.t === 'num') { p++; return tk.v; }
    if (isOp('(')) { p++; const v = expr(); expect(')'); return v; }
    if (tk.t === 'id') {
      p++;
      const name = tk.v;
      if (isOp('(')) {
        p++;
        const args = [];
        if (!isOp(')')) { args.push(expr()); while (isOp(',')) { p++; args.push(expr()); } }
        expect(')');
        if (TRIG[name]) { if (args.length !== 1) throw new MathError(`${name}() takes 1 argument`, tk.pos); return TRIG[name](deg ? args[0] * Math.PI / 180 : args[0]); }
        if (ATRIG[name]) { if (args.length !== 1) throw new MathError(`${name}() takes 1 argument`, tk.pos); const r = ATRIG[name](args[0]); return deg ? r * 180 / Math.PI : r; }
        const fn = FUNCS[name];
        if (!fn) throw new MathError(`Unknown function "${name}"`, tk.pos);
        if (name !== 'min' && name !== 'max' && name !== 'round' && args.length !== 1) throw new MathError(`${name}() takes 1 argument`, tk.pos);
        if (name === 'round' && args.length === 2) { const k = 10 ** args[1]; return Math.round(args[0] * k) / k; }
        if (!args.length) throw new MathError(`${name}() needs an argument`, tk.pos);
        return fn(...args);
      }
      if (name in vars) return vars[name];
      if (name in CONSTS) return CONSTS[name];
      if (FUNCS[name] || TRIG[name] || ATRIG[name]) throw new MathError(`${name} needs brackets, e.g. ${name}(2)`, tk.pos);
      throw new MathError(`Unknown name "${name}"`, tk.pos);
    }
    if (tk.t === 'end') throw new MathError('Expression ends too early', tk.pos);
    throw new MathError(`Unexpected "${tk.v}"`, tk.pos);
  }

  if (toks.length === 1) throw new MathError('Empty expression');
  const v = expr();
  if (peek().t !== 'end') throw new MathError(`Unexpected "${peek().v}"`, peek().pos);
  return v;
}

const RESERVED = new Set([...Object.keys(FUNCS), ...Object.keys(TRIG), ...Object.keys(ATRIG), ...Object.keys(CONSTS), 'ans', 'mod']);

/** Evaluate a notepad: one expression per line, `name = expr` assigns, `ans` = last result,
 *  blank lines and `# comments` are skipped. Returns [{line, value?, error?, name?}]. */
export function evaluateLines(text, opts = {}) {
  const vars = {};
  let ans;
  return String(text).split('\n').map((raw, i) => {
    const line = raw.replace(/(^|\s)(#|\/\/).*$/, '').trim();
    if (!line) return { line: i };
    const m = line.match(/^([a-z_][a-z0-9_]*)\s*=(?!=)\s*(.*)$/i);
    const name = m ? m[1].toLowerCase() : null;
    try {
      if (name && RESERVED.has(name)) throw new MathError(`"${name}" is a built-in name`);
      const v = evaluate(m ? m[2] : line, { ...opts, vars: { ...vars, ...(ans !== undefined ? { ans } : {}) } });
      if (name) vars[name] = v;
      ans = v;
      return { line: i, value: v, name };
    } catch (e) { return { line: i, error: e.message }; }
  });
}

/** Format a result: up to 12 significant digits, no float noise, grouped thousands optional. */
export function formatNumber(v, { group = false } = {}) {
  if (typeof v !== 'number' || Number.isNaN(v)) return 'not a number';
  if (!isFinite(v)) return v > 0 ? '∞' : '−∞';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e15 || a < 1e-9) return v.toExponential(10).replace(/\.?0+e/, 'e');
  let s = String(Number(v.toPrecision(12)));
  if (/e/.test(s)) s = Number(s).toFixed(12).replace(/\.?0+$/, '');
  if (group) {
    const [i, d] = s.split('.');
    s = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (d ? `.${d}` : '');
  }
  return s;
}
