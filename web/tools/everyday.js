// Everyday tools: calculators (expression notepad, percentages, ETA/transfer time), a unit
// converter, and small text converters (slug, NATO, Roman, binary, Unicode). All in the browser.
import {
  h, card, field, row, stack, input, textarea, select, checkbox, button, segmented, tabs, kv, table,
  output, note, debounce, clear, store, copyText,
} from '/ui.js';
import { evaluateLines, formatNumber } from '/tools/lib/mathexpr.js';
import { CATEGORIES, byCategory, convertAll, fmtUnit, fmtDuration, parseDuration, parseQuantity } from '/tools/lib/units.js';
import { slugify, toNato, fromNato, toRoman, fromRoman, toBinary, fromBinary, codePoints, toEscapes, fromEscapes } from '/tools/lib/textconv.js';

(function css() {
  if (document.getElementById('kit-everyday-css')) return;
  document.head.append(h('style', { id: 'kit-everyday-css' }, `
.calc-pad { display: grid; grid-template-columns: minmax(0, 1fr) minmax(120px, 34%); border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background: var(--panel-2); }
.calc-pad textarea { border: 0; border-radius: 0; box-shadow: none !important; background: transparent; line-height: 22px; padding: 10px 12px; min-height: 264px; white-space: pre; overflow-x: auto; }
.calc-res { border-left: 1px solid var(--border); padding: 10px 12px; font-family: var(--mono); font-size: 12.5px; overflow: hidden; background: var(--panel); }
.calc-res > div { height: 22px; line-height: 22px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-align: right; }
.calc-res .v { cursor: pointer; color: var(--text); font-weight: 600; }
.calc-res .v:hover { color: var(--accent); }
.calc-res .err { color: var(--bad); font-weight: 400; font-family: inherit; font-size: 11.5px; }
.calc-total { text-align: right; font-family: var(--mono); }
.pct-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 0; border-bottom: 1px solid var(--border); }
.pct-row:last-child { border-bottom: 0; }
.pct-row input { width: 120px; }
.pct-row .res { font-family: var(--mono); font-weight: 600; margin-left: auto; }
.unit-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 8px; }
.unit-cell { display: grid; grid-template-columns: 1fr auto; gap: 4px 6px; align-items: center; padding: 8px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--panel); }
.unit-cell .lbl { grid-column: 1 / -1; font-size: 12px; color: var(--muted); font-weight: 600; }
.unit-cell .lbl b { color: var(--text); }
.unit-cell.src { border-color: var(--accent); }
.cp-table td:first-child { font-size: 18px; text-align: center; }
`));
})();

const num = (attrs = {}) => input({ type: 'text', inputmode: 'decimal', ...attrs });
const val = el => { const v = parseFloat(String(el.value).replace(/,/g, '')); return isFinite(v) ? v : NaN; };
const fmt = v => formatNumber(v, { group: true });

// ------------------------------------------------------------------ calculators
export function calculators(el, ctx) {
  el.append(tabs([
    { label: 'Expression', render: b => notepad(b, ctx) },
    { label: 'Percentages', render: percentages },
    { label: 'ETA', render: eta },
    { label: 'Transfer time', render: transfer },
  ]));
}

