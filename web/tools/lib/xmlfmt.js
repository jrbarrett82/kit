// XML pretty-printer / minifier with well-formedness errors (pure, no DOM).
// Tested by tests/xmlfmt.test.mjs.

export class XmlError extends Error {
  constructor(message, line, col) { super(`Line ${line}, column ${col}: ${message}`); this.line = line; this.col = col; this.reason = message; }
}

function lineCol(src, idx) {
  let line = 1, last = -1;
  for (let i = 0; i < idx && i < src.length; i++) if (src[i] === '\n') { line++; last = i; }
  return [line, idx - last];
}

const NAME = /^[A-Za-z_:][\w:.-]*/;

/** Parse into a tree: {type: 'root'|'el'|'text'|'comment'|'cdata'|'pi'|'doctype', ...}. */
export function parseXml(src) {
  const fail = (msg, idx) => { const [l, c] = lineCol(src, idx); throw new XmlError(msg, l, c); };
  const root = { type: 'root', children: [] };
  const stack = [root];
  let i = 0;
  const top = () => stack[stack.length - 1];
  const until = (end, from, what) => { const j = src.indexOf(end, from); if (j < 0) fail(`Unclosed ${what}`, from); return j; };
  while (i < src.length) {
    if (src[i] !== '<') {
      const j = src.indexOf('<', i);
      const end = j < 0 ? src.length : j;
      const text = src.slice(i, end);
      if (stack.length === 1 && text.trim()) fail('Text outside the root element', i + text.search(/\S/));
      top().children.push({ type: 'text', text });
      i = end; continue;
    }
    if (src.startsWith('<!--', i)) {
      const j = until('-->', i + 4, 'comment');
      top().children.push({ type: 'comment', raw: src.slice(i, j + 3) }); i = j + 3; continue;
    }
    if (src.startsWith('<![CDATA[', i)) {
      if (stack.length === 1) fail('CDATA outside the root element', i);
      const j = until(']]>', i + 9, 'CDATA section');
      top().children.push({ type: 'cdata', raw: src.slice(i, j + 3) }); i = j + 3; continue;
    }
    if (src.startsWith('<?', i)) {
      const j = until('?>', i + 2, 'processing instruction');
      top().children.push({ type: 'pi', raw: src.slice(i, j + 2) }); i = j + 2; continue;
    }
    if (/^<!DOCTYPE/i.test(src.slice(i, i + 9))) {
      let j = i + 9, depth = 0;
      for (; j < src.length; j++) {
        if (src[j] === '[') depth++;
        else if (src[j] === ']') depth--;
        else if (src[j] === '>' && depth <= 0) break;
      }
      if (j >= src.length) fail('Unclosed DOCTYPE', i);
      top().children.push({ type: 'doctype', raw: src.slice(i, j + 1) }); i = j + 1; continue;
    }
    if (src[i + 1] === '/') {
      const m = src.slice(i + 2).match(NAME);
      if (!m) fail('Bad closing tag', i);
      const j = until('>', i + 2, 'closing tag');
      if (src.slice(i + 2 + m[0].length, j).trim()) fail(`Bad closing tag </${m[0]}>`, i);
      const open = top();
      if (open.type !== 'el') fail(`</${m[0]}> has no matching opening tag`, i);
      if (open.name !== m[0]) {
        const [l] = lineCol(src, open.pos);
        fail(`</${m[0]}> does not match <${open.name}> opened on line ${l}`, i);
      }
      stack.pop(); i = j + 1; continue;
    }
    // Opening or self-closing tag; attribute values may contain '>'.
    const m = src.slice(i + 1).match(NAME);
    if (!m) fail("A '<' that doesn't start a tag (escape it as &lt;)", i);
    let j = i + 1 + m[0].length, q = null;
    for (; j < src.length; j++) {
      const c = src[j];
      if (q) { if (c === q) q = null; }
      else if (c === '"' || c === "'") q = c;
      else if (c === '>' || c === '<') break;
    }
    if (j >= src.length || src[j] === '<') fail(`Unclosed tag <${m[0]}`, i);
    let inner = src.slice(i + 1 + m[0].length, j);
    const selfClose = inner.endsWith('/');
    if (selfClose) inner = inner.slice(0, -1);
    const attrs = [];
    const seen = new Set();
    const re = /\s*([A-Za-z_:][\w:.-]*)\s*=\s*("[^"]*"|'[^']*')|\s*(\S+)/g;
    let a;
    while ((a = re.exec(inner))) {
      if (a[3]) fail(`Bad attribute "${a[3].slice(0, 30)}" in <${m[0]}> (values need quotes)`, i);
      if (seen.has(a[1])) fail(`Duplicate attribute ${a[1]} in <${m[0]}>`, i);
      seen.add(a[1]);
      attrs.push(`${a[1]}=${a[2]}`);
    }
    if (stack.length === 1 && root.children.some(c => c.type === 'el')) fail(`Second root element <${m[0]}> (XML allows only one)`, i);
    const el = { type: 'el', name: m[0], attrs, children: [], pos: i };
    top().children.push(el);
    if (!selfClose) stack.push(el);
    i = j + 1;
  }
  if (stack.length > 1) { const el = top(); fail(`<${el.name}> is never closed`, el.pos); }
  if (!root.children.some(c => c.type === 'el')) fail('No root element', 0);
  return root;
}

