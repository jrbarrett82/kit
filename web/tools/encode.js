// Encode & decode tools: Base64, JWT, URL, hashes/HMAC, HTML entities, number bases.
import {
  h, card, field, row, stack, input, textarea, select, checkbox, button, segmented, tabs, badge, kv, table,
  output, copyLine, note, fileDrop, download, readBytes, fmtBytes, fmtDate, relTime, debounce, clear, baseName,
} from '/ui.js';

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function b64ToBytes(b64) {
  let s = b64.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (/[^A-Za-z0-9+/=]/.test(s)) throw new Error('Contains characters that are not Base64');
  s = s.replace(/=+$/, '');
  if (s.length % 4 === 1) throw new Error('Wrong length for Base64');
  s += '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const toUrlSafe = s => s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

function sniffType(b) {
  const sig = (...xs) => xs.every((x, i) => b[i] === x);
  if (sig(0x89, 0x50, 0x4e, 0x47)) return ['image/png', 'png'];
  if (sig(0xff, 0xd8, 0xff)) return ['image/jpeg', 'jpg'];
  if (sig(0x47, 0x49, 0x46, 0x38)) return ['image/gif', 'gif'];
  if (sig(0x25, 0x50, 0x44, 0x46)) return ['application/pdf', 'pdf'];
  if (sig(0x50, 0x4b, 0x03, 0x04)) return ['application/zip', 'zip'];
  if (sig(0x1f, 0x8b)) return ['application/gzip', 'gz'];
  if (sig(0x52, 0x49, 0x46, 0x46) && b[8] === 0x57 && b[9] === 0x45) return ['image/webp', 'webp'];
  if (sig(0x7f, 0x45, 0x4c, 0x46)) return ['application/x-elf', 'elf'];
  if (sig(0x4d, 0x5a)) return ['application/x-msdownload', 'exe'];
  try { dec.decode(b.subarray(0, 4096)); return ['text/plain', 'txt']; } catch { return ['application/octet-stream', 'bin']; }
}

// ------------------------------------------------------------------ base64
export function base64(el, ctx) {
  el.append(tabs([
    { label: 'Text', render: b => b64Text(b, ctx.q) },
    { label: 'File', render: b64File },
  ]));
}

function b64Text(el, q) {
  let mode = 'encode';
  const src = textarea({ rows: 8, placeholder: 'Text to encode, or Base64 to decode' });
  const urlSafe = checkbox('URL-safe (- _ and no padding)');
  const out = output({ label: 'Result' });
  const err = h('div');
  const modeSel = segmented([['encode', 'Encode'], ['decode', 'Decode']], mode, v => { mode = v; run(); });
  const run = () => {
    clear(err);
    const v = src.value;
    if (!v) return out.set('');
    try {
      if (mode === 'encode') {
        const s = bytesToB64(enc.encode(v));
        out.set(urlSafe.input.checked ? toUrlSafe(s) : s);
      } else {
        const bytes = b64ToBytes(v);
        try { out.set(dec.decode(bytes)); }
        catch { out.set(`(binary, ${bytes.length} bytes; hex)\n${hex(bytes)}`); err.append(note('Decoded bytes are not UTF-8 text. Use the File tab to download them.', 'warn')); }
      }
    } catch (e) { out.set(''); err.append(note(e.message, 'bad')); }
  };
  const looksB64 = s => s.trim().length >= 8 && /^[A-Za-z0-9+/_-]+={0,2}$/.test(s.trim().replace(/\s+/g, ''));
  src.addEventListener('input', debounce(run, 150));
  src.addEventListener('paste', () => setTimeout(() => {
    const guess = looksB64(src.value) ? 'decode' : 'encode';
    if (guess !== mode) { mode = guess; modeSel.set(mode); }
    run();
  }));
  urlSafe.input.onchange = run;
  el.append(stack(row(modeSel, urlSafe), src, err, out));
  if (q) { src.value = q; mode = looksB64(q) ? 'decode' : 'encode'; modeSel.set(mode); run(); }
}

function b64File(el) {
  const out = output({ label: 'Base64' });
  const info = h('div');
  const asDataUri = checkbox('As a data: URI');
  let last = null;
  const show = () => {
    if (!last) return;
    const s = bytesToB64(last.bytes);
    out.set(asDataUri.input.checked ? `data:${last.type || 'application/octet-stream'};base64,${s}` : s);
  };
  asDataUri.input.onchange = show;
  const drop = fileDrop({ label: 'Drop a file to encode it', onFiles: async ([f]) => {
    last = { bytes: await readBytes(f), type: f.type };
    clear(info, note(`${f.name}: ${fmtBytes(f.size)} → ${fmtBytes(Math.ceil(f.size / 3) * 4)} of Base64`));
    show();
  } });
  const back = textarea({ rows: 5, placeholder: 'Paste Base64 or a data: URI to turn it back into a file' });
  const backInfo = h('div');
  const saveBtn = button('Download file', () => {
    clear(backInfo);
    try {
      let v = back.value.trim(), type;
      const m = v.match(/^data:([^;,]*)(;base64)?,/);
      if (m) { type = m[1]; v = v.slice(m[0].length); }
      const bytes = b64ToBytes(v);
      const [sniff, ext] = sniffType(bytes);
      download(new Blob([bytes], { type: type || sniff }), `decoded.${ext}`);
      backInfo.append(note(`${fmtBytes(bytes.length)}, looks like ${type || sniff}`, 'ok'));
    } catch (e) { backInfo.append(note(e.message, 'bad')); }
  }, 'primary');
  el.append(stack(card('File → Base64', stack(drop, info, asDataUri, out)),
    card('Base64 → file', stack(back, row(saveBtn), backInfo))));
}

// ------------------------------------------------------------------ JWT
function b64urlJson(part) {
  const text = dec.decode(b64ToBytes(part));
  return JSON.parse(text);
}

export function jwt(el, ctx) {
  const src = textarea({ rows: 5, placeholder: 'eyJhbGciOi…' });
  const res = h('div', { class: 'stack' });
  const secret = input({ placeholder: 'Shared secret for HS256 / HS384 / HS512' });
  const secretB64 = checkbox('Secret is Base64');
  const verifyOut = h('div');
  let parts = null, header = null;

  const timeRow = (label, v) => {
    if (typeof v !== 'number') return null;
    return [label, h('span', null, `${fmtDate(v)} (${relTime(v)}) `, h('code', { class: 'faint' }, String(v)))];
  };
  const run = () => {
    clear(res); clear(verifyOut);
    parts = null; header = null;
    const t = src.value.trim().replace(/^Bearer\s+/i, '');
    if (!t) return;
    const p = t.split('.');
    if (p.length !== 3) { res.append(note(`A JWT has 3 dot-separated parts; this has ${p.length}.${p.length === 5 ? ' (5 parts = an encrypted JWE, which needs the key to read.)' : ''}`, 'bad')); return; }
    let payload;
    try { header = b64urlJson(p[0]); } catch (e) { res.append(note(`Header is not valid Base64url JSON: ${e.message}`, 'bad')); return; }
    try { payload = b64urlJson(p[1]); } catch (e) { res.append(note(`Payload is not valid Base64url JSON: ${e.message}`, 'bad')); return; }
    parts = p;
    const now = Date.now() / 1000;
    const status = [];
    if (typeof payload.exp === 'number') status.push(payload.exp < now ? badge('expired', 'bad') : badge('not expired', 'ok'));
    if (typeof payload.nbf === 'number' && payload.nbf > now) status.push(badge('not valid yet', 'warn'));
    if (header.alg === 'none') status.push(badge('alg none: unsigned', 'bad'));
    res.append(
      card(h('span', null, 'Claims ', ...status), kv([
        ['Algorithm', header.alg], ['Type', header.typ], ['Key ID', header.kid],
        ['Issuer', payload.iss], ['Subject', payload.sub], ['Audience', payload.aud], ['Email', payload.email],
        timeRow('Issued', payload.iat), timeRow('Not before', payload.nbf), timeRow('Expires', payload.exp),
      ].filter(Boolean))),
      row(h('div', { style: { flex: '1 1 300px' } }, output({ label: 'Header', value: JSON.stringify(header, null, 2), wrap: false })),
        h('div', { style: { flex: '2 1 400px' } }, output({ label: 'Payload', value: JSON.stringify(payload, null, 2), wrap: false }))),
    );
    verify();
  };
  const verify = async () => {
    clear(verifyOut);
    if (!parts || !secret.value) return;
    const algs = { HS256: 'SHA-256', HS384: 'SHA-384', HS512: 'SHA-512' };
    const algo = algs[header.alg];
    if (!algo) { verifyOut.append(note(`Only HMAC (HS*) tokens can be checked with a secret; this one is ${header.alg}, which needs the issuer's public key.`, 'warn')); return; }
    try {
      const keyBytes = secretB64.input.checked ? b64ToBytes(secret.value) : enc.encode(secret.value);
      const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: algo }, false, ['verify']);
      const okSig = await crypto.subtle.verify('HMAC', key, b64ToBytes(parts[2]), enc.encode(`${parts[0]}.${parts[1]}`));
      verifyOut.append(note(okSig ? 'Signature is valid for this secret.' : 'Signature does NOT match this secret.', okSig ? 'ok' : 'bad'));
    } catch (e) { verifyOut.append(note(e.message, 'bad')); }
  };
  src.addEventListener('input', debounce(run, 150));
  secret.addEventListener('input', debounce(verify, 200));
  secretB64.input.onchange = verify;
  el.append(stack(
    note('Decoded in your browser. The token is never sent anywhere.'),
    field('Token', src), res,
    card('Verify signature', stack(row(field('Secret', secret), secretB64), verifyOut))));
  if (ctx.q) { src.value = ctx.q; run(); }
}

