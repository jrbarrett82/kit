// Text tools: case/slug/lines/stats toolkit, diff, Markdown preview.
import {
  h, card, field, row, stack, textarea, select, checkbox, button, segmented, badge, kv,
  output, note, debounce, clear, lib, store, copyText,
} from '/ui.js';

(function css() {
  if (document.getElementById('kit-text-css')) return;
  document.head.append(h('style', { id: 'kit-text-css' }, `
.diff-view { white-space: pre-wrap; word-break: break-word; font-family: var(--mono); font-size: 12.5px; padding: 10px 12px;
  background: var(--panel-2); border: 1px solid var(--border); border-radius: 8px; max-height: 600px; overflow: auto; }
.diff-view .dl { display: block; padding: 0 6px; border-radius: 3px; }
.diff-view .dl.diff-add::before { content: "+ "; } .diff-view .dl.diff-del::before { content: "- "; }
.diff-view .dl.same::before { content: "  "; } .diff-view .dl.same { color: var(--muted); }
.diff-view .dl.diff-del { text-decoration: none; }
.md-frame { width: 100%; min-height: 420px; border: 1px solid var(--border); border-radius: 8px; background: #fff; }
.case-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 6px; }
`));
})();

// ------------------------------------------------------------------ toolkit
const words = s => s
  .replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
  .split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const cap = w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
const perLine = fn => s => s.split('\n').map(fn).join('\n');

