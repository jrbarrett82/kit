// Generators: passwords (+ bcrypt), UUID/ULID, QR codes, colors, chmod.
import {
  h, card, field, row, stack, grid2, input, textarea, select, checkbox, button, segmented, tabs, badge, kv,
  output, copyLine, note, busy, fileDrop, download, debounce, clear, lib, copyText, store, fmtDate, relTime,
} from '/ui.js';

(function css() {
  if (document.getElementById('kit-gen-css')) return;
  document.head.append(h('style', { id: 'kit-gen-css' }, `
.pw-list { display: flex; flex-direction: column; gap: 6px; }
.pw-list code { font-size: 14px; }
.swatch { width: 100%; height: 90px; border-radius: 10px; border: 1px solid var(--border); display: grid; place-items: center; font-weight: 700; font-size: 18px; }
.qr-wrap { display: flex; justify-content: center; padding: 12px; background: var(--panel-2); border-radius: 10px; border: 1px solid var(--border); }
.qr-wrap canvas { max-width: 100%; height: auto; image-rendering: pixelated; }
.perm-grid { border-collapse: collapse; }
.perm-grid th, .perm-grid td { padding: 6px 14px; text-align: center; border-bottom: 1px solid var(--border); }
.perm-grid th:first-child, .perm-grid td:first-child { text-align: left; }
.big-mono { font-family: var(--mono); font-size: 22px; font-weight: 600; }
`));
})();

// ------------------------------------------------------------------ randomness
/** Uniform random integer in [0, n) via rejection sampling (no modulo bias). */
export function randInt(n) {
  if (n <= 0) throw new Error('empty range');
  const max = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < max) return buf[0] % n;
  }
}

