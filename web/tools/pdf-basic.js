// Client-side PDF tools: merge, organize, split, PDF→images, images→PDF, stamp, metadata, text.
// Nothing here leaves the browser.
import {
  h, clear, card, field, row, stack, input, select, checkbox, button, segmented, badge, kv, note,
  busy, spinner, fileDrop, download, readBytes, fmtBytes, baseName, lib, parseRanges, toast, copyText, debounce,
} from '/ui.js';
import {
  isPdf, isImage, loadPdfLib, showLoadError, savePdf, downloadPdf, limiter, lazyThumb, fileList,
  embedImageFile, pageCount, pageToBlob, openPdfJs, renderPage, zip, pdfStyles,
} from '/tools/lib/pdfutil.js';

const PAGE_SIZES = { letter: [612, 792], a4: [595.28, 841.89], legal: [612, 1008] };

/** A single-PDF picker: shows the drop zone, then a file header with "Change file". */
function singlePdf(el, onLoad, { accept = 'application/pdf,.pdf', label = 'Drop a PDF here or click to choose' } = {}) {
  pdfStyles();
  const top = h('div');
  const body = h('div', { class: 'stack' });
  const showDrop = () => {
    clear(body);
    clear(top, fileDrop({ accept, label, onFiles: ([f]) => load(f) }));
  };
  async function load(file) {
    clear(top, h('div', { class: 'file-item' },
      h('span', { class: 'fi-name' }, file.name), h('span', { class: 'fi-meta' }, fmtBytes(file.size)),
      button('Change file', showDrop, 'small')));
    clear(body, spinner('Reading PDF…'));
    try {
      const bytes = await readBytes(file);
      await onLoad({ file, bytes, body });
    } catch (e) {
      console.error(e);
      showLoadError(body, e);
    }
  }
  showDrop();
  clear(el, top, body);
}

// =================================================================== merge
export function merge(el) {
  pdfStyles();
  const out = input({ value: 'merged', placeholder: 'merged' });
  const list = fileList({
    render: it => it.kind === 'pdf'
      ? [h('span', { class: 'fi-meta' }, it.pages === 'locked' ? 'encrypted' : it.pages == null ? '…' : `${it.pages} pp`),
        input({ class: 'input fi-range', placeholder: 'all pages', value: it.range || '', title: 'Pages to include, e.g. 1-3, 5',
          oninput: e => { it.range = e.target.value; } })]
      : h('span', { class: 'fi-meta' }, 'image'),
    onchange: items => { go.disabled = items.length < 1; empty.hidden = items.length > 0; },
  });
  const empty = h('div', { class: 'hint' }, 'Add two or more PDFs or images. Drag rows to change the order.');
  async function add(files) {
    const items = files.filter(f => isPdf(f) || isImage(f)).map(file => ({ file, kind: isPdf(file) ? 'pdf' : 'image', pages: null, range: '' }));
    if (items.length < files.length) toast('Skipped files that are not PDFs or images', 'error');
    list.set([...list.items, ...items]);
    for (const it of items) if (it.kind === 'pdf') { it.pages = await pageCount(it.file); list.set(list.items); }
  }
  const go = button('Merge & download', () => busy(go, async () => {
    const { PDFDocument } = await lib.pdfLib();
    const outDoc = await PDFDocument.create();
    for (const it of list.items) {
      if (it.kind === 'pdf') {
        const src = await loadPdfLib(await readBytes(it.file));
        const n = src.getPageCount();
        const idx = it.range.trim() ? parseRanges(it.range, n) : [...Array(n).keys()];
        const pages = await outDoc.copyPages(src, idx);
        pages.forEach(p => outDoc.addPage(p));
      } else {
        const img = await embedImageFile(outDoc, it.file);
        const [w, hgt] = fitLong(img.width, img.height, 842);
        outDoc.addPage([w, hgt]).drawImage(img, { x: 0, y: 0, width: w, height: hgt });
      }
    }
    downloadPdf(await savePdf(outDoc), (out.value.trim() || 'merged'));
    toast(`Merged ${outDoc.getPageCount()} pages`);
  }), 'primary', { disabled: true });
  clear(el,
    card(null, stack(
      fileDrop({ accept: 'application/pdf,.pdf,image/*', multiple: true, label: 'Drop PDFs and images, or click to choose', onFiles: add }),
      empty, list.el,
      row(field('Output file name', out), go))));
}

