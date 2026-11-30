// Dev & ops tools: docker run -> compose, SQL / XML formatter, JSON diff. All in the browser.
import {
  h, card, field, row, stack, textarea, select, checkbox, button, badge, note, output, download,
  debounce, clear, lib, loadScript, grid2, segmented, copyText,
} from '/ui.js';
import { convert as runToCompose } from '/tools/lib/docker-run.js';
import { formatXml, minifyXml } from '/tools/lib/xmlfmt.js';
import { jsonDiff as diffJson, parseJson, typeOf } from '/tools/lib/jsondiff.js';

(function css() {
  if (document.getElementById('kit-devops-css')) return;
  document.head.append(h('style', { id: 'kit-devops-css' }, `
.jd-list { display: flex; flex-direction: column; gap: 4px; }
.jd-row { display: grid; grid-template-columns: 74px minmax(0, 1fr); gap: 10px; align-items: start; padding: 6px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--panel); }
.jd-row .p { font-family: var(--mono, ui-monospace, monospace); font-size: 12.5px; word-break: break-all; }
.jd-row .v { font-family: var(--mono, ui-monospace, monospace); font-size: 12.5px; color: var(--muted); white-space: pre-wrap; word-break: break-all; margin-top: 2px; }
.jd-row .v del { color: var(--bad); text-decoration: none; }
.jd-row .v ins { color: var(--ok); text-decoration: none; }
`));
})();

// ------------------------------------------------------------------ docker run -> compose
export function dockerCompose(el, ctx) {
  const src = textarea({ rows: 10, placeholder: 'docker run -d --name web -p 8080:80 -v ./site:/usr/share/nginx/html:ro --restart unless-stopped nginx:1.27' });
  const out = output({ label: 'docker-compose.yml', wrap: false });
  const status = h('div', { class: 'stack' });
  const run = async () => {
    clear(status);
    const t = src.value.trim();
    if (!t) return out.set('');
    let r;
    try { r = runToCompose(t); } catch (e) { out.set(''); status.append(note(e.message, 'bad')); return; }
    const yaml = await lib.yaml();
    const body = yaml.dump(r.compose, { lineWidth: -1, noRefs: true, quotingType: '"' });
    out.set(`# Converted from docker run by Kit. Consider adding \`name: <project>\` at the top so\n# renaming the folder can't orphan named volumes.\n${body}`);
    const n = Object.keys(r.compose.services).length;
    status.append(h('div', { class: 'btn-row' }, badge(`${n} service${n > 1 ? 's' : ''}`, 'ok'),
      button('Download', () => download(out.pre.textContent, 'docker-compose.yml', 'text/yaml'), 'small')));
    if (r.notes.length) status.append(note(h('div', null, h('strong', null, 'Not carried over'), h('ul', null, r.notes.map(x => h('li', null, x)))), 'warn'));
    if (r.skipped.length) status.append(h('div', { class: 'hint' }, `Skipped ${r.skipped.length} line${r.skipped.length > 1 ? 's' : ''} that ${r.skipped.length > 1 ? "aren't" : "isn't"} docker run: ${r.skipped.map(s => s.slice(0, 40)).join(' · ')}`));
    if (r.compose.networks) status.append(h('div', { class: 'hint' }, 'Networks are marked external: create them first (docker network create …) or remove external: true to let Compose create them.'));
  };
  src.addEventListener('input', debounce(run, 250));
  el.append(stack(src,
    h('div', { class: 'hint' }, 'Paste one or more docker run commands (line continuations, quotes and sudo are fine). Each becomes a service. Values in single quotes keep a literal $ as $$, so Compose does not interpolate it.'),
    status, out));
  if (ctx.q) { src.value = ctx.q; run(); }
}

// ------------------------------------------------------------------ SQL / XML formatter
const DIALECTS = [['sql', 'Standard SQL'], ['postgresql', 'PostgreSQL'], ['mysql', 'MySQL'], ['mariadb', 'MariaDB'],
  ['sqlite', 'SQLite'], ['transactsql', 'SQL Server (T-SQL)'], ['plsql', 'Oracle PL/SQL'], ['bigquery', 'BigQuery'],
  ['snowflake', 'Snowflake'], ['redshift', 'Redshift'], ['spark', 'Spark'], ['duckdb', 'DuckDB'], ['clickhouse', 'ClickHouse'],
  ['db2', 'DB2'], ['hive', 'Hive'], ['trino', 'Trino / Presto'], ['n1ql', 'N1QL (Couchbase)']];

