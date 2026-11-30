// Data & time tools: JSON formatter, JSON/YAML/CSV convert, timestamps, cron, regex.
import {
  h, card, field, row, stack, input, textarea, select, checkbox, button, segmented, badge, kv, table,
  output, note, debounce, clear, lib, fmtDate, relTime, download, copyText,
} from '/ui.js';
import { nextRuns, parseCron } from '/tools/lib/cronnext.js';

(function css() {
  if (document.getElementById('kit-data-css')) return;
  document.head.append(h('style', { id: 'kit-data-css' }, `
.json-err { font-family: var(--mono); font-size: 12.5px; white-space: pre; overflow-x: auto; margin-top: 6px; }
.rx-text { white-space: pre-wrap; word-break: break-word; font-family: var(--mono); font-size: 12.5px; padding: 10px 12px;
  background: var(--panel-2); border: 1px solid var(--border); border-radius: 8px; max-height: 360px; overflow: auto; min-height: 40px; }
.rx-text mark:nth-of-type(even) { background: color-mix(in srgb, var(--mark) 60%, var(--accent-soft)); }
.clock { font-family: var(--mono); font-size: 20px; font-weight: 600; }
`));
})();

// ------------------------------------------------------------------ JSON
function jsonError(text, e) {
  const msg = e.message;
  let pos = null;
  const m = msg.match(/position (\d+)/);
  const lc = msg.match(/line (\d+) column (\d+)/);
  let line, col;
  if (lc) { line = +lc[1]; col = +lc[2]; }
  else if (m) {
    pos = +m[1];
    const before = text.slice(0, pos).split('\n');
    line = before.length; col = before[before.length - 1].length + 1;
  }
  const box = h('div', { class: 'note bad' }, h('div', null, msg.replace(/^JSON\.parse: /, '')));
  if (line) {
    const src = text.split('\n')[line - 1] ?? '';
    const start = Math.max(0, col - 60);
    box.append(h('div', { class: 'json-err' }, `line ${line}, column ${col}\n${src.slice(start, start + 120)}\n${' '.repeat(col - 1 - start)}^`));
  }
  return box;
}

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map(k => [k, sortKeys(v[k])]));
  return v;
}

export function json(el, ctx) {
  const src = textarea({ rows: 14, placeholder: '{"paste": "JSON here"}' });
  const indent = select([['2', '2 spaces'], ['4', '4 spaces'], ['tab', 'Tab'], ['0', 'Minify']], '2');
  const sort = checkbox('Sort keys');
  const out = output({ label: 'Result', wrap: false });
  const status = h('div');
  const run = () => {
    clear(status);
    const t = src.value.trim();
    if (!t) return out.set('');
    let v;
    try { v = JSON.parse(t); } catch (e) { out.set(''); status.append(jsonError(t, e)); return; }
    if (sort.input.checked) v = sortKeys(v);
    const ind = indent.value === 'tab' ? '\t' : +indent.value;
    const s = JSON.stringify(v, null, ind || undefined);
    out.set(s);
    const type = Array.isArray(v) ? `array of ${v.length}` : v === null ? 'null' : typeof v === 'object' ? `object with ${Object.keys(v).length} keys` : typeof v;
    status.append(h('div', { class: 'btn-row' }, badge('valid JSON', 'ok'), h('span', { class: 'hint' }, `${type} · ${s.length.toLocaleString()} chars`),
      button('Use as input', () => { src.value = s; run(); }, 'small'),
      button('Download', () => download(s, 'formatted.json', 'application/json'), 'small')));
  };
  src.addEventListener('input', debounce(run, 250));
  indent.onchange = run; sort.input.onchange = run;
  el.append(stack(src, row(field('Indent', indent), sort), status, out));
  if (ctx.q) { src.value = ctx.q; run(); }
}