function fitLong(w, hgt, max) {
  const s = Math.min(1, max / Math.max(w, hgt));
  return [w * s, hgt * s];
}

// =================================================================== organize
export function organize(el) {
  singlePdf(el, async ({ file, bytes, body }) => {
    const { degrees } = await lib.pdfLib();
    const srcDoc = await loadPdfLib(bytes);
    const pdf = await openPdfJs(bytes);
    const origRot = srcDoc.getPages().map(p => p.getRotation().angle);
    const sizes = srcDoc.getPages().map(p => { const s = p.getSize(); return [s.width, s.height]; });
    let nextId = 0;
    let pages = srcDoc.getPages().map((_, i) => ({ id: nextId++, src: i, rot: 0, size: sizes[i] }));
    const canvases = new Map();
    const cancels = [];
    const run = limiter(3);
    const undo = [];
    let sel = new Set();
    let anchor = null;
    let dragIds = null;

    const snapshot = () => { undo.push(pages.map(p => ({ ...p }))); if (undo.length > 50) undo.shift(); undoBtn.disabled = false; };
    const canvasFor = p => {
      if (!canvases.has(p.id)) {
        const c = h('canvas', { width: 100, height: 130 });
        if (p.src != null) cancels.push(lazyThumb(pdf, p.src + 1, c, { width: 120, run }));
        canvases.set(p.id, c);
      }
      return canvases.get(p.id);
    };

    const grid = h('div', { class: 'thumbs', role: 'listbox', 'aria-multiselectable': 'true' });
    const status = h('span', { class: 'muted' });
    const act = (label, title, fn) => h('button', { type: 'button', title, onclick: e => { e.stopPropagation(); fn(); } }, label);

    function draw() {
      clear(grid, pages.map((p, i) => {
        const vis = p.src == null ? h('div', { class: 'blank-page' }, 'blank') : canvasFor(p);
        if (p.src != null) {
          const q = ((p.rot % 360) + 360) % 360;
          vis.style.transform = q ? `rotate(${q}deg)${q % 180 ? ' scale(.75)' : ''}` : '';
          vis.style.transition = 'transform .15s';
        }
        const t = h('div', {
          class: `thumb ${sel.has(p.id) ? 'sel' : ''} ${p.src == null ? 'blank' : ''}`, tabindex: 0, draggable: 'true',
          role: 'option', 'aria-selected': String(sel.has(p.id)), dataset: { id: p.id },
          onclick: e => select(i, e),
          onkeydown: e => keys(e, i),
          ondragstart: e => {
            dragIds = sel.has(p.id) ? pages.filter(x => sel.has(x.id)).map(x => x.id) : [p.id];
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', 'pages');
          },
          ondragend: () => { dragIds = null; clearIndicators(); },
          ondragover: e => {
            if (!dragIds) return;
            e.preventDefault();
            const r = t.getBoundingClientRect();
            const after = e.clientX > r.left + r.width / 2;
            clearIndicators();
            t.classList.add(after ? 'drop-after' : 'drop-before');
          },
          ondragleave: () => t.classList.remove('drop-before', 'drop-after'),
          ondrop: e => {
            e.preventDefault();
            if (!dragIds) return;
            const after = t.classList.contains('drop-after');
            clearIndicators();
            moveTo(dragIds, p.id, after);
          },
        },
        h('div', { class: 't-actions' },
          act('↺', 'Rotate left', () => { snapshot(); p.rot -= 90; draw(); }),
          act('↻', 'Rotate right', () => { snapshot(); p.rot += 90; draw(); }),
          act('⧉', 'Duplicate', () => { snapshot(); pages.splice(i + 1, 0, { ...p, id: nextId++ }); draw(); }),
          act('✕', 'Delete', () => { snapshot(); pages.splice(i, 1); sel.delete(p.id); draw(); })),
        vis,
        h('span', { class: 't-num' }, p.src == null ? `${i + 1} · blank` : `${i + 1}${p.src !== i ? ` (was ${p.src + 1})` : ''}`));
        return t;
      }));
      status.textContent = `${pages.length} page${pages.length === 1 ? '' : 's'}${sel.size ? ` · ${sel.size} selected` : ''}`;
      for (const b of selBtns) b.disabled = !sel.size;
    }
    const clearIndicators = () => grid.querySelectorAll('.drop-before,.drop-after').forEach(x => x.classList.remove('drop-before', 'drop-after'));

    function select(i, e) {
      const id = pages[i].id;
      if (e.shiftKey && anchor != null) {
        const a = pages.findIndex(p => p.id === anchor);
        const [lo, hi] = a < i ? [a, i] : [i, a];
        if (!(e.ctrlKey || e.metaKey)) sel = new Set();
        for (let k = lo; k <= hi; k++) sel.add(pages[k].id);
      } else if (e.ctrlKey || e.metaKey) {
        sel.has(id) ? sel.delete(id) : sel.add(id);
        anchor = id;
      } else {
        sel = sel.size === 1 && sel.has(id) ? new Set() : new Set([id]);
        anchor = id;
      }
      draw();
      focusIdx(i);
    }
    function focusIdx(i) { grid.children[Math.max(0, Math.min(i, pages.length - 1))]?.focus(); }
    function keys(e, i) {
      const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
      if (step && e.altKey) {
        e.preventDefault();
        const ids = sel.size ? pages.filter(x => sel.has(x.id)).map(x => x.id) : [pages[i].id];
        const idxs = ids.map(id => pages.findIndex(p => p.id === id));
        const target = step < 0 ? Math.min(...idxs) - 1 : Math.max(...idxs) + 1;
        if (target < 0 || target >= pages.length) return;
        moveTo(ids, pages[target].id, step > 0);
        focusIdx(i + step);
      } else if (step) {
        e.preventDefault();
        focusIdx(i + step);
      } else if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        select(i, { ctrlKey: true });
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        if (!sel.size) sel = new Set([pages[i].id]);
        delSel();
        focusIdx(i);
      }
    }
    function moveTo(ids, targetId, after) {
      if (ids.includes(targetId)) return;
      snapshot();
      const moving = pages.filter(p => ids.includes(p.id));
      const rest = pages.filter(p => !ids.includes(p.id));
      let at = rest.findIndex(p => p.id === targetId) + (after ? 1 : 0);
      rest.splice(at, 0, ...moving);
      pages = rest;
      draw();
    }
    const rotSel = d => { snapshot(); pages.forEach(p => { if (sel.has(p.id)) p.rot += d; }); draw(); };
    const delSel = () => {
      if (sel.size === pages.length) return toast('That would delete every page', 'error');
      snapshot(); pages = pages.filter(p => !sel.has(p.id)); sel = new Set(); draw();
    };
    const insertBlank = () => {
      snapshot();
      const idxs = pages.map((p, i) => sel.has(p.id) ? i : -1).filter(i => i >= 0);
      const at = idxs.length ? Math.max(...idxs) : pages.length - 1;
      const ref = pages[at] || pages[0];
      pages.splice(at + 1, 0, { id: nextId++, src: null, rot: 0, size: ref ? ref.size : PAGE_SIZES.letter });
      draw();
    };

    async function build(list) {
      const { PDFDocument } = await lib.pdfLib();
      const outDoc = await PDFDocument.create();
      const unique = [...new Set(list.filter(p => p.src != null).map(p => p.src))];
      const copied = new Map((await outDoc.copyPages(srcDoc, unique)).map((pg, k) => [unique[k], pg]));
      const used = new Set();
      for (const p of list) {
        if (p.src == null) {
          const pg = outDoc.addPage(p.size);
          if (p.rot) pg.setRotation(degrees(((p.rot % 360) + 360) % 360));
          continue;
        }
        let pg;
        if (!used.has(p.src)) { pg = copied.get(p.src); used.add(p.src); }
        else [pg] = await outDoc.copyPages(srcDoc, [p.src]); // a duplicate needs its own copy
        outDoc.addPage(pg);
        pg.setRotation(degrees((((origRot[p.src] + p.rot) % 360) + 360) % 360));
      }
      return savePdf(outDoc);
    }

    const btn = (l, fn, kind, t) => button(l, fn, `small ${kind || ''}`.trim(), { title: t || l });
    const selBtns = [
      btn('↺ Rotate left', () => rotSel(-90)), btn('↻ Rotate right', () => rotSel(90)),
      btn('Delete', delSel, 'danger', 'Delete selected (Del)'),
    ];
    const extractBtn = btn('Extract selected', () => busy(extractBtn, async () =>
      downloadPdf(await build(pages.filter(p => sel.has(p.id))), `${baseName(file.name)}-extract`)));
    selBtns.push(extractBtn);
    const undoBtn = btn('Undo', () => { if (undo.length) { pages = undo.pop(); sel = new Set([...sel].filter(id => pages.some(p => p.id === id))); draw(); } undoBtn.disabled = !undo.length; });
    undoBtn.disabled = true;
    const saveBtn = button('Save PDF', () => busy(saveBtn, async () => {
      downloadPdf(await build(pages), `${baseName(file.name)}-organized`);
    }), 'primary small');

    clear(body,
      h('div', { class: 'pdf-toolbar' },
        btn('Select all', () => { sel = new Set(pages.map(p => p.id)); draw(); }),
        btn('None', () => { sel = new Set(); draw(); }),
        ...selBtns,
        btn('+ Blank page', insertBlank, '', 'Insert a blank page after the selection (or at the end)'),
        undoBtn, status, h('span', { class: 'right' }), saveBtn),
      h('div', { class: 'hint' }, 'Click to select, Shift/Ctrl-click for more. Drag to reorder, or Alt+arrow keys. Hover a page for rotate, duplicate and delete.'),
      grid);
    draw();
    return () => cancels.forEach(c => c());
  });
}