// ------------------------------------------------------------------ URL
export function urlCodec(el, ctx) {
  let mode = 'decode';
  const src = textarea({ rows: 4, placeholder: 'Text or URL' });
  const full = checkbox('Whole URL (keep : / ? & = #)');
  const out = output({ label: 'Result' });
  const err = h('div');
  const parsed = h('div');
  const modeSel = segmented([['encode', 'Encode'], ['decode', 'Decode']], mode, v => { mode = v; run(); });
  const run = () => {
    clear(err); clear(parsed);
    const v = src.value;
    if (!v) return out.set('');
    try {
      if (mode === 'encode') out.set(full.input.checked ? encodeURI(v) : encodeURIComponent(v));
      else out.set(full.input.checked ? decodeURI(v) : decodeURIComponent(v.replace(/\+/g, '%20')));
    } catch (e) { out.set(''); err.append(note(`Can't decode: ${e.message} (a stray % or a broken UTF-8 sequence)`, 'bad')); }
    let u;
    const candidate = mode === 'decode' ? (out.pre.textContent || v) : v;
    try { u = new URL(candidate.trim()); } catch { return; }
    const params = [...u.searchParams.entries()];
    parsed.append(card('URL parts', stack(kv([
      ['Protocol', u.protocol], ['Username', u.username], ['Password', u.password ? '••••' : ''], ['Host', u.hostname],
      ['Port', u.port || `(default${u.protocol === 'https:' ? ' 443' : u.protocol === 'http:' ? ' 80' : ''})`],
      ['Path', decodeURIComponent(u.pathname)], ['Fragment', u.hash ? decodeURIComponent(u.hash.slice(1)) : ''], ['Origin', u.origin],
    ]), params.length ? table(['Parameter', 'Value'], params) : h('div', { class: 'hint' }, 'No query parameters'))));
  };
  src.addEventListener('input', debounce(run, 150));
  full.input.onchange = run;
  el.append(stack(row(modeSel, full), src, err, out, parsed));
  if (ctx.q) { src.value = ctx.q; run(); }
}

