// Edit & sign PDF: place signatures, initials, text, dates, marks, whiteout, highlights and
// images on pages, fill AcroForm fields, and export with everything drawn into the page.
//
// Items live in "view space" points (see lib/edit-geom.js): the page as displayed at scale 1,
// origin top-left. Zooming only changes the CSS scale; export maps view space to PDF user
// space through the page's /Rotate and crop box.
import { h, clear, button, select, checkbox, fileDrop, note, toast, download, readBytes, baseName, lib, store, busy, spinner } from '/ui.js';
import * as G from './lib/edit-geom.js';
import { openSignatureDialog } from './lib/edit-sign.js';
import * as AF from './lib/acroform-js.js';

const PX_PER_PT = 96 / 72;
const ZOOMS = [['fit', 'Fit width'], ['0.5', '50%'], ['0.75', '75%'], ['1', '100%'], ['1.25', '125%'], ['1.5', '150%'], ['2', '200%']];
const FONTS = { Helvetica: 'Helvetica, Arial, sans-serif', Times: '"Times New Roman", Times, serif', Courier: '"Courier New", Courier, monospace' };
// Baseline offset from a line box's top, as a fraction of font size, for line-height 1.2 in
// the DOM fonts above. Lets the exported text land where the on-screen text was.
const BASELINE = { Helvetica: 0.946, Times: 0.938, Courier: 0.866 };
const LINE_H = 1.2;
const DATE_FORMATS = [['us', 'MM/DD/YYYY'], ['eu', 'DD/MM/YYYY'], ['iso', 'YYYY-MM-DD'], ['long', 'Mon D, YYYY']];
const TOOLS = [
  ['select', 'Select', '<path d="M5 3l14 8-6 2-3 6z"/>'],
  ['signature', 'Signature', '<path d="M3 17c3 0 4-9 7-9s-1 9 2 9 3-4 5-4 2 3 4 3"/><path d="M3 21h18"/>'],
  ['initials', 'Initials', '<path d="M5 17V7l4 10V7M14 7v10h5"/>'],
  ['text', 'Text', '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>'],
  ['date', 'Date', '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'],
  ['check', 'Check', '<path d="m4 12 5 5L20 6"/>'],
  ['cross', 'Cross', '<path d="M6 6l12 12M18 6 6 18"/>'],
  ['whiteout', 'Whiteout', '<rect x="3" y="7" width="18" height="10" rx="1"/>'],
  ['highlight', 'Highlight', '<path d="m9 11 6-6 4 4-6 6zM9 11l-4 4v3h3l5-3"/>'],
  ['line', 'Line', '<path d="M4 18 20 6"/>'],
  ['image', 'Image', '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>'],
];
const icon = p => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
const CHECK_PTS = [[0.14, 0.55], [0.4, 0.82], [0.88, 0.18]];

const CSS = `
.pe-bar { position: sticky; top: var(--top-h); z-index: 12; display: flex; flex-wrap: wrap; gap: 6px; align-items: center;
  padding: 8px; margin-bottom: 12px; background: var(--panel); border: 1px solid var(--border); border-radius: var(--radius); box-shadow: var(--shadow); }
.pe-bar .btn.on { background: var(--accent-soft); border-color: var(--accent); color: var(--accent); }
.pe-bar .btn .ico, .pe-bar .btn > span:first-child { display: inline-grid; }
.pe-bar .pe-sep { width: 1px; align-self: stretch; background: var(--border); margin: 0 2px; }
.pe-bar select.input { width: auto; height: 28px; padding: 0 24px 0 8px; font-size: 12.5px; }
.pe-body { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 14px; align-items: start; }
.pe-side { position: sticky; top: calc(var(--top-h) + 72px); max-height: calc(100vh - var(--top-h) - 90px); overflow: auto; }
.pe-viewer { background: var(--panel-2); border: 1px solid var(--border); border-radius: var(--radius); padding: 16px; overflow-x: auto; min-width: 0; }
.pe-pages { display: flex; flex-direction: column; align-items: center; gap: 6px; width: max-content; min-width: 100%; }
.pe-page { position: relative; background: #fff; box-shadow: 0 1px 4px rgba(0,0,0,.25); flex: none; }
.pe-page > canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
.pe-plabel { font-size: 12px; color: var(--faint); margin-bottom: 10px; }
.pe-layer { position: absolute; inset: 0; touch-action: none; }
.pe-layer.armed { cursor: crosshair; }
.pe-item { position: absolute; box-sizing: border-box; touch-action: none; cursor: move; }
.pe-item.sel { outline: 1.5px dashed var(--accent); outline-offset: 2px; }
.pe-item img { width: 100%; height: 100%; display: block; pointer-events: none; user-select: none; }
.pe-item svg { width: 100%; height: 100%; display: block; overflow: visible; pointer-events: none; }
.pe-item.t-whiteout { background: #fff; }
.pe-item.t-whiteout.sel { box-shadow: inset 0 0 0 1px #c9d0da; }
.pe-item.t-highlight { mix-blend-mode: multiply; }
.pe-text:empty::before { content: 'Type here'; color: #94a3b8; }
.pe-text { white-space: pre; line-height: ${LINE_H}; outline: none; min-width: 4px; color: #000; cursor: inherit; }
.pe-item.editing { cursor: text; }
.pe-item.editing .pe-text { cursor: text; background: rgba(45, 212, 191, .08); }
.pe-handle { position: absolute; right: -7px; bottom: -7px; width: 12px; height: 12px; border-radius: 3px; background: var(--accent);
  border: 2px solid var(--panel); cursor: nwse-resize; display: none; touch-action: none; }
.pe-item.sel .pe-handle { display: block; }
.pe-widget { position: absolute; border: 1px dashed #3b82f6; background: rgba(59, 130, 246, .10); border-radius: 2px; overflow: hidden;
  font: 11px/1.15 Helvetica, Arial, sans-serif; color: #1e3a8a; display: flex; align-items: center; padding: 0 2px; white-space: nowrap; }
.pe-widget.focus { background: #dbe7fe; border-style: solid; }
.pe-widget { background: #eef4ff; padding: 0; }
.pe-widget.ro { background: rgba(148, 163, 184, .25); }
.pe-wctl { all: unset; box-sizing: border-box; width: 100%; height: 100%; padding: 0 3px; font: inherit; color: #0f172a;
  background: transparent; cursor: text; touch-action: auto; }
textarea.pe-wctl { padding: 2px 3px; white-space: pre-wrap; overflow: auto; resize: none; }
button.pe-wctl { cursor: pointer; text-align: center; font-weight: 700; line-height: 1; display: flex; align-items: center; justify-content: center; }
.pe-widget.k-signature button.pe-wctl { font-weight: 600; font-size: 11px; color: #1d4ed8; }
select.pe-wctl { cursor: pointer; appearance: auto; -webkit-appearance: menulist; padding: 0 2px; }
select[multiple].pe-wctl { -webkit-appearance: listbox; appearance: auto; overflow: auto; }
.pe-wctl:disabled { cursor: not-allowed; color: #475569; }
.pe-widget.calc { background: #f1f5f9; }
.pe-widget { color-scheme: light; }
.pe-widget.invalid { border: 2px solid #dc2626; background: #fef2f2; }
.pe-ferr { color: var(--bad, #dc2626); font-size: 12px; margin-top: 4px; }
.pe-problems { margin: 8px 0 0 18px; display: grid; gap: 4px; }
.linklike { all: unset; color: var(--accent); cursor: pointer; text-decoration: underline; font-weight: 600; } /* the page is paper: keep native dropdowns light in dark mode */
.pe-widget.k-button { background: transparent; border-style: dotted; }
.pe-widget.k-button:hover { background: rgba(59, 130, 246, .12); }
.pe-widget.k-button .pe-wctl { cursor: pointer; }
.pe-widget.gone { background: repeating-linear-gradient(45deg, #f1f5f9 0 6px, #e2e8f0 6px 12px); border-color: #94a3b8;
  color: #64748b; font: italic 11px Helvetica, Arial, sans-serif; justify-content: center; }
.pe-widget.calc .pe-wctl { cursor: default; font-weight: 600; }
.pe-hide-widgets .pe-widget { display: none; }
.pe-fields .pe-f { padding: 8px 0; border-top: 1px solid var(--border); }
.pe-fields .pe-f:first-child { border-top: 0; }
.pe-fields .pe-f.focus .field-label { color: var(--accent); }
.pe-fields .pe-fname { font-size: 12px; font-weight: 600; color: var(--muted); overflow-wrap: anywhere; display: flex; gap: 6px; align-items: center; margin-bottom: 4px; }
.pe-fields .pe-fname button { margin-left: auto; }
.pe-props .stack { gap: 10px; }
.pe-props input[type=number] { width: 80px; }
.pe-backdrop { position: fixed; inset: 0; background: rgba(10, 14, 20, .55); z-index: 200; display: grid; place-items: center; padding: 16px; }
.pe-modal { width: min(680px, 100%); max-height: calc(100vh - 32px); overflow: auto; background: var(--panel); border: 1px solid var(--border);
  border-radius: 14px; box-shadow: var(--shadow); padding: 16px; display: flex; flex-direction: column; gap: 12px; }
.pe-modal-head { display: flex; align-items: center; justify-content: space-between; }
.pe-modal-head h3 { font-size: 16px; }
.pe-modal-foot { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.pe-pad-wrap { position: relative; border: 1px solid var(--border-strong); border-radius: 10px; background: #fff; overflow: hidden; }
.pe-pad { display: block; width: 100%; aspect-ratio: 3 / 1; touch-action: none; cursor: crosshair; }
.pe-pad-line { position: absolute; left: 6%; right: 6%; bottom: 24%; border-bottom: 1px solid #cbd5e1; pointer-events: none; }
.pe-type-preview { display: block; width: 100%; max-height: 260px; object-fit: contain; }
.pe-checker { background-color: #fff; background-image: linear-gradient(45deg, #eef1f5 25%, transparent 25%), linear-gradient(-45deg, #eef1f5 25%, transparent 25%),
  linear-gradient(45deg, transparent 75%, #eef1f5 75%), linear-gradient(-45deg, transparent 75%, #eef1f5 75%);
  background-size: 16px 16px; background-position: 0 0, 0 8px, 8px -8px, -8px 0; }
.pe-ink { width: 24px; height: 24px; border-radius: 50%; border: 2px solid var(--panel); box-shadow: 0 0 0 1px var(--border-strong); cursor: pointer; padding: 0; }
.pe-ink.on { box-shadow: 0 0 0 2px var(--accent); }
.pe-saved { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 10px; }
.pe-saved-item { border: 1px solid var(--border); border-radius: 10px; padding: 8px; display: flex; flex-direction: column; gap: 6px; }
.pe-saved-use { border: 1px solid var(--border); border-radius: 8px; height: 80px; display: grid; place-items: center; cursor: pointer; padding: 6px; }
.pe-saved-use:hover { border-color: var(--accent); }
.pe-saved-use img { max-width: 100%; max-height: 66px; }
.pe-status { font-size: 12px; color: var(--faint); }
@media (max-width: 1100px) {
  .pe-body { grid-template-columns: minmax(0, 1fr); }
  .pe-side { position: static; max-height: none; }
  .pe-bar .btn .pe-lbl { display: none; }
}
@media (max-width: 860px) { .pe-bar { top: var(--top-h); } .pe-viewer { padding: 8px; } }
`;