// =================================================================== split
export function split(el) {
  singlePdf(el, async ({ file, bytes, body }) => {
    const { PDFDocument } = await lib.pdfLib();
    const src = await loadPdfLib(bytes);
    const n = src.getPageCount();
    const mode = segmented([['ranges', 'Page ranges'], ['every', 'Every N pages'], ['each', 'One file per page']], 'ranges', v => show(v));
    const ranges = input({ placeholder: `e.g. 1-3, 5, 8-${n}`, class: 'input mono' });
    const oneFile = checkbox('Put all ranges in one PDF', false);
    const everyN = input({ type: 'number', min: 1, max: n, value: Math.min(2, n), class: 'input' });
    const opts = h('div', { class: 'stack' });
    function show(v) {
      if (v === 'ranges') clear(opts, field('Ranges', ranges, 'Each comma-separated group becomes its own file. "8-" means 8 to the end.'), oneFile);
      else if (v === 'every') clear(opts, field('Pages per file', everyN));
      else clear(opts, h('div', { class: 'hint' }, `${n} files, one per page, downloaded as a zip.`));
    }
    show('ranges');
    const stem = baseName(file.name);
    async function make(idx) {
      const d = await PDFDocument.create();
      (await d.copyPages(src, idx)).forEach(p => d.addPage(p));
      return savePdf(d);
    }
    const label = idx => idx.length === 1 ? `p${idx[0] + 1}` : `p${idx[0] + 1}-${idx[idx.length - 1] + 1}`;
    const go = button('Split & download', () => busy(go, async () => {
      let groups;
      if (mode.value === 'ranges') {
        const spec = ranges.value.trim();
        if (!spec) throw new Error('Enter at least one page range');
        groups = spec.split(',').map(g => g.trim()).filter(Boolean).map(g => parseRanges(g, n));
        if (oneFile.input.checked) groups = [[...new Set(groups.flat())]];
      } else if (mode.value === 'every') {
        const k = Math.max(1, parseInt(everyN.value, 10) || 1);
        groups = [];
        for (let i = 0; i < n; i += k) groups.push([...Array(Math.min(k, n - i)).keys()].map(x => x + i));
      } else {
        groups = [...Array(n).keys()].map(i => [i]);
      }
      if (groups.length === 1) return downloadPdf(await make(groups[0]), `${stem}-${label(groups[0])}`);
      const files = [];
      for (const g of groups) files.push({ name: `${stem}-${label(g)}.pdf`, data: await make(g) });
      download(await zip(files), `${stem}-split.zip`);
      toast(`${files.length} files`);
    }), 'primary');
    clear(body, card(null, stack(h('div', { class: 'muted' }, `${n} pages`), mode, opts, row(go))));
  });
}