// ------------------------------------------------------------------ password
const SETS = { upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', lower: 'abcdefghijklmnopqrstuvwxyz', digits: '0123456789', symbols: '!@#$%^&*()-_=+[]{};:,.<>/?~' };
const AMBIGUOUS = 'Il1O0o|`\'"';

function strength(bits) {
  if (bits < 40) return ['very weak', 'bad'];
  if (bits < 60) return ['weak', 'warn'];
  if (bits < 80) return ['fair', 'warn'];
  if (bits < 110) return ['strong', 'ok'];
  return ['very strong', 'ok'];
}

export function password(el) {
  const saved = store.get('pw-opts', { length: 24, upper: true, lower: true, digits: true, symbols: true, ambiguous: true, count: 5, mode: 'password' });
  let mode = saved.mode;
  const len = h('input', { type: 'range', min: 8, max: 128, value: saved.length });
  const lenNum = input({ type: 'number', min: 4, max: 128, value: saved.length, style: { width: '80px' } });
  const boxes = Object.fromEntries(Object.keys(SETS).map(k => [k, checkbox({ upper: 'A-Z', lower: 'a-z', digits: '0-9', symbols: '!@#…' }[k], saved[k])]));
  const ambiguous = checkbox('Skip look-alikes (I l 1 O 0)', saved.ambiguous);
  const exclude = input({ placeholder: 'Characters to leave out', style: { maxWidth: '220px' } });
  const count = select([1, 5, 10, 25, 50], saved.count);
  const list = h('div', { class: 'pw-list' });
  const info = h('div');
  const optsRow = h('div', { class: 'btn-row' }, ...Object.values(boxes), ambiguous);
  const gen = () => {
    clear(list); clear(info);
    const L = Math.max(4, Math.min(128, +lenNum.value || 24));
    store.set('pw-opts', { length: L, ...Object.fromEntries(Object.entries(boxes).map(([k, b]) => [k, b.input.checked])),
      ambiguous: ambiguous.input.checked, count: +count.value, mode });
    let chosen = mode === 'pin' ? [SETS.digits] : Object.entries(boxes).filter(([, b]) => b.input.checked).map(([k]) => SETS[k]);
    const drop = new Set((mode === 'pin' ? '' : (ambiguous.input.checked ? AMBIGUOUS : '')) + exclude.value);
    chosen = chosen.map(s => [...s].filter(c => !drop.has(c)).join('')).filter(Boolean);
    if (!chosen.length) { info.append(note('Pick at least one character set.', 'bad')); return; }
    const pool = [...new Set(chosen.join(''))];
    const bits = L * Math.log2(pool.length);
    for (let n = 0; n < +count.value; n++) {
      let pw;
      // make sure every chosen set appears at least once (when the length allows)
      do {
        pw = Array.from({ length: L }, () => pool[randInt(pool.length)]).join('');
      } while (mode !== 'pin' && L >= chosen.length && !chosen.every(s => [...pw].some(c => s.includes(c))));
      list.append(copyLine(String(n + 1), pw));
    }
    const [label, kind] = strength(bits);
    info.append(h('div', { class: 'btn-row' }, badge(`${Math.round(bits)} bits`, kind), badge(label, kind),
      h('span', { class: 'hint' }, `${pool.length} possible characters × ${L}`)));
  };
  len.oninput = () => { lenNum.value = len.value; gen(); };
  lenNum.oninput = () => { len.value = lenNum.value; gen(); };
  [...Object.values(boxes), ambiguous].forEach(b => { b.input.onchange = gen; });
  exclude.addEventListener('input', debounce(gen, 200));
  count.onchange = gen;
  const modeSel = segmented([['password', 'Password'], ['pin', 'PIN']], mode, v => {
    mode = v;
    optsRow.hidden = v === 'pin'; exclude.hidden = v === 'pin';
    if (v === 'pin' && +lenNum.value > 12) { lenNum.value = len.value = 6; }
    len.min = v === 'pin' ? 4 : 8;
    gen();
  });
  optsRow.hidden = mode === 'pin'; exclude.hidden = mode === 'pin';

  // bcrypt
  const bIn = input({ placeholder: 'Password to hash' });
  const cost = select([10, 11, 12, 13, 14], 12);
  const bOut = output({ label: 'Hash' });
  const vPw = input({ placeholder: 'Password' });
  const vHash = input({ class: 'input mono', placeholder: '$2b$12$…' });
  const vOut = h('div');
  const hashBtn = button('Hash', () => busy(hashBtn, async () => {
    const bc = await lib.bcrypt();
    const hash = await new Promise((res, rej) => bc.hash(bIn.value, +cost.value, (e, r) => (e ? rej(e) : res(r))));
    bOut.set(hash);
  }), 'primary');
  const verBtn = button('Verify', () => busy(verBtn, async () => {
    clear(vOut);
    const bc = await lib.bcrypt();
    const okv = await new Promise((res, rej) => bc.compare(vPw.value, vHash.value.trim(), (e, r) => (e ? rej(e) : res(r))));
    vOut.append(note(okv ? 'Password matches this hash.' : 'Password does not match.', okv ? 'ok' : 'bad'));
  }));

  el.append(stack(
    card('Generate', stack(
      row(modeSel, field('Length', h('div', { class: 'btn-row' }, h('div', { style: { flex: '1', minWidth: '160px' } }, len), lenNum)), field('How many', count)),
      optsRow, exclude,
      h('div', { class: 'btn-row' }, button('Generate again', gen, 'primary'), h('span', { class: 'hint' }, 'Made with crypto.getRandomValues in your browser')),
      info, list)),
    grid2(
      card('bcrypt hash', stack(bIn, row(field('Cost', cost), hashBtn), bOut, h('div', { class: 'hint' }, 'Cost 12 takes about a quarter second; each +1 doubles it.'))),
      card('bcrypt verify', stack(vPw, vHash, verBtn, vOut)))));
  gen();
}

// ------------------------------------------------------------------ UUID / ULID
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const hexOf = b => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
const dashed = x => `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;

export function uuidv7(now = Date.now()) {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  let ts = BigInt(now);
  for (let i = 5; i >= 0; i--) { b[i] = Number(ts & 0xffn); ts >>= 8n; }
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  return dashed(hexOf(b));
}

export function ulid(now = Date.now()) {
  let t = now, time = '';
  for (let i = 0; i < 10; i++) { time = CROCKFORD[t % 32] + time; t = Math.floor(t / 32); }
  const r = new Uint8Array(16);
  crypto.getRandomValues(r);
  return time + [...r].map(x => CROCKFORD[x & 31]).join('');
}

function decodeId(s) {
  s = s.trim();
  if (/^[0-9A-HJKMNP-TV-Z]{26}$/i.test(s)) {
    const t = [...s.slice(0, 10).toUpperCase()].reduce((a, c) => a * 32 + CROCKFORD.indexOf(c), 0);
    return [['Type', 'ULID'], ['Timestamp', `${fmtDate(t)} (${relTime(t)})`], ['Unix ms', String(t)]];
  }
  const x = s.replace(/[{}-]/g, '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(x)) return null;
  const ver = parseInt(x[12], 16);
  const vnib = parseInt(x[16], 16);
  const variant = vnib < 8 ? 'NCS (legacy)' : vnib < 12 ? 'RFC 9562' : vnib < 14 ? 'Microsoft' : 'reserved';
  const rows = [['Type', `UUID version ${ver}`], ['Variant', variant], ['Canonical', dashed(x)]];
  if (x === '0'.repeat(32)) rows.push(['Note', 'The nil UUID']);
  if (ver === 7 || ver === 6 || ver === 1) {
    let ms;
    if (ver === 7) ms = parseInt(x.slice(0, 12), 16);
    else {
      const ts = ver === 1 ? BigInt(`0x${x.slice(13, 16)}${x.slice(8, 12)}${x.slice(0, 8)}`) : BigInt(`0x${x.slice(0, 12)}${x.slice(13, 16)}`);
      ms = Number((ts - 122192928000000000n) / 10000n); // 100 ns ticks since 1582-10-15
    }
    rows.push(['Timestamp', `${fmtDate(ms)} (${relTime(ms)})`]);
    if (ver === 1) rows.push(['Node (MAC)', x.slice(20).match(/../g).join(':')]);
  }
  return rows;
}

export function uuid(el, ctx) {
  let kind = 'v4';
  const count = input({ type: 'number', min: 1, max: 500, value: 5, style: { width: '90px' } });
  const upper = checkbox('Uppercase');
  const noDash = checkbox('No dashes');
  const out = output({ label: 'Generated' });
  const gen = () => {
    const n = Math.max(1, Math.min(500, +count.value || 1));
    let ids = Array.from({ length: n }, () => (kind === 'v4' ? crypto.randomUUID() : kind === 'v7' ? uuidv7() : ulid()));
    if (kind !== 'ulid' && noDash.input.checked) ids = ids.map(x => x.replace(/-/g, ''));
    if (upper.input.checked) ids = ids.map(x => x.toUpperCase());
    out.set(ids.join('\n'));
  };
  const dec = input({ class: 'input mono', placeholder: 'Paste a UUID or ULID to decode it' });
  const decOut = h('div');
  const decode = () => {
    clear(decOut);
    if (!dec.value.trim()) return;
    const rows = decodeId(dec.value);
    decOut.append(rows ? kv(rows) : note('Not a UUID or ULID', 'bad'));
  };
  dec.addEventListener('input', debounce(decode, 150));
  count.oninput = debounce(gen, 150);
  upper.input.onchange = gen; noDash.input.onchange = gen;
  el.append(stack(
    card('Generate', stack(row(segmented([['v4', 'UUID v4 (random)'], ['v7', 'UUID v7 (time-ordered)'], ['ulid', 'ULID']], kind, v => { kind = v; gen(); }),
      field('Count', count), upper, noDash), h('div', { class: 'btn-row' }, button('Generate', gen, 'primary'), button('Copy all', () => copyText(out.pre.textContent), '')), out)),
    card('Decode', stack(dec, decOut))));
  gen();
  if (ctx.q) { dec.value = ctx.q; decode(); }
}

// ------------------------------------------------------------------ QR
const wifiEsc = s => s.replace(/([\\;,:"])/g, '\\$1');

export function qr(el, ctx) {
  let kind = 'text';
  const forms = {
    text: { text: textarea({ rows: 3, placeholder: 'Text or link' }) },
    wifi: { ssid: input({ placeholder: 'Network name (SSID)' }), pass: input({ placeholder: 'Password' }),
      sec: select([['WPA', 'WPA/WPA2/WPA3'], ['WEP', 'WEP'], ['nopass', 'None (open)']], 'WPA'), hidden: checkbox('Hidden network') },
    email: { to: input({ placeholder: 'to@example.com' }), subject: input({ placeholder: 'Subject' }), body: textarea({ rows: 2, placeholder: 'Body' }) },
    phone: { num: input({ placeholder: '+1 555 123 4567' }), sms: checkbox('Open as SMS'), msg: input({ placeholder: 'SMS text (optional)' }) },
  };
  const payload = () => {
    const f = forms[kind];
    if (kind === 'text') return f.text.value;
    if (kind === 'wifi') return f.ssid.value ? `WIFI:T:${f.sec.value};S:${wifiEsc(f.ssid.value)};${f.sec.value !== 'nopass' ? `P:${wifiEsc(f.pass.value)};` : ''}${f.hidden.input.checked ? 'H:true;' : ''};` : '';
    if (kind === 'email') {
      const q = new URLSearchParams();
      if (f.subject.value) q.set('subject', f.subject.value);
      if (f.body.value) q.set('body', f.body.value);
      return f.to.value ? `mailto:${f.to.value}${q.toString() ? `?${q.toString().replace(/\+/g, '%20')}` : ''}` : '';
    }
    const n = f.num.value.replace(/[^\d+]/g, '');
    return n ? (f.sms.input.checked ? `SMSTO:${n}:${f.msg.value}` : `tel:${n}`) : '';
  };
  const ecl = select([['L', 'Low (7%)'], ['M', 'Medium (15%)'], ['Q', 'Quartile (25%)'], ['H', 'High (30%)']], 'M');
  const size = select([[256, '256 px'], [512, '512 px'], [1024, '1024 px'], [2048, '2048 px']], 512);
  const fg = h('input', { type: 'color', value: '#000000' });
  const bg = h('input', { type: 'color', value: '#ffffff' });
  const canvas = h('canvas');
  const wrap = h('div', { class: 'qr-wrap' }, canvas);
  const status = h('div');
  let matrix = null;
  const render = async () => {
    clear(status);
    const data = payload();
    const ctx2 = canvas.getContext('2d');
    if (!data) { matrix = null; canvas.width = canvas.height = 0; wrap.hidden = true; return; }
    wrap.hidden = false;
    const qrcode = await lib.qrcode();
    if (qrcode.stringToBytesFuncs?.['UTF-8']) qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
    let q;
    try { q = qrcode(0, ecl.value); q.addData(data, 'Byte'); q.make(); }
    catch (e) { status.append(note(`Too much data for a QR code at this error-correction level (${e.message || e})`, 'bad')); wrap.hidden = true; return; }
    const n = q.getModuleCount();
    matrix = Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => q.isDark(r, c)));
    const margin = 4, px = +size.value;
    const cell = Math.max(1, Math.floor(px / (n + margin * 2)));
    canvas.width = canvas.height = cell * (n + margin * 2);
    ctx2.fillStyle = bg.value; ctx2.fillRect(0, 0, canvas.width, canvas.height);
    ctx2.fillStyle = fg.value;
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (matrix[r][c]) ctx2.fillRect((c + margin) * cell, (r + margin) * cell, cell, cell);
    canvas.style.width = `${Math.min(320, canvas.width)}px`;
    status.append(h('div', { class: 'hint' }, `${n}×${n} modules · ${new TextEncoder().encode(data).length} bytes`));
  };
  const svg = () => {
    if (!matrix) return;
    const n = matrix.length, m = 4, total = n + m * 2;
    let path = '';
    matrix.forEach((r, y) => r.forEach((d, x) => { if (d) path += `M${x + m} ${y + m}h1v1h-1z`; }));
    download(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="${bg.value}"/><path fill="${fg.value}" d="${path}"/></svg>`, 'qr.svg', 'image/svg+xml');
  };
  const d = debounce(render, 150);
  for (const f of Object.values(forms)) for (const c of Object.values(f)) (c.input || c).addEventListener(c.input ? 'change' : 'input', d);
  [ecl, size, fg, bg].forEach(x => x.addEventListener('input', d));
  const formEl = h('div');
  const showForm = () => {
    const f = forms[kind];
    clear(formEl, kind === 'text' ? field('Content', f.text)
      : kind === 'wifi' ? stack(row(field('SSID', f.ssid), field('Password', f.pass)), row(field('Security', f.sec), f.hidden))
        : kind === 'email' ? stack(field('To', f.to), field('Subject', f.subject), field('Body', f.body))
          : stack(field('Phone number', f.num), row(f.sms, h('div', { style: { flex: 1 } }, f.msg))));
    render();
  };

  // decode
  const decOut = h('div');
  const decodeDrop = fileDrop({ accept: 'image/*', label: 'Drop an image with a QR code', onFiles: async ([f]) => {
    clear(decOut);
    if (!('BarcodeDetector' in window)) { decOut.append(note("This browser can't read QR codes (no BarcodeDetector). Chrome on Android, macOS and ChromeOS can.", 'warn')); return; }
    try {
      const det = new window.BarcodeDetector({ formats: ['qr_code'] });
      const codes = await det.detect(await createImageBitmap(f));
      if (!codes.length) { decOut.append(note('No QR code found in that image.', 'warn')); return; }
      codes.forEach((c, i) => decOut.append(output({ label: codes.length > 1 ? `Code ${i + 1}` : 'Contents', value: c.rawValue })));
    } catch (e) { decOut.append(note(e.message, 'bad')); }
  } });
  decodeDrop.classList.add('compact');

  el.append(stack(grid2(
    card('Content', stack(segmented([['text', 'Text / link'], ['wifi', 'Wi-Fi'], ['email', 'Email'], ['phone', 'Phone / SMS']], kind, v => { kind = v; showForm(); }),
      formEl, row(field('Error correction', ecl), field('Size', size), field('Color', fg), field('Background', bg)))),
    card('QR code', stack(wrap, status, h('div', { class: 'btn-row' },
      button('Download PNG', () => canvas.toBlob(b => b && download(b, 'qr.png')), 'primary'), button('Download SVG', svg),
      button('Copy image', () => canvas.toBlob(async b => { try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]); } catch (e) { /* unsupported */ } }))))),
  ), card('Read a QR code', stack(decodeDrop, decOut))));
  if (ctx.q) forms.text.text.value = ctx.q;
  showForm();
}