export const CASES = {
  'UPPER CASE': s => s.toUpperCase(),
  'lower case': s => s.toLowerCase(),
  'Title Case': s => s.toLowerCase().replace(/(^|[\s\-–—(["'])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()),
  'Sentence case': s => s.toLowerCase().replace(/(^\s*|[.!?]\s+)(\p{L})/gu, (m, a, b) => a + b.toUpperCase()),
  camelCase: perLine(s => words(s).map((w, i) => (i ? cap(w) : w.toLowerCase())).join('')),
  PascalCase: perLine(s => words(s).map(cap).join('')),
  snake_case: perLine(s => words(s).map(w => w.toLowerCase()).join('_')),
  'kebab-case': perLine(s => words(s).map(w => w.toLowerCase()).join('-')),
  CONSTANT_CASE: perLine(s => words(s).map(w => w.toUpperCase()).join('_')),
  slugify: perLine(s => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')),
};

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const LINES = {
  'Sort A→Z': l => [...l].sort((a, b) => a.localeCompare(b)),
  'Sort Z→A': l => [...l].sort((a, b) => b.localeCompare(a)),
  'Natural sort': l => [...l].sort(collator.compare),
  'Sort by length': l => [...l].sort((a, b) => a.length - b.length),
  Reverse: l => [...l].reverse(),
  'Remove duplicates': l => [...new Set(l)],
  'Remove blank lines': l => l.filter(x => x.trim()),
  'Trim lines': l => l.map(x => x.trim()),
  Shuffle: l => {
    const a = [...l];
    for (let i = a.length - 1; i > 0; i--) {
      const r = new Uint32Array(1); crypto.getRandomValues(r);
      const j = r[0] % (i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  },
  'Number lines': l => l.map((x, i) => `${i + 1}. ${x}`),
};

export function textTools(el, ctx) {
  const src = textarea({ rows: 10, placeholder: 'Type or paste text' });
  const stats = h('div');
  const undo = [];
  const set = v => { undo.push(src.value); src.value = v; refresh(); };
  const refresh = () => {
    const v = src.value;
    const w = (v.match(/[\p{L}\p{N}'’-]+/gu) || []).length;
    const bytes = new TextEncoder().encode(v).length;
    clear(stats, kv([
      ['Characters', [...v].length.toLocaleString()], ['Without spaces', [...v.replace(/\s/g, '')].length.toLocaleString()],
      ['Words', w.toLocaleString()], ['Lines', (v ? v.split('\n').length : 0).toLocaleString()],
      ['Sentences', (v.match(/[^.!?]+[.!?]+/g) || []).length.toLocaleString()],
      ['UTF-8 bytes', bytes.toLocaleString()],
      ['Reading time', w ? `${Math.max(1, Math.round(w / 230))} min` : '0 min'],
    ], { keepEmpty: true }));
  };
  src.addEventListener('input', debounce(refresh, 150));
  const caseBtns = Object.entries(CASES).map(([k, fn]) => button(k, () => set(fn(src.value)), 'small'));
  const lineBtns = Object.entries(LINES).map(([k, fn]) => button(k, () => set(fn(src.value.split('\n')).join('\n')), 'small'));
  el.append(stack(src,
    h('div', { class: 'btn-row' },
      button('Copy', () => copyText(src.value), 'small primary'),
      button('Undo', () => { if (undo.length) { src.value = undo.pop(); refresh(); } }, 'small'),
      button('Clear', () => set(''), 'small danger')),
    row(card('Case', h('div', { class: 'case-grid' }, caseBtns)), card('Lines', h('div', { class: 'case-grid' }, lineBtns))),
    card('Stats', stats)));
  if (ctx.q) src.value = ctx.q;
  refresh();
}

// ------------------------------------------------------------------ diff
export function diff(el, ctx) {
  let mode = 'lines';
  const a = textarea({ rows: 12, placeholder: 'Original' });
  const b = textarea({ rows: 12, placeholder: 'Changed' });
  const ignoreWs = checkbox('Ignore whitespace');
  const ignoreCase = checkbox('Ignore case');
  const stats = h('div');
  const view = h('div', { class: 'diff-view' });
  const run = async () => {
    const Diff = await lib.diff();
    const A = a.value, B = b.value;
    if (!A && !B) { clear(view); clear(stats); return; }
    const opts = { ignoreWhitespace: ignoreWs.input.checked, ignoreCase: ignoreCase.input.checked };
    const parts = mode === 'lines' ? Diff.diffLines(A, B, { ...opts, newlineIsToken: false })
      : mode === 'words' ? (opts.ignoreWhitespace ? Diff.diffWords(A, B, opts) : Diff.diffWordsWithSpace(A, B, opts))
        : Diff.diffChars(A, B, opts);
    let add = 0, del = 0;
    const nodes = [];
    for (const p of parts) {
      const n = mode === 'lines' ? (p.count ?? p.value.split('\n').length) : p.value.length;
      if (p.added) add += n; else if (p.removed) del += n;
      if (mode === 'lines') {
        const lines = p.value.replace(/\n$/, '').split('\n');
        for (const l of lines) nodes.push(h('span', { class: `dl ${p.added ? 'diff-add' : p.removed ? 'diff-del' : 'same'}` }, l || ' '));
      } else {
        nodes.push(p.added || p.removed ? h('span', { class: p.added ? 'diff-add' : 'diff-del' }, p.value) : p.value);
      }
    }
    clear(view, nodes);
    const unit = mode === 'lines' ? 'lines' : mode === 'words' ? 'chars in words' : 'chars';
    clear(stats, h('div', { class: 'btn-row' }, add || del ? [badge(`+${add}`, 'ok'), badge(`−${del}`, 'bad'), h('span', { class: 'hint' }, unit)]
      : badge('identical', 'ok')));
  };
  const d = debounce(run, 250);
  [a, b].forEach(x => x.addEventListener('input', d));
  [ignoreWs, ignoreCase].forEach(c => { c.input.onchange = run; });
  el.append(stack(
    h('div', { class: 'split' }, field('Original', a), field('Changed', b)),
    row(segmented([['lines', 'Lines'], ['words', 'Words'], ['chars', 'Characters']], mode, v => { mode = v; run(); }),
      ignoreWs, ignoreCase, button('Swap ⇄', () => { [a.value, b.value] = [b.value, a.value]; run(); }, 'small')),
    stats, view));
  if (ctx.q) a.value = ctx.q;
  run();
}

// ------------------------------------------------------------------ markdown
const MD_STYLE = `body{font:15px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1f2328;margin:16px 20px;max-width:820px}
h1,h2{border-bottom:1px solid #d8dee4;padding-bottom:.3em}code{background:#f0f2f4;padding:.15em .35em;border-radius:4px;font-size:85%}
pre{background:#f6f8fa;padding:12px;border-radius:6px;overflow:auto}pre code{background:none;padding:0}
blockquote{margin:0;padding:0 1em;color:#59636e;border-left:.25em solid #d1d9e0}table{border-collapse:collapse}
td,th{border:1px solid #d1d9e0;padding:6px 12px}img{max-width:100%}a{color:#0969da}hr{border:0;border-top:1px solid #d1d9e0}`;

export function markdown(el, ctx) {
  const src = textarea({ rows: 22, placeholder: '# Hello\n\nWrite **Markdown** here.' });
  // sandbox="" = no scripts, no forms, no top navigation, unique origin.
  const frame = h('iframe', { class: 'md-frame', sandbox: '', title: 'Preview', referrerpolicy: 'no-referrer' });
  let html = '';
  const run = async () => {
    const { marked } = await lib.marked();
    html = marked.parse(src.value, { gfm: true, breaks: false });
    frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https:; style-src 'unsafe-inline'"><style>${MD_STYLE}</style></head><body>${html}</body></html>`;
    store.set('md-draft', src.value);
  };
  src.addEventListener('input', debounce(run, 250));
  el.append(stack(
    h('div', { class: 'btn-row' }, button('Copy HTML', () => copyText(html), 'small primary'),
      button('Copy Markdown', () => copyText(src.value), 'small'), h('span', { class: 'hint' }, 'Draft is saved in this browser')),
    h('div', { class: 'split' }, src, frame)));
  src.value = ctx.q || store.get('md-draft', '# Kit notes\n\n- Paste anything into the search box\n- **Bold**, _italic_, `code`\n\n| Tool | Where |\n|---|---|\n| DNS | Network |\n');
  run();
}
