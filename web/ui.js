// Shared UI helpers for Kit tool modules. No framework: tools build DOM with h().
//
// A tool module exports mount functions: `export function mount(el, ctx)` or named ones
// listed in tools/registry.js (`fn`). ctx = { id, q, params, setQuery(q) }. A mount may
// return a cleanup function, called when the user leaves the tool.

export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
    children.unshift(attrs);
    attrs = null;
  }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'multiple' || k === 'readOnly') el[k] = !!v;
    else if (k === 'html') el.innerHTML = v; // only for trusted, static markup (icons)
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function clear(el, ...children) {
  el.replaceChildren();
  append(el, children);
  return el;
}

// ------------------------------------------------------------------ layout pieces
/** A titled panel. */
export function card(title, ...children) {
  return h('section', { class: 'card' }, title ? h('h3', { class: 'card-title' }, title) : null, ...children);
}

/** Label + control (+ optional hint). */
export function field(label, control, hint) {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), control,
    hint ? h('span', { class: 'hint' }, hint) : null);
}

export const row = (...children) => h('div', { class: 'row' }, ...children);
export const stack = (...children) => h('div', { class: 'stack' }, ...children);
export const grid2 = (...children) => h('div', { class: 'grid2' }, ...children);

export function input(opts = {}) {
  return h('input', { class: 'input', type: 'text', spellcheck: 'false', autocomplete: 'off', ...opts });
}

export function textarea(opts = {}) {
  return h('textarea', { class: 'input mono', spellcheck: 'false', rows: 8, ...opts });
}

/** options: array of values or [value, label] pairs. */
export function select(options, value, attrs = {}) {
  return h('select', { class: 'input', ...attrs },
    options.map(o => {
      const [v, l] = Array.isArray(o) ? o : [o, o];
      return h('option', { value: v, selected: String(v) === String(value) }, l);
    }));
}

export function checkbox(label, checked = false, attrs = {}) {
  const box = h('input', { type: 'checkbox', checked, ...attrs });
  const el = h('label', { class: 'check' }, box, h('span', null, label));
  el.input = box;
  return el;
}

export function button(label, onclick, kind = '', attrs = {}) {
  return h('button', { class: `btn ${kind}`.trim(), type: 'button', onclick, ...attrs }, label);
}

/** Segmented control. Returns element with .value and fires onchange(value). */
export function segmented(options, value, onchange) {
  const el = h('div', { class: 'seg', role: 'tablist' });
  el.value = value;
  const render = () => clear(el, options.map(o => {
    const [v, l] = Array.isArray(o) ? o : [o, o];
    return h('button', {
      type: 'button', class: v === el.value ? 'on' : '', role: 'tab',
      onclick: () => { el.value = v; render(); onchange && onchange(v); },
    }, l);
  }));
  render();
  el.set = v => { el.value = v; render(); };
  return el;
}

/** Tabs: [{label, render: (el) => void}]. Renders lazily, keeps state per tab. */
export function tabs(list) {
  const bodies = list.map(() => null);
  const body = h('div', { class: 'tab-body' });
  let current = 0;
  const bar = segmented(list.map((t, i) => [i, t.label]), 0, i => show(i));
  function show(i) {
    current = i;
    if (!bodies[i]) { bodies[i] = h('div'); list[i].render(bodies[i]); }
    clear(body, bodies[i]);
  }
  show(0);
  const el = h('div', { class: 'tabs' }, bar, body);
  el.show = i => { bar.set(i); show(i); };
  return el;
}

export function badge(text, kind = '') {
  return h('span', { class: `badge ${kind}`.trim() }, text);
}

/** Key/value table. pairs: [[k, v], ...]; v may be a Node. Falsy values are skipped
 *  unless opts.keepEmpty. */
export function kv(pairs, opts = {}) {
  return h('table', { class: 'kv' }, h('tbody', null,
    pairs.filter(p => Array.isArray(p)).filter(([, v]) => opts.keepEmpty || (v !== undefined && v !== null && v !== '' &&
      !(Array.isArray(v) && !v.length)))
      .map(([k, v]) => h('tr', null, h('th', null, k),
        h('td', null, v instanceof Node ? v : Array.isArray(v) ? v.join(', ') : String(v))))));
}

/** Simple table. cols: [label], rows: [[cell]] */
export function table(cols, rows) {
  return h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' },
    h('thead', null, h('tr', null, cols.map(c => h('th', null, c)))),
    h('tbody', null, rows.map(r => h('tr', null, r.map(c => h('td', null, c instanceof Node ? c : String(c ?? ''))))))));
}