// ------------------------------------------------------------------ CSV
export function parseCsv(text, delim = ',') {
  const rows = [];
  let rowv = [], cell = '', i = 0, q = false;
  while (i < text.length) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i += 2; continue; } q = false; i++; continue; }
      cell += c; i++; continue;
    }
    if (c === '"' && cell === '') { q = true; i++; continue; }
    if (c === delim) { rowv.push(cell); cell = ''; i++; continue; }
    if (c === '\r' && text[i + 1] === '\n') i++;
    if (c === '\n' || c === '\r') { rowv.push(cell); rows.push(rowv); rowv = []; cell = ''; i++; continue; }
    cell += c; i++;
  }
  if (q) throw new Error('A quoted field is never closed');
  if (cell !== '' || rowv.length) { rowv.push(cell); rows.push(rowv); }
  return rows;
}

function csvCell(v, delim) {
  if (v == null) return '';
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /["\r\n]/.test(s) || s.includes(delim) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj ?? {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length) flatten(v, key, out);
    else if (Array.isArray(v) && v.some(x => x && typeof x === 'object')) out[key] = JSON.stringify(v);
    else out[key] = Array.isArray(v) ? v.join('; ') : v;
  }
  return out;
}

function toCsv(data, delim) {
  const arr = Array.isArray(data) ? data : [data];
  const rows = arr.map(r => (r && typeof r === 'object' ? flatten(r) : { value: r }));
  const cols = [...new Set(rows.flatMap(r => Object.keys(r)))];
  return [cols.map(c => csvCell(c, delim)).join(delim), ...rows.map(r => cols.map(c => csvCell(r[c], delim)).join(delim))].join('\n');
}

function fromCsv(text, delim, header, types) {
  const rows = parseCsv(text, delim).filter(r => !(r.length === 1 && r[0] === ''));
  const conv = v => {
    if (!types) return v;
    if (/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(v) && !/^-?0\d/.test(v)) return Number(v);
    if (v === 'true' || v === 'false') return v === 'true';
    if (v === '' || v === 'null') return null;
    return v;
  };
  if (!header) return rows.map(r => r.map(conv));
  const [head, ...rest] = rows;
  return rest.map(r => Object.fromEntries(head.map((k, i) => [k || `col${i + 1}`, conv(r[i] ?? '')])));
}

