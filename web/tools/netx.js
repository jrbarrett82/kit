// Browser-only network/security helpers: MAC vendor lookup, IPv4 notation converter and range
// expander, user-agent parser (+ this device's info), and a Safe Links / URL Defense decoder.
// Nothing here makes a network request except fetching Kit's own /vendor files.
import {
  h, card, field, row, stack, input, textarea, button, badge, kv, table, note, copyLine, clear,
  loadScript, debounce, output, copyText, checkbox, toast,
} from '/ui.js';
import { parseMac, macFormats, macFlags, extractMacs, parseManuf, lookupVendor } from '/tools/lib/mac.js';
import { parseIPv4Any, ipv4Notations, rangeToCidrs, parseRange, toDotted } from '/tools/lib/ipv4x.js';
import { unwrap, extractUrls, defangUrl } from '/tools/lib/safelinks.js';

// ------------------------------------------------------------------ MAC lookup
let manufP = null;
function manufDb() {
  manufP ??= fetch('/vendor/manuf.txt', { credentials: 'same-origin' })
    .then(r => (r.ok ? r.text() : ''))
    .then(t => parseManuf(t))
    .catch(() => parseManuf(''));
  return manufP;
}

export function macLookup(el, ctx) {
  const src = textarea({ rows: 4, placeholder: 'One or more MACs, or paste arp -a / DHCP lease / switch table output' });
  const res = h('div', { class: 'stack' });
  const run = async () => {
    const text = src.value.trim();
    if (!text) { clear(res); return; }
    const one = parseMac(text);
    const macs = one ? [{ raw: text, hex: one }] : extractMacs(text);
    if (!macs.length) { clear(res, note('No MAC addresses found.', 'warn')); return; }
    const db = await manufDb();
    const nodb = !db.count ? note('The vendor database (Wireshark manuf) is missing from this build, so vendors are not shown. Formats and flags still work.', 'warn') : null;
    const vendorCell = (hex, f) => {
      if (f.randomised) return h('span', null, badge('random / private', 'info'), ' locally administered, no vendor');
      if (f.multicast) return 'Multicast group address';
      const v = db.count ? lookupVendor(db, hex) : null;
      return v ? `${v.name}${v.bits !== 24 ? ` (${v.block} /${v.bits})` : ''}` : db.count ? 'Unknown (not in the IEEE registry)' : '';
    };
    if (macs.length === 1) {
      const { hex } = macs[0], f = macFlags(hex), fm = macFormats(hex);
      clear(res, nodb, card(fm.colon, stack(
        kv([
          ['Vendor', vendorCell(hex, f)],
          ['Type', `${f.cast} · ${f.admin}`],
          f.randomised ? ['Note', 'Locally administered unicast: usually a phone or laptop using a private (randomised) Wi-Fi address, or a VM/container interface.'] : null,
        ]),
        h('div', { class: 'stack' }, copyLine('Colon', fm.colon), copyLine('Hyphen', fm.dash), copyLine('Cisco', fm.cisco),
          copyLine('Bare', fm.bare), copyLine('Lower', fm.lower), copyLine('IPv6 EUI-64 suffix', fm.eui64)))));
      return;
    }
    clear(res, nodb, table(['MAC', 'Vendor', 'Type'], macs.map(({ hex }) => {
      const f = macFlags(hex);
      return [h('code', null, macFormats(hex).colon), vendorCell(hex, f), `${f.cast}${f.local ? ', local' : ''}`];
    })), h('div', { class: 'btn-row' }, button('Copy as CSV', () => copyText(['mac,vendor,type', ...macs.map(({ hex }) => {
      const f = macFlags(hex), v = db.count && !f.local && !f.multicast ? lookupVendor(db, hex) : null;
      return [macFormats(hex).colon, `"${(v?.name || '').replace(/"/g, '""')}"`, f.randomised ? 'random' : f.cast.toLowerCase()].join(',');
    })].join('\n')), 'small')));
  };
  src.addEventListener('input', debounce(run, 200));
  el.append(stack(card('MAC addresses', stack(src, h('div', { class: 'hint' }, 'Any format: aa:bb:cc:dd:ee:ff, AA-BB-…, aabb.ccdd.eeff or bare hex. Vendors come from the IEEE registry (Wireshark\'s manuf list), bundled with Kit.'))), res));
  if (ctx?.q) { src.value = ctx.q; run(); }
}

