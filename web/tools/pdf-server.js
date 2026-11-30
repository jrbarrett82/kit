// PDF tools that run on the Kit server: compress (Ghostscript/qpdf), OCR (ocrmypdf),
// protect / unlock (qpdf). The file is sent to Kit, processed in RAM-backed /tmp and
// deleted as soon as the result is returned.
import {
  h, clear, card, field, row, stack, input, select, checkbox, button, segmented, note,
  busy, spinner, fileDrop, download, fmtBytes, baseName, apiFile, toast,
} from '/ui.js';
import { isPdf, pdfStyles } from '/tools/lib/pdfutil.js';

const serverNote = () => note('This tool sends the file to the Kit server, processes it there and deletes it as soon as the result comes back. Nothing is kept.', 'info');

/** Shared frame: drop zone → file row → options → run button → result. */
function serverTool(el, { options, run, action = 'Run', help }) {
  pdfStyles();
  let file = null;
  const fileRow = h('div');
  const result = h('div');
  const go = button(action, () => busy(go, async () => {
    if (!file) throw new Error('Choose a PDF first');
    clear(result, spinner(help || 'Working…'));
    try {
      await run(file, result);
    } catch (e) {
      clear(result, note(e.message || String(e), 'bad'));
      throw e;
    }
  }), 'primary', { disabled: true });
  const drop = fileDrop({
    accept: 'application/pdf,.pdf', label: 'Drop a PDF here or click to choose',
    onFiles: ([f]) => {
      if (!isPdf(f)) return toast('That is not a PDF', 'error');
      file = f;
      go.disabled = false;
      clear(result);
      clear(fileRow, h('div', { class: 'file-item' }, h('span', { class: 'fi-name' }, f.name),
        h('span', { class: 'fi-meta' }, fmtBytes(f.size)), button('Change', () => drop.pick(), 'small')));
      drop.hidden = true;
    },
  });
  clear(el, serverNote(), h('div', { style: { height: '12px' } }),
    card(null, stack(drop, fileRow, options, row(go))), result);
}

const header = (headers, name) => {
  const v = headers.get(`X-Kit-${name}`);
  return v == null ? null : decodeURIComponent(v);
};

function resultCard(blob, filename, extra) {
  return card('Done', stack(extra || null,
    h('div', { class: 'btn-row' }, button(`Download ${filename}`, () => download(blob, filename), 'primary'))));
}

// =================================================================== compress
export function compress(el) {
  const preset = segmented([
    ['screen', 'Smallest (72 dpi)'], ['ebook', 'Balanced (150 dpi)'], ['printer', 'Print (300 dpi)'], ['lossless', 'Lossless'],
  ], 'ebook', () => sync());
  const desc = h('div', { class: 'hint' });
  const descs = {
    screen: 'Images downsampled to 72 dpi. Smallest file; fine on screen, rough when printed.',
    ebook: 'Images downsampled to 150 dpi. A good default for sharing.',
    printer: 'Images kept at 300 dpi. Modest savings, print quality.',
    lossless: 'qpdf repacks streams and objects. Nothing is resampled, so savings are small but nothing changes visually.',
  };
  const sync = () => { desc.textContent = descs[preset.value]; };
  sync();
  serverTool(el, {
    action: 'Compress',
    help: 'Compressing… large scanned files can take a minute.',
    options: field('Level', h('div', { class: 'stack' }, preset, desc)),
    async run(file, result) {
      const { blob, headers } = await apiFile('/api/pdf/compress', { file, preset: preset.value });
      const before = Number(header(headers, 'Before')) || file.size;
      const after = Number(header(headers, 'After')) || blob.size;
      const msg = header(headers, 'Note');
      const saved = before ? Math.round((1 - after / before) * 100) : 0;
      clear(result, resultCard(blob, `${baseName(file.name)}-compressed.pdf`, h('div', { class: 'stack' },
        h('div', { class: 'size-compare' },
          h('div', null, h('div', { class: 'hint' }, 'Before'), h('div', { class: 'big-verdict' }, fmtBytes(before))),
          h('div', null, h('div', { class: 'hint' }, 'After'), h('div', { class: 'big-verdict' }, fmtBytes(after))),
          h('div', null, h('div', { class: 'hint' }, 'Saved'), h('div', { class: 'big-verdict', style: { color: saved > 0 ? 'var(--ok)' : 'var(--muted)' } }, `${saved}%`))),
        h('div', { class: 'meter' }, h('span', { style: { width: `${Math.max(2, Math.min(100, 100 - saved))}%` } })),
        msg ? note(msg, 'warn') : null)));
    },
  });
}