function notepad(el, ctx) {
  const pad = textarea({ rows: 12, wrap: 'off', placeholder: 'One calculation per line, e.g.\n\nprice = 1,299\nprice * 1.0825\nans - 15%\nsqrt(2)^2\n0xff + 0b11\n5!' });
  pad.value = ctx?.q || store.get('calc:pad', 'rent = 1850\nutilities = 240\n(rent + utilities) * 12\nans / 52\n200 * 15%\nsin(30)');
  const res = h('div', { class: 'calc-res', 'aria-live': 'polite' });
  const total = h('div', { class: 'calc-total hint' });
  let deg = store.get('calc:deg', true);
  const unit = segmented([['deg', 'Degrees'], ['rad', 'Radians']], deg ? 'deg' : 'rad', v => { deg = v === 'deg'; store.set('calc:deg', deg); run(); });
  const run = () => {
    const out = evaluateLines(pad.value, { deg });
    clear(res, out.map(r => {
      if (r.error) return h('div', { class: 'err', title: r.error }, r.error);
      if (r.value === undefined) return h('div', null, ' ');
      const s = fmt(r.value);
      return h('div', { class: 'v', title: 'Copy', onclick: () => copyText(formatNumber(r.value)) }, r.name ? `${r.name} = ${s}` : s);
    }));
    const vals = out.filter(r => typeof r.value === 'number' && isFinite(r.value) && !r.name);
    total.textContent = vals.length > 1 ? `Sum of unnamed results: ${fmt(vals.reduce((a, r) => a + r.value, 0))}` : '';
    res.scrollTop = pad.scrollTop;
    store.set('calc:pad', pad.value);
  };
  pad.addEventListener('input', debounce(run, 80));
  pad.addEventListener('scroll', () => { res.scrollTop = pad.scrollTop; });
  el.append(stack(
    row(field('Angles', unit)),
    h('div', { class: 'calc-pad' }, pad, res), total,
    h('div', { class: 'hint' }, 'Operators + − × ÷ ^ (power) % ! · functions sqrt cbrt abs round(x, digits) floor ceil log ln log2 exp sin cos tan asin acos atan min max · constants pi e · 0x / 0b literals · 1,234 or 1_234 · "x = …" names a result, ans is the line above, # starts a comment. "200 + 15%" adds 15% of 200. Click a result to copy it.')));
  run();
}

function percentages(el) {
  const line = (pre, mid, post, calc) => {
    const a = num({ placeholder: 'X' }), b = num({ placeholder: 'Y' });
    const res = h('span', { class: 'res' });
    const go = () => {
      const x = val(a), y = val(b);
      if (isNaN(x) || isNaN(y)) { res.textContent = ''; return; }
      const r = calc(x, y);
      res.textContent = r == null || !isFinite(r.v) ? '—' : r.text;
      res.title = 'Copy'; res.onclick = () => r && copyText(formatNumber(r.v));
    };
    a.addEventListener('input', go); b.addEventListener('input', go);
    return h('div', { class: 'pct-row' }, pre, a, mid, b, post, res);
  };
  el.append(card('Percentages', stack(
    line('What is', '% of', '?', (x, y) => ({ v: x / 100 * y, text: fmt(x / 100 * y) })),
    line('', 'is what % of', '?', (x, y) => ({ v: x / y * 100, text: `${fmt(x / y * 100)}%` })),
    line('Change from', 'to', '', (x, y) => ({ v: (y - x) / Math.abs(x) * 100, text: `${y >= x ? '+' : ''}${fmt((y - x) / Math.abs(x) * 100)}%` })),
    line('Increase', 'by', '%', (x, y) => ({ v: x * (1 + y / 100), text: fmt(x * (1 + y / 100)) })),
    line('Decrease', 'by', '%', (x, y) => ({ v: x * (1 - y / 100), text: fmt(x * (1 - y / 100)) })),
    line('', 'after a', '% increase was the original?', (x, y) => ({ v: x / (1 + y / 100), text: fmt(x / (1 + y / 100)) })))));
}