// ------------------------------------------------------------------ IPv4 converter + range
export function ipv4Convert(el, ctx) {
  const ip = input({ placeholder: '192.168.1.10, 3232235786, 0xC0A8010A or binary' });
  const ipRes = h('div', { class: 'stack' });
  const conv = () => {
    const v = ip.value.trim();
    if (!v) { clear(ipRes); return; }
    const n = parseIPv4Any(v);
    if (n == null) { clear(ipRes, note('Not an IPv4 address in any notation Kit knows.', 'bad')); return; }
    const x = ipv4Notations(n);
    clear(ipRes, kv([['Type', `${x.type} · class ${x.cls}`]]),
      h('div', { class: 'stack' }, copyLine('Dotted', x.dotted), copyLine('Decimal', x.decimal), copyLine('Hex', x.hex),
        copyLine('Binary', x.binary), copyLine('Octal', x.octal), copyLine('Dotted hex', x.dottedHex),
        copyLine('IPv4-mapped IPv6', x.mapped), copyLine('Mapped (hex)', x.mappedHex), copyLine('6to4 prefix', x.sixToFour),
        copyLine('Reverse DNS', x.reverse)));
  };
  ip.addEventListener('input', debounce(conv, 150));

  const rng = input({ placeholder: '10.0.0.5 - 10.0.1.200, 10.0.0.5-20, or 10.1.0.0/22' });
  const rngRes = h('div', { class: 'stack' });
  const expand = () => {
    const v = rng.value.trim();
    if (!v) { clear(rngRes); return; }
    const r = parseRange(v);
    if (!r) { clear(rngRes, note('Enter a start and end address (a - b) or a CIDR block.', 'bad')); return; }
    const cidrs = rangeToCidrs(r.start, r.end);
    const out = output({ label: `${cidrs.length} CIDR block${cidrs.length > 1 ? 's' : ''}` });
    out.set(cidrs.join('\n'));
    clear(rngRes, kv([['First', toDotted(r.start)], ['Last', toDotted(r.end)], ['Addresses', (r.end - r.start + 1).toLocaleString()]]), out);
  };
  rng.addEventListener('input', debounce(expand, 150));

  el.append(stack(
    card('Convert an address', stack(ip, ipRes)),
    card('Range ↔ CIDR', stack(rng, h('div', { class: 'hint' }, 'A start–end range becomes the smallest list of CIDR blocks covering it; a CIDR shows its first and last address. For subnet details use the Subnet calculator.'), rngRes))));
  if (ctx?.q) {
    if (/[-–]|\/|\bto\b/.test(ctx.q)) { rng.value = ctx.q; expand(); } else { ip.value = ctx.q; conv(); }
  }
}

// ------------------------------------------------------------------ User agent
const uaLib = () => loadScript('/vendor/ua-parser.min.js', 'UAParser');

function uaCard(title, p) {
  const j = (...xs) => xs.filter(Boolean).join(' ');
  return card(title, kv([
    ['Browser', j(p.browser.name, p.browser.version)],
    ['Engine', j(p.engine.name, p.engine.version)],
    ['OS', j(p.os.name, p.os.version)],
    ['Device', j(p.device.vendor, p.device.model, p.device.type ? `(${p.device.type})` : '') || 'Desktop / unknown'],
    ['CPU', p.cpu.architecture],
    ['User agent', h('code', { style: { wordBreak: 'break-all' } }, p.ua)],
  ]));
}