export function convert(el, ctx) {
  const fmts = [['json', 'JSON'], ['yaml', 'YAML'], ['csv', 'CSV']];
  let from = 'json', to = 'yaml';
  const src = textarea({ rows: 14 });
  const out = output({ label: 'Result', wrap: false });
  const err = h('div');
  const delim = select([[',', 'Comma'], [';', 'Semicolon'], ['\t', 'Tab'], ['|', 'Pipe']], ',');
  const header = checkbox('First CSV row is a header', true);
  const types = checkbox('Detect numbers and booleans in CSV', true);
  const fromSel = segmented(fmts, from, v => { from = v; if (to === v) { to = fmts.find(f => f[0] !== v)[0]; toSel.set(to); } run(); });
  const toSel = segmented(fmts, to, v => { to = v; if (from === v) { from = fmts.find(f => f[0] !== v)[0]; fromSel.set(from); } run(); });
  const run = async () => {
    clear(err);
    const t = src.value;
    if (!t.trim()) return out.set('');
    let data;
    try {
      if (from === 'json') data = JSON.parse(t);
      else if (from === 'yaml') data = (await lib.yaml()).load(t);
      else data = fromCsv(t, delim.value, header.input.checked, types.input.checked);
    } catch (e) {
      out.set('');
      err.append(from === 'json' ? jsonError(t, e) : note(`Can't read ${from.toUpperCase()}: ${e.message}`, 'bad'));
      return;
    }
    try {
      if (to === 'json') out.set(JSON.stringify(data, null, 2));
      else if (to === 'yaml') out.set((await lib.yaml()).dump(data, { lineWidth: 120, noRefs: true }));
      else out.set(toCsv(data, delim.value));
    } catch (e) { out.set(''); err.append(note(e.message, 'bad')); }
  };
  src.addEventListener('input', debounce(run, 250));
  [delim, header.input, types.input].forEach(x => { x.onchange = run; });
  el.append(stack(
    row(field('From', fromSel), field('To', toSel), h('button', { class: 'btn small', type: 'button', onclick: () => {
      const res = out.pre.textContent; [from, to] = [to, from]; fromSel.set(from); toSel.set(to); if (res) src.value = res; run();
    } }, 'Swap ⇄')),
    src, row(field('CSV delimiter', delim), header, types), err, out));
  if (ctx.q) {
    src.value = ctx.q;
    const t = ctx.q.trim();
    from = /^[[{]/.test(t) ? 'json' : t.split('\n')[0].includes(',') && !t.includes(': ') ? 'csv' : 'yaml';
    to = from === 'json' ? 'yaml' : 'json';
    fromSel.set(from); toSel.set(to);
    run();
  }
}

// ------------------------------------------------------------------ timestamp
const ZONES = ['UTC', 'America/Chicago', 'America/New_York', 'America/Los_Angeles', 'Europe/London', 'Asia/Tokyo'];

function parseWhen(s) {
  s = s.trim();
  if (!s) return null;
  if (/^-?\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    const digits = s.replace(/^-/, '').split('.')[0].length;
    if (digits >= 17) return new Date(n / 1e6);       // ns
    if (digits >= 14) return new Date(n / 1e3);       // µs
    if (digits >= 12) return new Date(n);             // ms
    return new Date(n * 1000);                        // s
  }
  const d = new Date(s);
  return isNaN(d) ? undefined : d;
}

function rfc2822(d) {
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const mons = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const off = -d.getTimezoneOffset();
  const p = n => String(Math.abs(n)).padStart(2, '0');
  return `${days[d.getDay()]}, ${p(d.getDate())} ${mons[d.getMonth()]} ${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} ${off >= 0 ? '+' : '-'}${p(Math.trunc(off / 60))}${p(off % 60)}`;
}

export function timestamp(el, ctx) {
  const clock = h('div', { class: 'clock' });
  const clockMs = h('div', { class: 'hint mono' });
  const tick = () => { const n = Date.now(); clock.textContent = String(Math.floor(n / 1000)); clockMs.textContent = `${n} ms · ${new Date(n).toISOString()}`; };
  tick();
  const timer = setInterval(tick, 1000);
  const src = input({ placeholder: '1735689600, 1735689600000, 2026-01-01T00:00:00Z, "next friday"…' });
  const res = h('div');
  const run = () => {
    clear(res);
    const d = parseWhen(src.value);
    if (d === null) return;
    if (d === undefined) { res.append(note("Can't read that as a date or timestamp", 'bad')); return; }
    const fmtZ = tz => new Intl.DateTimeFormat(undefined, { timeZone: tz, dateStyle: 'full', timeStyle: 'long' }).format(d);
    res.append(card('Result', kv([
      ['Local', fmtZ(undefined)], ['ISO 8601', d.toISOString()], ['RFC 2822', rfc2822(d)], ['Relative', relTime(d.getTime())],
      ['Unix seconds', String(Math.floor(d.getTime() / 1000))], ['Unix ms', String(d.getTime())],
      ['Day of year', String(Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 864e5))],
    ])), card('Time zones', kv(ZONES.map(z => [z, fmtZ(z)]))));
  };
  src.addEventListener('input', debounce(run, 200));
  const picker = h('input', { class: 'input', type: 'datetime-local', step: 1 });
  const pickOut = h('div');
  picker.addEventListener('input', () => {
    const d = new Date(picker.value);
    clear(pickOut, isNaN(d) ? '' : kv([['Unix seconds', String(Math.floor(d / 1000))], ['Unix ms', String(+d)], ['ISO (UTC)', d.toISOString()]]));
  });
  el.append(stack(
    card('Now', row(h('div', null, clock, clockMs), button('Use now', () => { src.value = String(Math.floor(Date.now() / 1000)); run(); }, 'small'))),
    card('Convert', stack(src, res)),
    card('Date → timestamp', stack(field('Local date and time', picker), pickOut))));
  if (ctx.q) { src.value = ctx.q; run(); }
  return () => clearInterval(timer);
}

// ------------------------------------------------------------------ cron
export function cron(el, ctx) {
  const src = input({ class: 'input mono', placeholder: '*/15 9-17 * * MON-FRI', value: '0 3 * * *' });
  const res = h('div', { class: 'stack' });
  const presets = [['Every minute', '* * * * *'], ['Every 15 min', '*/15 * * * *'], ['Hourly', '0 * * * *'],
    ['Daily 3am', '0 3 * * *'], ['Weekdays 9am', '0 9 * * 1-5'], ['Sunday midnight', '0 0 * * 0'], ['1st of month', '0 0 1 * *']];
  const run = async () => {
    clear(res);
    const expr = src.value.trim();
    if (!expr) return;
    let runs;
    try { parseCron(expr); runs = nextRuns(expr, 10); } catch (e) { res.append(note(e.message, 'bad')); return; }
    let text = '';
    try { text = (await lib.cronstrue()).toString(expr, { use24HourTimeFormat: false, verbose: true }); } catch (e) { text = ''; }
    res.append(
      text ? h('div', { class: 'note ok', style: { fontSize: '15px' } }, text) : null,
      card('Next runs (your local time)', runs.length
        ? table(['#', 'When', 'In'], runs.map((d, i) => [i + 1, d.toLocaleString(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }), relTime(d.getTime())]))
        : note('This schedule never fires (for example, February 30).', 'warn')));
  };
  src.addEventListener('input', debounce(run, 200));
  el.append(stack(field('Expression', src, 'minute  hour  day-of-month  month  day-of-week, or @hourly / @daily / @weekly / @monthly / @yearly'),
    h('div', { class: 'btn-row' }, presets.map(([l, e]) => button(l, () => { src.value = e; run(); }, 'small'))), res));
  if (ctx.q) src.value = ctx.q;
  run();
}

