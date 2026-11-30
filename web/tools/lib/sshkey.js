// Key pair encoding (pure + WebCrypto): OpenSSH public lines and openssh-key-v1 private keys
// (optionally bcrypt + aes256-ctr, exactly as ssh-keygen writes them), SPKI / PKCS#8 PEM and
// encrypted PKCS#8 (PBES2: PBKDF2-HMAC-SHA256 + AES-256-CBC). Tested by tests/sshkey.test.mjs
// against ssh-keygen and openssl.
import { bcryptPbkdf } from './bcrypt-pbkdf.js';

const te = new TextEncoder();

// ------------------------------------------------------------------ bytes
export const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
export const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
export const unb64 = s => Uint8Array.from(atob(s.replace(/\s+/g, '')), c => c.charCodeAt(0));
const unb64url = s => unb64(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4));
const rand = n => crypto.getRandomValues(new Uint8Array(n));
const u32 = n => new Uint8Array([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);

export function pem(label, der, width = 64) {
  const body = b64(der).match(new RegExp(`.{1,${width}}`, 'g')).join('\n');
  return `-----BEGIN ${label}-----\n${body}\n-----END ${label}-----\n`;
}
export function unpem(text) {
  const m = String(text).match(/-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/);
  if (!m) throw new Error('No PEM block found');
  return { label: m[1], der: unb64(m[2]) };
}

// ------------------------------------------------------------------ SSH wire format
const sshString = b => concat(u32(b.length), typeof b === 'string' ? te.encode(b) : b);
function sshMpint(b) {
  let i = 0;
  while (i < b.length - 1 && b[i] === 0) i++;
  b = b.subarray(i);
  if (b.length === 1 && b[0] === 0) return u32(0);
  return sshString(b[0] & 0x80 ? concat(new Uint8Array([0]), b) : b);
}

/** Reader for SSH wire data (used to parse/verify openssh-key-v1). */
export function sshReader(buf) {
  let o = 0;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  return {
    u32() { const v = dv.getUint32(o); o += 4; return v; },
    bytes() { const n = this.u32(); if (o + n > buf.length) throw new Error('Truncated key'); const b = buf.subarray(o, o + n); o += n; return b; },
    str() { return new TextDecoder().decode(this.bytes()); },
    raw(n) { const b = buf.subarray(o, o + n); o += n; return b; },
    get left() { return buf.length - o; },
  };
}

// ------------------------------------------------------------------ key kinds
export const KINDS = {
  ed25519: { label: 'Ed25519', alg: { name: 'Ed25519' }, ssh: 'ssh-ed25519', file: 'id_ed25519' },
  'ecdsa-256': { label: 'ECDSA P-256', alg: { name: 'ECDSA', namedCurve: 'P-256' }, ssh: 'ecdsa-sha2-nistp256', curve: 'nistp256', file: 'id_ecdsa' },
  'ecdsa-384': { label: 'ECDSA P-384', alg: { name: 'ECDSA', namedCurve: 'P-384' }, ssh: 'ecdsa-sha2-nistp384', curve: 'nistp384', file: 'id_ecdsa' },
  'ecdsa-521': { label: 'ECDSA P-521', alg: { name: 'ECDSA', namedCurve: 'P-521' }, ssh: 'ecdsa-sha2-nistp521', curve: 'nistp521', file: 'id_ecdsa' },
  'rsa-2048': { label: 'RSA 2048', bits: 2048, ssh: 'ssh-rsa', file: 'id_rsa' },
  'rsa-3072': { label: 'RSA 3072', bits: 3072, ssh: 'ssh-rsa', file: 'id_rsa' },
  'rsa-4096': { label: 'RSA 4096', bits: 4096, ssh: 'ssh-rsa', file: 'id_rsa' },
};

/** Generate an extractable key pair of a KINDS entry. */
export async function generate(kind) {
  const k = KINDS[kind];
  if (!k) throw new Error(`Unknown key type ${kind}`);
  const alg = k.bits
    ? { name: 'RSASSA-PKCS1-v1_5', modulusLength: k.bits, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }
    : k.alg;
  try {
    return await crypto.subtle.generateKey(alg, true, ['sign', 'verify']);
  } catch (e) {
    if (kind === 'ed25519') throw new Error('This browser does not support Ed25519 keys in WebCrypto (Chrome 113+, Firefox 129+, Safari 17+ do). Pick ECDSA or RSA, or use ssh-keygen.');
    throw e;
  }
}

/** SSH public blob and private key fields from a private JWK. */
function sshParts(kind, jwk) {
  const k = KINDS[kind];
  if (kind === 'ed25519') {
    const pk = unb64url(jwk.x), seed = unb64url(jwk.d);
    return { pub: concat(sshString(k.ssh), sshString(pk)), priv: concat(sshString(k.ssh), sshString(pk), sshString(concat(seed, pk))) };
  }
  if (k.curve) {
    const q = concat(new Uint8Array([4]), unb64url(jwk.x), unb64url(jwk.y));
    const pub = concat(sshString(k.ssh), sshString(k.curve), sshString(q));
    return { pub, priv: concat(pub, sshMpint(unb64url(jwk.d))) };
  }
  const [n, e, d, p, q, qi] = ['n', 'e', 'd', 'p', 'q', 'qi'].map(f => unb64url(jwk[f]));
  return {
    pub: concat(sshString(k.ssh), sshMpint(e), sshMpint(n)),
    priv: concat(sshString(k.ssh), sshMpint(n), sshMpint(e), sshMpint(d), sshMpint(qi), sshMpint(p), sshMpint(q)),
  };
}

export async function fingerprint(pubBlob) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', pubBlob));
  return `SHA256:${b64(h).replace(/=+$/, '')}`;
}

