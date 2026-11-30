// IPv4 notation converter and range <-> CIDR math. Pure (no DOM): tested by tests/netx.test.mjs.
// Uses plain Numbers (IPv4 fits in 2^32); never bitwise ops on values >= 2^31.
import { classify, ipv4Class } from './cidr.js';

const MAX = 2 ** 32;

/** Accepts dotted quad, dotted with hex/octal parts (0xC0.0250.1.1), a 32-bit decimal, 0x hex,
 *  or 32 binary digits (dots/spaces allowed). Returns 0..2^32-1 or null. */
export function parseIPv4Any(s) {
  const t = String(s).trim();
  if (!t) return null;
  if (/^[01]{8}([.\s]?[01]{8}){3}$/.test(t)) return parseInt(t.replace(/[.\s]/g, ''), 2);
  if (/^0x[0-9a-f]{1,8}$/i.test(t)) return parseInt(t, 16);
  if (/^\d+$/.test(t)) { const n = Number(t); return n < MAX ? n : null; }
  const parts = t.split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    let v;
    if (/^0x[0-9a-f]{1,2}$/i.test(p)) v = parseInt(p, 16);
    else if (/^0[0-7]+$/.test(p)) v = parseInt(p, 8);
    else if (/^\d{1,3}$/.test(p)) v = +p;
    else return null;
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

const octets = n => [Math.floor(n / 2 ** 24) % 256, Math.floor(n / 2 ** 16) % 256, Math.floor(n / 256) % 256, n % 256];
export const toDotted = n => octets(n).join('.');

/** Every notation of one address. */
export function ipv4Notations(n) {
  const o = octets(n);
  const h4 = o.map(x => x.toString(16).padStart(2, '0'));
  const big = BigInt(n);
  return {
    dotted: o.join('.'),
    decimal: String(n),
    hex: `0x${h4.join('').toUpperCase()}`,
    binary: o.map(x => x.toString(2).padStart(8, '0')).join('.'),
    octal: o.map(x => `0${x.toString(8)}`).join('.'),
    dottedHex: o.map(x => `0x${x.toString(16).padStart(2, '0')}`).join('.'),
    mapped: `::ffff:${o.join('.')}`,
    mappedHex: `::ffff:${h4[0]}${h4[1]}:${h4[2]}${h4[3]}`,
    sixToFour: `2002:${h4[0]}${h4[1]}:${h4[2]}${h4[3]}::/48`,
    reverse: `${[...o].reverse().join('.')}.in-addr.arpa`,
    cls: ipv4Class(big),
    type: classify(big, 4),
  };
}

/** Smallest list of CIDR blocks covering start..end inclusive. */
export function rangeToCidrs(start, end) {
  if (start > end) [start, end] = [end, start];
  const out = [];
  let cur = start;
  while (cur <= end) {
    let size = 1;
    // Grow while aligned and still inside the range.
    while (cur % (size * 2) === 0 && cur + size * 2 - 1 <= end && size < MAX) size *= 2;
    out.push(`${toDotted(cur)}/${32 - Math.log2(size)}`);
    cur += size;
  }
  return out;
}

/** "a.b.c.d/p" -> {start, end, count, network, broadcast}. Host bits are ignored. */
export function cidrToRange(s) {
  const m = String(s).trim().match(/^(.+)\/(\d{1,2})$/);
  if (!m || +m[2] > 32) return null;
  const n = parseIPv4Any(m[1]);
  if (n == null) return null;
  const size = 2 ** (32 - +m[2]);
  const start = Math.floor(n / size) * size;
  return { start, end: start + size - 1, count: size, prefix: +m[2] };
}

/** Parse "a - b", "a–b", "a to b", "a b", or CIDR. Returns {start, end} or null. */
export function parseRange(s) {
  const t = String(s).trim();
  if (t.includes('/')) { const r = cidrToRange(t); return r && { start: r.start, end: r.end }; }
  const m = t.match(/^(\S+?)\s*(?:-|–|—|\bto\b|\s)\s*(\S+)$/i);
  if (!m) { const one = parseIPv4Any(t); return one == null ? null : { start: one, end: one }; }
  const a = parseIPv4Any(m[1]);
  // "10.0.0.5-20" shorthand: a dotted start and a bare 0-255 end means the last octet only.
  const b = a != null && m[1].includes('.') && /^\d{1,3}$/.test(m[2]) && +m[2] < 256
    ? a - (a % 256) + +m[2]
    : parseIPv4Any(m[2]);
  if (a == null || b == null) return null;
  return a <= b ? { start: a, end: b } : { start: b, end: a };
}