// ------------------------------------------------------------------ regex
const WORKER_SRC = `self.onmessage = e => {
  const { pattern, flags, text, replace, limit } = e.data;
  let re;
  try { re = new RegExp(pattern, flags); } catch (err) { self.postMessage({ error: err.message }); return; }
  const matches = [];
  let truncated = false;
  if (re.global || re.sticky) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      matches.push({ index: m.index, text: m[0], groups: m.slice(1), named: m.groups || null });
      if (m[0] === '') re.lastIndex += (re.unicode && text.codePointAt(m.index) > 0xffff) ? 2 : 1;
      if (matches.length >= limit) { truncated = true; break; }
      if (!re.global) break;
    }
  } else {
    const m = re.exec(text);
    if (m) matches.push({ index: m.index, text: m[0], groups: m.slice(1), named: m.groups || null });
  }
  let replaced = null;
  if (replace !== null) { try { replaced = text.replace(re, replace); } catch (err) { replaced = 'Replace failed: ' + err.message; } }
  self.postMessage({ matches, truncated, replaced });
};`;
let workerUrl;

function runRegex(payload) {
  workerUrl ??= URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' }));
  return new Promise(resolve => {
    const w = new Worker(workerUrl);
    const t = setTimeout(() => { w.terminate(); resolve({ error: 'Gave up after 1.5 s: this pattern backtracks catastrophically on this text (nested quantifiers like (a+)+ are the usual cause).' }); }, 1500);
    w.onmessage = e => { clearTimeout(t); w.terminate(); resolve(e.data); };
    w.onerror = e => { clearTimeout(t); w.terminate(); resolve({ error: e.message }); };
    w.postMessage(payload);
  });
}