async function aesCtr(key, iv, data) {
  const k = await crypto.subtle.importKey('raw', key, 'AES-CTR', false, ['encrypt']);
  return new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CTR', counter: iv, length: 128 }, k, data));
}

/** openssh-key-v1 private key, PEM-armoured at 70 columns like ssh-keygen. */
export async function opensshPrivate(pubBlob, privFields, comment, passphrase = '', rounds = 16) {
  const enc = !!passphrase;
  const block = enc ? 16 : 8;
  const check = rand(4);
  let body = concat(check, check, privFields, sshString(comment || ''));
  const pad = (block - (body.length % block)) % block;
  body = concat(body, Uint8Array.from({ length: pad }, (_, i) => i + 1));
  let kdfopts = new Uint8Array(0);
  if (enc) {
    const salt = rand(16);
    kdfopts = concat(sshString(salt), u32(rounds));
    const km = await bcryptPbkdf(te.encode(passphrase), salt, 48, rounds);
    body = await aesCtr(km.subarray(0, 32), km.subarray(32, 48), body);
  }
  const blob = concat(te.encode('openssh-key-v1\0'), sshString(enc ? 'aes256-ctr' : 'none'), sshString(enc ? 'bcrypt' : 'none'),
    sshString(kdfopts), u32(1), sshString(pubBlob), sshString(body));
  return pem('OPENSSH PRIVATE KEY', blob, 70);
}

/** Parse an openssh-key-v1 private key (decrypting it with the passphrase if needed). Returns
 *  {cipher, kdf, rounds, pub, type, comment, priv} where priv is the decrypted private section. */