function injectCss() {
  if (!document.getElementById('pe-css')) document.head.append(h('style', { id: 'pe-css' }, CSS));
}

const uid = () => Math.random().toString(36).slice(2, 10);
const hexToRgb = hex => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  const n = m ? parseInt(m[1], 16) : 0;
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
};

function fmtDate(fmt, d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  if (fmt === 'eu') return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
  if (fmt === 'iso') return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  if (fmt === 'long') return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  return `${p(d.getMonth() + 1)}/${p(d.getDate())}/${d.getFullYear()}`;
}

function dataUrlBytes(url) {
  const b64 = url.slice(url.indexOf(',') + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function fileToDataUrl(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(new Error('Could not read the file'));
    r.readAsDataURL(file);
  });
}

/** Any image file -> {src (png/jpeg data URL), w, h}. Non-PNG/JPEG are converted to PNG. */
async function loadImageFile(file) {
  let src = await fileToDataUrl(file);
  const img = await new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => rej(new Error('That image could not be read'));
    im.src = src;
  });
  const big = Math.max(img.naturalWidth, img.naturalHeight) > 3000;
  if (!/^data:image\/(png|jpeg)/.test(src) || big) {
    const s = big ? 3000 / Math.max(img.naturalWidth, img.naturalHeight) : 1;
    const c = h('canvas', { width: Math.round(img.naturalWidth * s), height: Math.round(img.naturalHeight * s) });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    src = /^data:image\/jpeg/.test(src) ? c.toDataURL('image/jpeg', 0.92) : c.toDataURL('image/png');
  }
  return { src, w: img.naturalWidth, h: img.naturalHeight };
}