const openTag = (el, close) => `<${el.name}${el.attrs.length ? ' ' + el.attrs.join(' ') : ''}${close ? '/>' : '>'}`;
const isBlank = n => n.type === 'text' && !n.text.trim();

function inline(el, opts) {
  // Serialize an element with no line breaks added (used for mixed content).
  if (!el.children.length) return opts.collapseEmpty ? openTag(el, true) : `${openTag(el)}</${el.name}>`;
  return openTag(el) + el.children.map(c => (c.type === 'el' ? inline(c, opts) : c.type === 'text' ? c.text : c.raw)).join('') + `</${el.name}>`;
}

/** Pretty-print. opts: {indent: '  ', collapseEmpty: true}. Text in text-only and mixed-content
 *  elements is kept exactly; only whitespace between tags changes. */
export function formatXml(src, opts = {}) {
  const o = { indent: '  ', collapseEmpty: true, ...opts };
  const out = [];
  const walk = (nodes, depth) => {
    const pad = o.indent.repeat(depth);
    for (const n of nodes) {
      if (isBlank(n)) continue;
      if (n.type === 'text') { out.push(pad + n.text.trim()); continue; }
      if (n.type !== 'el') { out.push(pad + n.raw); continue; }
      const kids = n.children.filter(c => !isBlank(c));
      if (!kids.length) { out.push(pad + (o.collapseEmpty ? openTag(n, true) : `${openTag(n)}</${n.name}>`)); continue; }
      const mixed = n.children.some(c => c.type === 'text' && c.text.trim()) || n.children.some(c => c.type === 'cdata');
      if (mixed) { out.push(pad + inline(n, o)); continue; }
      out.push(pad + openTag(n));
      walk(n.children, depth + 1);
      out.push(`${pad}</${n.name}>`);
    }
  };
  walk(parseXml(src).children, 0);
  return out.join('\n') + '\n';
}

/** Minify: drop whitespace between tags (and comments unless keepComments). */
export function minifyXml(src, opts = {}) {
  const walk = nodes => nodes.map(n => {
    if (n.type === 'text') return n.text.trim() ? n.text : '';
    if (n.type === 'comment') return opts.keepComments ? n.raw : '';
    if (n.type !== 'el') return n.raw;
    const mixed = n.children.some(c => c.type === 'text' && c.text.trim());
    if (!n.children.length) return openTag(n, true);
    return openTag(n) + (mixed ? n.children.map(c => (c.type === 'el' ? walk([c]) : c.type === 'text' ? c.text : c.type === 'comment' && !opts.keepComments ? '' : c.raw)).join('') : walk(n.children)) + `</${n.name}>`;
  }).join('');
  return walk(parseXml(src).children);
}