function minifySql(s) {
  // Collapse whitespace outside strings/quoted identifiers; drop -- and /* */ comments.
  let out = '', i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < s.length && !(s[j] === c && s[j + 1] !== c)) j += s[j] === c ? 2 : 1;
      out += s.slice(i, j + 1); i = j + 1; continue;
    }
    if (c === '-' && s[i + 1] === '-') { while (i < s.length && s[i] !== '\n') i++; continue; }
    if (c === '/' && s[i + 1] === '*') { const j = s.indexOf('*/', i + 2); i = j < 0 ? s.length : j + 2; continue; }
    if (/\s/.test(c)) { while (i < s.length && /\s/.test(s[i])) i++; if (out && !/[\s(,]$/.test(out)) out += ' '; continue; }
    if ((c === ')' || c === ',') && out.endsWith(' ')) out = out.slice(0, -1);
    out += c; i++;
  }
  return out.trim();
}

export function formatter(el, ctx) {
  let mode = 'sql';
  const src = textarea({ rows: 12, placeholder: 'select a, b from t where x = 1' });
  const out = output({ label: 'Result', wrap: false });
  const status = h('div');
  const dialect = select(DIALECTS, 'sql');
  const kwCase = select([['upper', 'UPPER keywords'], ['lower', 'lower keywords'], ['preserve', 'Keep keyword case']], 'upper');
  const indent = select([['2', '2 spaces'], ['4', '4 spaces'], ['tab', 'Tab']], '2');
  const action = select([['format', 'Format'], ['minify', 'Minify']], 'format');
  const collapse = checkbox('Collapse empty elements (<a/>)', true);
  const keepComments = checkbox('Keep comments when minifying', false);
  const sqlOpts = row(field('Dialect', dialect), field('Keywords', kwCase));
  const xmlOpts = h('div', { class: 'row' }, collapse, keepComments);
  const placeholders = { sql: 'select a, b from t where x = 1', xml: '<root><item id="1">text</item></root>' };
  const modeSeg = segmented([['sql', 'SQL'], ['xml', 'XML']], 'sql', v => { mode = v; sync(); run(); });
  const sync = () => { sqlOpts.hidden = mode !== 'sql'; xmlOpts.hidden = mode !== 'xml'; src.placeholder = placeholders[mode]; };
  const run = async () => {
    clear(status);
    const t = src.value;
    if (!t.trim()) return out.set('');
    const ind = indent.value === 'tab' ? '\t' : ' '.repeat(+indent.value);
    try {
      let s;
      if (mode === 'sql') {
        if (action.value === 'minify') s = minifySql(t);
        else {
          const f = await loadScript('/vendor/sql-formatter.min.js', 'sqlFormatter');
          s = f.format(t, { language: dialect.value, keywordCase: kwCase.value, tabWidth: ind === '\t' ? 2 : ind.length, useTabs: ind === '\t' });
        }
      } else {
        s = action.value === 'minify' ? minifyXml(t, { keepComments: keepComments.input.checked }) : formatXml(t, { indent: ind, collapseEmpty: collapse.input.checked }).trimEnd();
      }
      out.set(s);
      status.append(h('div', { class: 'btn-row' }, mode === 'xml' ? badge('well-formed', 'ok') : null,
        h('span', { class: 'hint' }, `${s.length.toLocaleString()} chars`),
        button('Use as input', () => { src.value = s; run(); }, 'small'),
        button('Download', () => download(s, mode === 'sql' ? 'query.sql' : 'formatted.xml', mode === 'sql' ? 'application/sql' : 'application/xml'), 'small')));
    } catch (e) {
      out.set('');
      status.append(note(e.message.split('\n')[0].replace(/^Parse error/, 'Could not parse'), 'bad'));
    }
  };
  src.addEventListener('input', debounce(run, 250));
  [dialect, kwCase, indent, action].forEach(s => s.addEventListener('change', run));
  [collapse, keepComments].forEach(c => c.addEventListener('change', run));
  sync();
  el.append(stack(row(field('Language', modeSeg), field('Action', action), field('Indent', indent)), sqlOpts, xmlOpts, src, status, out,
    h('div', { class: 'hint' }, 'SQL formatting uses sql-formatter; XML is checked for well-formedness (matching tags, quoted attributes) but not against a schema. Text inside elements is never changed.')));
  if (ctx.params?.mode === 'xml' || (ctx.q && /^\s*</.test(ctx.q))) modeSeg.querySelectorAll('button')[1].click();
  if (ctx.q) { src.value = ctx.q; run(); }
}