export function regex(el, ctx) {
  const pattern = input({ class: 'input mono', placeholder: '(\\d{1,3}\\.){3}\\d{1,3}' });
  const flagState = { g: true, i: false, m: true, s: false, u: false, y: false };
  const flagNames = { g: 'global', i: 'ignore case', m: 'multiline', s: 'dotAll', u: 'unicode', y: 'sticky' };
  const flagBoxes = Object.keys(flagState).map(f => {
    const c = checkbox(`${f}`, flagState[f], { title: flagNames[f] });
    c.title = flagNames[f];
    c.input.onchange = () => { flagState[f] = c.input.checked; run(); };
    return c;
  });
  const text = textarea({ rows: 8, placeholder: 'Test text' });
  const repl = input({ class: 'input mono', placeholder: 'Replacement ($1, $<name>, $&)' });
  const useRepl = checkbox('Replace');
  const view = h('div', { class: 'rx-text' });
  const status = h('div');
  const list = h('div');
  const replOut = output({ label: 'After replace', wrap: true });
  replOut.hidden = true;
  let seq = 0;
  const run = async () => {
    const my = ++seq;
    clear(status);
    const flags = Object.entries(flagState).filter(([, v]) => v).map(([k]) => k).join('');
    if (!pattern.value) { clear(view, text.value); clear(list); replOut.hidden = true; return; }
    const r = await runRegex({ pattern: pattern.value, flags, text: text.value, replace: useRepl.input.checked ? repl.value : null, limit: 5000 });
    if (my !== seq) return;
    if (r.error) { pattern.classList.add('invalid'); status.append(note(r.error, 'bad')); clear(view, text.value); clear(list); return; }
    pattern.classList.remove('invalid');
    // highlighted view (DOM nodes only; user text never goes through innerHTML)
    const nodes = [];
    let pos = 0;
    for (const m of r.matches) {
      if (m.index < pos) continue;
      nodes.push(text.value.slice(pos, m.index));
      nodes.push(h('mark', { title: `match at ${m.index}` }, m.text || '​'));
      pos = m.index + m.text.length;
    }
    nodes.push(text.value.slice(pos));
    clear(view, nodes);
    status.append(h('div', { class: 'btn-row' },
      badge(`${r.matches.length}${r.truncated ? '+' : ''} match${r.matches.length === 1 ? '' : 'es'}`, r.matches.length ? 'ok' : ''),
      r.truncated ? h('span', { class: 'hint' }, 'Stopped at 5,000 matches') : null,
      h('code', { class: 'faint' }, `/${pattern.value}/${flags}`)));
    const hasGroups = r.matches.some(m => m.groups.length);
    clear(list, r.matches.length ? table(['#', 'Index', 'Match', ...(hasGroups ? ['Groups'] : [])],
      r.matches.slice(0, 500).map((m, i) => [i + 1, m.index, m.text,
        ...(hasGroups ? [m.groups.map((g, gi) => `$${gi + 1}=${g ?? '∅'}`).join('  ') +
          (m.named ? '  ' + Object.entries(m.named).map(([k, v]) => `${k}=${v ?? '∅'}`).join('  ') : '')] : [])])) : null);
    replOut.hidden = r.replaced === null;
    if (r.replaced !== null) replOut.set(r.replaced);
  };
  const d = debounce(run, 200);
  [pattern, text, repl].forEach(x => x.addEventListener('input', d));
  useRepl.input.onchange = run;
  el.append(stack(
    field('Pattern', pattern), h('div', { class: 'btn-row' }, h('span', { class: 'field-label' }, 'Flags'), flagBoxes),
    field('Test text', text), status, view,
    row(useRepl, h('div', { style: { flex: '1 1 300px' } }, repl)), replOut, list));
  if (ctx.q) text.value = ctx.q;
  run();
}