// ------------------------------------------------------------------ hashes
// All digests use noble-hashes (vendored, MIT): WebCrypto has no SHA-224, SHA-3, Keccak, RIPEMD-160
// or MD5, and one library keeps every algorithm (and HMAC) consistent. Runs in the browser.
let noble = null;
async function hashLib() {
  if (!noble) {
    const [s2, s3, lg, hm] = await Promise.all([
      import('/vendor/noble/sha2.js'), import('/vendor/noble/sha3.js'),
      import('/vendor/noble/legacy.js'), import('/vendor/noble/hmac.js'),
    ]);
    noble = {
      hmac: hm.hmac,
      algs: [
        ['MD5', lg.md5, 'Broken: checksums only'], ['SHA-1', lg.sha1, 'Broken: legacy only'],
        ['SHA-224', s2.sha224], ['SHA-256', s2.sha256], ['SHA-384', s2.sha384], ['SHA-512', s2.sha512],
        ['SHA-512/256', s2.sha512_256],
        ['SHA3-224', s3.sha3_224], ['SHA3-256', s3.sha3_256], ['SHA3-384', s3.sha3_384], ['SHA3-512', s3.sha3_512],
        ['Keccak-256', s3.keccak_256, 'Ethereum'], ['RIPEMD-160', lg.ripemd160],
      ],
    };
  }
  return noble;
}
const ALG_NAMES = ['MD5', 'SHA-1', 'SHA-224', 'SHA-256', 'SHA-384', 'SHA-512', 'SHA-512/256',
  'SHA3-224', 'SHA3-256', 'SHA3-384', 'SHA3-512', 'Keccak-256', 'RIPEMD-160'];