// =================================================================== PDF -> images
export function toImages(el) {
  singlePdf(el, async ({ file, bytes, body }) => {
    const pdf = await openPdfJs(bytes);
    const n = pdf.numPages;
    const fmt = select([['image/png', 'PNG'], ['image/jpeg', 'JPEG']], 'image/png');
    const dpi = select([[72, '72 DPI (screen)'], [150, '150 DPI'], [200, '200 DPI'], [300, '300 DPI (print)']], 150);
    const range = input({ placeholder: `all ${n} pages`, class: 'input mono' });
    const q = input({ type: 'range', min: 40, max: 100, value: 88 });
    const qLabel = h('span', { class: 'hint' }, '88%');
    q.oninput = () => { qLabel.textContent = `${q.value}%`; };
    const qField = field('JPEG quality', h('div', null, q, qLabel));
    const syncQ = () => { qField.hidden = fmt.value !== 'image/jpeg'; };
    fmt.onchange = syncQ; syncQ();
    const strip = h('div', { class: 'preview-strip' });
    const progress = h('span', { class: 'muted' });
    // preview of the first pages
    for (let i = 1; i <= Math.min(n, 6); i++) {
      const page = await pdf.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      strip.append(await renderPage(page, 150 / vp.height));
    }
    const go = button('Convert & download', () => busy(go, async () => {
      const idx = range.value.trim() ? parseRanges(range.value, n) : [...Array(n).keys()];
      const ext = fmt.value === 'image/png' ? 'png' : 'jpg';
      const scale = Number(dpi.value) / 72;
      const stem = baseName(file.name);
      const files = [];
      for (const [k, i] of idx.entries()) {
        progress.textContent = `Rendering page ${i + 1} (${k + 1}/${idx.length})…`;
        const page = await pdf.getPage(i + 1);
        const blob = await pageToBlob(page, scale, fmt.value, Number(q.value) / 100);
        page.cleanup();
        files.push({ name: `${stem}-p${String(i + 1).padStart(String(n).length, '0')}.${ext}`, blob });
      }
      progress.textContent = '';
      if (files.length === 1) return download(files[0].blob, files[0].name);
      download(await zip(await Promise.all(files.map(async f => ({ name: f.name, data: new Uint8Array(await f.blob.arrayBuffer()) })))), `${stem}-images.zip`);
    }), 'primary');
    clear(body,
      card(null, stack(
        row(field('Format', fmt), field('Resolution', dpi), field('Pages', range, 'e.g. 1-3, 7'), qField),
        row(go, progress))),
      card(`Preview · ${n} page${n === 1 ? '' : 's'}`, strip));
  });
}