// ====================================================================== mount
export function mount(el) {
  injectCss();
  const S = {
    file: null, bytes: null, pdf: null, pages: [], items: [], sel: null, editing: null,
    tool: 'select', asset: null, zoom: store.get('peZoom', 'fit'), scale: 1,
    undo: [], redo: [], fields: [], fieldVals: new Map(), dirtyFields: new Set(), focusField: null,
    dateFmt: store.get('peDateFmt', 'us'), changed: false, destroyed: false,
  };
  const listeners = [];
  const on = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); listeners.push([target, type, fn, opts]); };
  let io = null, ro = null;
  const visible = new Set();

  const root = h('div', { class: 'pe' });
  clear(el, root);
  showDrop();

  function showDrop(msg) {
    clear(root, msg || null, fileDrop({ accept: 'application/pdf,.pdf', label: 'Drop a PDF to edit, fill or sign', onFiles: ([f]) => load(f) }),
      h('p', { class: 'hint', style: { marginTop: '10px' } },
        'Everything happens in your browser: the PDF is never uploaded. Signatures you save are kept in this browser only.'));
  }

  // ------------------------------------------------------------------ load
  async function load(file) {
    clear(root, spinner(`Opening ${file.name}…`));
    try {
      const bytes = await readBytes(file);
      PDFLibMod = await lib.pdfLib();
      const { PDFDocument } = PDFLibMod;
      let libDoc;
      try {
        libDoc = await PDFDocument.load(bytes.slice(), { updateMetadata: false });
      } catch (e) {
        if (/encrypt/i.test(e.message)) {
          return showDrop(h('div', { class: 'note warn', style: { marginBottom: '12px' } },
            'This PDF is encrypted, so it can\'t be edited directly. Remove the password first with ',
            h('a', { href: '#/pdf-unlock' }, 'Unlock PDF'), ', then open the unlocked copy here.'));
        }
        throw e;
      }
      let pdf;
      try {
        const pdfjs = await lib.pdfjs();
        pdf = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
      } catch (e) {
        if (e?.name === 'PasswordException') {
          return showDrop(h('div', { class: 'note warn', style: { marginBottom: '12px' } }, 'This PDF needs a password. ',
            h('a', { href: '#/pdf-unlock' }, 'Unlock it'), ' first.'));
        }
        throw e;
      }
      if (S.pdf) S.pdf.destroy();
      Object.assign(S, { file, bytes, pdf, pages: [], items: [], sel: null, editing: null, undo: [], redo: [],
        fields: [], fieldVals: new Map(), dirtyFields: new Set(), changed: false, tool: 'select', asset: null });
      for (let i = 0; i < pdf.numPages; i++) {
        const p = await pdf.getPage(i + 1);
        const view = [...p.view], rot = G.normRot(p.rotate);
        S.pages.push({ index: i, view, rot, ...G.viewSize(view, rot), rendered: 0, pending: 0, task: null });
      }
      readFields(libDoc);
      buildUi();
    } catch (e) {
      console.error(e);
      showDrop(note(`Could not open that PDF: ${e.message}`, 'bad'));
    }
  }

  function readFields(libDoc) {
    let form;
    try { form = libDoc.getForm(); } catch { return; }
    const refIndex = new Map();
    libDoc.getPages().forEach((pg, i) => refIndex.set(pg.ref.toString(), i));
    const annotPage = new Map();
    libDoc.getPages().forEach((pg, i) => {
      const annots = pg.node.Annots();
      if (annots) for (let k = 0; k < annots.size(); k++) annotPage.set(annots.get(k).toString(), i);
    });
    S.origVals = new Map();
    S.buttons = [];
    const refName = new Map();
    for (const f of form.getFields()) {
      refName.set(f.acroField.ref.toString(), f.getName());
      for (const w of f.acroField.getWidgets()) {
        const ref = libDoc.context.getObjectRef(w.dict);
        if (ref) refName.set(ref.toString(), f.getName());
      }
    }
    for (const f of form.getFields()) {
      const isButton = f instanceof PDFLibMod.PDFButton;
      const kind = isButton ? 'button' : fieldKind(f);
      if (!kind) continue;
      const widgets = [];
      for (const [idx, w] of f.acroField.getWidgets().entries()) {
        let page = -1;
        const pref = w.P();
        if (pref && refIndex.has(pref.toString())) page = refIndex.get(pref.toString());
        if (page < 0) {
          const ref = libDoc.context.getObjectRef(w.dict);
          if (ref && annotPage.has(ref.toString())) page = annotPage.get(ref.toString());
        }
        if (page < 0) continue;
        const r = w.getRectangle();
        let on = null;
        try { on = w.getOnValue()?.decodeText?.() ?? null; } catch { /* no appearance states */ }
        let hidden = false;
        try { hidden = ((w.dict.lookup(PDFLibMod.PDFName.of('F'))?.asNumber?.() ?? 0) & 2) !== 0; } catch { /* no flags */ }
        widgets.push({ idx, page, on, hidden, hidden0: hidden, rect: { x: r.x, y: r.y, width: r.width, height: r.height } });
      }
      if (isButton) {
        // copies of one button can carry different actions, so read each widget's own
        const all = f.acroField.getWidgets();
        for (const w of widgets) {
          const action = buttonAction([all[w.idx].dict, f.acroField.dict], refName, f.getName(), refIndex);
          if (action) S.buttons.push({ name: f.getName(), kind, widgets: [w], action });
        }
        continue;
      }
      const fd = { name: f.getName(), kind, widgets, readOnly: f.isReadOnly() };
      fd.hidden = widgets.length > 0 && widgets.every(w => w.hidden);
      try { fd.fontSize = +(/([\d.]+)\s+Tf/.exec(f.acroField.getDefaultAppearance() || '') || [])[1] || 0; } catch { fd.fontSize = 0; }
      if (kind === 'text') {
        // only Acrobat's built-in helpers are recognised; the scripts themselves never run
        const dicts = [f.acroField.dict, ...f.acroField.getWidgets().map(w => w.dict)];
        const js = key => dicts.map(d => fieldScript(d, key)).find(Boolean) || '';
        Object.assign(fd, AF.parseFieldScripts({ calc: js('C'), format: js('F'), keystroke: js('K') }));
        const v = AF.parseValidation(js('V'));
        if (v.pattern || v.range) fd.validate = v;
      }
      try { fd.required = f.isRequired(); } catch { fd.required = false; }
      if (kind === 'radio') {
        // /Opt lists the labels by widget order; without it the on-state names are the labels
        try {
          const opts = f.getOptions();
          widgets.forEach((w, i) => { w.opt = opts.length === widgets.length ? opts[i] : w.on; });
        } catch { /* leave unmapped */ }
      }
      try {
        if (kind === 'text') { fd.value = f.getText() || ''; fd.multiline = f.isMultiline(); fd.max = f.getMaxLength(); }
        else if (kind === 'checkbox') fd.value = f.isChecked();
        else if (kind === 'radio') { fd.options = f.getOptions(); fd.value = f.getSelected() || ''; }
        else if (kind === 'dropdown') { fd.options = f.getOptions(); fd.value = (f.getSelected() || [])[0] || ''; }
        else if (kind === 'list') { fd.options = f.getOptions(); fd.value = f.getSelected() || []; }
      } catch (e) {
        console.warn('field read failed', fd.name, e);
      }
      S.fieldVals.set(fd.name, fd.value);
      S.origVals.set(fd.name, fd.value);
      S.fields.push(fd);
    }
  }

  let PDFLibMod = null;

  // Push buttons: only the two standard, script-free actions are supported.
  //   /S /Hide       show or hide other fields (/T targets, /H false = show)
  //   /S /ResetForm  put fields back (/Fields list, /Flags bit 1 = "all except these")
  function buttonAction(dicts, refName, fieldName, pageIndex) {
    const L = PDFLibMod;
    const names = obj => {
      if (obj == null) return [];
      if (obj instanceof L.PDFArray) { const out = []; for (let i = 0; i < obj.size(); i++) out.push(...names(obj.get(i))); return out; }
      if (obj instanceof L.PDFRef) return refName.has(obj.toString()) ? [refName.get(obj.toString())] : [];
      if (obj instanceof L.PDFString || obj instanceof L.PDFHexString) return [obj.decodeText()];
      return [];
    };
    for (const d of dicts) {
      try {
        let a = d.lookup(L.PDFName.of('A'));
        if (!(a instanceof L.PDFDict)) { const aa = d.lookup(L.PDFName.of('AA')); a = aa instanceof L.PDFDict ? aa.lookup(L.PDFName.of('U')) : null; }
        if (!(a instanceof L.PDFDict)) continue;
        const type = a.lookup(L.PDFName.of('S'))?.decodeText?.();
        if (type === 'Hide') {
          const targets = names(a.get(L.PDFName.of('T')));
          if (targets.length) return { type: 'hide', targets, hide: String(a.lookup(L.PDFName.of('H'))) !== 'false' };
        } else if (type === 'GoTo') {
          // /D is [pageRef /Fit...] or the name of a destination, resolved through pdf.js on click
          const d = a.lookup(L.PDFName.of('D'));
          if (d instanceof L.PDFArray) {
            const ref = d.get(0);
            if (ref instanceof L.PDFRef && pageIndex.has(ref.toString())) return { type: 'goto', page: pageIndex.get(ref.toString()) };
            if (ref instanceof L.PDFNumber) return { type: 'goto', page: ref.asNumber() };
          } else if (d) {
            const name = d.decodeText?.();
            if (name) return { type: 'goto', dest: name };
          }
        } else if (type === 'URI') {
          const uri = a.lookup(L.PDFName.of('URI'))?.decodeText?.() || '';
          if (/^(https?:|mailto:)/i.test(uri)) return { type: 'uri', uri };
        } else if (type === 'Named') {
          const n = a.lookup(L.PDFName.of('N'))?.decodeText?.();
          if (['NextPage', 'PrevPage', 'FirstPage', 'LastPage'].includes(n)) return { type: 'named', n };
        } else if (type === 'SubmitForm') {
          let url = a.lookup(L.PDFName.of('F'));
          if (url instanceof L.PDFDict) url = url.lookup(L.PDFName.of('UF')) || url.lookup(L.PDFName.of('F'));
          url = url?.decodeText?.() || '';
          return { type: 'submit', url };
        } else if (type === 'ResetForm') {
          const list = a.has(L.PDFName.of('Fields')) ? names(a.get(L.PDFName.of('Fields'))) : null;
          const exclude = ((a.lookup(L.PDFName.of('Flags'))?.asNumber?.() ?? 0) & 1) === 1;
          return { type: 'reset', list, exclude };
        }
      } catch (e) { console.warn('button action read failed', fieldName, e); }
    }
    return null;
  }

  async function gotoPage(index, dest) {
    if (dest && S.pdf) {
      try {
        const d = await S.pdf.getDestination(dest);
        if (d?.[0]) index = typeof d[0] === 'number' ? d[0] : await S.pdf.getPageIndex(d[0]);
      } catch (e) { console.warn('destination lookup failed', dest, e); }
    }
    if (index == null || !S.pages[index]) return toast('That link points at a page this PDF doesn\'t have', 'error');
    S.pages[index].el.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  const isHidden = fd => fd.widgets.length > 0 && fd.widgets.every(w => w.hidden);
  const matches = (list, name) => list.some(n => name === n || name.startsWith(n + '.'));

  function runButton(b) {
    const a = b.action;
    if (a.type === 'hide') {
      for (const fd of [...S.fields, ...S.buttons]) if (matches(a.targets, fd.name)) fd.widgets.forEach(w => { w.hidden = a.hide; });
      S.changed = true;
      renderWidgets();
      renderFields();
      updateToolbar();
    } else if (a.type === 'submit') {
      submitDialog(a.url);
    } else if (a.type === 'goto') {
      gotoPage(a.page, a.dest);
    } else if (a.type === 'named') {
      const from = b.widgets[0]?.page ?? 0;
      gotoPage({ NextPage: from + 1, PrevPage: from - 1, FirstPage: 0, LastPage: S.pages.length - 1 }[a.n]);
    } else if (a.type === 'uri') {
      // only http(s) and mailto links get this far (see buttonAction)
      window.open(a.uri, '_blank', 'noopener,noreferrer');
    } else if (a.type === 'reset') {
      for (const fd of S.fields) {
        const hit = !a.list ? true : a.exclude ? !matches(a.list, fd.name) : matches(a.list, fd.name);
        if (!hit || fd.calc || fd.readOnly) continue;
        const orig = S.origVals.get(fd.name);
        if (JSON.stringify(orig) !== JSON.stringify(S.fieldVals.get(fd.name))) setField(fd.name, orig, 'reset');
        markProblem(fd.name, null);
      }
      recalc();
    }
  }
  function fieldScript(dict, key) {
    const L = PDFLibMod;
    try {
      const aa = dict.lookup(L.PDFName.of('AA'));
      const act = aa instanceof L.PDFDict ? aa.lookup(L.PDFName.of(key)) : null;
      const js = act instanceof L.PDFDict ? act.lookup(L.PDFName.of('JS')) : null;
      if (js instanceof L.PDFString || js instanceof L.PDFHexString) return js.decodeText();
      if (js instanceof L.PDFRawStream) return new TextDecoder('latin1').decode(L.decodePDFRawStream(js).decode());
    } catch (e) { console.warn('form script read failed', e); }
    return '';
  }

  // Re-run every recognised calculation (twice, so totals that feed totals settle).
  function recalc() {
    const calcs = S.fields.filter(f => f.calc);
    for (let pass = 0; pass < 2; pass++) {
      for (const f of calcs) {
        const vals = f.calc.fields.map(n => {
          const src = S.fields.find(x => x.name === n);
          return AF.toNumber(S.fieldVals.get(n), src?.num?.sep ?? 0);
        });
        const out = AF.formatNumber(AF.calculate(f.calc.op, vals), f.num);
        if (out !== (S.fieldVals.get(f.name) || '')) setField(f.name, out, 'calc');
      }
    }
  }

  // Numeric fields: refuse letters while typing, format (e.g. 2 decimals) when you leave the box.
  // Format checks run when you leave a box, like Acrobat's validate step. Bad values are kept
  // (so you can fix them) but flagged red until they pass.
  function validateInput(f, el) {
    if (!f.validate) return;
    el.addEventListener('change', () => {
      const msg = AF.validateValue(f.validate, el.value, f.num?.sep ?? 0);
      markProblem(f.name, msg);
      if (msg) toast(`${f.name}: ${msg}`, 'error');
    });
    el.addEventListener('input', () => {
      if (S.problems?.has(f.name) && !AF.validateValue(f.validate, el.value, f.num?.sep ?? 0)) markProblem(f.name, null);
    });
  }

  function markProblem(name, msg) {
    S.problems ??= new Map();
    if (msg) S.problems.set(name, msg); else S.problems.delete(name);
    for (const p of S.pages) for (const el of p.widgetEls) if (el.dataset.field === name) {
      el.classList.toggle('invalid', !!msg);
      el.title = msg || name;
    }
    const row = fieldsCard && [...fieldsCard.querySelectorAll('.pe-f')].find(r => r.dataset.field === name);
    if (row) {
      row.querySelector('.pe-ferr')?.remove();
      if (msg) row.append(h('div', { class: 'pe-ferr' }, msg));
    }
  }

  const isEmpty = v => v == null || v === '' || v === false || (Array.isArray(v) && !v.length);

  function submitDialog(url) {
    // the same checks Acrobat runs before submitting: required fields filled, formats valid
    const problems = [];
    for (const fd of S.fields) {
      if (isHidden(fd) || fd.readOnly) continue;
      const v = S.fieldVals.get(fd.name);
      let msg = null;
      if (fd.required && isEmpty(v)) msg = 'Required';
      else if (fd.validate) msg = AF.validateValue(fd.validate, v, fd.num?.sep ?? 0);
      markProblem(fd.name, msg);
      if (msg) problems.push([fd.name, msg]);
    }
    let host = '';
    try { host = new URL(url).host; } catch { /* mailto: or relative */ }
    const close = () => { document.removeEventListener('keydown', onKey, true); backdrop.remove(); };
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    const body = problems.length
      ? [h('p', null, `Fix ${problems.length === 1 ? 'this field' : `these ${problems.length} fields`} first:`),
         h('ul', { class: 'pe-problems' }, problems.map(([n, m]) => h('li', null,
           h('button', { type: 'button', class: 'linklike', onclick: () => { close(); focusField(n, true, true); } }, n), ` — ${m}`)))]
      : [h('p', null, 'Every required field is filled in and every format check passes.'),
         url ? h('p', null, 'This form is set up to send its answers to ', h('code', null, url),
           '. Kit doesn\'t send form data to other sites, so download the filled PDF and send it yourself.') : null];
    const foot = problems.length
      ? [h('span', { class: 'right' }), button('Fix it', () => { close(); focusField(problems[0][0], true, true); }, 'primary')]
      : [h('span', { class: 'right' }), button('Close', close),
         button('Download PDF', e => busy(e.currentTarget, async () => { await exportPdf(); close(); }), 'primary')];
    const backdrop = h('div', { class: 'pe-backdrop', onpointerdown: e => { if (e.target === backdrop) close(); } },
      h('div', { class: 'pe-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Submit form' },
        h('div', { class: 'pe-modal-head' }, h('h3', null, problems.length ? 'Form isn\'t complete' : `Ready to submit${host ? ` to ${host}` : ''}`)),
        h('div', { class: 'pe-modal-body' }, body), h('div', { class: 'pe-modal-foot' }, foot)));
    document.addEventListener('keydown', onKey, true);
    document.body.append(backdrop);
  }

  function numericInput(f, el) {
    if (!f.numeric && !f.num) return;
    el.inputMode = 'decimal';
    if (f.numeric) el.addEventListener('input', () => {
      const clean = AF.filterNumeric(el.value, f.numeric.sep);
      if (clean !== el.value) { el.value = clean; setField(f.name, clean, 'self'); }
    });
    el.addEventListener('change', () => {
      const n = AF.toNumber(el.value, f.num?.sep ?? 0);
      const out = n == null ? '' : AF.formatNumber(n, f.num);
      el.value = out;
      setField(f.name, out, 'self');
    });
  }
  function fieldKind(f) {
    const L = PDFLibMod;
    if (!L) return null;
    if (f instanceof L.PDFTextField) return 'text';
    if (f instanceof L.PDFCheckBox) return 'checkbox';
    if (f instanceof L.PDFRadioGroup) return 'radio';
    if (f instanceof L.PDFDropdown) return 'dropdown';
    if (f instanceof L.PDFOptionList) return 'list';
    if (f instanceof L.PDFSignature) return 'signature';
    return null;
  }

  // ------------------------------------------------------------------ UI
  let bar, viewer, pagesEl, side, propsCard, fieldsCard, statusEl, undoBtn, redoBtn, zoomSel, flattenBox, outlineBox;

  function buildUi() {
    const toolBtns = TOOLS.map(([id, label, ic]) => h('button', {
      type: 'button', class: 'btn small', dataset: { tool: id }, title: label,
      onclick: () => pickTool(id),
    }, h('span', { html: icon(ic) }), h('span', { class: 'pe-lbl' }, label)));
    const dateSel = select(DATE_FORMATS, S.dateFmt, { title: 'Date format', onchange: e => { S.dateFmt = e.target.value; store.set('peDateFmt', S.dateFmt); } });
    undoBtn = button('Undo', () => undo(), 'small', { title: 'Undo (Ctrl+Z)' });
    redoBtn = button('Redo', () => redo(), 'small', { title: 'Redo (Ctrl+Shift+Z)' });
    zoomSel = select(ZOOMS, String(S.zoom), { title: 'Zoom', onchange: e => { S.zoom = e.target.value; store.set('peZoom', S.zoom); relayout(); } });
    const dl = button('Download', e => busy(e.currentTarget, exportPdf), 'small primary');
    bar = h('div', { class: 'pe-bar' }, toolBtns.slice(0, 5), dateSel, toolBtns.slice(5), h('span', { class: 'pe-sep' }),
      undoBtn, redoBtn, h('span', { class: 'pe-sep' }), zoomSel, h('span', { class: 'right' }), dl);

    pagesEl = h('div', { class: 'pe-pages' });
    viewer = h('div', { class: 'pe-viewer' }, pagesEl);
    S.pages.forEach(p => {
      p.canvas = h('canvas');
      p.layer = h('div', { class: 'pe-layer' });
      p.el = h('div', { class: 'pe-page', dataset: { page: p.index } }, p.canvas, p.layer);
      p.itemEls = new Map();
      p.widgetEls = [];
      pagesEl.append(p.el, h('div', { class: 'pe-plabel' }, `Page ${p.index + 1} of ${S.pages.length}`));
      p.layer.addEventListener('pointerdown', e => onLayerDown(e, p));
    });

    propsCard = h('section', { class: 'card pe-props' });
    fieldsCard = h('section', { class: 'card pe-fields' });
    flattenBox = checkbox('Flatten form fields (no longer editable)', true);
    outlineBox = checkbox('Outline form fields on the page', true, { onchange: () => viewer.classList.toggle('pe-hide-widgets', !outlineBox.input.checked) });
    statusEl = h('div', { class: 'pe-status' });
    const exportCard = h('section', { class: 'card' }, h('h3', { class: 'card-title' }, 'Export'),
      h('div', { class: 'stack' },
        S.fields.length ? flattenBox : null,
        h('div', { class: 'hint' }, 'Everything you place is drawn into the page itself, so it can\'t be moved or removed by whoever gets the file.'),
        h('div', { class: 'btn-row' }, button('Download PDF', e => busy(e.currentTarget, exportPdf), 'primary'),
          button('Open another', () => { if (S.pdf) S.pdf.destroy(); S.pdf = null; teardownObservers(); showDrop(); })),
        statusEl));
    side = h('div', { class: 'pe-side' }, propsCard, S.fields.length ? fieldsCard : null, exportCard);

    clear(root, h('div', { class: 'faint', style: { marginBottom: '8px', fontSize: '12.5px' } },
      `${S.file.name} · ${S.pages.length} page${S.pages.length === 1 ? '' : 's'}${S.fields.length ? ` · ${S.fields.length} form field${S.fields.length === 1 ? '' : 's'}` : ''}`),
    bar, h('div', { class: 'pe-body' }, viewer, side));

    teardownObservers();
    io = new IntersectionObserver(entries => {
      for (const en of entries) {
        const p = S.pages[+en.target.dataset.page];
        if (en.isIntersecting) { visible.add(p); renderPage(p); }
        else { visible.delete(p); releasePage(p); }
      }
    }, { rootMargin: '1200px 0px' });
    S.pages.forEach(p => io.observe(p.el));
    let lastW = 0;
    ro = new ResizeObserver(() => {
      const w = viewer.clientWidth;
      if (S.zoom === 'fit' && Math.abs(w - lastW) > 2) { lastW = w; relayout(); }
    });
    ro.observe(viewer);

    relayout();
    renderFields();
    renderProps();
    updateToolbar();
  }

  function teardownObservers() {
    io?.disconnect(); ro?.disconnect(); io = ro = null; visible.clear();
  }

  function computeScale() {
    if (S.zoom === 'fit') {
      const maxW = Math.max(...S.pages.map(p => p.w));
      const avail = Math.max(200, viewer.clientWidth - 34);
      return Math.min(avail / maxW, 3);
    }
    return (+S.zoom || 1) * PX_PER_PT;
  }

  function relayout() {
    if (!viewer) return;
    S.scale = computeScale();
    const s = S.scale;
    for (const p of S.pages) {
      p.el.style.width = `${p.w * s}px`;
      p.el.style.height = `${p.h * s}px`;
    }
    renderItems();
    renderWidgets();
    for (const p of visible) renderPage(p);
  }

  async function renderPage(p) {
    const key = S.scale;
    if (p.rendered === key || p.pending === key || !S.pdf) return;
    p.task?.cancel();
    p.pending = key;
    const pdf = S.pdf;
    try {
      const page = await pdf.getPage(p.index + 1);
      if (p.pending !== key) return;
      let dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const base = page.getViewport({ scale: key });
      while (base.width * base.height * dpr * dpr > 16e6 && dpr > 0.6) dpr -= 0.25;
      const vp = page.getViewport({ scale: key * dpr });
      const c = h('canvas', { width: Math.ceil(vp.width), height: Math.ceil(vp.height) });
      const task = page.render({ canvasContext: c.getContext('2d'), viewport: vp });
      p.task = task;
      await task.promise;
      if (p.pending !== key || S.pdf !== pdf) return;
      p.canvas.replaceWith(c);
      p.canvas = c;
      p.rendered = key;
      p.pending = 0;
      p.task = null;
    } catch (e) {
      if (e?.name === 'RenderingCancelledException') return;
      if (p.pending === key) p.pending = 0;
      console.error('render failed', e);
    }
  }

  function releasePage(p) {
    p.task?.cancel();
    p.pending = 0;
    if (p.rendered) {
      const c = h('canvas');
      p.canvas.replaceWith(c);
      p.canvas = c;
      p.rendered = 0;
    }
  }

  // ------------------------------------------------------------------ tools
  async function pickTool(id) {
    stopEditing();
    if (id === 'signature' || id === 'initials') {
      const asset = await openSignatureDialog(id);
      if (!asset) return;
      S.asset = { ...asset, kind: id };
      setTool(id);
      toast(`Click on the page where the ${id} goes (Esc when done)`);
      return;
    }
    if (id === 'image') {
      const picker = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', hidden: true });
      picker.onchange = async () => {
        const f = picker.files[0];
        picker.remove();
        if (!f) return;
        try {
          S.asset = { ...(await loadImageFile(f)), kind: 'image' };
          setTool('image');
          toast('Click on the page where the image goes');
        } catch (e) { toast(e.message, 'error'); }
      };
      document.body.append(picker);
      picker.click();
      return;
    }
    setTool(id);
  }

  function setTool(id) {
    S.tool = id;
    if (id !== 'signature' && id !== 'initials' && id !== 'image') S.asset = null;
    updateToolbar();
  }

  function updateToolbar() {
    if (!bar) return;
    bar.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === S.tool));
    S.pages.forEach(p => p.layer.classList.toggle('armed', S.tool !== 'select'));
    undoBtn.disabled = !S.undo.length;
    redoBtn.disabled = !S.redo.length;
    if (statusEl) statusEl.textContent = S.changed ? 'Unsaved changes: download to keep them.' : '';
  }

  const ptFromEvent = (e, p) => {
    const r = p.layer.getBoundingClientRect();
    return { x: (e.clientX - r.left) / S.scale, y: (e.clientY - r.top) / S.scale };
  };

  function onLayerDown(e, p) {
    if (e.button > 0) return;
    const itemEl = e.target.closest('.pe-item');
    if (itemEl) return onItemDown(e, itemEl);
    const widgetEl = e.target.closest('.pe-widget');
    if (widgetEl) {
      // let the box's own input take the click and the focus
      stopEditing();
      select_(null);
      if (S.tool !== 'select') setTool('select');
      focusField(widgetEl.dataset.field, true);
      return;
    }
    if (S.tool === 'select') {
      stopEditing();
      select_(null);
      return;
    }
    e.preventDefault();
    const start = ptFromEvent(e, p);
    const tool = S.tool;
    if (tool === 'whiteout' || tool === 'highlight' || tool === 'line') {
      // drag to draw the box; a plain click drops a default-sized one
      let item = null;
      p.layer.setPointerCapture(e.pointerId);
      const move = ev => {
        const cur = ptFromEvent(ev, p);
        if (!item && Math.hypot(cur.x - start.x, cur.y - start.y) * S.scale < 5) return;
        if (!item) {
          pushUndo();
          item = newItem(tool, p.index, start);
          if (tool === 'line') item.y = G.clamp(start.y - item.h / 2, 0, p.h - item.h);
          S.items.push(item);
        }
        if (tool === 'line') {
          item.x = Math.min(start.x, cur.x); item.w = Math.max(4, Math.abs(cur.x - start.x));
        } else {
          item.x = G.clamp(Math.min(start.x, cur.x), 0, p.w); item.y = G.clamp(Math.min(start.y, cur.y), 0, p.h);
          item.w = Math.max(2, Math.min(Math.abs(cur.x - start.x), p.w - item.x));
          item.h = Math.max(2, Math.min(Math.abs(cur.y - start.y), p.h - item.y));
        }
        renderItems();
      };
      const up = () => {
        p.layer.removeEventListener('pointermove', move);
        p.layer.removeEventListener('pointerup', up);
        p.layer.removeEventListener('pointercancel', up);
        if (!item) place(tool, p, start);
        else { finishPlace(item); }
      };
      p.layer.addEventListener('pointermove', move);
      p.layer.addEventListener('pointerup', up);
      p.layer.addEventListener('pointercancel', up);
      return;
    }
    place(tool, p, start);
  }

  function newItem(type, page, at) {
    const base = { id: uid(), page, type, x: at.x, y: at.y, w: 20, h: 20 };
    if (type === 'whiteout') return { ...base, w: 120, h: 22 };
    if (type === 'highlight') return { ...base, w: 140, h: 16, color: '#ffe600' };
    if (type === 'line') return { ...base, w: 120, h: 6, color: '#000000', thick: 1.2 };
    return base;
  }

  function place(tool, p, at) {
    pushUndo();
    let item;
    if (tool === 'text' || tool === 'date') {
      const size = store.get('peTextSize', 12);
      item = { id: uid(), page: p.index, type: 'text', x: at.x, y: at.y - size * LINE_H / 2, w: 40, h: size * LINE_H,
        text: tool === 'date' ? fmtDate(S.dateFmt) : '', size, font: store.get('peFont', 'Helvetica'),
        bold: false, color: store.get('peTextColor', '#000000') };
    } else if (tool === 'check' || tool === 'cross') {
      item = { id: uid(), page: p.index, type: tool, x: at.x - 8, y: at.y - 8, w: 16, h: 16, color: '#000000' };
    } else if (tool === 'whiteout' || tool === 'highlight' || tool === 'line') {
      item = newItem(tool, p.index, at);
      item.x -= item.w / 2; item.y -= item.h / 2;
    } else if ((tool === 'signature' || tool === 'initials' || tool === 'image') && S.asset) {
      const a = S.asset;
      const targetW = tool === 'signature' ? 150 : tool === 'initials' ? 50 : Math.min(200, a.w * 0.75);
      let w = targetW, hh = w * a.h / a.w;
      const maxH = tool === 'image' ? p.h * 0.6 : tool === 'signature' ? 60 : 36;
      if (hh > maxH) { hh = maxH; w = hh * a.w / a.h; }
      item = { id: uid(), page: p.index, type: tool === 'image' ? 'image' : 'sig', kind: tool, src: a.src, x: at.x - w / 2, y: at.y - hh / 2, w, h: hh };
    } else {
      S.undo.pop();
      return;
    }
    clampItem(item, p);
    S.items.push(item);
    finishPlace(item);
  }

  function finishPlace(item, edit = false) {
    S.changed = true;
    // signatures stay armed so you can sign several places; everything else goes back to Select
    if (!(item.type === 'sig')) setTool('select');
    select_(item.id);
    renderItems();
    if (edit || (item.type === 'text' && !item.text)) startEditing(item.id);
    updateToolbar();
  }

  function clampItem(it, p = S.pages[it.page]) {
    it.w = Math.min(it.w, p.w); it.h = Math.min(it.h, p.h);
    it.x = G.clamp(it.x, 0, Math.max(0, p.w - it.w));
    it.y = G.clamp(it.y, 0, Math.max(0, p.h - it.h));
  }

  // ------------------------------------------------------------------ items: DOM
  function renderItems() {
    const s = S.scale;
    for (const p of S.pages) {
      const want = new Set();
      for (const it of S.items) {
        if (it.page !== p.index) continue;
        want.add(it.id);
        let node = p.itemEls.get(it.id);
        if (!node) { node = makeItemEl(it); p.itemEls.set(it.id, node); p.layer.append(node); }
        updateItemEl(node, it, s);
      }
      for (const [id, node] of p.itemEls) if (!want.has(id)) { node.remove(); p.itemEls.delete(id); }
    }
  }

  function makeItemEl(it) {
    const node = h('div', { class: `pe-item t-${it.type}`, dataset: { id: it.id } });
    if (it.type === 'text') {
      const t = h('div', { class: 'pe-text' });
      t.addEventListener('input', () => {
        const item = S.items.find(x => x.id === it.id);
        if (!item) return;
        item.text = t.innerText.replace(/\n$/, '');
        measureText(node, item);
      });
      t.addEventListener('paste', e => {
        e.preventDefault();
        document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
      });
      node.append(t);
    } else if (it.type === 'sig' || it.type === 'image') {
      node.append(h('img', { src: it.src, alt: '', draggable: 'false' }));
    } else if (it.type === 'check' || it.type === 'cross') {
      const d = it.type === 'check'
        ? `M${CHECK_PTS.map(([x, y]) => `${x * 100} ${y * 100}`).join(' L')}`
        : 'M15 15 L85 85 M85 15 L15 85';
      node.append(h('span', { html: `<svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d="${d}" fill="none" stroke="currentColor" stroke-width="12" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>` }));
      node.firstChild.style.cssText = 'display:block;width:100%;height:100%';
    } else if (it.type === 'line') {
      node.append(h('div', { class: 'pe-line', style: { position: 'absolute', left: 0, right: 0, top: '50%', transform: 'translateY(-50%)' } }));
    }
    node.append(h('div', { class: 'pe-handle', dataset: { handle: '1' } }));
    return node;
  }

  function updateItemEl(node, it, s) {
    node.style.left = `${it.x * s}px`;
    node.style.top = `${it.y * s}px`;
    node.classList.toggle('sel', S.sel === it.id);
    node.classList.toggle('editing', S.editing === it.id);
    if (it.type === 'text') {
      const t = node.firstChild;
      node.style.width = ''; node.style.height = '';
      t.style.fontFamily = FONTS[it.font] || FONTS.Helvetica;
      t.style.fontSize = `${it.size * s}px`;
      t.style.fontWeight = it.bold ? '700' : '400';
      t.style.color = it.color;
      if (S.editing !== it.id && t.innerText.replace(/\n$/, '') !== it.text) t.textContent = it.text;
      if (!it.text && S.editing !== it.id) t.textContent = '';
      measureText(node, it);
      return;
    }
    node.style.width = `${it.w * s}px`;
    node.style.height = `${it.h * s}px`;
    if (it.type === 'check' || it.type === 'cross') {
      node.style.color = it.color;
      const path = node.querySelector('path');
      path.setAttribute('stroke-width', String(Math.max(1.2, it.w * 0.12) * s));
    } else if (it.type === 'highlight') {
      node.style.background = hexWithAlpha(it.color, 0.35);
    } else if (it.type === 'line') {
      const l = node.querySelector('.pe-line');
      l.style.borderTop = `${Math.max(1, it.thick * s)}px solid ${it.color}`;
    }
  }

  function measureText(node, it) {
    const s = S.scale || 1;
    it.w = Math.max(4, node.offsetWidth / s);
    it.h = Math.max(it.size * LINE_H, node.offsetHeight / s);
  }

  const hexWithAlpha = (hex, a) => {
    const [r, g, b] = hexToRgb(hex).map(v => Math.round(v * 255));
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  };

  // ------------------------------------------------------------------ items: interaction
  function onItemDown(e, node) {
    const it = S.items.find(x => x.id === node.dataset.id);
    if (!it) return;
    if (S.editing === it.id && !e.target.closest('.pe-handle')) return; // caret placement inside text
    e.preventDefault();
    e.stopPropagation();
    const wasSelected = S.sel === it.id;
    if (S.editing && S.editing !== it.id) stopEditing();
    select_(it.id);
    const resizing = !!e.target.closest('.pe-handle');
    const p = S.pages[it.page];
    const start = { cx: e.clientX, cy: e.clientY, x: it.x, y: it.y, w: it.w, h: it.h, size: it.size };
    const snap = snapshot();
    let moved = false;
    node.setPointerCapture(e.pointerId);
    const move = ev => {
      const dx = (ev.clientX - start.cx) / S.scale, dy = (ev.clientY - start.cy) / S.scale;
      if (!moved && Math.hypot(dx, dy) * S.scale < 3) return;
      if (!moved) { moved = true; S.undo.push(snap); S.redo = []; trimUndo(); }
      if (resizing) resize(it, start, dx, dy, p);
      else {
        it.x = G.clamp(start.x + dx, 0, Math.max(0, p.w - it.w));
        it.y = G.clamp(start.y + dy, 0, Math.max(0, p.h - it.h));
      }
      S.changed = true;
      renderItems();
    };
    const up = () => {
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerup', up);
      node.removeEventListener('pointercancel', up);
      if (!moved && wasSelected && it.type === 'text' && !resizing) startEditing(it.id);
      renderProps();
      updateToolbar();
    };
    node.addEventListener('pointermove', move);
    node.addEventListener('pointerup', up);
    node.addEventListener('pointercancel', up);
  }

  function resize(it, start, dx, dy, p) {
    if (it.type === 'text') {
      const f = Math.max(0.1, (start.w + dx) / start.w);
      it.size = G.clamp(Math.round(start.size * f * 2) / 2, 4, 144);
      return;
    }
    if (it.type === 'sig' || it.type === 'image') {
      const ratio = start.h / start.w;
      it.w = G.clamp(start.w + dx, 8, p.w - it.x);
      it.h = it.w * ratio;
      if (it.y + it.h > p.h) { it.h = p.h - it.y; it.w = it.h / ratio; }
      return;
    }
    if (it.type === 'check' || it.type === 'cross') {
      const side = G.clamp(start.w + Math.max(dx, dy), 6, Math.min(p.w - it.x, p.h - it.y));
      it.w = it.h = side;
      return;
    }
    if (it.type === 'line') {
      it.w = G.clamp(start.w + dx, 4, p.w - it.x);
      return;
    }
    it.w = G.clamp(start.w + dx, 2, p.w - it.x);
    it.h = G.clamp(start.h + dy, 2, p.h - it.y);
  }

  function select_(id) {
    if (S.sel === id) return;
    S.sel = id;
    renderItems();
    renderProps();
  }

  function startEditing(id) {
    const it = S.items.find(x => x.id === id);
    if (!it || it.type !== 'text') return;
    S.editing = id;
    S.editSnap = snapshot();
    S.editBefore = it.text;
    const node = S.pages[it.page].itemEls.get(id);
    if (!node) return;
    const t = node.firstChild;
    try { t.contentEditable = 'plaintext-only'; } catch { t.contentEditable = 'true'; }
    if (t.contentEditable !== 'plaintext-only') t.contentEditable = 'true';
    node.classList.add('editing');
    t.focus();
    const range = document.createRange();
    range.selectNodeContents(t);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function stopEditing() {
    if (!S.editing) return;
    const id = S.editing;
    S.editing = null;
    const it = S.items.find(x => x.id === id);
    if (it) {
      const node = S.pages[it.page].itemEls.get(id);
      if (node) { node.firstChild.contentEditable = 'false'; node.classList.remove('editing'); }
      it.text = (it.text || '').replace(/\s+$/, '');
      if (!it.text.trim()) {
        S.items = S.items.filter(x => x.id !== id);
        if (S.sel === id) S.sel = null;
        // an empty new box isn't worth an undo step; an emptied existing one is
        if (S.editBefore) { S.undo.push(S.editSnap); S.redo = []; }
        else S.undo.pop();
      } else if (it.text !== S.editBefore) {
        if (S.editBefore) { S.undo.push(S.editSnap); S.redo = []; } // new boxes already pushed when placed
        S.changed = true;
      }
    }
    renderItems();
    renderProps();
    updateToolbar();
  }

  // ------------------------------------------------------------------ undo
  const snapshot = () => S.items.map(i => ({ ...i }));
  function trimUndo() { if (S.undo.length > 100) S.undo.shift(); }
  function pushUndo() { S.undo.push(snapshot()); S.redo = []; trimUndo(); }
  function undo() {
    stopEditing();
    if (!S.undo.length) return;
    S.redo.push(snapshot());
    S.items = S.undo.pop();
    if (!S.items.some(i => i.id === S.sel)) S.sel = null;
    S.changed = true;
    renderItems(); renderProps(); updateToolbar();
  }
  function redo() {
    stopEditing();
    if (!S.redo.length) return;
    S.undo.push(snapshot());
    S.items = S.redo.pop();
    if (!S.items.some(i => i.id === S.sel)) S.sel = null;
    renderItems(); renderProps(); updateToolbar();
  }

  function mutate(fn) {
    const it = S.items.find(x => x.id === S.sel);
    if (!it) return;
    pushUndo();
    fn(it);
    clampItem(it);
    S.changed = true;
    renderItems(); renderProps(); updateToolbar();
  }

  function deleteSelected() {
    if (!S.sel) return;
    pushUndo();
    S.items = S.items.filter(x => x.id !== S.sel);
    S.sel = null;
    S.changed = true;
    renderItems(); renderProps(); updateToolbar();
  }

  function duplicateSelected() {
    const it = S.items.find(x => x.id === S.sel);
    if (!it) return;
    pushUndo();
    const copy = { ...it, id: uid(), x: it.x + 12, y: it.y + 12 };
    clampItem(copy);
    S.items.push(copy);
    S.sel = copy.id;
    S.changed = true;
    renderItems(); renderProps(); updateToolbar();
  }

  // ------------------------------------------------------------------ properties panel
  function renderProps() {
    if (!propsCard) return;
    const it = S.items.find(x => x.id === S.sel);
    if (!it) {
      clear(propsCard, h('h3', { class: 'card-title' }, 'How to'),
        h('div', { class: 'hint', style: { lineHeight: 1.6 } },
          'Pick a tool, then click on the page. Drag to move, use the corner handle to resize, ',
          'click a selected text box again to edit it. Delete removes, arrow keys nudge, Ctrl+D duplicates, Ctrl+Z undoes.'));
      return;
    }
    const label = { text: 'Text', sig: it.kind === 'initials' ? 'Initials' : 'Signature', image: 'Image', check: 'Checkmark',
      cross: 'Cross', whiteout: 'Whiteout', highlight: 'Highlight', line: 'Line' }[it.type];
    const controls = [];
    const colorInput = (key, remember) => h('input', { type: 'color', value: it[key], onchange: e => {
      const v = e.target.value; if (remember) store.set(remember, v); mutate(x => { x[key] = v; });
    } });
    if (it.type === 'text') {
      controls.push(
        h('div', { class: 'row' },
          h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Font'),
            select(Object.keys(FONTS), it.font, { onchange: e => { const v = e.target.value; store.set('peFont', v); mutate(x => { x.font = v; }); } })),
          h('label', { class: 'field', style: { flex: '0 0 auto' } }, h('span', { class: 'field-label' }, 'Size'),
            h('input', { class: 'input', type: 'number', min: 4, max: 144, step: 0.5, value: it.size, onchange: e => {
              const v = G.clamp(+e.target.value || 12, 4, 144); store.set('peTextSize', v); mutate(x => { x.size = v; });
            } })),
          h('label', { class: 'field', style: { flex: '0 0 auto' } }, h('span', { class: 'field-label' }, 'Color'), colorInput('color', 'peTextColor'))),
        checkbox('Bold', it.bold, { onchange: e => { const v = e.target.checked; mutate(x => { x.bold = v; }); } }),
        button('Edit text', () => startEditing(it.id), 'small'));
    } else if (it.type === 'check' || it.type === 'cross' || it.type === 'highlight') {
      controls.push(h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Color'), colorInput('color')));
    } else if (it.type === 'line') {
      controls.push(h('div', { class: 'row' },
        h('label', { class: 'field', style: { flex: '0 0 auto' } }, h('span', { class: 'field-label' }, 'Color'), colorInput('color')),
        h('label', { class: 'field', style: { flex: '0 0 auto' } }, h('span', { class: 'field-label' }, 'Thickness (pt)'),
          h('input', { class: 'input', type: 'number', min: 0.25, max: 12, step: 0.25, value: it.thick,
            onchange: e => { const v = G.clamp(+e.target.value || 1, 0.25, 12); mutate(x => { x.thick = v; }); } }))));
    }
    clear(propsCard, h('h3', { class: 'card-title' }, label, h('span', { class: 'badge' }, `page ${it.page + 1}`)),
      h('div', { class: 'stack' }, controls,
        h('div', { class: 'btn-row' }, button('Duplicate', duplicateSelected, 'small'), button('Delete', deleteSelected, 'small danger'))));
  }

  // ------------------------------------------------------------------ form fields
  function renderFields() {
    if (!S.fields.length || !fieldsCard) return;
    const fillable = S.fields.filter(f => f.kind !== 'signature');
    const sigs = S.fields.filter(f => f.kind === 'signature');
    clear(fieldsCard, h('h3', { class: 'card-title' }, `Form fields (${S.fields.length})`), outlineBox,
      h('div', { style: { marginTop: '8px' } }, [...sigs, ...fillable].map(fieldRow)));
  }

  function fieldRow(f) {
    const val = S.fieldVals.get(f.name);
    const set = v => setField(f.name, v, 'side');
    let control;
    const dis = f.readOnly;
    if (f.kind === 'text') {
      const attrs = { class: 'input', value: val || '', disabled: dis, readonly: !!f.calc, maxlength: f.max || null,
        oninput: e => set(e.target.value), onfocus: () => focusField(f.name) };
      control = f.multiline ? h('textarea', { ...attrs, rows: 3 }) : h('input', { ...attrs, type: 'text' });
      numericInput(f, control);
      validateInput(f, control);
    } else if (f.kind === 'checkbox') {
      control = checkbox('Checked', !!val, { disabled: dis, onchange: e => set(e.target.checked), onfocus: () => focusField(f.name) });
    } else if (f.kind === 'radio' || f.kind === 'dropdown') {
      control = select([['', '(none)'], ...f.options], val || '', { disabled: dis, onchange: e => set(e.target.value), onfocus: () => focusField(f.name) });
    } else if (f.kind === 'list') {
      control = select(f.options, null, { multiple: true, disabled: dis, size: Math.min(5, f.options.length),
        onchange: e => set([...e.target.selectedOptions].map(o => o.value)), onfocus: () => focusField(f.name) });
      [...control.options].forEach(o => { o.selected = (val || []).includes(o.value); });
    } else if (f.kind === 'signature') {
      control = button('Sign here', () => signField(f), 'small primary', { disabled: !f.widgets.length });
    }
    const pageNo = f.widgets[0] ? `p${f.widgets[0].page + 1}` : '';
    const goto = f.widgets.length && !isHidden(f) ? h('button', { type: 'button', class: 'btn small', title: 'Show on page', onclick: () => focusField(f.name, false, true) }, pageNo) : null;
    return h('div', { class: 'pe-f', dataset: { field: f.name } },
      h('div', { class: 'pe-fname' }, f.name, f.readOnly ? h('span', { class: 'badge' }, 'read-only') : null,
        isHidden(f) ? h('span', { class: 'badge', title: 'The form hides this field; it is not printed' }, 'hidden') : null,
        f.required ? h('span', { class: 'badge warn', title: 'The form requires this field' }, 'required') : null,
        f.validate ? h('span', { class: 'badge', title: 'The form checks the format of this field' }, 'checked') : null,
        f.calc ? h('span', { class: 'badge info', title: `${f.calc.op} of ${f.calc.fields.join(', ')}` }, 'auto') : null,
        f.kind === 'signature' ? h('span', { class: 'badge info' }, 'signature') : null, goto),
      control,
      S.problems?.has(f.name) ? h('div', { class: 'pe-ferr' }, S.problems.get(f.name)) : null);
  }

  async function signField(f) {
    const asset = await openSignatureDialog('signature');
    if (!asset) return;
    const w0 = f.widgets[0];
    const p = S.pages[w0.page];
    const box = G.rectPdfToView(p.view, p.rot, w0.rect);
    let w = box.w, hh = w * asset.h / asset.w;
    if (hh > box.h) { hh = box.h; w = hh * asset.w / asset.h; }
    pushUndo();
    const item = { id: uid(), page: p.index, type: 'sig', kind: 'signature', src: asset.src,
      x: box.x + (box.w - w) / 2, y: box.y + (box.h - hh) / 2, w, h: hh };
    S.items.push(item);
    S.changed = true;
    select_(item.id);
    renderItems();
    updateToolbar();
    p.el.scrollIntoView({ block: 'nearest' });
  }

  function setField(name, v, from) {
    S.fieldVals.set(name, v);
    S.dirtyFields.add(name);
    S.changed = true;
    const f = S.fields.find(x => x.name === name);
    for (const p of S.pages) for (const el of p.widgetEls) if (el.dataset.field === name) paintWidget(el, f);
    if (from !== 'side' && !(from === 'self' && fieldsCard?.contains(document.activeElement))) {
      const row = fieldsCard && [...fieldsCard.querySelectorAll('.pe-f')].find(r => r.dataset.field === name);
      if (row) { const fresh = fieldRow(f); if (S.focusField === name) fresh.classList.add('focus'); row.replaceWith(fresh); }
    }
    updateToolbar();
    if (from !== 'calc') recalc();
  }

  function focusField(name, fromPage = false, scroll = false) {
    S.focusField = name;
    for (const p of S.pages) for (const el of p.widgetEls) el.classList.toggle('focus', el.dataset.field === name);
    fieldsCard?.querySelectorAll('.pe-f').forEach(r => r.classList.toggle('focus', r.dataset.field === name));
    if (fromPage) {
      const row = [...fieldsCard.querySelectorAll('.pe-f')].find(r => r.dataset.field === name);
      row?.scrollIntoView({ block: 'nearest' });
    }
    if (scroll) {
      const el = S.pages.flatMap(p => p.widgetEls).find(x => x.dataset.field === name);
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      el?.querySelector('input,textarea,select')?.focus({ preventScroll: true });
    }
  }

  // Each form box on the page is a live control: type, tick or pick right where the field is.
  function renderWidgets() {
    const s = S.scale;
    for (const p of S.pages) { p.widgetEls.forEach(x => x.remove()); p.widgetEls = []; }
    for (const b of S.buttons || []) {
      for (const w of b.widgets) {
        const p = S.pages[w.page];
        if (!p || w.hidden) continue;
        const r = G.rectPdfToView(p.view, p.rot, w.rect);
        const what = b.action.type === 'reset' ? 'Reset fields' : b.action.type === 'submit' ? 'Check the form and submit'
          : b.action.type === 'uri' ? `Open ${b.action.uri}` : b.action.type === 'goto' ? `Go to ${b.action.dest || `page ${b.action.page + 1}`}`
          : b.action.type === 'named' ? b.action.n.replace(/([a-z])([A-Z])/, '$1 $2').toLowerCase() : b.action.hide ? `Hide ${b.action.targets.join(', ')}` : `Show ${b.action.targets.join(', ')}`;
        const node = h('div', { class: 'pe-widget k-button', dataset: { field: b.name }, title: what,
          style: { left: `${r.x * s}px`, top: `${r.y * s}px`, width: `${r.w * s}px`, height: `${r.h * s}px` } },
          h('button', { type: 'button', class: 'pe-wctl', 'aria-label': what, onclick: () => runButton(b) }));
        p.layer.prepend(node);
        p.widgetEls.push(node);
      }
    }
    for (const f of S.fields) {
      f.widgets.forEach(w => {
        const p = S.pages[w.page];
        if (!p) return;
        if (w.hidden) {
          // hidden from the start: the page image never drew it, so draw nothing.
          // hidden by a button: cover the drawn field so it's clear it won't print.
          if (!w.hidden0) {
            const r = G.rectPdfToView(p.view, p.rot, w.rect);
            const node = h('div', { class: 'pe-widget gone', dataset: { field: f.name }, title: `${f.name} is hidden and won't print`,
              style: { left: `${r.x * s}px`, top: `${r.y * s}px`, width: `${r.w * s}px`, height: `${r.h * s}px` } }, 'hidden');
            p.layer.prepend(node);
            p.widgetEls.push(node);
          }
          return;
        }
        const r = G.rectPdfToView(p.view, p.rot, w.rect);
        // the field's own font size from the form; 0 means "auto"
        const fs = (f.fontSize > 0 && f.kind !== 'checkbox' && f.kind !== 'radio' ? f.fontSize
          : Math.max(7, Math.min(r.h * 0.65, 12))) * s;
        const node = h('div', { class: `pe-widget k-${f.kind} ${S.focusField === f.name ? 'focus' : ''} ${f.readOnly ? 'ro' : ''}`,
          dataset: { field: f.name }, title: f.name,
          style: { left: `${r.x * s}px`, top: `${r.y * s}px`, width: `${r.w * s}px`, height: `${r.h * s}px`, fontSize: `${fs}px` } });
        node._w = w;
        const focus = () => focusField(f.name, true);
        const dis = f.readOnly;
        if (f.kind === 'text') {
          const attrs = { class: 'pe-wctl', disabled: dis, readonly: !!f.calc, maxlength: f.max || null, spellcheck: false,
            oninput: e => setField(f.name, e.target.value, 'page'), onfocus: focus };
          const ctl = f.multiline ? h('textarea', attrs) : h('input', { ...attrs, type: 'text' });
          numericInput(f, ctl);
          validateInput(f, ctl);
          node.append(ctl);
          if (S.problems?.has(f.name)) { node.classList.add('invalid'); node.title = S.problems.get(f.name); }
          if (f.calc) node.classList.add('calc');
        } else if (f.kind === 'checkbox' || f.kind === 'radio') {
          node.append(h('button', { type: 'button', class: 'pe-wctl', disabled: dis, onfocus: focus,
            'aria-label': f.kind === 'radio' ? `${f.name}: ${w.opt ?? ''}` : f.name,
            onclick: () => {
              if (f.kind === 'checkbox') setField(f.name, !S.fieldVals.get(f.name), 'page');
              else if (w.opt != null) setField(f.name, S.fieldVals.get(f.name) === w.opt ? '' : w.opt, 'page');
            } }));
        } else if (f.kind === 'dropdown') {
          node.append(select([['', ''], ...f.options], '', { class: 'pe-wctl', disabled: dis, onfocus: focus,
            onchange: e => setField(f.name, e.target.value, 'page') }));
        } else if (f.kind === 'list') {
          const sel = select(f.options, null, { class: 'pe-wctl', multiple: true, disabled: dis, onfocus: focus,
            onchange: e => setField(f.name, [...e.target.selectedOptions].map(o => o.value), 'page') });
          node.append(sel);
        } else if (f.kind === 'signature') {
          node.append(h('button', { type: 'button', class: 'pe-wctl', onclick: () => signField(f) }, 'Click to sign'));
        }
        paintWidget(node, f);
        p.layer.prepend(node); // under the items
        p.widgetEls.push(node);
      });
    }
  }

  function paintWidget(node, f) {
    const v = S.fieldVals.get(f.name);
    const ctl = node.querySelector('.pe-wctl');
    if (!ctl) return;
    if (f.kind === 'text') { if (document.activeElement !== ctl) ctl.value = v || ''; }
    else if (f.kind === 'checkbox') ctl.textContent = v ? '✓' : '';
    else if (f.kind === 'radio') ctl.textContent = v && v === node._w.opt ? '●' : '';
    else if (f.kind === 'dropdown') ctl.value = v || '';
    else if (f.kind === 'list') [...ctl.options].forEach(o => { o.selected = (v || []).includes(o.value); });
  }

  // ------------------------------------------------------------------ export
  async function exportPdf() {
    stopEditing();
    const L = await lib.pdfLib();
    const { PDFDocument, StandardFonts, rgb, degrees, LineCapStyle, BlendMode } = L;
    const doc = await PDFDocument.load(S.bytes.slice(), { updateMetadata: false });
    const warnings = [];

    // form fields first, so flattening doesn't bury our overlays
    if (S.fields.length) {
      const form = doc.getForm();
      for (const name of S.dirtyFields) {
        const v = S.fieldVals.get(name);
        try {
          const f = form.getField(name);
          if (f instanceof L.PDFTextField) f.setText(v || undefined);
          else if (f instanceof L.PDFCheckBox) v ? f.check() : f.uncheck();
          else if (f instanceof L.PDFRadioGroup) v ? f.select(v) : f.clear();
          else if (f instanceof L.PDFDropdown) v ? f.select(v) : f.clear();
          else if (f instanceof L.PDFOptionList) (v && v.length) ? f.select(v) : f.clear();
        } catch (e) {
          warnings.push(`Field "${name}": ${e.message}`);
        }
      }
      if (S.dirtyFields.size) {
        try {
          form.updateFieldAppearances(await doc.embedFont(StandardFonts.Helvetica));
        } catch (e) {
          throw new Error(`A form value has characters the standard PDF font can't show (${e.message.slice(0, 80)})`);
        }
      }
      // visibility changed by Hide/Show buttons
      for (const fd of [...S.fields, ...(S.buttons || [])]) {
        for (const w of fd.widgets) {
          if (w.hidden === w.hidden0) continue;
          try {
            const wd = form.getField(fd.name).acroField.getWidgets()[w.idx].dict;
            const F = wd.lookup(L.PDFName.of('F'))?.asNumber?.() ?? 0;
            wd.set(L.PDFName.of('F'), L.PDFNumber.of(w.hidden ? F | 2 : F & ~2));
          } catch (e) { warnings.push(`Could not ${w.hidden ? 'hide' : 'show'} "${fd.name}": ${e.message}`); }
        }
      }
      if (flattenBox.input.checked) {
        // pdf-lib's flatten paints hidden widgets too, so drop fields that are hidden
        for (const fd of S.fields) if (isHidden(fd)) {
          try { form.removeField(form.getField(fd.name)); } catch (e) { warnings.push(`Hidden field "${fd.name}" may print: ${e.message}`); }
        }
        try { form.flatten({ updateFieldAppearances: false }); }
        catch (e) { warnings.push(`Form could not be flattened, left fillable: ${e.message}`); }
      }
    }

    const fonts = new Map();
    const fontFor = async (name, bold) => {
      const key = `${name}${bold ? 'B' : ''}`;
      const std = { Helvetica: bold ? 'HelveticaBold' : 'Helvetica', Times: bold ? 'TimesRomanBold' : 'TimesRoman', Courier: bold ? 'CourierBold' : 'Courier' }[name] || 'Helvetica';
      if (!fonts.has(key)) fonts.set(key, await doc.embedFont(StandardFonts[std]));
      return fonts.get(key);
    };
    const images = new Map();
    const imageFor = async src => {
      if (!images.has(src)) {
        const bytes = dataUrlBytes(src);
        images.set(src, /^data:image\/jpe?g/.test(src) ? await doc.embedJpg(bytes) : await doc.embedPng(bytes));
      }
      return images.get(src);
    };
    const encodable = (font, text) => {
      let bad = 0, out = '';
      for (const ch of text) {
        try { font.encodeText(ch); out += ch; } catch { out += '?'; bad++; }
      }
      return { out, bad };
    };

    const pages = doc.getPages();
    for (const it of S.items) {
      const P = S.pages[it.page];
      const page = pages[it.page];
      const { view, rot } = P;
      const rotate = degrees(rot);
      if (it.type === 'text') {
        const font = await fontFor(it.font, it.bold);
        const [r, g, b] = hexToRgb(it.color);
        const lines = it.text.split('\n');
        for (let i = 0; i < lines.length; i++) {
          const { out, bad } = encodable(font, lines[i]);
          if (bad) warnings.push(`${bad} character(s) in "${lines[i].slice(0, 30)}" can't be shown in ${it.font} and became "?"`);
          if (!out) continue;
          const baseY = it.y + i * it.size * LINE_H + (BASELINE[it.font] || BASELINE.Helvetica) * it.size;
          const o = G.viewToPdf(view, rot, it.x, baseY);
          page.drawText(out, { x: o.x, y: o.y, size: it.size, font, color: rgb(r, g, b), rotate });
        }
      } else if (it.type === 'sig' || it.type === 'image') {
        const img = await imageFor(it.src);
        const pl = G.placement(view, rot, it.x, it.y, it.w, it.h);
        page.drawImage(img, { x: pl.x, y: pl.y, width: it.w, height: it.h, rotate: degrees(pl.rotate) });
      } else if (it.type === 'whiteout' || it.type === 'highlight') {
        const pl = G.placement(view, rot, it.x, it.y, it.w, it.h);
        const [r, g, b] = it.type === 'whiteout' ? [1, 1, 1] : hexToRgb(it.color);
        page.drawRectangle({ x: pl.x, y: pl.y, width: it.w, height: it.h, rotate: degrees(pl.rotate), color: rgb(r, g, b),
          borderWidth: 0, opacity: it.type === 'highlight' ? 0.35 : 1, blendMode: it.type === 'highlight' ? BlendMode.Multiply : undefined });
      } else if (it.type === 'check' || it.type === 'cross') {
        const [r, g, b] = hexToRgb(it.color);
        const segs = it.type === 'check'
          ? [[CHECK_PTS[0], CHECK_PTS[1]], [CHECK_PTS[1], CHECK_PTS[2]]]
          : [[[0.15, 0.15], [0.85, 0.85]], [[0.85, 0.15], [0.15, 0.85]]];
        const thickness = Math.max(1.2, it.w * 0.12);
        for (const [a, c] of segs) {
          page.drawLine({ start: G.viewToPdf(view, rot, it.x + a[0] * it.w, it.y + a[1] * it.h),
            end: G.viewToPdf(view, rot, it.x + c[0] * it.w, it.y + c[1] * it.h),
            thickness, color: rgb(r, g, b), lineCap: LineCapStyle.Round });
        }
      } else if (it.type === 'line') {
        const [r, g, b] = hexToRgb(it.color);
        const y = it.y + it.h / 2;
        page.drawLine({ start: G.viewToPdf(view, rot, it.x, y), end: G.viewToPdf(view, rot, it.x + it.w, y),
          thickness: it.thick, color: rgb(r, g, b), lineCap: LineCapStyle.Butt });
      }
    }

    const out = await doc.save();
    download(new Blob([out], { type: 'application/pdf' }), `${baseName(S.file.name)}-signed.pdf`);
    S.changed = false;
    updateToolbar();
    if (warnings.length) toast(warnings.slice(0, 2).join(' · ') + (warnings.length > 2 ? ` (+${warnings.length - 2} more)` : ''), 'error');
    else toast('Saved');
  }

  // ------------------------------------------------------------------ keyboard
  on(document, 'keydown', e => {
    if (!S.pdf || S.destroyed || document.querySelector('.pe-backdrop')) return;
    const mod = e.ctrlKey || e.metaKey;
    if (S.editing) {
      if (e.key === 'Escape') { e.preventDefault(); stopEditing(); }
      return;
    }
    const tag = document.activeElement?.tagName;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || document.activeElement?.isContentEditable) return;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if (e.key === 'Escape') { setTool('select'); select_(null); return; }
    if (!S.sel) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelected(); return; }
    if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSelected(); return; }
    if (e.key === 'Enter') {
      const it = S.items.find(x => x.id === S.sel);
      if (it?.type === 'text') { e.preventDefault(); startEditing(it.id); }
      return;
    }
    const step = e.shiftKey ? 10 : 1;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (d) {
      e.preventDefault();
      // one undo step per burst of nudges
      const now = Date.now();
      const it = S.items.find(x => x.id === S.sel);
      if (!it) return;
      if (!S.lastNudge || now - S.lastNudge > 800) pushUndo();
      S.lastNudge = now;
      it.x += d[0]; it.y += d[1];
      clampItem(it);
      S.changed = true;
      renderItems(); updateToolbar();
    }
  });
  // leaving a text box by clicking elsewhere ends editing
  on(document, 'pointerdown', e => {
    if (S.editing && !e.target.closest(`.pe-item[data-id="${S.editing}"]`)) stopEditing();
  }, true);

  return () => {
    S.destroyed = true;
    teardownObservers();
    for (const [t, type, fn, opts] of listeners) t.removeEventListener(type, fn, opts);
    S.pages.forEach(p => p.task?.cancel());
    if (S.pdf) { S.pdf.destroy(); S.pdf = null; }
    document.querySelector('.pe-backdrop')?.remove();
  };
}