/** A read-only output block with a copy button. out.set(text) */
export function output(opts = {}) {
  const pre = h('pre', { class: `out ${opts.wrap === false ? '' : 'wrap'}`.trim() });
  const copy = h('button', { class: 'icon-btn copy', type: 'button', title: 'Copy', onclick: () => copyText(pre.textContent) }, iconCopy());
  const el = h('div', { class: 'out-wrap' }, opts.label ? h('div', { class: 'field-label' }, opts.label) : null, pre, copy);
  el.set = text => { pre.textContent = text ?? ''; el.classList.toggle('empty', !text); };
  el.pre = pre;
  el.set(opts.value || '');
  return el;
}

/** One-line value with copy button (for a grid of results). */
export function copyLine(label, value) {
  return h('div', { class: 'copyline' },
    h('span', { class: 'cl-label' }, label),
    h('code', { class: 'cl-value' }, value),
    h('button', { class: 'icon-btn', type: 'button', title: 'Copy', onclick: () => copyText(value) }, iconCopy()));
}

export function note(text, kind = 'info') {
  return h('div', { class: `note ${kind}` }, text);
}

export function iconCopy() {
  return h('span', { class: 'ico', html: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>' });
}

// ------------------------------------------------------------------ feedback
let toastHost;
export function toast(msg, kind = '') {
  toastHost ??= document.body.appendChild(h('div', { class: 'toasts', 'aria-live': 'polite' }));
  const t = toastHost.appendChild(h('div', { class: `toast ${kind}`.trim() }, msg));
  setTimeout(() => t.classList.add('out'), kind === 'error' ? 5000 : 2200);
  setTimeout(() => t.remove(), kind === 'error' ? 5400 : 2600);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = h('textarea', { style: { position: 'fixed', opacity: 0 } }, text);
    document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
  toast('Copied');
}

/** Disable a button and show a spinner while promise-returning fn runs. Errors -> toast. */
export async function busy(btn, fn) {
  const label = btn.textContent;
  btn.disabled = true;
  btn.classList.add('loading');
  try {
    return await fn();
  } catch (e) {
    toast(e.message || String(e), 'error');
    console.error(e);
  } finally {
    btn.disabled = false;
    btn.classList.remove('loading');
    btn.textContent = label;
  }
}

export function spinner(text = 'Working…') {
  return h('div', { class: 'spinner-line' }, h('span', { class: 'spin' }), text);
}

// ------------------------------------------------------------------ files
/** Drop zone + file picker. onFiles(File[]) */
export function fileDrop({ accept = '', multiple = false, label, onFiles }) {
  const picker = h('input', { type: 'file', accept, multiple, hidden: true,
    onchange: () => { if (picker.files.length) onFiles([...picker.files]); picker.value = ''; } });
  const el = h('div', { class: 'drop', tabindex: 0, role: 'button',
    onclick: () => picker.click(),
    onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); picker.click(); } },
    ondragover: e => { e.preventDefault(); el.classList.add('over'); },
    ondragleave: () => el.classList.remove('over'),
    ondrop: e => {
      e.preventDefault(); el.classList.remove('over');
      let files = [...e.dataTransfer.files];
      if (accept) files = files.filter(f => matchesAccept(f, accept));
      if (!files.length) return toast('That file type is not accepted here', 'error');
      onFiles(multiple ? files : files.slice(0, 1));
    },
  }, h('div', { class: 'drop-icon', html: '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>' }),
  h('div', { class: 'drop-label' }, label || (multiple ? 'Drop files here or click to choose' : 'Drop a file here or click to choose')),
  h('div', { class: 'hint' }, 'Files stay in your browser unless the tool says otherwise'), picker);
  el.pick = () => picker.click();
  return el;
}

function matchesAccept(file, accept) {
  return accept.split(',').map(s => s.trim().toLowerCase()).some(a =>
    a.startsWith('.') ? file.name.toLowerCase().endsWith(a)
      : a.endsWith('/*') ? file.type.startsWith(a.slice(0, -1)) : file.type === a);
}

