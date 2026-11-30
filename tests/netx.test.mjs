// node tests/netx.test.mjs [path/to/manuf]   (manuf optional: tests the real Wireshark file)
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { parseMac, macFormats, macFlags, extractMacs, parseManuf, lookupVendor } from '../web/tools/lib/mac.js';
import { parseIPv4Any, ipv4Notations, rangeToCidrs, cidrToRange, parseRange, toDotted } from '../web/tools/lib/ipv4x.js';
import { decodeProofpointV3, decodeOnce, unwrap, extractUrls, defangUrl } from '../web/tools/lib/safelinks.js';

// ---- MAC
for (const s of ['b8:27:eb:12:34:56', 'B8-27-EB-12-34-56', 'b827.eb12.3456', 'B827EB123456', 'b8 27 eb 12 34 56', '0xb827eb123456'])
  assert.equal(parseMac(s), 'B827EB123456', s);
assert.equal(parseMac('0:1:2:3:4:5'), '000102030405');
assert.equal(parseMac('b8:27:eb:12:34'), null);
assert.equal(parseMac('zz:27:eb:12:34:56'), null);
const fm = macFormats('B827EB123456');
assert.equal(fm.cisco, 'b827.eb12.3456'); assert.equal(fm.dash, 'B8-27-EB-12-34-56');
assert.equal(fm.eui64, 'ba27:ebff:fe12:3456');
assert.equal(macFlags('B827EB123456').cast, 'Unicast');
assert.equal(macFlags('DA27EB123456').randomised, true); // x2/x6/xA/xE second nibble = local
assert.equal(macFlags('01005E000001').multicast, true);
assert.equal(macFlags('FFFFFFFFFFFF').cast, 'Broadcast');
const arp = `? (192.168.1.1) at 24:a4:3c:01:02:03 on en0 ifscope [ethernet]
? (192.168.1.20) at b8:27:eb:aa:bb:cc on en0
Internet  10.0.0.1  0  aabb.ccdd.eeff  ARPA  Vlan1
lease 192.168.1.50 { hardware ethernet DA:A1:19:00:11:22; }
serial 123456789012 and 24:a4:3c:01:02:03 again`;
assert.deepEqual(extractMacs(arp).map(m => m.hex), ['24A43C010203', 'B827EBAABBCC', 'AABBCCDDEEFF', 'DAA119001122']);

const fake = parseManuf(`# comment
00:03:93\tApple\tApple, Inc.
00:55:DA:10/28\tKoolPOS\tKoolPOS Inc.
00:1B:C5:00:10/36\tOpenRB\tOpenRB.com, Direct SIA
00:1B:C5\tIEEERegi\tIEEE Registration Authority
`);
assert.equal(fake.count, 4);
assert.equal(lookupVendor(fake, '000393ABCDEF').name, 'Apple, Inc.');
assert.equal(lookupVendor(fake, '0055DA1ABCDE').bits, 28);
assert.equal(lookupVendor(fake, '0055DA2ABCDE'), null);
assert.equal(lookupVendor(fake, '001BC5001234').name, 'OpenRB.com, Direct SIA');
assert.equal(lookupVendor(fake, '001BC5FF1234').name, 'IEEE Registration Authority');
assert.equal(parseManuf('').count, 0);

const manufPath = process.argv[2];
if (manufPath && existsSync(manufPath)) {
  const db = parseManuf(readFileSync(manufPath, 'utf8'));
  assert.ok(db.count > 50000, `real manuf has ${db.count} entries`);
  assert.match(lookupVendor(db, '000393000000').name, /Apple/);
  assert.match(lookupVendor(db, '24A43C000000').name, /Ubiquiti/);
  assert.match(lookupVendor(db, 'B827EB000000').name, /Raspberry Pi/);
  assert.match(lookupVendor(db, '2CCF67000000').name, /Raspberry Pi/);
  assert.equal(lookupVendor(db, '001BC5000010').bits, 36);
  assert.match(lookupVendor(db, '001BC5001ABC').name, /OpenRB/);
  assert.match(lookupVendor(db, '001BC5000010').name, /Converging/);
  assert.equal(lookupVendor(db, '0055DA100000').bits, 28);
  console.log(`  real manuf: ${db.count} entries (${db[24].size} /24, ${db[28].size} /28, ${db[36].size} /36)`);
}