function parseInput(s, mode) {
  if (mode === 'hex') {
    const t = s.replace(/^0x/i, '').replace(/[\s:]/g, '');
    if (t.length % 2 || /[^0-9a-f]/i.test(t)) throw new Error('Not valid hex');
    return Uint8Array.from(t.match(/../g) || [], b => parseInt(b, 16));
  }
  if (mode === 'b64') {
    try { return b64ToBytes(s.trim().replace(/-/g, '+').replace(/_/g, '/')); } catch { throw new Error('Not valid Base64'); }
  }
  return enc.encode(s);
}
function fmtDigest(d, mode) {
  if (mode === 'b64') return bytesToB64(d);
  const x = hex(d);
  return mode === 'HEX' ? x.toUpperCase() : x;
}

export function hashText(el, ctx) {
  let bytes = null;
  const algSel = select([['all', 'All algorithms'], ...ALG_NAMES.map(a => [a, a])], 'all');
  const inMode = select([['text', 'Text (UTF-8)'], ['hex', 'Hex bytes'], ['b64', 'Base64 bytes']], 'text');
  const outMode = select([['hex', 'hex'], ['HEX', 'HEX'], ['b64', 'Base64']], 'hex');
  const src = textarea({ rows: 5, placeholder: 'Text to hash' });
  const results = h('div', { class: 'stack' });
  const compare = input({ placeholder: 'Paste an expected hash to check it' });
  const fileInfo = h('div');
  const drop = fileDrop({ label: 'Or drop a file to hash it (stays in your browser)', onFiles: async ([f]) => {
    clear(fileInfo, h('div', { class: 'spinner-line' }, h('span', { class: 'spin' }), `Hashing ${f.name}…`));
    bytes = await readBytes(f);
    src.value = '';
    clear(fileInfo, note(`File: ${f.name} (${fmtBytes(f.size)})`));
    run();
  } });
  drop.classList.add('compact');
  const run = async () => {
    if (!bytes && !src.value) { clear(results); return; }
    let data;
    try { data = bytes ?? parseInput(src.value, inMode.value); }
    catch (e) { clear(results, note(e.message, 'bad')); return; }
    const { algs } = await hashLib();
    const pick = algSel.value === 'all' ? algs : algs.filter(([n]) => n === algSel.value);
    const rows = pick.map(([n, fn, warn]) => [n, fmtDigest(fn(data), outMode.value), warn]);
    const want = compare.value.trim().replace(/^0x/i, '');
    const same = v => want && (outMode.value === 'b64' ? v === want : v.toLowerCase() === want.toLowerCase());
    clear(results, rows.map(([k, v, warn]) => {
      const line = copyLine(k, v);
      if (warn) line.querySelector('.cl-label').title = warn;
      if (same(v)) { line.style.borderColor = 'var(--ok)'; line.append(badge('match', 'ok')); }
      return line;
    }));
    if (want && !rows.some(([, v]) => same(v))) {
      // Tell them if another algorithm would have matched.
      const other = algs.find(([n, fn]) => !pick.some(p => p[0] === n) && same(fmtDigest(fn(data), outMode.value)));
      results.append(note(other ? `No match here, but ${other[0]} matches.` : 'No algorithm produced the expected hash.', other ? 'warn' : 'bad'));
    }
    if (pick.some(([n]) => n === 'MD5' || n === 'SHA-1')) results.append(h('div', { class: 'hint' }, 'MD5 and SHA-1 are broken for security use (collisions); fine for checksums.'));
  };
  src.addEventListener('input', debounce(() => { if (src.value) { bytes = null; clear(fileInfo); } run(); }, 200));
  compare.addEventListener('input', debounce(run, 150));
  [algSel, inMode, outMode].forEach(s => s.addEventListener('change', run));

  // HMAC
  const hAlgo = select(ALG_NAMES.map(a => [a, a]), 'SHA-256');
  const hKey = input({ placeholder: 'Key' });
  const hKeyMode = select([['text', 'Key is text'], ['hex', 'Key is hex'], ['b64', 'Key is Base64']], 'text');
  const hMsg = textarea({ rows: 3, placeholder: 'Message' });
  const hOutHex = output({ label: 'HMAC (hex)' });
  const hOutB64 = output({ label: 'HMAC (Base64)' });
  const hErr = h('div');
  const hmac = async () => {
    clear(hErr);
    if (!hKey.value) { hOutHex.set(''); hOutB64.set(''); return; }
    try {
      const { algs, hmac: mac } = await hashLib();
      const fn = algs.find(([n]) => n === hAlgo.value)[1];
      const sig = mac(fn, parseInput(hKey.value, hKeyMode.value), enc.encode(hMsg.value));
      hOutHex.set(hex(sig)); hOutB64.set(bytesToB64(sig));
    } catch (e) { hOutHex.set(''); hOutB64.set(''); hErr.append(note(e.message, 'bad')); }
  };
  [hKey, hMsg].forEach(x => x.addEventListener('input', debounce(hmac, 150)));
  [hAlgo, hKeyMode].forEach(s => s.addEventListener('change', hmac));

  el.append(stack(
    card('Hash', stack(row(field('Algorithm', algSel), field('Input is', inMode), field('Output', outMode)),
      src, drop, fileInfo, field('Compare', compare), results)),
    card('HMAC', stack(row(field('Algorithm', hAlgo), field('Key', hKey), field('Key format', hKeyMode)), hMsg, hErr, hOutHex, hOutB64))));
  if (ctx.params?.alg && ALG_NAMES.includes(ctx.params.alg)) algSel.value = ctx.params.alg;
  if (ctx.q) { src.value = ctx.q; run(); }
}