export function download(data, filename, type = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const readBytes = file => file.arrayBuffer().then(b => new Uint8Array(b));
export const readText = file => file.text();

export function baseName(name) {
  return String(name || 'file').replace(/\.[^.]+$/, '');
}

// ------------------------------------------------------------------ formatting
export function fmtBytes(n) {
  if (n == null || isNaN(n)) return '';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i && n < 10 ? 1 : 0)} ${u[i]}`;
}

/** Accepts unix seconds, ms, or an ISO string. */
export function fmtDate(v) {
  if (v == null || v === '') return '';
  const d = typeof v === 'number' ? new Date(v < 1e12 ? v * 1000 : v) : new Date(v);
  if (isNaN(d)) return String(v);
  return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function relTime(v) {
  const d = typeof v === 'number' ? new Date(v < 1e12 ? v * 1000 : v) : new Date(v);
  if (isNaN(d)) return '';
  const s = (d - Date.now()) / 1000;
  const abs = Math.abs(s);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  for (const [unit, sec] of [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]]) {
    if (abs >= sec) return rtf.format(Math.round(s / sec), unit);
  }
  return rtf.format(Math.round(s), 'second');
}

export function debounce(fn, ms = 250) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// ------------------------------------------------------------------ network + libs
/** fetch JSON from Kit's API. Throws Error(detail) on non-2xx. */
export async function api(path, opts = {}) {
  const r = await fetch(path, { credentials: 'same-origin', ...opts });
  const type = r.headers.get('content-type') || '';
  const body = type.includes('json') ? await r.json().catch(() => null) : null;
  if (!r.ok) {
    const d = body?.detail;
    const msg = typeof d === 'string' ? d : Array.isArray(d) ? d.map(x => x.msg).join('; ') : `HTTP ${r.status}`;
    if (r.status === 401) throw new Error('Session expired: reload the page to sign in again');
    throw new Error(msg);
  }
  return body;
}

/** POST a file + fields, expect a file back. Returns {blob, headers}. */
export async function apiFile(path, fields) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (v instanceof Blob) fd.append(k, v, v.name || 'file');
    else if (v != null) fd.append(k, String(v));
  }
  const r = await fetch(path, { method: 'POST', body: fd, credentials: 'same-origin' });
  if (!r.ok) {
    const body = await r.json().catch(() => null);
    throw new Error(body?.detail || `HTTP ${r.status}`);
  }
  return { blob: await r.blob(), headers: r.headers };
}

const scripts = new Map();
/** Load a classic (UMD) script once; resolves to window[globalName]. */
export function loadScript(src, globalName) {
  if (!scripts.has(src)) {
    scripts.set(src, new Promise((res, rej) => {
      const s = h('script', { src });
      s.onload = () => res(globalName ? globalName.split('.').reduce((o, k) => o?.[k], window) : undefined);
      s.onerror = () => { scripts.delete(src); rej(new Error(`Could not load ${src}`)); };
      document.head.append(s);
    }));
  }
  return scripts.get(src);
}

// Vendored libraries (web/vendor, pinned in deps/package.json).
export const lib = {
  pdfLib: () => import('/vendor/pdf-lib.esm.min.js'),
  fflate: () => import('/vendor/fflate.js'),
  marked: () => import('/vendor/marked.esm.js'),
  exifr: () => import('/vendor/exifr.mjs'),
  yaml: () => loadScript('/vendor/js-yaml.min.js', 'jsyaml'),
  qrcode: () => loadScript('/vendor/qrcode.js', 'qrcode'),
  cronstrue: () => loadScript('/vendor/cronstrue.min.js', 'cronstrue'),
  bcrypt: () => loadScript('/vendor/bcrypt.min.js', 'dcodeIO.bcrypt'),
  diff: () => loadScript('/vendor/diff.min.js', 'Diff'),
  async pdfjs() {
    const m = await import('/vendor/pdf.min.mjs');
    m.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs';
    return m;
  },
};

/** Open a PDF with pdf.js. data: Uint8Array (a copy is passed, pdf.js detaches buffers). */
export async function openPdfJs(data, password) {
  const pdfjs = await lib.pdfjs();
  return pdfjs.getDocument({ data: data.slice(), password, isEvalSupported: false }).promise;
}

/** Render one pdf.js page to a canvas at the given scale. */
export async function renderPage(page, scale = 1, canvas = document.createElement('canvas')) {
  const vp = page.getViewport({ scale });
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
  return canvas;
}

/** Zip [{name, data: Uint8Array|string}] -> Blob */
export async function zip(files) {
  const { zipSync, strToU8 } = await lib.fflate();
  const obj = {};
  for (const f of files) obj[f.name] = typeof f.data === 'string' ? strToU8(f.data) : f.data;
  return new Blob([zipSync(obj, { level: 0 })], { type: 'application/zip' });
}

/** Parse "1-3, 5, 8-" into sorted 0-based page indexes within [0, count). */
export function parseRanges(spec, count) {
  const out = new Set();
  for (const part of String(spec).split(/[,\s]+/).filter(Boolean)) {
    const m = part.match(/^(\d*)\s*-\s*(\d*)$/);
    let a, b;
    if (m) { a = m[1] ? +m[1] : 1; b = m[2] ? +m[2] : count; }
    else if (/^\d+$/.test(part)) { a = b = +part; }
    else throw new Error(`Can't read page range "${part}"`);
    if (a < 1 || b > count || a > b) throw new Error(`Page range "${part}" is outside 1-${count}`);
    for (let i = a; i <= b; i++) out.add(i - 1);
  }
  return [...out].sort((x, y) => x - y);
}

// ------------------------------------------------------------------ storage
export const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem(`kit:${key}`); return v == null ? fallback : JSON.parse(v); }
    catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(`kit:${key}`, JSON.stringify(value)); } catch { /* private mode */ }
  },
};
