// Next run times for 5-field cron expressions. Pure, no DOM.
// Supports *, lists, ranges, steps, month/day names, @hourly/@daily/@weekly/@monthly/@yearly/@annually/@midnight.
// Day-of-month and day-of-week use standard (Vixie) semantics: if both are restricted, a day
// matches when EITHER matches.
const MACROS = { '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *', '@monthly': '0 0 1 * *', '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@hourly': '0 * * * *' };
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const FIELDS = [
  { name: 'minute', min: 0, max: 59 }, { name: 'hour', min: 0, max: 23 }, { name: 'day of month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12, names: MONTHS, base: 1 }, { name: 'day of week', min: 0, max: 7, names: DAYS, base: 0 },
];

function num(tok, f) {
  const up = tok.toUpperCase();
  if (f.names) { const i = f.names.indexOf(up); if (i >= 0) return i + f.base; }
  if (!/^\d+$/.test(tok)) throw new Error(`Bad ${f.name} value "${tok}"`);
  const n = +tok;
  if (n < f.min || n > f.max) throw new Error(`${f.name} ${n} is outside ${f.min}-${f.max}`);
  return n;
}

function parseField(src, f) {
  const set = new Set();
  for (const part of src.split(',')) {
    if (!part) throw new Error(`Empty list item in ${f.name}`);
    let [range, step] = part.split('/');
    if (step !== undefined && !/^\d+$/.test(step)) throw new Error(`Bad step "${step}" in ${f.name}`);
    step = step === undefined ? 1 : +step;
    if (step < 1) throw new Error(`Step must be at least 1 in ${f.name}`);
    let lo, hi;
    if (range === '*' || range === '?') { lo = f.min; hi = f.max === 7 ? 6 : f.max; }
    else if (range.includes('-')) {
      const [a, b] = range.split('-');
      lo = num(a, f); hi = num(b, f);
      if (lo > hi) throw new Error(`Range ${range} runs backwards in ${f.name}`);
    } else { lo = num(range, f); hi = part.includes('/') ? (f.max === 7 ? 6 : f.max) : lo; }
    for (let v = lo; v <= hi; v += step) set.add(f.max === 7 && v === 7 ? 0 : v);
  }
  return set;
}

export function parseCron(expr) {
  let e = String(expr).trim().replace(/\s+/g, ' ');
  if (e.startsWith('@')) {
    if (!MACROS[e.toLowerCase()]) throw new Error(`Unknown macro ${e}`);
    e = MACROS[e.toLowerCase()];
  }
  const parts = e.split(' ');
  if (parts.length !== 5) throw new Error(`Expected 5 fields (minute hour day month weekday), got ${parts.length}`);
  const [minute, hour, dom, month, dow] = parts.map((p, i) => parseField(p, FIELDS[i]));
  const domStar = parts[2] === '*' || parts[2] === '?';
  const dowStar = parts[4] === '*' || parts[4] === '?';
  return { minute, hour, dom, month, dow, domStar, dowStar };
}

function dayMatches(c, d) {
  const domOk = c.dom.has(d.getDate()), dowOk = c.dow.has(d.getDay());
  if (c.domStar && c.dowStar) return true;
  if (c.domStar) return dowOk;
  if (c.dowStar) return domOk;
  return domOk || dowOk;
}

/** Next `count` run Dates strictly after `from` (local time). */
export function nextRuns(expr, count = 10, from = new Date()) {
  const c = typeof expr === 'string' ? parseCron(expr) : expr;
  const out = [];
  const d = new Date(from.getTime());
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 1);
  const limit = from.getTime() + 8 * 366 * 86400e3; // impossible dates (Feb 30) must terminate
  while (out.length < count && d.getTime() < limit) {
    if (!c.month.has(d.getMonth() + 1)) { d.setMonth(d.getMonth() + 1, 1); d.setHours(0, 0, 0, 0); continue; }
    if (!dayMatches(c, d)) { d.setDate(d.getDate() + 1); d.setHours(0, 0, 0, 0); continue; }
    if (!c.hour.has(d.getHours())) { d.setHours(d.getHours() + 1, 0, 0, 0); continue; }
    if (!c.minute.has(d.getMinutes())) { d.setMinutes(d.getMinutes() + 1, 0, 0); continue; }
    out.push(new Date(d.getTime()));
    d.setMinutes(d.getMinutes() + 1, 0, 0);
  }
  return out;
}