// =================================================================== images -> PDF
export function fromImages(el) {
  pdfStyles();
  const size = select([['fit', 'Fit to image'], ['letter', 'Letter'], ['a4', 'A4'], ['legal', 'Legal']], 'letter');
  const orient = select([['auto', 'Auto'], ['portrait', 'Portrait'], ['landscape', 'Landscape']], 'auto');
  const margin = select([[0, 'None'], [18, 'Small (¼ in)'], [36, 'Medium (½ in)'], [72, 'Large (1 in)']], 18);
  const out = input({ value: 'images' });
  const list = fileList({ onchange: items => { go.disabled = !items.length; } });
  const go = button('Create PDF', () => busy(go, async () => {
    const { PDFDocument } = await lib.pdfLib();
    const doc = await PDFDocument.create();
    const m = Number(margin.value);
    for (const it of list.items) {
      const img = await embedImageFile(doc, it.file);
      let pw, ph;
      if (size.value === 'fit') {
        [pw, ph] = fitLong(img.width, img.height, 842);
        pw += 2 * m; ph += 2 * m;
      } else {
        [pw, ph] = PAGE_SIZES[size.value];
        const land = orient.value === 'landscape' || (orient.value === 'auto' && img.width > img.height);
        if (land) [pw, ph] = [ph, pw];
      }
      const aw = pw - 2 * m, ah = ph - 2 * m;
      const s = Math.min(aw / img.width, ah / img.height);
      const w = img.width * s, hh = img.height * s;
      doc.addPage([pw, ph]).drawImage(img, { x: (pw - w) / 2, y: (ph - hh) / 2, width: w, height: hh });
    }
    downloadPdf(await savePdf(doc), out.value.trim() || 'images');
  }), 'primary', { disabled: true });
  clear(el, card(null, stack(
    fileDrop({ accept: 'image/*', multiple: true, label: 'Drop images (JPEG, PNG, WebP…) or click to choose',
      onFiles: fs => list.set([...list.items, ...fs.filter(isImage).map(file => ({ file }))]) }),
    list.el,
    row(field('Page size', size), field('Orientation', orient), field('Margin', margin)),
    row(field('Output file name', out), go))));
}

