// Crypto tools that run entirely in the browser: passphrase text encryption (OpenSSL-compatible
// or AES-GCM) and SSH / PEM key pair generation with optional passphrase protection.
import {
  h, card, field, row, stack, input, textarea, select, checkbox, button, output, copyLine, note,
  download, busy, toast, segmented, clear, debounce,
} from '/ui.js';
import { encryptOpenSSL, encryptKit, decryptAuto, detectFormat, opensslCommand, DEFAULT_ITER } from '/tools/lib/cryptofmt.js';
import { KINDS, generate, exportPair } from '/tools/lib/sshkey.js';

const shq = s => `'${String(s).replace(/'/g, `'\\''`)}'`;

function passField(placeholder) {
  const pw = input({ type: 'password', placeholder, autocomplete: 'new-password', spellcheck: 'false' });
  const show = checkbox('Show', false);
  show.input.addEventListener('change', () => { pw.type = show.input.checked ? 'text' : 'password'; });
  return { pw, el: h('div', { class: 'btn-row' }, h('div', { style: { flex: 1, minWidth: '200px' } }, pw), show) };
}

// ------------------------------------------------------------------ encrypt / decrypt text
export function encryptText(el, ctx) {
  const mode = segmented([['enc', 'Encrypt'], ['dec', 'Decrypt']], 'enc', () => sync());
  const src = textarea({ rows: 6 });
  const { pw, el: pwEl } = passField('Passphrase');
  const fmt = select([['openssl', 'OpenSSL-compatible (AES-256-CBC)'], ['kit', 'Kit format (AES-256-GCM, detects tampering)']], 'openssl');
  const iter = input({ type: 'number', min: 1, value: DEFAULT_ITER, style: { width: '130px' } });
  const fmtField = field('Format', fmt);
  const detected = h('div', { class: 'hint' });
  const out = output({ label: 'Result' });
  const cmd = output({ label: 'Decrypt it on any machine with OpenSSL (it asks for the passphrase)' });
  const err = h('div');
  const hint = h('div', { class: 'hint' });

  function sync() {
    const enc = mode.value === 'enc';
    src.placeholder = enc ? 'Text to encrypt' : 'Paste OpenSSL Base64 (U2FsdGVkX1…) or kit1.… text';
    fmtField.hidden = !enc;
    detected.hidden = enc;
    goBtn.textContent = enc ? 'Encrypt' : 'Decrypt';
    out.set(''); cmd.hidden = true; clear(err);
    hint.textContent = enc
      ? 'Both formats derive the key with PBKDF2-SHA256. OpenSSL format decrypts with the openssl command shown below; Kit format also catches a wrong passphrase or edited text, but only Kit can open it.'
      : 'The format is detected automatically. Kit-format text carries its own iteration count; for OpenSSL text, the iterations must match what it was encrypted with.';
    showDetected();
  }
  const showDetected = () => {
    if (mode.value !== 'dec') return;
    const f = src.value.trim() ? detectFormat(src.value) : null;
    detected.textContent = !src.value.trim() ? '' : f === 'kit' ? 'Detected: Kit format (AES-256-GCM)' : f === 'openssl' ? 'Detected: OpenSSL format (AES-256-CBC)' : 'Not recognised as OpenSSL or Kit data';
  };
  src.addEventListener('input', debounce(showDetected, 150));

  const goBtn = button('Encrypt', () => busy(goBtn, async () => {
    clear(err); out.set(''); cmd.hidden = true;
    const n = +iter.value;
    try {
      if (mode.value === 'enc') {
        if (!src.value) throw new Error('Enter some text to encrypt');
        const blob = fmt.value === 'kit' ? await encryptKit(src.value, pw.value, n) : await encryptOpenSSL(src.value, pw.value, n);
        out.set(blob);
        if (fmt.value === 'openssl') {
          cmd.set(blob.length < 4000 ? `echo ${shq(blob)} | ${opensslCommand(n)}` : `${opensslCommand(n)} -in secret.txt`);
          cmd.hidden = false;
        }
      } else {
        const r = await decryptAuto(src.value, pw.value, n);
        out.set(r.text);
      }
    } catch (e) { err.append(note(e.message, 'bad')); }
  }), 'primary');

  el.append(stack(card('Text', stack(
    row(field('Mode', mode), fmtField, field('PBKDF2 iterations', iter)),
    src, field('Passphrase', pwEl), detected,
    h('div', { class: 'btn-row' }, goBtn), err, out, cmd, hint))));
  sync();
  if (ctx?.q) {
    src.value = ctx.q;
    if (detectFormat(ctx.q)) { mode.set('dec'); sync(); }
  }
}

// ------------------------------------------------------------------ key pairs
export function keypair(el) {
  const type = select(Object.entries(KINDS).map(([k, v]) => [k, v.label]), 'ed25519');
  const comment = input({ placeholder: 'e.g. you@laptop' });
  const { pw, el: pwEl } = passField('Optional: protect the private key');
  const rounds = input({ type: 'number', min: 1, max: 1000, value: 16, style: { width: '90px' } });
  const res = h('div', { class: 'stack' });
  const edNote = h('div');

  // Ed25519 in WebCrypto is recent; say so instead of failing on Generate.
  crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']).catch(() => {
    edNote.append(note('This browser has no Ed25519 support in WebCrypto, so Ed25519 keys cannot be made here. Use ECDSA or RSA, or `ssh-keygen -t ed25519`.', 'warn'));
    type.value = 'ecdsa-256';
    type.querySelector('option[value="ed25519"]').disabled = true;
  });

  const fileBlock = (label, text, filename, mime = 'text/plain') => h('div', { class: 'stack' },
    output({ label, value: text, wrap: false }),
    h('div', { class: 'btn-row' }, button(`Download ${filename}`, () => download(text, filename, mime), 'small')));

  const goBtn = button('Generate', () => busy(goBtn, async () => {
    clear(res);
    const kind = type.value;
    const t0 = performance.now();
    const pair = await generate(kind);
    const o = await exportPair(kind, pair, { comment: comment.value.trim(), passphrase: pw.value, rounds: Math.max(1, +rounds.value || 16) });
    const f = o.file;
    res.append(
      card(`${KINDS[kind].label} key`, stack(
        copyLine('Fingerprint', o.fingerprint),
        note(o.encrypted
          ? 'The private keys are passphrase-protected. Without the passphrase they cannot be used or recovered.'
          : 'The private keys are not encrypted. Anyone with the file can use the key; store it like a password, or add a passphrase.', o.encrypted ? 'ok' : 'warn'),
        fileBlock('Public key (OpenSSH, for authorized_keys)', o.publicLine, `${f}.pub`),
        fileBlock(`Private key (OpenSSH${o.encrypted ? ', bcrypt + aes256-ctr' : ''})`, o.openssh, f),
        h('div', { class: 'hint' }, `Save as ~/.ssh/${f} with chmod 600. Generated in ${Math.round(performance.now() - t0)} ms, in this browser; nothing was sent anywhere.`))),
      card('PEM (for TLS, code and libraries)', stack(
        fileBlock('Public key (SPKI PEM)', o.spkiPem, `${f}.pub.pem`),
        fileBlock(`Private key (${o.encrypted ? 'encrypted PKCS#8: PBKDF2-SHA256 + AES-256-CBC' : 'PKCS#8 PEM'})`, o.pkcs8Pem, `${f}.pem`))));
    toast('Key pair generated', 'ok');
  }), 'primary');

  el.append(stack(
    card('Key', stack(
      row(field('Type', type), field('Comment', comment)),
      edNote,
      row(field('Passphrase', pwEl), field('KDF rounds', rounds)),
      h('div', { class: 'hint' }, 'Ed25519 is the best choice for SSH today; RSA 3072+ for old systems. With a passphrase, the OpenSSH key uses bcrypt KDF + aes256-ctr like ssh-keygen (16 rounds is its default; more is slower to unlock and to brute-force). The key is generated by your browser and never leaves it.'),
      h('div', { class: 'btn-row' }, goBtn))),
    res));
}