// =================================================================== OCR
export function ocr(el) {
  const lang = select([['eng', 'English'], ['spa', 'Spanish'], ['fra', 'French'], ['deu', 'German']], 'eng');
  const force = checkbox('Redo OCR on pages that already have text', false);
  const deskew = checkbox('Straighten crooked scans (deskew)', false);
  serverTool(el, {
    action: 'Run OCR',
    help: 'Running OCR… this can take several minutes for long scans. Keep this tab open.',
    options: stack(row(field('Language', lang)), force, deskew,
      h('div', { class: 'hint' }, 'Adds an invisible text layer so the PDF becomes searchable and copyable. The page images are not changed.')),
    async run(file, result) {
      const t0 = Date.now();
      const { blob, headers } = await apiFile('/api/pdf/ocr', {
        file, lang: lang.value, force: force.input.checked, deskew: deskew.input.checked,
      });
      const msg = header(headers, 'Note');
      clear(result, resultCard(blob, `${baseName(file.name)}-ocr.pdf`, h('div', { class: 'stack' },
        h('div', { class: 'muted' }, `Finished in ${Math.round((Date.now() - t0) / 1000)} s · ${fmtBytes(blob.size)}`),
        msg ? note(msg, 'info') : null,
        h('div', { class: 'hint' }, h('span', null, 'Check the result with '), h('a', { href: '#/pdf-text' }, 'Extract PDF text'), '.'))));
    },
  });
}

// =================================================================== protect
export function protect(el) {
  const pw = input({ type: 'password', autocomplete: 'new-password' });
  const pw2 = input({ type: 'password', autocomplete: 'new-password' });
  const owner = input({ type: 'password', autocomplete: 'new-password' });
  const show = checkbox('Show passwords', false);
  show.input.onchange = () => { for (const i of [pw, pw2, owner]) i.type = show.input.checked ? 'text' : 'password'; };
  const print = checkbox('Allow printing', true);
  const copy = checkbox('Allow copying text and images', false);
  const modify = checkbox('Allow editing', false);
  serverTool(el, {
    action: 'Protect',
    help: 'Encrypting…',
    options: stack(
      row(field('Open password', pw, 'Needed to open the file. Leave blank for restrictions only.'), field('Confirm', pw2)),
      field('Owner password', owner, 'Needed to change the restrictions. Defaults to the open password.'),
      show,
      h('div', { class: 'stack' }, h('span', { class: 'field-label' }, 'Permissions'), print, copy, modify),
      h('div', { class: 'hint' }, 'AES-256. Restrictions are honoured by well-behaved readers; only the open password truly protects the content.')),
    async run(file, result) {
      if (pw.value !== pw2.value) throw new Error('The two open passwords don’t match');
      if (!pw.value && !owner.value) throw new Error('Enter an open password, an owner password, or both');
      const { blob } = await apiFile('/api/pdf/protect', {
        file, user_password: pw.value, owner_password: owner.value,
        allow_print: print.input.checked, allow_copy: copy.input.checked, allow_modify: modify.input.checked,
      });
      clear(result, resultCard(blob, `${baseName(file.name)}-protected.pdf`,
        note(pw.value ? 'Encrypted. Keep the password safe: it cannot be recovered.' : 'Encrypted with restrictions only; it opens without a password.', 'ok')));
    },
  });
}

// =================================================================== unlock
export function unlock(el) {
  const pw = input({ type: 'password', autocomplete: 'current-password', placeholder: 'leave blank if it opens without one' });
  serverTool(el, {
    action: 'Unlock',
    help: 'Decrypting…',
    options: stack(field('Password', pw, 'For files with only print/copy restrictions, leave this blank.'),
      h('div', { class: 'hint' }, 'Only for PDFs you are allowed to open. You need the password; this does not crack anything.')),
    async run(file, result) {
      let res;
      try {
        res = await apiFile('/api/pdf/unlock', { file, password: pw.value });
      } catch (e) {
        if (/wrong password|401/i.test(e.message)) throw new Error('Wrong password. Check it and try again.');
        throw e;
      }
      clear(result, resultCard(res.blob, `${baseName(file.name)}-unlocked.pdf`, note('Password and restrictions removed.', 'ok')));
    },
  });
}