// =================================================================== watermark & page numbers
export function stamp(el) {
  singlePdf(el, async ({ file, bytes, body }) => {
    const pdfLib = await lib.pdfLib();
    const { PDFDocument, StandardFonts, rgb, degrees } = pdfLib;
    const src = await loadPdfLib(bytes);
    const n = src.getPageCount();

    const wmOn = checkbox('Watermark', true);
    const wmText = input({ value: 'CONFIDENTIAL' });
    const wmSize = input({ type: 'number', value: 60, min: 6, max: 300, class: 'input' });
    const wmOpacity = input({ type: 'range', min: 5, max: 100, value: 20 });
    const wmRot = input({ type: 'number', value: 45, min: -180, max: 180, class: 'input' });
    const wmColor = h('input', { type: 'color', value: '#c0392b' });
    const wmLayout = select([['center', 'Centered'], ['tile', 'Tiled']], 'center');

    const pnOn = checkbox('Page numbers', false);
    const pnPos = select([['bc', 'Bottom center'], ['br', 'Bottom right'], ['bl', 'Bottom left'], ['tc', 'Top center'], ['tr', 'Top right'], ['tl', 'Top left']], 'bc');
    const pnFmt = select([['{n}', '1'], ['Page {n}', 'Page 1'], ['Page {n} of {total}', 'Page 1 of N'], ['{n} / {total}', '1 / N'], ['bates', 'Bates number']], 'Page {n} of {total}');
    const pnStart = input({ type: 'number', value: 1, min: 0, class: 'input' });
    const pnSize = input({ type: 'number', value: 10, min: 5, max: 48, class: 'input' });
    const bPrefix = input({ value: 'ABC', placeholder: 'prefix' });
    const bDigits = input({ type: 'number', value: 6, min: 1, max: 12, class: 'input' });
    const batesFields = row(field('Bates prefix', bPrefix), field('Digits', bDigits));
    const syncBates = () => { batesFields.hidden = pnFmt.value !== 'bates'; };
    pnFmt.onchange = () => { syncBates(); refresh(); };
    syncBates();

    const range = input({ placeholder: `all ${n} pages`, class: 'input mono' });
    const margin = input({ type: 'number', value: 28, min: 0, max: 200, class: 'input' });

    const hex = v => rgb(parseInt(v.slice(1, 3), 16) / 255, parseInt(v.slice(3, 5), 16) / 255, parseInt(v.slice(5, 7), 16) / 255);

    function stampPage(page, fonts, num, total) {
      const { width: W, height: H } = page.getSize();
      if (wmOn.input.checked && wmText.value.trim()) {
        const text = wmText.value;
        const size = Number(wmSize.value) || 60;
        const font = fonts.bold;
        const tw = font.widthOfTextAtSize(text, size);
        const th = size * 0.7;
        const a = (Number(wmRot.value) || 0) * Math.PI / 180;
        const opts = { size, font, color: hex(wmColor.value), opacity: Number(wmOpacity.value) / 100, rotate: degrees(Number(wmRot.value) || 0) };
        const at = (cx, cy) => page.drawText(text, {
          ...opts,
          x: cx - (tw / 2) * Math.cos(a) + (th / 2) * Math.sin(a),
          y: cy - (tw / 2) * Math.sin(a) - (th / 2) * Math.cos(a),
        });
        if (wmLayout.value === 'tile') {
          const stepX = Math.max(tw * Math.abs(Math.cos(a)) + size * 2, size * 4);
          const stepY = Math.max(tw * Math.abs(Math.sin(a)) + size * 2, size * 3);
          for (let y = stepY / 2; y < H + stepY; y += stepY)
            for (let x = stepX / 2; x < W + stepX; x += stepX) at(x, y);
        } else at(W / 2, H / 2);
      }
      if (pnOn.input.checked) {
        const size = Number(pnSize.value) || 10;
        const label = pnFmt.value === 'bates'
          ? `${bPrefix.value}${String(num).padStart(Number(bDigits.value) || 6, '0')}`
          : pnFmt.value.replace('{n}', num).replace('{total}', total);
        const tw = fonts.regular.widthOfTextAtSize(label, size);
        const m = Number(margin.value) || 0;
        const p = pnPos.value;
        const x = p[1] === 'l' ? m : p[1] === 'r' ? W - m - tw : (W - tw) / 2;
        const y = p[0] === 'b' ? m : H - m - size;
        page.drawText(label, { x, y, size, font: fonts.regular, color: rgb(0.1, 0.1, 0.1) });
      }
    }

    async function apply(doc, indexes, numberFor, total) {
      const fonts = { bold: await doc.embedFont(StandardFonts.HelveticaBold), regular: await doc.embedFont(StandardFonts.Helvetica) };
      const pages = doc.getPages();
      indexes.forEach(i => stampPage(pages[i], fonts, numberFor(i), total));
    }

    const targetIdx = () => range.value.trim() ? parseRanges(range.value, n) : [...Array(n).keys()];
    // Numbering counts the stamped pages in order, starting at "Start at".
    const numbering = idx => { const map = new Map(idx.map((i, k) => [i, (Number(pnStart.value) || 0) + k])); return i => map.get(i); };

    const previewCanvas = h('canvas', { class: 'stamp-preview' });
    const previewNote = h('div', { class: 'hint' });
    const refresh = debounce(async () => {
      try {
        const idx = targetIdx();
        if (!idx.length) return;
        const first = idx[0];
        const d = await PDFDocument.create();
        const [pg] = await d.copyPages(src, [first]);
        d.addPage(pg);
        const num = numbering(idx);
        await apply(d, [0], () => num(first), pnFmt.value === 'bates' ? '' : idx.length);
        const pdf = await openPdfJs(await d.save());
        const page = await pdf.getPage(1);
        const vp = page.getViewport({ scale: 1 });
        await renderPage(page, Math.min(560, el.clientWidth - 40) / vp.width, previewCanvas);
        previewNote.textContent = `Preview of page ${first + 1}`;
        pdf.destroy();
      } catch (e) {
        previewNote.textContent = e.message;
      }
    }, 300);

    const go = button('Apply & download', () => busy(go, async () => {
      if (!wmOn.input.checked && !pnOn.input.checked) throw new Error('Turn on a watermark or page numbers');
      const d = await loadPdfLib(bytes);
      const idx = targetIdx();
      await apply(d, idx, numbering(idx), idx.length);
      downloadPdf(await savePdf(d), `${baseName(file.name)}-stamped`);
    }), 'primary');

    const op = h('span', { class: 'hint' }, '20%');
    wmOpacity.addEventListener('input', () => { op.textContent = `${wmOpacity.value}%`; });
    clear(body, h('div', { class: 'grid2' },
      h('div', null,
        card(null, stack(wmOn,
          field('Text', wmText),
          row(field('Size', wmSize), field('Rotation°', wmRot), field('Color', wmColor), field('Layout', wmLayout)),
          field('Opacity', h('div', null, wmOpacity, op)))),
        card(null, stack(pnOn,
          row(field('Format', pnFmt), field('Position', pnPos)),
          row(field('Start at', pnStart), field('Size', pnSize)),
          batesFields)),
        card(null, stack(row(field('Apply to pages', range, `of ${n}`), field('Margin (pt)', margin)), row(go)))),
      card('Preview', previewCanvas, previewNote)));
    body.addEventListener('input', refresh);
    body.addEventListener('change', refresh);
    refresh();
  });
}

