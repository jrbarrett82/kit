// MAC address parsing, formats, flags and OUI lookup against Wireshark's `manuf` file.
// Pure (no DOM): tested by tests/netx.test.mjs.

/** Any common MAC spelling -> 12 upper-case hex digits, or null. */
export function parseMac(s) {
  const t = String(s).trim();
  let hex = null;
  if (/^([0-9a-f]{1,2}[:-]){5}[0-9a-f]{1,2}$/i.test(t)) hex = t.split(/[:-]/).map(p => p.padStart(2, '0')).join('');
  else if (/^[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}$/i.test(t)) hex = t.replace(/\./g, '');
  else if (/^([0-9a-f]{2} ){5}[0-9a-f]{2}$/i.test(t)) hex = t.replace(/ /g, '');
  else if (/^(0x)?[0-9a-f]{12}$/i.test(t)) hex = t.replace(/^0x/i, '');
  return hex ? hex.toUpperCase() : null;
}

/** The usual spellings of a 12-hex MAC. */
export function macFormats(hex) {
  const pairs = hex.match(/../g);
  return {
    colon: pairs.join(':'),
    dash: pairs.join('-'),
    cisco: hex.toLowerCase().match(/.{4}/g).join('.'),
    bare: hex,
    lower: pairs.join(':').toLowerCase(),
    eui64: `${(parseInt(pairs[0], 16) ^ 2).toString(16).padStart(2, '0')}${pairs[1]}:${pairs[2]}ff:fe${pairs[3]}:${pairs[4]}${pairs[5]}`.toLowerCase(),
  };
}

/** I/G and U/L bits. A locally administered unicast MAC is usually a randomised/private one. */
export function macFlags(hex) {
  const b0 = parseInt(hex.slice(0, 2), 16);
  const broadcast = hex === 'FFFFFFFFFFFF';
  const multicast = !!(b0 & 1);
  const local = !!(b0 & 2);
  return {
    broadcast, multicast, local,
    cast: broadcast ? 'Broadcast' : multicast ? 'Multicast' : 'Unicast',
    admin: local ? 'Locally administered' : 'Globally unique (OUI)',
    randomised: local && !multicast,
    zero: hex === '000000000000',
  };
}

/** Every MAC-looking token in free text (arp -a, DHCP leases, switch tables), unique, in order. */
export function extractMacs(text) {
  const re = /(?<![0-9a-f:.-])((?:[0-9a-f]{1,2}[:-]){5}[0-9a-f]{1,2}|[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}|[0-9a-f]{12})(?![0-9a-f:.-])/gi;
  const seen = new Set(), out = [];
  for (const m of String(text).matchAll(re)) {
    const hex = parseMac(m[1]);
    // A bare 12-hex run is only a MAC when it isn't plainly something else (all digits = a number).
    if (!hex || (/^[0-9a-f]{12}$/i.test(m[1]) && /^\d+$/.test(m[1]))) continue;
    if (!seen.has(hex)) { seen.add(hex); out.push({ raw: m[1], hex }); }
  }
  return out;
}

/** Parse Wireshark `manuf` (prefix[/bits] TAB short TAB long). Returns a db for lookupVendor. */
export function parseManuf(text) {
  const db = { 24: new Map(), 28: new Map(), 36: new Map(), count: 0 };
  for (const line of String(text).split('\n')) {
    if (!line || line[0] === '#') continue;
    const cols = line.split('\t').map(c => c.trim());
    const m = cols[0].match(/^([0-9A-Fa-f:.-]+?)(?:\/(\d+))?$/);
    if (!m) continue;
    const bits = m[2] ? +m[2] : 24;
    if (!db[bits]) continue;
    const hex = m[1].replace(/[:.-]/g, '').toUpperCase().slice(0, bits / 4);
    if (hex.length !== bits / 4) continue;
    db[bits].set(hex, { short: cols[1] || '', name: cols[2] || cols[1] || '', block: bits === 24 ? 'MA-L' : bits === 28 ? 'MA-M' : 'MA-S' });
    db.count++;
  }
  return db;
}

/** Most specific match first (/36, then /28, then /24). */
export function lookupVendor(db, hex) {
  for (const bits of [36, 28, 24]) {
    const hit = db[bits].get(hex.slice(0, bits / 4));
    if (hit) return { ...hit, bits, prefix: hex.slice(0, bits / 4) };
  }
  return null;
}
