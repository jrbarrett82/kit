// Pure IPv4/IPv6 subnet math (BigInt). No imports, no DOM: tested by tests/subnet.test.mjs.

export function parseIPv4(s) {
  const m = String(s).trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some(p => p > 255)) return null;
  return parts.reduce((a, p) => (a << 8n) | BigInt(p), 0n);
}

export function parseIPv6(s) {
  let str = String(s).trim().replace(/^\[|\]$/g, '').split('%')[0];
  if (!/^[0-9a-f:.]+$/i.test(str) || !str.includes(':')) return null;
  // embedded IPv4 tail
  const v4 = str.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4) {
    const n = parseIPv4(v4[2]);
    if (n == null) return null;
    str = v4[1] + ((n >> 16n) & 0xffffn).toString(16) + ':' + (n & 0xffffn).toString(16);
  }
  const halves = str.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if ([...left, ...right].some(g => !/^[0-9a-f]{1,4}$/i.test(g))) return null;
  let groups;
  if (halves.length === 2) {
    const fill = 8 - left.length - right.length;
    if (fill < 1) return null;
    groups = [...left, ...Array(fill).fill('0'), ...right];
  } else {
    groups = left;
  }
  if (groups.length !== 8) return null;
  return groups.reduce((a, g) => (a << 16n) | BigInt(parseInt(g, 16)), 0n);
}

export function formatIPv4(n) {
  return [24n, 16n, 8n, 0n].map(s => Number((n >> s) & 255n)).join('.');
}

/** RFC 5952 canonical form. */
export function formatIPv6(n) {
  const g = [];
  for (let i = 7; i >= 0; i--) g.push(Number((n >> BigInt(i * 16)) & 0xffffn));
  let best = [-1, 0], cur = [-1, 0];
  g.forEach((v, i) => {
    if (v === 0) {
      if (cur[0] < 0) cur = [i, 1]; else cur[1]++;
      if (cur[1] > best[1]) best = [...cur];
    } else cur = [-1, 0];
  });
  const hex = g.map(v => v.toString(16));
  if (best[1] < 2) return hex.join(':');
  const l = hex.slice(0, best[0]).join(':'), r = hex.slice(best[0] + best[1]).join(':');
  return `${l}::${r}`;
}

export function formatIP(n, v) { return v === 4 ? formatIPv4(n) : formatIPv6(n); }

export function parseIP(s) {
  const v4 = parseIPv4(s);
  if (v4 != null) return { v: 4, n: v4 };
  const v6 = parseIPv6(s);
  if (v6 != null) return { v: 6, n: v6 };
  return null;
}

const bits = v => (v === 4 ? 32 : 128);
export const maskOf = (prefix, v) => {
  const b = BigInt(bits(v));
  return ((1n << BigInt(prefix)) - 1n) << (b - BigInt(prefix));
};

/** Mask like 255.255.252.0 -> 22, or null if not contiguous. */
export function maskToPrefix(maskStr) {
  const n = parseIPv4(maskStr);
  if (n == null) return null;
  for (let p = 0; p <= 32; p++) if (maskOf(p, 4) === n) return p;
  return null;
}

/** Accepts "10.0.0.0/22", "10.0.0.5 255.255.252.0", "10.0.0.5/255.255.252.0", "2001:db8::/32", or a bare IP. */
export function parseCidr(input) {
  const s = String(input).trim();
  if (!s) throw new Error('Enter a CIDR like 10.0.0.0/22');
  let [addr, pre] = s.split(/\s*\/\s*|\s+/);
  const ip = parseIP(addr);
  if (!ip) throw new Error(`"${addr}" is not an IP address`);
  const max = bits(ip.v);
  let prefix;
  if (pre == null || pre === '') prefix = max;
  else if (/^\d{1,3}$/.test(pre)) prefix = +pre;
  else if (ip.v === 4 && (prefix = maskToPrefix(pre)) == null) throw new Error(`"${pre}" is not a valid netmask`);
  if (!(prefix >= 0 && prefix <= max)) throw new Error(`Prefix must be 0-${max}`);
  return { v: ip.v, ip: ip.n, prefix };
}