// =================================================================== metadata
export function meta(el) {
  singlePdf(el, async ({ file, bytes, body }) => {
    const { PDFName } = await lib.pdfLib();
    const doc = await loadPdfLib(bytes, { allowEncrypted: true });
    const encrypted = !!doc.__kitEncrypted;
    const head = new TextDecoder().decode(bytes.slice(0, 16));
    const version = (head.match(/%PDF-(\d\.\d)/) || [])[1] || '?';
    let formCount = 0;
    try { formCount = doc.getForm().getFields().length; } catch { /* no AcroForm or encrypted */ }
    const sizeName = (w, hh) => {
      const [a, b] = [Math.min(w, hh), Math.max(w, hh)];
      for (const [k, [x, y]] of Object.entries(PAGE_SIZES)) if (Math.abs(a - x) < 2 && Math.abs(b - y) < 2) return k === 'a4' ? 'A4' : k[0].toUpperCase() + k.slice(1);
      return null;
    };
    const sizes = new Map();
    for (const p of doc.getPages()) {
      const { width, height } = p.getSize();
      const key = `${width.toFixed(0)} × ${height.toFixed(0)} pt (${(width / 72).toFixed(2)} × ${(height / 72).toFixed(2)} in)${sizeName(width, height) ? ` · ${sizeName(width, height)}` : ''}`;
      sizes.set(key, (sizes.get(key) || 0) + 1);
    }
    const safe = fn => { try { return fn(); } catch { return undefined; } };
    const fmtD = d => d instanceof Date && !isNaN(d) ? d.toLocaleString() : '';
    const hasXmp = !!safe(() => doc.catalog.get(PDFName.of('Metadata')));

    const f = {
      title: input({ value: safe(() => doc.getTitle()) || '' }),
      author: input({ value: safe(() => doc.getAuthor()) || '' }),
      subject: input({ value: safe(() => doc.getSubject()) || '' }),
      keywords: input({ value: safe(() => doc.getKeywords()) || '' }),
      creator: input({ value: safe(() => doc.getCreator()) || '' }),
      producer: input({ value: safe(() => doc.getProducer()) || '' }),
    };
    const info = kv([
      ['Pages', doc.getPageCount()],
      ['Page sizes', h('div', null, [...sizes].map(([k, c]) => h('div', null, `${k}${sizes.size > 1 ? ` — ${c} page${c > 1 ? 's' : ''}` : ''}`)))],
      ['PDF version', version],
      ['Encrypted', encrypted ? badge('yes', 'warn') : 'no'],
      ['Form fields', formCount],
      ['XMP metadata', hasXmp ? 'present' : 'none'],
      ['Created', fmtD(safe(() => doc.getCreationDate()))],
      ['Modified', fmtD(safe(() => doc.getModificationDate()))],
      ['File size', fmtBytes(file.size)],
    ]);
    const save = button('Save changes', () => busy(save, async () => {
      doc.setTitle(f.title.value); doc.setAuthor(f.author.value); doc.setSubject(f.subject.value);
      doc.setKeywords(f.keywords.value.split(/\s*[,;]\s*/).filter(Boolean));
      doc.setCreator(f.creator.value); doc.setProducer(f.producer.value);
      doc.setModificationDate(new Date());
      downloadPdf(await savePdf(doc), `${baseName(file.name)}`);
    }), 'primary');
    const strip = button('Strip all metadata', () => busy(strip, async () => {
      const d = await loadPdfLib(bytes);
      const infoDict = d.getInfoDict();
      for (const k of [...infoDict.keys()]) infoDict.delete(k);
      d.catalog.delete(PDFName.of('Metadata'));
      for (const p of d.getPages()) p.node.delete(PDFName.of('Metadata'));
      downloadPdf(await savePdf(d), `${baseName(file.name)}-clean`);
      toast('Saved a copy with no document info or XMP');
    }));
    if (encrypted) { save.disabled = true; strip.disabled = true; }
    clear(body, h('div', { class: 'grid2' },
      card('Document', info),
      card('Edit', stack(
        encrypted ? note('This PDF is encrypted, so it can be read here but not saved. Unlock it first.', 'warn') : null,
        field('Title', f.title), field('Author', f.author), field('Subject', f.subject),
        field('Keywords', f.keywords, 'Comma-separated'), row(field('Creator', f.creator), field('Producer', f.producer)),
        h('div', { class: 'btn-row' }, save, strip),
        h('div', { class: 'hint' }, 'Stripping removes title, author, dates, producer and the XMP stream. It does not touch text or images inside the pages.')))));
  });
}