// ------------------------------------------------------------------ JSON diff
const short = v => {
  const s = JSON.stringify(v);
  return s === undefined ? String(v) : s.length > 300 ? `${s.slice(0, 300)}…` : s;
};

export function jsonDiff(el, ctx) {
  const left = textarea({ rows: 12, placeholder: '{"before": true}' });
  const right = textarea({ rows: 12, placeholder: '{"after": true}' });
  const unordered = checkbox('Arrays of plain values are unordered (compare as sets)', false);
  const filter = segmented([['all', 'All'], ['added', 'Added'], ['removed', 'Removed'], ['changed', 'Changed']], 'all', () => render());
  const res = h('div', { class: 'stack' });
  let diffs = [];
  const render = () => {
    const list = filter.value === 'all' ? diffs : diffs.filter(d => d.op === filter.value);
    const nodes = list.slice(0, 2000).map(d => h('div', { class: 'jd-row' },
      badge(d.op, d.op === 'added' ? 'ok' : d.op === 'removed' ? 'bad' : 'warn'),
      h('div', { style: { minWidth: 0 } }, h('div', { class: 'p' }, d.path),
        h('div', { class: 'v' },
          d.op !== 'added' ? h('del', null, `− ${short(d.from)}`) : null,
          d.op === 'changed' ? '\n' : null,
          d.op !== 'removed' ? h('ins', null, `+ ${short(d.to)}`) : null,
          d.op === 'changed' && typeOf(d.from) !== typeOf(d.to) ? h('span', null, `   (${typeOf(d.from)} → ${typeOf(d.to)})`) : null))));
    const box = res.querySelector('.jd-list');
    if (box) clear(box, nodes.length ? nodes : h('div', { class: 'hint' }, 'Nothing in this filter.'));
  };
  const run = () => {
    clear(res);
    diffs = [];
    if (!left.value.trim() || !right.value.trim()) return;
    let a, b;
    try { a = parseJson(left.value, 'Left'); b = parseJson(right.value, 'Right'); }
    catch (e) { res.append(note(e.message, 'bad')); return; }
    diffs = diffJson(a, b, { unordered: unordered.input.checked });
    if (!diffs.length) { res.append(note('No differences (key order ignored).', 'ok')); return; }
    const c = { added: 0, removed: 0, changed: 0 };
    for (const d of diffs) c[d.op]++;
    const report = diffs.map(d => `${d.op === 'added' ? '+' : d.op === 'removed' ? '-' : '~'} ${d.path}${d.op === 'changed' ? `: ${short(d.from)} -> ${short(d.to)}` : `: ${short(d.op === 'added' ? d.to : d.from)}`}`).join('\n');
    res.append(
      h('div', { class: 'btn-row' }, badge(`${c.added} added`, 'ok'), badge(`${c.removed} removed`, 'bad'), badge(`${c.changed} changed`, 'warn'), filter,
        button('Copy as text', () => copyText(report), 'small')),
      diffs.length > 2000 ? note(`Showing the first 2,000 of ${diffs.length.toLocaleString()} differences.`, 'warn') : null,
      h('div', { class: 'jd-list' }));
    render();
  };
  [left, right].forEach(t => t.addEventListener('input', debounce(run, 300)));
  unordered.addEventListener('change', run);
  const swap = button('Swap', () => { [left.value, right.value] = [right.value, left.value]; run(); }, 'small');
  el.append(stack(
    grid2(field('Before', left), field('After', right)),
    h('div', { class: 'btn-row' }, unordered, swap),
    h('div', { class: 'hint' }, 'Compares structure, not text: object key order and formatting are ignored. Arrays compare position by position unless the set option is on.'),
    res));
  if (ctx.q) { left.value = ctx.q; }
}