export function classify(n, v) {
  const inR = (cidr) => contains(parseCidr(cidr), n, v);
  if (v === 4) {
    const table = [
      ['0.0.0.0/8', 'This network'], ['10.0.0.0/8', 'Private (RFC 1918)'], ['100.64.0.0/10', 'Shared / CGNAT (RFC 6598)'],
      ['127.0.0.0/8', 'Loopback'], ['169.254.0.0/16', 'Link-local'], ['172.16.0.0/12', 'Private (RFC 1918)'],
      ['192.0.0.0/24', 'IETF protocol assignments'], ['192.0.2.0/24', 'Documentation (TEST-NET-1)'],
      ['192.168.0.0/16', 'Private (RFC 1918)'], ['198.18.0.0/15', 'Benchmarking'],
      ['198.51.100.0/24', 'Documentation (TEST-NET-2)'], ['203.0.113.0/24', 'Documentation (TEST-NET-3)'],
      ['224.0.0.0/4', 'Multicast'], ['255.255.255.255/32', 'Broadcast'], ['240.0.0.0/4', 'Reserved'],
    ];
    for (const [c, label] of table) if (inR(c)) return label;
    return 'Public';
  }
  const table = [
    ['::1/128', 'Loopback'], ['::/128', 'Unspecified'], ['::ffff:0:0/96', 'IPv4-mapped'],
    ['64:ff9b::/96', 'NAT64'], ['2001:db8::/32', 'Documentation'], ['2001::/32', 'Teredo'], ['2002::/16', '6to4'],
    ['fc00::/7', 'Unique local (ULA)'], ['fe80::/10', 'Link-local'], ['ff00::/8', 'Multicast'],
    ['2000::/3', 'Global unicast'],
  ];
  for (const [c, label] of table) if (inR(c)) return label;
  return 'Reserved';
}

export function ipv4Class(n) {
  const first = Number(n >> 24n);
  return first < 128 ? 'A' : first < 192 ? 'B' : first < 224 ? 'C' : first < 240 ? 'D (multicast)' : 'E (reserved)';
}

export function contains(net, n, v = net.v) {
  if (v !== net.v) return false;
  const m = maskOf(net.prefix, net.v);
  return (n & m) === (net.ip & m);
}

/** Everything about a network. */
export function subnetInfo(input) {
  const c = typeof input === 'string' ? parseCidr(input) : input;
  const { v, prefix } = c;
  const B = BigInt(bits(v));
  const mask = maskOf(prefix, v);
  const full = (1n << B) - 1n;
  const wildcard = full ^ mask;
  const network = c.ip & mask;
  const last = network | wildcard;
  const total = 1n << (B - BigInt(prefix));
  let first = network, lastUsable = last, usable = total;
  if (v === 4) {
    if (prefix <= 30) { first = network + 1n; lastUsable = last - 1n; usable = total - 2n; }
  } else if (prefix < 127) {
    // IPv6 has no broadcast; the subnet-router anycast (all-zero host) is commonly excluded.
    first = network + 1n; usable = total - 1n;
  }
  return {
    v, prefix, input: c.ip, network, last, first, lastUsable, total, usable, mask, wildcard,
    cidr: `${formatIP(network, v)}/${prefix}`,
    type: classify(network, v),
    cls: v === 4 ? ipv4Class(network) : null,
    maskBinary: v === 4 ? [24n, 16n, 8n, 0n].map(s => ((mask >> s) & 255n).toString(2).padStart(8, '0')).join('.') : null,
    hostIsNetwork: c.ip === network,
  };
}

/** Split a network into /newPrefix subnets. Returns {count, subnets (max limit)}. */
export function splitSubnet(input, newPrefix, limit = 256) {
  const info = subnetInfo(input);
  const max = bits(info.v);
  if (!(newPrefix >= info.prefix && newPrefix <= max)) throw new Error(`New prefix must be between /${info.prefix} and /${max}`);
  const count = 1n << BigInt(newPrefix - info.prefix);
  const step = 1n << BigInt(max - newPrefix);
  const subnets = [];
  for (let i = 0n; i < count && i < BigInt(limit); i++) {
    const net = info.network + i * step;
    subnets.push({ network: net, last: net + step - 1n, cidr: `${formatIP(net, info.v)}/${newPrefix}` });
  }
  return { count, subnets, step };
}

/** Group digits for big counts: 4294967296 -> "4,294,967,296" */
export function fmtBig(n) {
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