// =================================================================== text
export function text(el) {
  singlePdf(el, async ({ file, bytes, body }) => {
    const pdf = await openPdfJs(bytes);
    const progress = spinner(`Reading ${pdf.numPages} pages…`);
    clear(body, progress);
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      pages.push(tc.items.map(it => (it.str ?? '') + (it.hasEOL ? '\n' : '')).join('').replace(/[ \t]+\n/g, '\n').trim());
      page.cleanup();
    }
    const all = pages.map((t, i) => `--- Page ${i + 1} ---\n${t}`).join('\n\n');
    const chars = pages.reduce((a, t) => a + t.length, 0);
    const stem = baseName(file.name);
    clear(body,
      chars === 0 ? note(h('span', null, 'No text found. This is probably a scanned PDF; run it through ',
        h('a', { href: '#/pdf-ocr' }, 'OCR PDF'), ' first.'), 'warn') : null,
      h('div', { class: 'btn-row' },
        button('Copy all', () => copyText(pages.join('\n\n')), 'primary'),
        button('Download .txt', () => download(all, `${stem}.txt`, 'text/plain')),
        h('span', { class: 'muted' }, `${pdf.numPages} pages · ${chars.toLocaleString()} characters`)),
      pages.map((t, i) => card(h('span', null, `Page ${i + 1}`, ' ',
        h('button', { class: 'btn small', type: 'button', onclick: () => copyText(t) }, 'Copy')),
      t ? h('div', { class: 'page-text mono' }, t) : h('div', { class: 'faint' }, 'No text on this page'))));
  });
}