function clock(sec) {
  if (!isFinite(sec)) return '—';
  const d = new Date(Date.now() + sec * 1000);
  const sameDay = d.toDateString() === new Date().toDateString();
  return d.toLocaleString(undefined, sameDay ? { hour: 'numeric', minute: '2-digit' } : { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function eta(el) {
  const total = num({ placeholder: 'e.g. 12000' }), done = num({ placeholder: 'e.g. 3400' });
  const mode = segmented([['elapsed', 'Time so far'], ['rate', 'Rate']], 'elapsed', () => { sync(); go(); });
  const elapsed = input({ placeholder: '1:30:00, 45m, 2h 10m' });
  const rate = num({ placeholder: 'e.g. 25' });
  const per = select([['1', 'per second'], ['60', 'per minute'], ['3600', 'per hour'], ['86400', 'per day']], '60');
  const fe = field('Time so far', elapsed), fr = row(field('Rate', rate), field('', per));
  const out = h('div');
  const sync = () => { fe.hidden = mode.value !== 'elapsed'; fr.hidden = mode.value !== 'rate'; };
  const go = () => {
    const T = val(total), D = val(done);
    if (isNaN(T) || isNaN(D)) return clear(out);
    if (D > T) return clear(out, note('Done is more than the total.', 'warn'));
    let r; // items per second
    if (mode.value === 'elapsed') { const s = parseDuration(elapsed.value); r = s > 0 ? D / s : NaN; }
    else r = val(rate) / +per.value;
    if (!(r > 0)) return clear(out, note(mode.value === 'elapsed' ? 'Enter the time so far, e.g. 1:30:00 or 45m.' : 'Enter a rate above 0.', 'info'));
    const left = (T - D) / r;
    clear(out, kv([
      ['Progress', `${fmt(D / T * 100)}%`], ['Remaining', `${fmt(T - D)}`],
      ['Rate', `${fmt(r * 60)} per minute · ${fmt(r * 3600)} per hour`],
      ['Time left', fmtDuration(left)], ['Finishes', clock(left)],
      mode.value === 'elapsed' ? ['Total time', fmtDuration(T / r)] : null,
    ]));
  };
  [total, done, elapsed, rate].forEach(c => c.addEventListener('input', debounce(go, 100)));
  per.addEventListener('change', go);
  sync();
  el.append(card('ETA', stack(row(field('Total', total), field('Done', done), field('Know', mode)), fe, fr, out,
    h('div', { class: 'hint' }, 'Works for anything countable: items, pages, bytes, percent. A plain number of time is minutes.'))));
}

const SIZE_U = { B: 1, kB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3, TiB: 1024 ** 4 };
const SPEED_U = { 'kbit/s': 1e3 / 8, 'Mbit/s': 1e6 / 8, 'Gbit/s': 1e9 / 8, 'kB/s': 1e3, 'MB/s': 1e6, 'GB/s': 1e9, 'MiB/s': 1024 ** 2 };
function transfer(el) {
  const size = num({ value: '50' }), su = select(Object.keys(SIZE_U), 'GB');
  const speed = num({ value: '500' }), spu = select(Object.keys(SPEED_U), 'Mbit/s');
  const eff = h('input', { type: 'range', min: 50, max: 100, value: 90 });
  const effL = h('span', { class: 'hint' }, '90%');
  const out = h('div');
  const go = () => {
    effL.textContent = `${eff.value}%`;
    const bytes = val(size) * SIZE_U[su.value], bps = val(speed) * SPEED_U[spu.value] * +eff.value / 100;
    if (!(bytes > 0) || !(bps > 0)) return clear(out);
    const s = bytes / bps;
    clear(out, kv([
      ['Time', fmtDuration(s)], ['Finishes', clock(s)],
      ['Effective speed', `${fmt(bps * 8 / 1e6)} Mbit/s · ${fmt(bps / 1e6)} MB/s · ${fmt(bps / 1024 ** 2)} MiB/s`],
      ['Size', `${fmt(bytes / 1e9)} GB · ${fmt(bytes / 1024 ** 3)} GiB`],
    ]));
  };
  [size, speed, eff].forEach(c => c.addEventListener('input', go));
  [su, spu].forEach(c => c.addEventListener('change', go));
  el.append(card('Transfer time', stack(
    row(field('Size', size), field('', su), field('Link speed', speed), field('', spu)),
    field('Real-world efficiency', h('div', { class: 'btn-row' }, h('div', { style: { flex: 1, minWidth: '160px' } }, eff), effL)),
    out,
    h('div', { class: 'hint' }, 'Network links are sold in bits (Mbit/s); files are measured in bytes. 1 GB = 1000³ bytes, 1 GiB = 1024³. Protocol overhead usually costs 5–10%, hence the efficiency slider.'))));
  go();
}

// ------------------------------------------------------------------ units
export function units(el, ctx) {
  const parsed = ctx?.q ? parseQuantity(ctx.q) : null;
  let cat = parsed?.cat || store.get('units:cat', 'temperature');
  if (!byCategory[cat]) cat = 'temperature';
  const catSel = select(CATEGORIES.map(c => [c.id, c.name]), cat);
  const grid = h('div', { class: 'unit-grid' });
  let cells = [];
  const build = (srcUnit, value) => {
    const c = byCategory[cat];
    cells = c.units.map(u => {
      const inp = num({ 'aria-label': u.name });
      inp.addEventListener('input', () => update(u.id, inp));
      const cp = button('Copy', () => copyText(inp.value), 'small');
      const cell = h('div', { class: 'unit-cell' }, h('div', { class: 'lbl' }, h('b', null, u.sym), ` ${u.name}`), inp, cp);
      return { u, inp, cell };
    });
    clear(grid, cells.map(c => c.cell));
    const first = cells.find(x => x.u.id === srcUnit) || cells[0];
    first.inp.value = value ?? 1;
    update(first.u.id, first.inp);
  };
  const update = (id, srcInp) => {
    const v = val(srcInp);
    cells.forEach(c => c.cell.classList.toggle('src', c.u.id === id));
    if (isNaN(v)) { cells.forEach(c => { if (c.inp !== srcInp) c.inp.value = ''; }); return; }
    for (const { unit, value } of convertAll(cat, id, v)) {
      const c = cells.find(x => x.u.id === unit.id);
      if (c.inp !== srcInp) c.inp.value = fmtUnit(value);
    }
    store.set('units:cat', cat);
  };
  catSel.addEventListener('change', () => { cat = catSel.value; build(); });
  el.append(stack(row(field('Category', catSel)), grid,
    h('div', { class: 'hint' }, 'Type in any box; the others follow. Data sizes: kB/MB/GB are powers of 1000, KiB/MiB/GiB powers of 1024. US and imperial volumes differ (a US gallon is 3.785 L, an imperial gallon 4.546 L).')));
  build(parsed?.unit, parsed?.value);
}

// ------------------------------------------------------------------ text converters
/** Two linked text areas: editing either side converts into the other. */
function twoWay(labelA, labelB, aToB, bToA, opts = {}) {
  const a = textarea({ rows: opts.rows || 5, placeholder: opts.phA || '' });
  const b = textarea({ rows: opts.rows || 5, placeholder: opts.phB || '' });
  const errA = h('div'), errB = h('div');
  const conv = (src, dst, fn, err, other) => {
    clear(err); clear(other);
    src.classList.remove('invalid');
    try { dst.value = src.value ? fn(src.value) : ''; }
    catch (e) { src.classList.add('invalid'); err.append(note(e.message, 'bad')); }
  };
  const fwd = () => conv(a, b, aToB, errA, errB), back = () => conv(b, a, bToA, errB, errA);
  a.addEventListener('input', debounce(fwd, 80));
  b.addEventListener('input', debounce(back, 80));
  const copyA = button('Copy', () => copyText(a.value), 'small'), copyB = button('Copy', () => copyText(b.value), 'small');
  const el = h('div', { class: 'grid2' },
    stack(field(labelA, a), errA, h('div', { class: 'btn-row' }, copyA)),
    stack(field(labelB, b), errB, h('div', { class: 'btn-row' }, copyB)));
  el.a = a; el.b = b; el.fwd = fwd; el.back = back;
  return el;
}

export function textConvert(el, ctx) {
  const q = ctx?.q || '';
  const t = tabs([
    { label: 'Slug', render: b => slugTab(b, q) },
    { label: 'NATO', render: b => { const w = twoWay('Text', 'NATO phonetic', toNato, fromNato, { phA: 'Type text', phB: 'Alfa Bravo / One' }); b.append(w); if (q && !/^[01\s]+$/.test(q)) { w.a.value = q; w.fwd(); } } },
    { label: 'Roman', render: b => romanTab(b, q) },
    { label: 'Binary', render: b => { const w = twoWay('Text', 'Binary (UTF-8 bytes)', toBinary, fromBinary, { phA: 'Type text', phB: '01001000 01101001' }); b.append(w); if (/^[01\s]+$/.test(q)) { w.b.value = q; w.back(); } else if (q) { w.a.value = q; w.fwd(); } } },
    { label: 'Unicode', render: b => unicodeTab(b, q) },
  ]);
  el.append(t);
  // Open the tab that matches a pasted value.
  if (/^[01]{8}(\s+[01]{8})*$/.test(q.trim())) t.show(3);
  else if (/^[MDCLXVI]+$/i.test(q.trim()) || /^\d{1,4}$/.test(q.trim())) t.show(2);
  else if (/U\+[0-9a-f]{4}|\\u[0-9a-f{]|&#x?[0-9a-f]+;/i.test(q)) t.show(4);
}

function slugTab(el, q) {
  const src = textarea({ rows: 3, placeholder: 'A title or any text' });
  const sep = select([['-', 'Hyphen -'], ['_', 'Underscore _'], ['.', 'Dot .'], ['', 'None']], '-');
  const lower = checkbox('Lower case', true);
  const max = num({ placeholder: 'no limit', style: { width: '100px' } });
  const out = output({ label: 'Slug' });
  const go = () => out.set(src.value.split('\n').map(l => slugify(l, { sep: sep.value, lower: lower.input.checked, max: +max.value || 0 })).join('\n'));
  src.addEventListener('input', debounce(go, 60));
  [sep, lower, max].forEach(c => c.addEventListener('change', go));
  max.addEventListener('input', go);
  el.append(stack(src, row(field('Separator', sep), field('Max length', max), lower), out,
    h('div', { class: 'hint' }, 'Accents are stripped (é → e), ß → ss, æ → ae, & → and. Characters with no Latin form (e.g. 日本語) are dropped. One slug per line.')));
  if (q) { src.value = q; go(); }
}

function romanTab(el, q) {
  const n = num({ placeholder: '1994' }), r = input({ placeholder: 'MCMXCIV', style: { textTransform: 'uppercase' } });
  const err = h('div');
  const fromNum = () => { clear(err); n.classList.remove('invalid'); if (!n.value.trim()) { r.value = ''; return; } try { r.value = toRoman(Number(n.value)); } catch (e) { n.classList.add('invalid'); err.append(note(e.message, 'bad')); } };
  const fromRom = () => { clear(err); r.classList.remove('invalid'); if (!r.value.trim()) { n.value = ''; return; } try { n.value = fromRoman(r.value); } catch (e) { r.classList.add('invalid'); err.append(note(e.message, 'bad')); } };
  n.addEventListener('input', fromNum); r.addEventListener('input', fromRom);
  el.append(stack(row(field('Number (1–3999)', n), field('Roman numeral', r)), err,
    h('div', { class: 'hint' }, 'Only standard subtractive form is accepted: IV not IIII, XCIX not IC.')));
  const t = q.trim();
  if (/^\d{1,4}$/.test(t)) { n.value = t; fromNum(); } else if (/^[MDCLXVI]+$/i.test(t)) { r.value = t; fromRom(); }
}

function unicodeTab(el, q) {
  const style = select([['U+', 'U+0041'], ['js', '\\u0041 (JS / JSON)'], ['es6', '\\u{41} (ES6)'], ['py', '\\u0041 / \\U0001F600 (Python)'], ['html', '&#x41; (HTML)'], ['css', '\\41 (CSS)']], 'U+');
  const w = twoWay('Text', 'Code points / escapes', s => toEscapes(s, style.value), fromEscapes, { phA: 'Type text or emoji', phB: 'U+0048 U+0069 or \\u0048\\u0069 or &#x48;' });
  const details = h('div');
  const showDetails = () => {
    const cps = codePoints(w.a.value).slice(0, 300);
    if (!cps.length) return clear(details);
    clear(details, h('div', { class: 'cp-table' }, table(['Char', 'Code point', 'UTF-8', 'UTF-16', 'Note'],
      cps.map(c => [c.kind === 'combining mark' ? `◌${c.ch}` : c.kind === 'space' || c.kind === 'control / format' ? '·' : c.ch, c.u, c.utf8, c.utf16, c.kind]))),
    w.a.value.length > 300 ? h('div', { class: 'hint' }, 'Showing the first 300 characters.') : null);
  };
  w.a.addEventListener('input', debounce(showDetails, 120));
  w.b.addEventListener('input', debounce(showDetails, 200));
  style.addEventListener('change', () => { w.fwd(); });
  el.append(stack(row(field('Escape style', style)), w, card('Characters', details),
    h('div', { class: 'hint' }, 'Decoding accepts any mix: U+XXXX, \\uXXXX (with surrogate pairs), \\u{…}, \\UXXXXXXXX, \\xXX, &#x…; and &#…;. Other text is kept as-is.')));
  if (q) {
    if (/U\+[0-9a-f]{4}|\\u[0-9a-f{]|&#x?[0-9a-f]+;/i.test(q)) { w.b.value = q; w.back(); } else { w.a.value = q; w.fwd(); }
    showDetails();
  }
}