// ------------------------------------------------------------------ HTML entities
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', trade: '™', hellip: '…',
  mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•', middot: '·', deg: '°', euro: '€',
  pound: '£', yen: '¥', cent: '¢', sect: '§', para: '¶', times: '×', divide: '÷', plusmn: '±', laquo: '«', raquo: '»' };

export function htmlEntities(el, ctx) {
  let mode = 'encode';
  const src = textarea({ rows: 6 });
  const nonAscii = checkbox('Also encode non-ASCII characters');
  const out = output({ label: 'Result' });
  const modeSel = segmented([['encode', 'Escape'], ['decode', 'Unescape']], mode, v => { mode = v; run(); });
  const run = () => {
    const v = src.value;
    if (mode === 'encode') {
      let s = v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
      if (nonAscii.input.checked) s = s.replace(/[^\x00-\x7f]/gu, c => `&#${c.codePointAt(0)};`);
      out.set(s);
    } else {
      out.set(v.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e) => {
        if (e[0] === '#') {
          const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
          try { return String.fromCodePoint(n); } catch { return m; }
        }
        return NAMED[e.toLowerCase()] ?? m;
      }));
    }
  };
  src.addEventListener('input', debounce(run, 120));
  nonAscii.input.onchange = run;
  el.append(stack(row(modeSel, nonAscii), src, out));
  if (ctx.q) { src.value = ctx.q; mode = /&(#\d+|#x[0-9a-f]+|[a-z]+);/i.test(ctx.q) ? 'decode' : 'encode'; modeSel.set(mode); run(); }
}

// ------------------------------------------------------------------ number base
export function numberBase(el, ctx) {
  const bases = [['Binary', 2, '0b'], ['Octal', 8, '0o'], ['Decimal', 10, ''], ['Hexadecimal', 16, '0x']];
  const inputs = bases.map(([name]) => input({ class: 'input mono', placeholder: name }));
  const err = h('div');
  const extra = h('div');
  const valid = { 2: /^[01]+$/, 8: /^[0-7]+$/, 10: /^\d+$/, 16: /^[0-9a-f]+$/i };
  const update = (from, raw) => {
    clear(err); clear(extra);
    let s = raw.trim().replace(/[_\s,]/g, '');
    const neg = s.startsWith('-');
    if (neg) s = s.slice(1);
    s = s.replace(/^0[bxo]/i, '');
    const base = bases[from][1];
    if (!s) { inputs.forEach((x, i) => { if (i !== from) x.value = ''; }); return; }
    if (!valid[base].test(s)) { inputs[from].classList.add('invalid'); err.append(note(`Not a valid base-${base} number`, 'bad')); return; }
    inputs[from].classList.remove('invalid');
    let n = 0n;
    for (const c of s.toLowerCase()) n = n * BigInt(base) + BigInt(parseInt(c, 16));
    if (neg) n = -n;
    bases.forEach(([, b], i) => { if (i !== from) inputs[i].value = n.toString(b); });
    const abs = n < 0n ? -n : n;
    const bits = abs.toString(2).length;
    extra.append(kv([['Bits needed', bits], ['Bytes', Math.ceil(bits / 8)],
      ['Fits in', bits <= 8 ? 'uint8' : bits <= 16 ? 'uint16' : bits <= 32 ? 'uint32' : bits <= 64 ? 'uint64' : 'more than 64 bits'],
      ['ASCII', abs > 31n && abs < 127n ? `'${String.fromCharCode(Number(abs))}'` : '']]));
  };
  inputs.forEach((x, i) => x.addEventListener('input', () => update(i, x.value)));
  el.append(card(null, stack(...bases.map(([name, , pre], i) => field(`${name}${pre ? ` (${pre})` : ''}`, inputs[i])), err, extra)));
  if (ctx.q) {
    const q = ctx.q.trim();
    const idx = /^0x/i.test(q) ? 3 : /^0b/i.test(q) ? 0 : /^0o/i.test(q) ? 1 : 2;
    inputs[idx].value = q; update(idx, q);
  }
}