export function userAgent(el, ctx) {
  const src = textarea({ rows: 3, placeholder: 'Paste a User-Agent string to parse it' });
  const pasted = h('div');
  const mine = h('div', { class: 'stack' });
  const parse = async () => {
    const v = src.value.trim();
    if (!v) { clear(pasted); return; }
    const UAParser = await uaLib();
    clear(pasted, uaCard('Parsed', new UAParser(v).getResult()));
  };
  src.addEventListener('input', debounce(parse, 200));

  (async () => {
    let UAParser;
    try { UAParser = await uaLib(); } catch (e) { clear(mine, note(e.message, 'bad')); return; }
    const p = new UAParser(navigator.userAgent).getResult();
    let hi = null;
    try {
      hi = navigator.userAgentData && await navigator.userAgentData.getHighEntropyValues(['platformVersion', 'model', 'architecture', 'bitness', 'fullVersionList']);
    } catch { hi = null; }
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const conn = navigator.connection;
    clear(mine,
      uaCard('This device: from its User-Agent', p),
      hi ? card('This device: client hints (more reliable than the UA string)', kv([
        ['Brands', (hi.fullVersionList || []).filter(b => !/Not.?A.?Brand/i.test(b.brand)).map(b => `${b.brand} ${b.version}`).join(', ')],
        ['Platform', [hi.platform, hi.platformVersion].filter(Boolean).join(' ')],
        ['Architecture', [hi.architecture, hi.bitness ? `${hi.bitness}-bit` : ''].filter(Boolean).join(' ')],
        ['Model', hi.model], ['Mobile', hi.mobile ? 'yes' : 'no'],
      ])) : null,
      card('This device: screen and system', kv([
        ['Screen', `${screen.width}×${screen.height} (available ${screen.availWidth}×${screen.availHeight}), ${screen.colorDepth}-bit colour`],
        ['Window', `${innerWidth}×${innerHeight} CSS px`],
        ['Pixel ratio', String(devicePixelRatio)],
        ['Languages', (navigator.languages || [navigator.language]).join(', ')],
        ['Time zone', `${tz} (UTC${(-new Date().getTimezoneOffset() / 60 >= 0 ? '+' : '')}${-new Date().getTimezoneOffset() / 60})`],
        ['CPU threads', navigator.hardwareConcurrency ? String(navigator.hardwareConcurrency) : ''],
        ['Memory', navigator.deviceMemory ? `≥ ${navigator.deviceMemory} GB (browser-rounded)` : ''],
        ['Touch', navigator.maxTouchPoints ? `yes (${navigator.maxTouchPoints} points)` : 'no'],
        ['Connection', conn ? [conn.effectiveType, conn.downlink ? `~${conn.downlink} Mb/s` : ''].filter(Boolean).join(', ') : ''],
        ['Cookies', navigator.cookieEnabled ? 'enabled' : 'disabled'],
        ['Do Not Track', navigator.doNotTrack === '1' ? 'on' : 'off'],
      ])));
  })();

  el.append(stack(card('Parse a User-Agent', stack(src, pasted)), mine));
  if (ctx?.q) { src.value = ctx.q; parse(); }
}

// ------------------------------------------------------------------ Safe Links decoder
export function safeLinks(el, ctx) {
  const src = textarea({ rows: 6, placeholder: 'Paste a wrapped link, or a whole email body / HTML source' });
  const defang = checkbox('Defang decoded URLs (hxxps://example[.]com)', true);
  const res = h('div', { class: 'stack' });
  const run = () => {
    const text = src.value.trim();
    if (!text) { clear(res); return; }
    const urls = extractUrls(text);
    if (!urls.length) { clear(res, note('No links found.', 'warn')); return; }
    const rows = urls.map(u => ({ u, r: unwrap(u) }));
    const wrapped = rows.filter(x => x.r.layers.length);
    const show = u => (defang.input.checked ? defangUrl(u) : u);
    if (!wrapped.length) { clear(res, note(`${urls.length} link${urls.length > 1 ? 's' : ''} found, none wrapped by a known gateway.`, 'info')); return; }
    const all = wrapped.filter(x => !x.r.error).map(x => show(x.r.url));
    clear(res,
      ...wrapped.map(({ u, r }) => card(r.layers.join(' → '), stack(
        r.error ? note(r.error, 'warn') : copyLine('Real URL', show(r.url)),
        h('div', { class: 'hint', style: { wordBreak: 'break-all' } }, `Wrapped: ${u.length > 300 ? `${u.slice(0, 300)}…` : u}`)))),
      all.length > 1 ? h('div', { class: 'btn-row' }, button(`Copy all ${all.length}`, () => copyText(all.join('\n')).then(() => toast('Copied', 'ok')), 'small')) : null);
  };
  src.addEventListener('input', debounce(run, 200));
  defang.addEventListener('change', run);
  el.append(stack(
    card('Wrapped links', stack(src, defang, h('div', { class: 'hint' },
      'Decodes Microsoft Safe Links (incl. GCC/DoD), Proofpoint URL Defense v1/v2/v3, Barracuda, Sophos, and Google/Facebook/LinkedIn/Slack redirects, including nested wrappers. Nothing is fetched: Mimecast and Cisco links are opaque and can only be flagged.'))),
    res));
  if (ctx?.q) { src.value = ctx.q; run(); }
}