// ---- IPv4
for (const s of ['192.168.1.10', '3232235786', '0xC0A8010A', '0xc0.0xa8.0x01.0x0a', '0300.0250.01.012', '11000000.10101000.00000001.00001010', '11000000101010000000000100001010'])
  assert.equal(parseIPv4Any(s), 3232235786, s);
assert.equal(parseIPv4Any('256.1.1.1'), null);
assert.equal(parseIPv4Any('4294967296'), null);
assert.equal(parseIPv4Any('1.2.3'), null);
const n = ipv4Notations(3232235786);
assert.equal(n.hex, '0xC0A8010A'); assert.equal(n.binary, '11000000.10101000.00000001.00001010');
assert.equal(n.octal, '0300.0250.01.012'); assert.equal(n.mappedHex, '::ffff:c0a8:010a');
assert.equal(n.reverse, '10.1.168.192.in-addr.arpa'); assert.equal(n.cls, 'C'); assert.match(n.type, /Private/);
assert.equal(ipv4Notations(4294967295).dotted, '255.255.255.255');
assert.equal(ipv4Notations(134744072).type, 'Public');
const ip = s => parseIPv4Any(s);
assert.deepEqual(rangeToCidrs(ip('10.0.0.0'), ip('10.0.0.255')), ['10.0.0.0/24']);
assert.deepEqual(rangeToCidrs(ip('10.0.0.5'), ip('10.0.0.20')), ['10.0.0.5/32', '10.0.0.6/31', '10.0.0.8/29', '10.0.0.16/30', '10.0.0.20/32']);
assert.deepEqual(rangeToCidrs(0, 4294967295), ['0.0.0.0/0']);
assert.deepEqual(rangeToCidrs(ip('192.168.1.255'), ip('192.168.2.0')), ['192.168.1.255/32', '192.168.2.0/32']);
assert.deepEqual(rangeToCidrs(ip('255.255.255.254'), ip('255.255.255.255')), ['255.255.255.254/31']);
// cover check on a random range
for (let k = 0; k < 200; k++) {
  const a = Math.floor(Math.random() * 2 ** 32), b = Math.min(2 ** 32 - 1, a + Math.floor(Math.random() * 100000));
  let total = 0, prev = a;
  for (const c of rangeToCidrs(a, b)) { const r = cidrToRange(c); assert.equal(r.start, prev); prev = r.end + 1; total += r.count; }
  assert.equal(total, b - a + 1); assert.equal(prev, b + 1);
}
assert.deepEqual(cidrToRange('10.1.2.3/22'), { start: ip('10.1.0.0'), end: ip('10.1.3.255'), count: 1024, prefix: 22 });
assert.equal(cidrToRange('10.0.0.0/33'), null);
assert.deepEqual(parseRange('10.0.0.5 - 10.0.1.200'), { start: ip('10.0.0.5'), end: ip('10.0.1.200') });
assert.deepEqual(parseRange('10.0.0.5-20'), { start: ip('10.0.0.5'), end: ip('10.0.0.20') });
assert.deepEqual(parseRange('10.0.0.9 to 10.0.0.1'), { start: ip('10.0.0.1'), end: ip('10.0.0.9') });
assert.deepEqual(parseRange('10.1.0.0/23'), { start: ip('10.1.0.0'), end: ip('10.1.1.255') });
assert.equal(toDotted(ip('10.1.1.255')), '10.1.1.255');

// ---- Safe Links / URL Defense
// Proofpoint's own published v3 example.
const v3 = 'https://urldefense.com/v3/__https://google.com:443/search?q=a*test&gs=ps__;Kw!-612Flbf0JvQ3kNJkRi5Jg!Ue6tQudNKaShHg93trcdjqDP8se2ySE65jyCIe2K1D_uNjZ1Lnf6YLQERujngZv9UWf66ujQIQ$';
assert.equal(decodeProofpointV3(v3), 'https://google.com:443/search?q=a+test&gs=ps');
// Crafted: `**C` = run of 4 (index 2 + 2), `*` = one char; bytes "@@@@!" = QEBAQCE
assert.equal(decodeProofpointV3('https://urldefense.com/v3/__https://x.example/a**Cb*c__;QEBAQCE!!AB!cd$'), 'https://x.example/a@@@@b!c');
// Multi-byte characters count as one each.
assert.equal(decodeProofpointV3(`https://urldefense.com/v3/__https://x.example/*__;${Buffer.from('é').toString('base64url')}!!a!b$`), 'https://x.example/é');
// No replacements at all.
assert.equal(decodeProofpointV3('https://urldefense.com/v3/__https://plain.example/path__;!!AB!cd$'), 'https://plain.example/path');

