// Passphrase text encryption, two formats (WebCrypto only):
//  - OpenSSL: byte-identical to `openssl enc -aes-256-cbc -pbkdf2 -iter N -md sha256 -a -A`
//    ("Salted__" + 8-byte salt + AES-256-CBC ciphertext, key||iv = PBKDF2-SHA256(pass, salt, N, 48)).
//  - Kit: "kit1.<iter>.<base64url(salt16 | iv12 | AES-256-GCM ciphertext+tag)>", which also
//    detects a wrong passphrase or tampering.
// Tested by tests/cryptofmt.test.mjs against the openssl CLI.

const te = new TextEncoder();
const td = new TextDecoder('utf-8', { fatal: true });
export const DEFAULT_ITER = 600000;
const SALTED = te.encode('Salted__');

const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const b64url = u8 => b64(u8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = s => unb64(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4));
const concat = (...p) => { const o = new Uint8Array(p.reduce((a, x) => a + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };

function checkIter(iter) {
  if (!Number.isInteger(iter) || iter < 1 || iter > 10_000_000) throw new Error('Iterations must be a whole number from 1 to 10,000,000');
}

async function pbkdf2(pass, salt, iter, bytes) {
  const base = await crypto.subtle.importKey('raw', te.encode(pass), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, bytes * 8));
}

export async function encryptOpenSSL(text, pass, iter = DEFAULT_ITER, salt = crypto.getRandomValues(new Uint8Array(8))) {
  checkIter(iter);
  if (!pass) throw new Error('Enter a passphrase');
  const km = await pbkdf2(pass, salt, iter, 48);
  const key = await crypto.subtle.importKey('raw', km.subarray(0, 32), 'AES-CBC', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv: km.subarray(32, 48) }, key, te.encode(text)));
  return b64(concat(SALTED, salt, ct));
}

export async function decryptOpenSSL(blob, pass, iter = DEFAULT_ITER) {
  checkIter(iter);
  let raw;
  try { raw = unb64(blob.replace(/\s+/g, '')); } catch { throw new Error('Not valid Base64'); }
  if (raw.length < 32 || !SALTED.every((b, i) => raw[i] === b)) throw new Error('Not OpenSSL "Salted__" data');
  const salt = raw.subarray(8, 16), ct = raw.subarray(16);
  if (ct.length % 16) throw new Error('Ciphertext length is not a multiple of 16: the text is truncated or not AES-CBC');
  const km = await pbkdf2(pass, salt, iter, 48);
  const key = await crypto.subtle.importKey('raw', km.subarray(0, 32), 'AES-CBC', false, ['decrypt']);
  let pt;
  try { pt = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv: km.subarray(32, 48) }, key, ct)); }
  catch { throw new Error('Wrong passphrase or iteration count (padding check failed)'); }
  try { return td.decode(pt); }
  catch { throw new Error('Wrong passphrase or iteration count (the result is not text)'); }
}

export async function encryptKit(text, pass, iter = DEFAULT_ITER) {
  checkIter(iter);
  if (!pass) throw new Error('Enter a passphrase');
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey('raw', await pbkdf2(pass, salt, iter, 32), 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(text)));
  return `kit1.${iter}.${b64url(concat(salt, iv, ct))}`;
}

export async function decryptKit(blob, pass) {
  const m = blob.trim().match(/^kit1\.(\d+)\.([A-Za-z0-9_-]+)$/);
  if (!m) throw new Error('Not Kit-format data (expected kit1.<iterations>.<data>)');
  const iter = +m[1];
  checkIter(iter);
  const raw = unb64url(m[2]);
  if (raw.length < 16 + 12 + 16) throw new Error('Kit data is truncated');
  const key = await crypto.subtle.importKey('raw', await pbkdf2(pass, raw.subarray(0, 16), iter, 32), 'AES-GCM', false, ['decrypt']);
  let pt;
  try { pt = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(16, 28) }, key, raw.subarray(28))); }
  catch { throw new Error('Wrong passphrase, or the text was altered (authentication failed)'); }
  return td.decode(pt);
}

/** 'kit' | 'openssl' | null */
export function detectFormat(blob) {
  const s = String(blob).trim();
  if (/^kit1\.\d+\./.test(s)) return 'kit';
  try { const r = unb64(s.replace(/\s+/g, '').slice(0, 12)); if (SALTED.every((b, i) => r[i] === b)) return 'openssl'; } catch { /* not base64 */ }
  return null;
}

/** Decrypt either format. iter applies to OpenSSL data only (Kit data carries its own). */
export async function decryptAuto(blob, pass, iter = DEFAULT_ITER) {
  if (!pass) throw new Error('Enter the passphrase');
  const f = detectFormat(blob);
  if (f === 'kit') return { format: f, text: await decryptKit(blob, pass) };
  if (f === 'openssl') return { format: f, text: await decryptOpenSSL(blob, pass, iter) };
  throw new Error('Unrecognised data: expected OpenSSL Base64 (starts with U2FsdGVkX1) or kit1.…');
}

/** Shell command that decrypts OpenSSL-format output. */
export function opensslCommand(iter = DEFAULT_ITER, decrypt = true) {
  return `openssl enc ${decrypt ? '-d ' : ''}-aes-256-cbc -pbkdf2 -iter ${iter} -md sha256 -a -A${decrypt ? '' : ' -salt'}`;
}