// ------------------------------------------------------------------ color
function parseColor(s) {
  s = s.trim().toLowerCase();
  let m;
  if ((m = s.match(/^#?([0-9a-f]{3,8})$/))) {
    let x = m[1];
    if (x.length === 3 || x.length === 4) x = [...x].map(c => c + c).join('');
    if (x.length !== 6 && x.length !== 8) return null;
    return [0, 2, 4].map(i => parseInt(x.slice(i, i + 2), 16));
  }
  if ((m = s.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/))) return [+m[1], +m[2], +m[3]].map(v => Math.min(255, v));
  if ((m = s.match(/^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%/))) return hslToRgb(+m[1], +m[2], +m[3]);
  return null;
}
function hslToRgb(hh, s, l) {
  s /= 100; l /= 100;
  const k = n => (n + hh / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)].map(v => Math.round(v * 255));
}
function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  let hh = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    hh = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    hh *= 60;
  }
  return [Math.round(hh), Math.round(s * 100), Math.round(l * 100)];
}
const toHex = rgb => '#' + rgb.map(v => v.toString(16).padStart(2, '0')).join('');
function luminance([r, g, b]) {
  const c = [r, g, b].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

export function color(el, ctx) {
  const picker = h('input', { type: 'color', value: '#0f766e' });
  const hexI = input({ class: 'input mono' }), rgbI = input({ class: 'input mono' }), hslI = input({ class: 'input mono' });
  const swatch = h('div', { class: 'swatch' });
  const extra = h('div');
  const setAll = (rgb, from) => {
    const hx = toHex(rgb), [hh, s, l] = rgbToHsl(...rgb);
    if (from !== 'hex') hexI.value = hx;
    if (from !== 'rgb') rgbI.value = `rgb(${rgb.join(', ')})`;
    if (from !== 'hsl') hslI.value = `hsl(${hh}, ${s}%, ${l}%)`;
    if (from !== 'picker') picker.value = hx;
    swatch.style.background = hx;
    const white = contrast(rgb, [255, 255, 255]), black = contrast(rgb, [0, 0, 0]);
    swatch.style.color = white >= black ? '#fff' : '#000';
    swatch.textContent = hx.toUpperCase();
    clear(extra, kv([['On white', `${white.toFixed(2)}:1`], ['On black', `${black.toFixed(2)}:1`],
      ['Best text', white >= black ? 'white' : 'black'], ['CSS', `${hx} / rgb(${rgb.join(' ')}) / hsl(${hh} ${s}% ${l}%)`]]));
  };
  const bind = (inp, from) => inp.addEventListener('input', () => {
    const rgb = parseColor(inp.value);
    inp.classList.toggle('invalid', !rgb);
    if (rgb) setAll(rgb, from);
  });
  bind(hexI, 'hex'); bind(rgbI, 'rgb'); bind(hslI, 'hsl');
  picker.addEventListener('input', () => setAll(parseColor(picker.value), 'picker'));

  // contrast checker
  const c1 = input({ class: 'input mono', value: '#17202b' }), c2 = input({ class: 'input mono', value: '#ffffff' });
  const p1 = h('input', { type: 'color', value: '#17202b' }), p2 = h('input', { type: 'color', value: '#ffffff' });
  const sample = h('div', { class: 'swatch', style: { height: '110px', flexDirection: 'column', gap: '4px' } });
  const cres = h('div');
  const check = () => {
    const a = parseColor(c1.value), b = parseColor(c2.value);
    c1.classList.toggle('invalid', !a); c2.classList.toggle('invalid', !b);
    if (!a || !b) return;
    p1.value = toHex(a); p2.value = toHex(b);
    const r = contrast(a, b);
    sample.style.background = toHex(b); sample.style.color = toHex(a);
    clear(sample, h('div', null, 'Normal text sample'), h('div', { style: { fontSize: '24px' } }, 'Large text'));
    const pass = (t, label) => badge(`${label} ${r >= t ? 'pass' : 'fail'}`, r >= t ? 'ok' : 'bad');
    clear(cres, h('div', { class: 'big-mono' }, `${r.toFixed(2)}:1`),
      h('div', { class: 'btn-row' }, pass(4.5, 'AA normal'), pass(3, 'AA large'), pass(7, 'AAA normal'), pass(4.5, 'AAA large'), pass(3, 'UI / graphics')));
  };
  [c1, c2].forEach(x => x.addEventListener('input', check));
  p1.addEventListener('input', () => { c1.value = p1.value; check(); });
  p2.addEventListener('input', () => { c2.value = p2.value; check(); });

  el.append(grid2(
    card('Convert', stack(swatch, row(field('Pick', picker), field('HEX', hexI)), field('RGB', rgbI), field('HSL', hslI), extra)),
    card('Contrast (WCAG 2)', stack(row(field('Text', h('div', { class: 'btn-row' }, p1, c1))), row(field('Background', h('div', { class: 'btn-row' }, p2, c2))), sample, cres))));
  const start = (ctx.q && parseColor(ctx.q)) || parseColor('#0f766e');
  setAll(start);
  check();
}

// ------------------------------------------------------------------ chmod
export function chmod(el, ctx) {
  const who = ['Owner', 'Group', 'Other'];
  const what = [['r', 4, 'Read'], ['w', 2, 'Write'], ['x', 1, 'Execute']];
  const boxes = who.map(() => what.map(() => h('input', { type: 'checkbox' })));
  const special = [['setuid', 4], ['setgid', 2], ['sticky', 1]].map(([n, v]) => ({ n, v, box: checkbox(n) }));
  const octal = input({ class: 'input mono', style: { maxWidth: '120px' } });
  const symbolic = input({ class: 'input mono', style: { maxWidth: '180px' } });
  const fileName = input({ value: 'file', style: { maxWidth: '200px' } });
  const cmd = h('div');
  const sym = () => {
    const sp = special.map(s => s.box.input.checked);
    return '-' + boxes.map((g, gi) => g.map((b, i) => {
      const ch = what[i][0];
      if (i === 2 && sp[gi]) {
        const mark = gi === 2 ? 't' : 's';
        return b.checked ? mark : mark.toUpperCase();
      }
      return b.checked ? ch : '-';
    }).join('')).join('');
  };
  const fromBoxes = (skip) => {
    const sp = special.reduce((a, s) => a + (s.box.input.checked ? s.v : 0), 0);
    const digits = boxes.map(g => g.reduce((a, b, i) => a + (b.checked ? what[i][1] : 0), 0)).join('');
    const oct = (sp ? String(sp) : '') + digits;
    if (skip !== 'octal') octal.value = oct;
    if (skip !== 'sym') symbolic.value = sym();
    clear(cmd, copyLine('Command', `chmod ${oct} ${fileName.value || 'file'}`),
      h('div', { class: 'hint', style: { marginTop: '6px' } }, who.map((w, gi) => `${w}: ${boxes[gi].filter(b => b.checked).length ? what.filter((_, i) => boxes[gi][i].checked).map(x => x[2].toLowerCase()).join(', ') : 'nothing'}`).join(' · ')));
    octal.classList.remove('invalid'); symbolic.classList.remove('invalid');
  };
  const setOctal = v => {
    if (!/^[0-7]{3,4}$/.test(v)) { octal.classList.add('invalid'); return; }
    const d = v.padStart(4, '0').split('').map(Number);
    special.forEach(s => { s.box.input.checked = !!(d[0] & s.v); });
    boxes.forEach((g, gi) => g.forEach((b, i) => { b.checked = !!(d[gi + 1] & what[i][1]); }));
    fromBoxes('octal');
  };
  const setSym = v => {
    let s = v.trim();
    if (s.length === 10) s = s.slice(1); // drop the file-type character (- d l …)
    if (!/^[r-][w-][xsS-][r-][w-][xsS-][r-][w-][xtT-]$/.test(s)) { symbolic.classList.add('invalid'); return; }
    boxes.forEach((g, gi) => g.forEach((b, i) => { const c = s[gi * 3 + i]; b.checked = c !== '-' && c !== 'S' && c !== 'T'; }));
    special.forEach((sp, i) => { sp.box.input.checked = /[sStT]/.test(s[i * 3 + 2]); });
    fromBoxes('sym');
  };
  boxes.flat().forEach(b => { b.onchange = () => fromBoxes(); });
  special.forEach(s => { s.box.input.onchange = () => fromBoxes(); });
  octal.addEventListener('input', () => setOctal(octal.value.trim()));
  symbolic.addEventListener('input', () => setSym(symbolic.value));
  fileName.addEventListener('input', () => fromBoxes());
  el.append(card(null, stack(
    h('table', { class: 'perm-grid' }, h('thead', null, h('tr', null, h('th'), what.map(w => h('th', null, w[2])))),
      h('tbody', null, who.map((w, gi) => h('tr', null, h('td', null, w), boxes[gi].map(b => h('td', null, b)))))),
    h('div', { class: 'btn-row' }, special.map(s => s.box)),
    row(field('Octal', octal), field('Symbolic', symbolic), field('File', fileName)),
    h('div', { class: 'btn-row' }, ['644', '755', '600', '700', '775', '444'].map(p => button(p, () => setOctal(p), 'small'))),
    cmd)));
  setOctal(ctx.q && /^[0-7]{3,4}$/.test(ctx.q.trim()) ? ctx.q.trim() : '644');
}