const v2 = 'https://urldefense.proofpoint.com/v2/url?u=https-3A__media.mnn.com_assets_images_2016_06_jupiter-2Dnasa.jpg.638x0-5Fq80-5Fcrop-2Dsmart.jpg&d=DwMBaQ&c=euGZstcaTDllvimEN8b7jXrwqOf-v5A_CdpgnVfiiMM&r=xyz&m=abc&s=def&e=';
assert.equal(unwrap(v2).url, 'https://media.mnn.com/assets/images/2016/06/jupiter-nasa.jpg.638x0_q80_crop-smart.jpg');
const v1 = 'https://urldefense.proofpoint.com/v1/url?u=http://www.bouncycastle.org/&k=oIvRg1%2BdGAgOoM1BIlLLqw%3D%3D%0A&r=IKM5u8%2B%2F%2Fi8EBhWOS%2BqGbTqCC%2BrMqWI%2FVfEAEsQO%2F0Y%3D%0A&m=Ww6iaHO73mDQpPQwOwfLfN8WMapqHyvtu8jM8SjqmVQ%3D%0A&s=d3583cfa53dade97025bc6274c6c8951dc29fe0f38830cf8e5a447723b9f1c9a';
assert.equal(unwrap(v1).url, 'http://www.bouncycastle.org/');

const target = 'https://evil.example/login?user=a&next=/x';
const sl = `https://nam12.safelinks.protection.outlook.com/?url=${encodeURIComponent(target)}&data=05%7C02%7C&sdata=abc&reserved=0`;
assert.deepEqual(unwrap(sl), { url: target, layers: ['Microsoft Safe Links'] });
assert.equal(unwrap(`https://gcc02.safelinks.protection.office365.us/?url=${encodeURIComponent(target)}`).url, target);
// Nested: Safe Links around Proofpoint v2.
const nested = `https://eur01.safelinks.protection.outlook.com/?url=${encodeURIComponent(v2)}&data=x`;
const nr = unwrap(nested);
assert.deepEqual(nr.layers, ['Microsoft Safe Links', 'Proofpoint v2']);
assert.equal(nr.url, 'https://media.mnn.com/assets/images/2016/06/jupiter-nasa.jpg.638x0_q80_crop-smart.jpg');
assert.equal(unwrap(`https://linkprotect.cudasvc.com/url?a=${encodeURIComponent(target)}&c=E,1,abc&typo=1`).url, target);
assert.equal(unwrap(`https://us-west-2.protection.sophos.com/?d=example.com&u=${Buffer.from(target).toString('base64')}&i=abc&t=x&h=y`).url, target);
assert.equal(unwrap(`https://www.google.com/url?q=${encodeURIComponent(target)}&sa=D`).url, target);
assert.equal(unwrap(`https://l.facebook.com/l.php?u=${encodeURIComponent(target)}&h=AT0`).url, target);
assert.equal(unwrap(`https://www.linkedin.com/redir/redirect?url=${encodeURIComponent(target)}&urlhash=x`).url, target);
assert.equal(unwrap(`https://slack-redir.net/link?url=${encodeURIComponent(target)}`).url, target);
const mc = unwrap('https://protect-us.mimecast.com/s/AbCdEfGhIjKlMnOp?domain=example.com');
assert.equal(mc.kind, 'Mimecast'); assert.match(mc.error, /opaque/);
assert.deepEqual(unwrap('https://example.com/page').layers, []);
assert.equal(decodeOnce('not a url'), null);

const body = `Hi,&nbsp;click <a href="${sl.replace(/&/g, '&amp;')}">here</a>.
Or (${v3}). Also https://plain.example/doc.pdf, thanks.`;
const found = extractUrls(body);
assert.deepEqual(found, [sl, v3, 'https://plain.example/doc.pdf']);
assert.equal(defangUrl('https://evil.example.co.uk/a.b?c=d.e'), 'hxxps://evil[.]example[.]co[.]uk/a.b?c=d.e');
console.log('netx: all tests passed');