export async function parseOpensshPrivate(text, passphrase = '') {
  const { label, der } = unpem(text);
  if (label !== 'OPENSSH PRIVATE KEY') throw new Error('Not an OpenSSH private key');
  const magic = te.encode('openssh-key-v1\0');
  if (!magic.every((b, i) => der[i] === b)) throw new Error('Bad openssh-key-v1 magic');
  const r = sshReader(der.subarray(magic.length));
  const cipher = r.str(), kdf = r.str(), kdfopts = r.bytes();
  if (r.u32() !== 1) throw new Error('Only single-key files are supported');
  const pub = r.bytes();
  let priv = r.bytes();
  let rounds = 0;
  if (cipher !== 'none') {
    if (cipher !== 'aes256-ctr' || kdf !== 'bcrypt') throw new Error(`Unsupported cipher ${cipher}/${kdf}`);
    const kr = sshReader(kdfopts);
    const salt = kr.bytes(); rounds = kr.u32();
    const km = await bcryptPbkdf(te.encode(passphrase), salt, 48, rounds);
    priv = await aesCtr(km.subarray(0, 32), km.subarray(32, 48), priv);
  }
  const pr = sshReader(priv);
  if (pr.u32() !== pr.u32()) throw new Error('Wrong passphrase (check bytes differ)');
  const type = pr.str();
  return { cipher, kdf, rounds, pub, type, priv };
}

// ------------------------------------------------------------------ DER (just what PBES2 needs)
function derLen(n) {
  if (n < 128) return new Uint8Array([n]);
  const b = [];
  while (n) { b.unshift(n & 255); n >>>= 8; }
  return new Uint8Array([0x80 | b.length, ...b]);
}
const tlv = (tag, body) => concat(new Uint8Array([tag]), derLen(body.length), body);
const seq = (...items) => tlv(0x30, concat(...items));
const octets = b => tlv(0x04, b);
function derInt(n) {
  const b = [];
  do { b.unshift(n & 255); n = Math.floor(n / 256); } while (n);
  if (b[0] & 0x80) b.unshift(0);
  return tlv(0x02, new Uint8Array(b));
}
function oid(s) {
  const p = s.split('.').map(Number);
  const out = [40 * p[0] + p[1]];
  for (const v of p.slice(2)) {
    const enc = [v & 127];
    let x = v >>> 7;
    while (x) { enc.unshift(128 | (x & 127)); x >>>= 7; }
    out.push(...enc);
  }
  return tlv(0x06, new Uint8Array(out));
}
const NULL = new Uint8Array([5, 0]);

/** EncryptedPrivateKeyInfo (PBES2 / PBKDF2-HMAC-SHA256 / AES-256-CBC) around PKCS#8 DER. */
export async function encryptPkcs8(pkcs8, passphrase, iterations = 600000) {
  const salt = rand(16), iv = rand(16);
  const base = await crypto.subtle.importKey('raw', te.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, base, { name: 'AES-CBC', length: 256 }, false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, key, pkcs8));
  const algo = seq(oid('1.2.840.113549.1.5.13'), seq(
    seq(oid('1.2.840.113549.1.5.12'), seq(octets(salt), derInt(iterations), seq(oid('1.2.840.113549.2.9'), NULL))),
    seq(oid('2.16.840.1.101.3.4.1.42'), octets(iv))));
  return seq(algo, octets(ct));
}

// ------------------------------------------------------------------ everything for one pair
/** All the text files for a generated pair. opts: {comment, passphrase, rounds, iterations} */
export async function exportPair(kind, keyPair, opts = {}) {
  const k = KINDS[kind];
  const jwk = await crypto.subtle.exportKey('jwk', keyPair.privateKey);
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', keyPair.publicKey));
  const { pub, priv } = sshParts(kind, jwk);
  const comment = opts.comment || '';
  const pass = opts.passphrase || '';
  return {
    kind, file: k.file, sshType: k.ssh,
    publicLine: `${k.ssh} ${b64(pub)}${comment ? ` ${comment}` : ''}\n`,
    fingerprint: await fingerprint(pub),
    openssh: await opensshPrivate(pub, priv, comment, pass, opts.rounds || 16),
    pkcs8Pem: pass ? pem('ENCRYPTED PRIVATE KEY', await encryptPkcs8(pkcs8, pass, opts.iterations || 600000)) : pem('PRIVATE KEY', pkcs8),
    spkiPem: pem('PUBLIC KEY', spki),
    encrypted: !!pass,
  };
}
