// Security tools: IP lookup, domain intel, file-hash lookup, URL reputation,
// email header analyzer, IOC extractor. The first four call Kit's API (keys stay
// server-side); the last two run entirely in the browser.
import {
  h, card, field, row, input, textarea, button, segmented, badge, kv, table, note, busy, spinner,
  api, fileDrop, fmtDate, relTime, fmtBytes, copyText, copyLine, clear, checkbox, readText,
} from '/ui.js';
import { parseIPv6, parseIPv4 } from './lib/cidr.js';

// ------------------------------------------------------------------ module CSS
if (!document.getElementById('kit-security-css')) {
  document.head.append(h('style', { id: 'kit-security-css' }, `
.sec-form { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 16px; }
.sec-form .input { flex: 1 1 260px; height: 38px; }
.sec-form .btn { height: 38px; }
.sec-summary { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: center; margin-bottom: 14px; }
.sec-summary .sum-main { font-size: 18px; font-weight: 700; font-family: var(--mono); overflow-wrap: anywhere; }
.sec-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 14px; align-items: start; }
.sec-cards > .card { margin: 0; }
.sec-cards > .card.wide { grid-column: 1 / -1; }
.src-missing { display: flex; gap: 10px; align-items: center; padding: 10px 14px; }
.src-missing .card-title { margin: 0; }
.src-head { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
.src-head h3 { font-size: 13.5px; }
.src-head .right a { font-size: 12.5px; }
.verdict { display: flex; align-items: center; gap: 14px; margin-bottom: 10px; }
.verdict .big-verdict.bad { color: var(--bad); } .verdict .big-verdict.warn { color: var(--warn); } .verdict .big-verdict.ok { color: var(--ok); }
.verdict-bar { display: flex; height: 8px; border-radius: 99px; overflow: hidden; background: var(--panel-2); flex: 1; min-width: 120px; }
.verdict-bar span { display: block; height: 100%; }
.badges { display: flex; flex-wrap: wrap; gap: 4px; }
.hop-list { display: flex; flex-direction: column; gap: 0; }
.hop { display: grid; grid-template-columns: 34px 1fr auto; gap: 10px; padding: 10px 0; border-top: 1px solid var(--border); align-items: start; }
.hop:first-child { border-top: 0; }
.hop-n { width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; background: var(--accent-soft); color: var(--accent); font-weight: 700; font-size: 12px; }
.hop-main { min-width: 0; overflow-wrap: anywhere; font-size: 13px; }
.hop-main .mono { font-size: 12px; }
.hop-delay { text-align: right; white-space: nowrap; font-size: 12.5px; }
.ioc-item { display: flex; gap: 8px; align-items: center; padding: 4px 0; border-top: 1px solid var(--border); font-family: var(--mono); font-size: 12.5px; }
.ioc-item:first-child { border-top: 0; }
.ioc-item .v { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.ioc-item a { font-family: var(--sans); font-size: 12px; white-space: nowrap; }
.ioc-list { max-height: 360px; overflow: auto; }
`));
}

// ------------------------------------------------------------------ shared helpers
const SOURCE_NAMES = {
  ipinfo: 'IPinfo', rdns: 'Reverse DNS', rdap: 'RDAP registration', shodan: 'Shodan', abuseipdb: 'AbuseIPDB',
  virustotal: 'VirusTotal', dns: 'DNS',
};
const KEY_VARS = { virustotal: 'VT_API_KEY', abuseipdb: 'ABUSEIPDB_KEY', shodan: 'SHODAN_KEY', ipinfo: 'IPINFO_TOKEN' };
const ext = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text, ' ↗');
const link = (href, text) => h('a', { href }, text);
const mono = text => h('code', null, text);
const badges = (list, kind = '') => list?.length ? h('div', { class: 'badges' }, list.map(x => badge(String(x), kind))) : null;

/** A card for one source envelope. render(data, src) returns the body. */
function sourceCard(src, render, opts = {}) {
  const name = SOURCE_NAMES[src.source] || src.source;
  if (src.missing_key) {
    return h('section', { class: 'card src-missing' },
      h('h3', { class: 'card-title' }, name), badge('not configured'),
      h('span', { class: 'hint' }, `Set ${KEY_VARS[src.source] || 'its key'} in kit/.env to enable`),
      src.link ? h('span', { class: 'right' }, ext(src.link, 'Open')) : null);
  }
  const head = h('div', { class: 'src-head' }, h('h3', null, name),
    src.ok ? (src.data ? badge('ok', 'ok') : badge('no data')) : badge('error', 'bad'),
    src.note && src.data ? h('span', { class: 'hint' }, src.note) : null,
    src.link ? h('span', { class: 'right' }, ext(src.link, 'Open in VirusTotal')) : null);
  let body;
  if (!src.ok) body = note(src.error + (src.retry_after ? '' : ''), 'bad');
  else if (src.data == null) body = h('div', { class: 'muted' }, src.note || 'No data');
  else {
    try { body = render(src.data, src); } catch (e) { body = note(`Could not display this result: ${e.message}`, 'bad'); }
  }
  return h('section', { class: `card ${opts.wide ? 'wide' : ''}`.trim() }, head, body);
}

/** VirusTotal verdict block: big n/total, stacked bar, flagged engine table. */
function vtVerdict(d) {
  const s = d.stats || {};
  const mal = s.malicious || 0, sus = s.suspicious || 0, harm = s.harmless || 0, und = s.undetected || 0;
  const total = Object.values(s).reduce((a, b) => a + (b || 0), 0);
  const kind = mal ? 'bad' : sus ? 'warn' : 'ok';
  const pct = n => `${total ? (100 * n) / total : 0}%`;
  const label = mal ? `${mal} engine${mal === 1 ? '' : 's'} flag it malicious` : sus ? `${sus} flag it suspicious` :
    total ? 'No engine flags it' : 'Not analysed yet';
  return h('div', null,
    h('div', { class: 'verdict' },
      h('div', { class: `big-verdict ${kind}` }, `${mal + sus}`, h('span', { class: 'faint', style: { fontSize: '16px' } }, ` / ${total}`)),
      h('div', { style: { flex: 1, minWidth: 0 } },
        h('div', { style: { fontWeight: 600, marginBottom: '5px' } }, label),
        h('div', { class: 'verdict-bar', title: `malicious ${mal}, suspicious ${sus}, harmless ${harm}, undetected ${und}` },
          h('span', { style: { width: pct(mal), background: 'var(--bad)' } }),
          h('span', { style: { width: pct(sus), background: 'var(--warn)' } }),
          h('span', { style: { width: pct(harm), background: 'var(--ok)' } }),
          h('span', { style: { width: pct(und), background: 'var(--border-strong)' } })))),
    kv([
      ['Reputation', d.reputation != null ? String(d.reputation) : null],
      ['Community votes', d.votes ? `${d.votes.harmless || 0} harmless · ${d.votes.malicious || 0} malicious` : null],
      ['Last analysis', d.last_analysis_date ? `${fmtDate(d.last_analysis_date)} (${relTime(d.last_analysis_date)})` : null],
      ['Tags', badges(d.tags)],
    ]),
    d.flagged?.length ? h('div', { style: { marginTop: '10px' } },
      table(['Engine', 'Category', 'Result'], d.flagged.map(f => [f.engine,
        badge(f.category, f.category === 'malicious' ? 'bad' : 'warn'), f.result || '']))) : null);
}

/** Lookup form: input + button. Returns {el, input, run(value)} */
function lookupForm({ placeholder, label = 'Look up', onRun, allowEmpty = false, extra = [] }) {
  const inp = input({ placeholder, class: 'input mono' });
  const btn = button(label, () => go(), 'primary');
  const go = () => {
    const v = inp.value.trim();
    if (!v && !allowEmpty) { inp.focus(); return; }
    return busy(btn, () => onRun(v));
  };
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  return { el: h('div', { class: 'sec-form' }, inp, btn, ...extra), input: inp, go };
}

/** Undo common defanging: hxxp, [.], (.), [dot], [:], [@], [at]. */
export function refang(s) {
  return String(s)
    .replace(/h(xx|\*\*|XX)p(s?)/g, 'http$2')
    .replace(/\[\s*(\.|dot)\s*\]|\(\s*(\.|dot)\s*\)|\{\s*(\.|dot)\s*\}/gi, '.')
    .replace(/\[\s*:\s*\]/g, ':').replace(/\[:\/\/\]/g, '://')
    .replace(/\[\s*(@|at)\s*\]|\(\s*(@|at)\s*\)/gi, '@')
    .replace(/\s+dot\s+/gi, '.');
}

export function defang(s, type) {
  if (type === 'url') {
    return s.replace(/^http/i, m => (m[0] === 'H' ? 'HXXP' : 'hxxp')).replace(/^([a-z]+:\/\/)([^/]+)/i,
      (_, a, host) => a.replace('://', '[://]') + host.replace(/\./g, '[.]'));
  }
  if (type === 'email') return s.replace('@', '[@]').replace(/\.(?=[^.]*$)/, '[.]');
  if (type === 'ipv4' || type === 'domain') return s.replace(/\./g, '[.]');
  if (type === 'ipv6') return s.replace(/:/g, '[:]');
  return s;
}

function results() { return h('div', { class: 'sec-results' }); }

// ------------------------------------------------------------------ IP lookup
export function ip(el, ctx) {
  const out = results();
  const form = lookupForm({
    placeholder: 'IPv4 or IPv6 address (leave blank for your own IP)',
    allowEmpty: true,
    onRun: async v => {
      v = refang(v).replace(/^\[|\]$/g, '');
      clear(out, spinner('Querying IPinfo, RDAP, Shodan, AbuseIPDB and VirusTotal…'));
      ctx.setQuery(v);
      try {
        const r = await api(v ? `/api/ip/${encodeURIComponent(v)}` : '/api/ip');
        if (!v) form.input.placeholder = `Your IP: ${r.query}`;
        renderIp(out, r);
      } catch (e) { clear(out, note(e.message, 'bad')); }
    },
    extra: [button('My IP', () => { form.input.value = ''; form.go(); })],
  });
  el.append(form.el, out);
  form.input.value = ctx.q;
  if (ctx.q) form.go(); else form.input.focus();
}

function renderIp(out, r) {
  const by = Object.fromEntries(r.sources.map(s => [s.source, s]));
  const info = by.ipinfo?.ok ? by.ipinfo.data || {} : {};
  const ptr = by.rdns?.ok && by.rdns.data ? by.rdns.data.ptr : null;
  const vt = by.virustotal?.ok && by.virustotal.data;
  const abuse = by.abuseipdb?.ok && by.abuseipdb.data;
  const summary = h('div', { class: 'sec-summary' },
    h('span', { class: 'sum-main' }, r.query),
    !r.public ? badge(`${r.kind} address`, 'info') : null,
    ptr ? h('span', { class: 'muted mono' }, ptr) : null,
    info.org ? h('span', { class: 'muted' }, info.org) : null,
    info.country ? badge([info.city, info.country].filter(Boolean).join(', ')) : null,
    vt ? badge(vt.stats?.malicious ? `VT: ${vt.stats.malicious} malicious` : 'VT: clean', vt.stats?.malicious ? 'bad' : 'ok') : null,
    abuse ? badge(`Abuse score ${abuse.abuseConfidenceScore}%`, abuse.abuseConfidenceScore >= 50 ? 'bad' : abuse.abuseConfidenceScore >= 10 ? 'warn' : 'ok') : null,
    r.cached ? h('span', { class: 'hint' }, 'cached result (15 min)') : null,
    h('span', { class: 'right btn-row' }, link(`#/dns?q=${encodeURIComponent(r.query)}`, 'PTR in DNS'), ' ',
      ext(`https://www.shodan.io/host/${r.query}`, 'Shodan'), ' ', ext(`https://www.abuseipdb.com/check/${r.query}`, 'AbuseIPDB')));
  const nodes = [summary];
  if (!r.public) nodes.push(note(`${r.query} is a ${r.kind} address, so public threat-intel sources have nothing on it. Only reverse DNS was checked.`, 'info'));
  const order = ['virustotal', 'abuseipdb', 'ipinfo', 'shodan', 'rdap', 'rdns'];
  const cards = order.map(k => by[k]).filter(Boolean).map(s => sourceCard(s, RENDER_IP[s.source] || (d => kv(Object.entries(d)))));
  nodes.push(h('div', { class: 'sec-cards' }, cards));
  clear(out, nodes);
}

const RENDER_IP = {
  ipinfo: d => kv([
    ['Hostname', d.hostname], ['Organisation', d.org],
    ['Location', [d.city, d.region, d.country].filter(Boolean).join(', ')],
    ['Coordinates', d.loc ? ext(`https://www.openstreetmap.org/?mlat=${d.loc.split(',')[0]}&mlon=${d.loc.split(',')[1]}#map=10/${d.loc.replace(',', '/')}`, d.loc) : null],
    ['Postal', d.postal], ['Time zone', d.timezone],
    ['Anycast', d.anycast ? 'yes' : null], ['Bogon', d.bogon ? 'yes' : null],
  ]),
  rdns: d => kv([['PTR', mono(d.ptr)], ['Aliases', d.aliases]]),
  rdap: d => h('div', null, kv([['Network', d.name], ['Handle', d.handle], ['Range', mono(d.range)], ['Type', d.type],
    ['Country', d.country], ['WHOIS server', d.port43]]),
  d.entities?.length ? h('div', { style: { marginTop: '10px' } }, table(['Role', 'Name', 'Email'],
    d.entities.map(e => [e.roles.join(', '), e.name || e.handle || '', e.email ? h('a', { href: `mailto:${e.email}` }, e.email) : '']))) : null),
  shodan: d => kv([
    ['Open ports', d.ports?.length ? h('div', { class: 'badges' }, d.ports.map(p => badge(String(p), 'info'))) : 'none seen'],
    ['Hostnames', d.hostnames], ['Domains', d.domains], ['Organisation', d.org], ['ISP', d.isp], ['OS', d.os],
    ['Tags', badges(d.tags)],
    ['Vulnerabilities', d.vulns?.length ? h('div', { class: 'badges' }, d.vulns.slice(0, 60).map(v =>
      h('a', { href: `https://nvd.nist.gov/vuln/detail/${v}`, target: '_blank', rel: 'noopener noreferrer' }, badge(v, 'bad')))) : null],
    ['CPEs', d.cpes?.length ? d.cpes.slice(0, 20).join(', ') : null],
    ['Last update', d.last_update ? fmtDate(d.last_update) : null],
  ]),
  abuseipdb: d => {
    const s = d.abuseConfidenceScore ?? 0;
    const kind = s >= 50 ? 'bad' : s >= 10 ? 'warn' : 'ok';
    return h('div', null,
      h('div', { class: 'verdict' }, h('div', { class: `big-verdict ${kind}` }, `${s}%`),
        h('div', { style: { flex: 1 } }, h('div', { style: { fontWeight: 600, marginBottom: '5px' } }, 'Abuse confidence'),
          h('div', { class: 'meter' }, h('span', { style: { width: `${s}%`, background: `var(--${kind})` } })))),
      kv([['Reports (90 days)', `${d.totalReports ?? 0} from ${d.numDistinctUsers ?? 0} user(s)`],
        ['Last reported', d.lastReportedAt ? `${fmtDate(d.lastReportedAt)} (${relTime(d.lastReportedAt)})` : 'never'],
        ['Usage type', d.usageType], ['ISP', d.isp], ['Domain', d.domain], ['Country', d.countryCode],
        ['Tor exit node', d.isTor ? badge('yes', 'warn') : 'no'], ['Whitelisted', d.isWhitelisted ? 'yes' : null]]));
  },
  virustotal: d => h('div', null, vtVerdict(d),
    kv([['AS owner', d.as_owner], ['ASN', d.asn], ['Network', d.network], ['Country', d.country]])),
};

// ------------------------------------------------------------------ domain intel
export function domain(el, ctx) {
  const out = results();
  const form = lookupForm({
    placeholder: 'example.com (a URL or email address works too)',
    onRun: async v => {
      v = refang(v).trim();
      const m = v.match(/^[a-z]+:\/\/([^/:?#]+)/i) || v.match(/@([^\s>]+)$/);
      if (m) v = m[1];
      v = v.replace(/\/.*$/, '').replace(/\.$/, '').toLowerCase();
      form.input.value = v;
      ctx.setQuery(v);
      clear(out, spinner('Querying RDAP, DNS and VirusTotal…'));
      try { renderDomain(out, await api(`/api/domain/${encodeURIComponent(v)}`)); }
      catch (e) { clear(out, note(e.message, 'bad')); }
    },
  });
  el.append(form.el, out);
  form.input.value = ctx.q;
  if (ctx.q) form.go(); else form.input.focus();
}

function renderDomain(out, r) {
  const by = Object.fromEntries(r.sources.map(s => [s.source, s]));
  const rd = by.rdap?.ok && by.rdap.data;
  const vt = by.virustotal?.ok && by.virustotal.data;
  const ageDays = rd?.registered ? Math.floor((Date.now() - new Date(rd.registered)) / 86400000) : null;
  const q = encodeURIComponent(r.query);
  const summary = h('div', { class: 'sec-summary' },
    h('span', { class: 'sum-main' }, r.query),
    ageDays != null ? badge(ageDays < 30 ? `registered ${ageDays} days ago` : `${Math.floor(ageDays / 365)}y ${Math.floor((ageDays % 365) / 30)}m old`,
      ageDays < 30 ? 'bad' : ageDays < 180 ? 'warn' : 'ok') : null,
    rd?.registrar ? h('span', { class: 'muted' }, rd.registrar) : null,
    vt ? badge(vt.stats?.malicious ? `VT: ${vt.stats.malicious} malicious` : 'VT: clean', vt.stats?.malicious ? 'bad' : 'ok') : null,
    r.cached ? h('span', { class: 'hint' }, 'cached result (15 min)') : null,
    h('span', { class: 'right btn-row' }, link(`#/dns?q=${q}`, 'DNS'), ' · ', link(`#/mail?q=${q}`, 'Mail auth'), ' · ',
      link(`#/tls?q=${q}`, 'TLS'), ' · ', link(`#/http?q=${q}`, 'HTTP')));
  const cards = [
    by.virustotal && sourceCard(by.virustotal, d => h('div', null, vtVerdict(d), kv([
      ['Categories', badges([...new Set(Object.values(d.categories || {}))])],
      ['Registrar', d.registrar], ['Created', d.creation_date ? fmtDate(d.creation_date) : null],
      ['Popularity', Object.entries(d.popularity || {}).map(([k, v]) => `${k} #${v.rank}`).join(', ')],
    ]))),
    by.rdap && sourceCard(by.rdap, d => kv([
      ['Registrar', d.registrar],
      ['Registered', d.registered ? `${fmtDate(d.registered)} (${relTime(d.registered)})` : null],
      ['Expires', d.expires ? h('span', null, `${fmtDate(d.expires)} (${relTime(d.expires)}) `,
        (new Date(d.expires) - Date.now()) / 86400000 < 30 ? badge('expiring soon', 'warn') : null) : null],
      ['Last changed', d.changed ? fmtDate(d.changed) : null],
      ['Status', badges(d.status)],
      ['Nameservers', d.nameservers?.length ? h('div', null, d.nameservers.map(n => h('div', { class: 'mono' }, n.toLowerCase()))) : null],
      ['DNSSEC', d.dnssec == null ? null : d.dnssec ? badge('signed', 'ok') : badge('unsigned')],
      ['Abuse contact', d.abuse ? h('a', { href: `mailto:${d.abuse}` }, d.abuse) : null],
    ])),
    by.dns && sourceCard(by.dns, d => kv(Object.entries(d).map(([t, recs]) => [t, recs.length ? h('div', null, recs.map(v =>
      h('div', { class: 'mono' }, (t === 'A' || t === 'AAAA') ? link(`#/ip?q=${encodeURIComponent(v)}`, v) : v))) : h('span', { class: 'faint' }, 'none')]), { keepEmpty: true }), { wide: false }),
  ].filter(Boolean);
  clear(out, summary, h('div', { class: 'sec-cards' }, cards));
}

// ------------------------------------------------------------------ hash lookup
const HASH_RE = /^([a-f0-9]{32}|[a-f0-9]{40}|[a-f0-9]{64})$/i;
const hashKind = s => ({ 32: 'MD5', 40: 'SHA-1', 64: 'SHA-256' })[s.length];

async function digest(alg, buf) {
  return [...new Uint8Array(await crypto.subtle.digest(alg, buf))].map(b => b.toString(16).padStart(2, '0')).join('');
}

export function hash(el, ctx) {
  const out = results();
  const fileInfo = h('div');
  const lookup = async v => {
    v = v.trim().toLowerCase();
    if (!HASH_RE.test(v)) throw new Error('Give an MD5 (32), SHA-1 (40) or SHA-256 (64) hex hash');
    form.input.value = v;
    ctx.setQuery(v);
    clear(out, spinner(`Looking up ${hashKind(v)} on VirusTotal…`));
    try { renderHash(out, await api(`/api/hash/${v}`)); }
    catch (e) { clear(out, note(e.message, 'bad')); }
  };
  const form = lookupForm({ placeholder: 'MD5, SHA-1 or SHA-256', onRun: lookup });
  const drop = fileDrop({
    label: 'Or drop a file to hash it here',
    onFiles: async ([f]) => {
      clear(fileInfo, spinner(`Hashing ${f.name}…`));
      try {
        const buf = await f.arrayBuffer();
        const [s256, s1] = await Promise.all([digest('SHA-256', buf), digest('SHA-1', buf)]);
        clear(fileInfo, card(null,
          h('div', { class: 'src-head' }, h('h3', null, f.name), badge(fmtBytes(f.size)),
            h('span', { class: 'hint' }, 'Hashed in your browser. The file was not uploaded anywhere.')),
          h('div', { class: 'stack', style: { gap: '6px' } }, copyLine('SHA-256', s256), copyLine('SHA-1', s1))));
        await lookup(s256);
      } catch (e) { clear(fileInfo, note(e.message, 'bad')); }
    },
  });
  drop.classList.add('compact');
  el.append(form.el, h('div', { style: { marginBottom: '14px' } }, drop), fileInfo, out);
  form.input.value = ctx.q;
  if (ctx.q) busy(form.el.querySelector('.btn'), () => lookup(ctx.q)); else form.input.focus();
}

function renderHash(out, r) {
  const src = r.sources[0];
  clear(out, h('div', { class: 'sec-cards' }, sourceCard(src, d => h('div', null, vtVerdict(d), kv([
    ['Name', d.name], ['Threat label', d.threat_label ? badge(d.threat_label, 'bad') : null],
    ['Type', d.type], ['Size', d.size != null ? fmtBytes(d.size) : null], ['Signed by', d.signature],
    ['First seen', d.first_seen ? `${fmtDate(d.first_seen)} (${relTime(d.first_seen)})` : null],
    ['Last seen', d.last_seen ? fmtDate(d.last_seen) : null],
    ['MD5', d.md5 ? mono(d.md5) : null], ['SHA-1', d.sha1 ? mono(d.sha1) : null], ['SHA-256', d.sha256 ? mono(d.sha256) : null],
    ['Other names', d.names?.length > 1 ? h('div', null, d.names.map(n => h('div', { class: 'mono' }, n))) : null],
  ])), { wide: true })));
}

// ------------------------------------------------------------------ URL reputation
export function url(el, ctx) {
  const out = results();
  let current = '';
  const scanBtn = button('Scan', () => busy(scanBtn, () => scan()), '', { title: 'Submit to VirusTotal for a fresh scan' });
  const form = lookupForm({
    placeholder: 'https://example.com/path (defanged hxxp / [.] is fine)',
    label: 'Check',
    onRun: async v => {
      current = normalizeUrl(v);
      form.input.value = current;
      ctx.setQuery(current);
      clear(out, spinner('Looking up the URL on VirusTotal…'));
      try { renderUrl(out, await api(`/api/url?u=${encodeURIComponent(current)}`)); }
      catch (e) { clear(out, note(e.message, 'bad')); }
    },
    extra: [scanBtn],
  });
  async function scan() {
    current = normalizeUrl(form.input.value);
    if (!current) return form.input.focus();
    form.input.value = current;
    const r = await api(`/api/url?u=${encodeURIComponent(current)}&scan=true`);
    if (!r.submitted) { renderUrl(out, r); return; }
    const status = h('div');
    clear(out, card('Scanning on VirusTotal', status));
    const started = Date.now();
    while (Date.now() - started < 65_000) {
      const secs = Math.round((Date.now() - started) / 1000);
      clear(status, spinner(`Submitted. Waiting for results (${secs}s)…`));
      await new Promise(res => setTimeout(res, 5000));
      if (!out.isConnected) return;
      const a = await api(`/api/vt/analysis/${encodeURIComponent(r.analysis_id)}`);
      if (!a.ok) { clear(status, note(a.error, 'bad')); return; }
      if (a.data?.status === 'completed') {
        renderUrl(out, await api(`/api/url?u=${encodeURIComponent(current)}`));
        return;
      }
    }
    clear(status, note('VirusTotal is still scanning. Press Check again in a minute.', 'warn'));
  }
  el.append(form.el,
    h('p', { class: 'hint', style: { margin: '-8px 0 14px' } }, 'Check only reads VirusTotal’s existing report. Scan submits the URL to VirusTotal, where it becomes visible to its community.'),
    out);
  form.input.value = ctx.q ? normalizeUrl(ctx.q) : '';
  if (ctx.q) form.go(); else form.input.focus();
}

function normalizeUrl(v) {
  v = refang(v.trim());
  if (v && !/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) v = `http://${v}`;
  return v;
}

function renderUrl(out, r) {
  const src = r.sources[0];
  clear(out, h('div', { class: 'sec-cards' }, sourceCard(src, d => h('div', null, vtVerdict(d), kv([
    ['Final URL', d.final_url && d.final_url !== r.query ? mono(d.final_url) : null],
    ['Page title', d.title], ['HTTP status', d.http_code],
    ['Categories', badges([...new Set(Object.values(d.categories || {}))])],
    ['First seen', d.first_seen ? `${fmtDate(d.first_seen)} (${relTime(d.first_seen)})` : null],
  ])), { wide: true })),
  h('div', { class: 'btn-row', style: { marginTop: '12px' } },
    link(`#/http?q=${encodeURIComponent(r.query)}`, 'Trace redirects and headers'), ' · ',
    link(`#/domain?q=${encodeURIComponent((r.query.match(/^[a-z]+:\/\/([^/:?#]+)/i) || [])[1] || '')}`, 'Domain intel')));
}

// ------------------------------------------------------------------ email headers
/** Split raw message into unfolded headers [{name, value}] (stops at the body). */
export function parseHeaders(raw) {
  const text = String(raw).replace(/\r\n?/g, '\n').replace(/^\s+/, '');
  const end = text.search(/\n\s*\n/);
  const head = end >= 0 ? text.slice(0, end) : text;
  const unfolded = head.replace(/\n[ \t]+/g, ' ');
  const out = [];
  for (const line of unfolded.split('\n')) {
    const m = line.match(/^([!-9;-~]+):\s?(.*)$/);
    if (m) out.push({ name: m[1], value: m[2].trim() });
    else if (out.length && line.trim()) out[out.length - 1].value += ` ${line.trim()}`;
  }
  return out;
}

const IPV4_G = /(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\d.]*\d)/g;

export function parseReceived(value) {
  const clause = (kw) => {
    const m = value.match(new RegExp(`\\b${kw}\\s+(.+?)(?=\\s+(?:from|by|via|with|id|for)\\s|;|$)`, 'i'));
    return m ? m[1].trim() : null;
  };
  const semi = value.lastIndexOf(';');
  const dateStr = semi >= 0 ? value.slice(semi + 1).trim() : null;
  const date = dateStr ? new Date(dateStr.replace(/\s*\([^)]*\)\s*$/, '')) : null;
  const from = clause('from');
  const fromIps = [...(from || '').matchAll(IPV4_G)].map(m => m[0]);
  const v6 = (from || '').match(/IPv6:([0-9a-f:.]+)/i);
  if (v6 && parseIPv6(v6[1]) != null) fromIps.push(v6[1]);
  return { from, by: clause('by'), with: clause('with'), date: date && !isNaN(date) ? date : null, dateStr, ips: [...new Set(fromIps)] };
}

const addrDomain = v => ((v || '').match(/@([a-z0-9.-]+\.[a-z]{2,})/i) || [])[1]?.toLowerCase() || null;
const orgDomain = d => d ? d.split('.').slice(-2).join('.') : null;
const isPrivateV4 = ip => /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip);

function fmtDelay(ms) {
  if (ms == null || isNaN(ms)) return '';
  const s = Math.round(ms / 1000);
  if (Math.abs(s) < 60) return `${s}s`;
  if (Math.abs(s) < 3600) return `${Math.floor(s / 60)}m ${Math.abs(s % 60)}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor(Math.abs(s % 3600) / 60)}m`;
}

export function emailHeaders(el, ctx) {
  const ta = textarea({ rows: 10, placeholder: 'Paste the raw headers (Gmail: ⋮ → Show original; Outlook: File → Properties → Internet headers), or a whole .eml' });
  const out = h('div');
  const run = () => {
    const v = ta.value.trim();
    if (!v) { clear(out); return; }
    try { renderEmail(out, parseHeaders(v)); } catch (e) { clear(out, note(e.message, 'bad')); }
  };
  const drop = fileDrop({ accept: '.eml,.txt,message/rfc822,text/plain', label: 'Or drop an .eml file', onFiles: async ([f]) => { ta.value = await readText(f); run(); } });
  drop.classList.add('compact');
  ta.addEventListener('input', debounceLocal(run, 300));
  el.append(card(null, h('div', { class: 'stack' }, ta, drop,
    h('div', { class: 'hint' }, 'Parsed in your browser. Nothing is sent to Kit or anyone else.'))), out);
  if (ctx.q) { ta.value = ctx.q; run(); } else ta.focus();
}

function debounceLocal(fn, ms) { let t; return () => { clearTimeout(t); t = setTimeout(fn, ms); }; }

function renderEmail(out, headers) {
  if (!headers.length) { clear(out, note('No headers found. Paste text that starts with lines like "Received: …" or "From: …".', 'warn')); return; }
  const get = n => headers.filter(x => x.name.toLowerCase() === n);
  const first = n => get(n)[0]?.value || null;

  // hops: Received headers are newest-first
  const hops = get('received').map(x => parseReceived(x.value)).reverse();
  hops.forEach((hp, i) => { hp.delay = i && hp.date && hops[i - 1].date ? hp.date - hops[i - 1].date : null; });
  const totalDelay = hops.length > 1 && hops[0].date && hops.at(-1).date ? hops.at(-1).date - hops[0].date : null;

  // authentication
  const authRes = get('authentication-results').map(x => x.value).concat(get('arc-authentication-results').map(x => x.value));
  const authOf = mech => {
    for (const v of authRes) {
      const m = v.match(new RegExp(`\\b${mech}=(\\w+)([^;]*)`, 'i'));
      if (m) return { result: m[1].toLowerCase(), detail: m[2].trim() };
    }
    return null;
  };
  const spf = authOf('spf') || (first('received-spf') ? { result: first('received-spf').split(/\s/)[0].toLowerCase(), detail: first('received-spf') } : null);
  const dkim = authOf('dkim'), dmarc = authOf('dmarc');
  const sigs = get('dkim-signature').map(x => {
    const t = Object.fromEntries(x.value.split(';').map(p => p.trim().split('=')).filter(p => p.length >= 2).map(([k, ...v]) => [k.trim(), v.join('=').trim()]));
    return { d: t.d, s: t.s, a: t.a };
  });
  const resultBadge = r => !r ? badge('not found') : badge(r.result, ['pass'].includes(r.result) ? 'ok' : ['fail', 'permerror', 'hardfail'].includes(r.result) ? 'bad' : 'warn');

  // sender alignment
  const from = first('from'), rp = first('return-path'), reply = first('reply-to'), sender = first('sender');
  const fd = addrDomain(from), rpd = addrDomain(rp), rtd = addrDomain(reply), msgd = addrDomain(first('message-id'));
  const flags = [];
  if (fd && rpd && orgDomain(fd) !== orgDomain(rpd)) flags.push(['warn', `Return-Path domain (${rpd}) differs from From (${fd}). Common for mailing services, also common in spoofing.`]);
  if (fd && rtd && orgDomain(fd) !== orgDomain(rtd)) flags.push(['bad', `Reply-To goes to ${rtd}, not the From domain ${fd}. Replies would go somewhere else.`]);
  if (from && /"[^"]*@[^"]*"\s*</.test(from)) {
    const shown = addrDomain(from.match(/"([^"]*)"/)[1]);
    if (shown && shown !== fd) flags.push(['bad', `The display name shows an address at ${shown}, but the real sender is ${fd}.`]);
  }
  if (dmarc && dmarc.result !== 'pass') flags.push(['bad', `DMARC ${dmarc.result}: the From domain did not authenticate this message.`]);
  if (spf && ['fail', 'softfail'].includes(spf.result)) flags.push(['warn', `SPF ${spf.result}.`]);
  if (dkim && dkim.result !== 'pass') flags.push(['warn', `DKIM ${dkim.result}.`]);
  if (fd && sigs.length && !sigs.some(s => s.d && orgDomain(s.d.toLowerCase()) === orgDomain(fd))) flags.push(['warn', `No DKIM signature is from the From domain (${fd}); signed by ${sigs.map(s => s.d).join(', ')}.`]);
  if (hops.some(x => x.delay != null && x.delay < -60000)) flags.push(['info', 'A hop is timestamped before the previous one: clock skew, or forged Received lines.']);

  // all IPs
  const ips = new Map();
  for (const x of headers) {
    for (const m of x.value.matchAll(IPV4_G)) {
      if (!ips.has(m[0])) ips.set(m[0], new Set());
      ips.get(m[0]).add(x.name);
    }
  }
  const originIp = first('x-originating-ip')?.replace(/[[\]]/g, '') || hops.find(x => x.ips.some(i => !isPrivateV4(i)))?.ips.find(i => !isPrivateV4(i));

  clear(out,
    h('div', { class: 'sec-cards' },
      card('Message', kv([
        ['Subject', first('subject')], ['From', from], ['Sender', sender], ['Reply-To', reply], ['Return-Path', rp],
        ['To', first('to')], ['Date', first('date')], ['Message-ID', first('message-id') ? h('span', { class: 'mono' }, first('message-id')) : null],
        ['Likely origin IP', originIp ? link(`#/ip?q=${encodeURIComponent(originIp)}`, originIp) : null],
        ['Mailer', first('x-mailer') || first('user-agent')],
      ])),
      card('Authentication', kv([
        ['SPF', h('span', null, resultBadge(spf), ' ', h('span', { class: 'hint' }, spf?.detail?.slice(0, 160) || ''))],
        ['DKIM', h('span', null, resultBadge(dkim), ' ', h('span', { class: 'hint' }, dkim?.detail?.slice(0, 160) || ''))],
        ['DMARC', h('span', null, resultBadge(dmarc), ' ', h('span', { class: 'hint' }, dmarc?.detail?.slice(0, 160) || ''))],
        ['DKIM signatures', sigs.length ? h('div', null, sigs.map(s => h('div', { class: 'mono' }, `d=${s.d || '?'}  s=${s.s || '?'}  ${s.a || ''}`))) : 'none'],
      ], { keepEmpty: false }),
      fd ? h('div', { class: 'btn-row', style: { marginTop: '10px' } }, link(`#/mail?q=${encodeURIComponent(fd)}`, `Check ${fd}'s mail DNS`), ' · ',
        link(`#/domain?q=${encodeURIComponent(fd)}`, 'Domain intel')) : null),
      card('Findings', flags.length ? flags.map(([lvl, text]) => h('div', { class: 'finding' }, badge(lvl === 'bad' ? 'risk' : lvl === 'warn' ? 'check' : 'note', lvl), h('span', null, text)))
        : h('div', { class: 'finding' }, badge('ok', 'ok'), h('span', null, 'Sender domains line up and nothing stands out in the headers.'))),
      card(h('span', null, 'Delivery path ', badge(`${hops.length} hop${hops.length === 1 ? '' : 's'}`), totalDelay != null ? badge(`total ${fmtDelay(totalDelay)}`, totalDelay > 600000 ? 'warn' : '') : null),
        hops.length ? h('div', { class: 'hop-list' }, hops.map((hp, i) => h('div', { class: 'hop' },
          h('span', { class: 'hop-n' }, i + 1),
          h('div', { class: 'hop-main' },
            h('div', null, h('span', { class: 'faint' }, 'from '), h('span', { class: 'mono' }, hp.from || '?')),
            h('div', null, h('span', { class: 'faint' }, 'by '), h('span', { class: 'mono' }, hp.by || '?'), hp.with ? h('span', { class: 'faint' }, ` with ${hp.with}`) : null),
            hp.ips.length ? h('div', { class: 'badges', style: { marginTop: '3px' } }, hp.ips.map(ipv => link(`#/ip?q=${encodeURIComponent(ipv)}`, badge(ipv, isPrivateV4(ipv) ? '' : 'info')))) : null),
          h('div', { class: 'hop-delay' }, hp.date ? h('div', { class: 'faint' }, hp.date.toLocaleTimeString()) : h('div', { class: 'faint' }, 'no date'),
            hp.delay != null ? badge(`+${fmtDelay(hp.delay)}`, hp.delay > 300000 || hp.delay < -60000 ? 'warn' : '') : null)))) : h('div', { class: 'muted' }, 'No Received headers.')),
      ips.size ? card('IP addresses', table(['IP', 'Seen in', ''], [...ips].map(([ipv, where]) => [
        link(`#/ip?q=${encodeURIComponent(ipv)}`, ipv), [...where].join(', '), isPrivateV4(ipv) ? badge('private') : badge('public', 'info')]))) : null,
      card(`All headers (${headers.length})`, h('details', null, h('summary', { class: 'muted', style: { cursor: 'pointer' } }, 'Show'),
        table(['Header', 'Value'], headers.map(x => [x.name, h('span', { class: 'mono' }, x.value)]))))));
  out.querySelectorAll('.sec-cards > .card').forEach((c, i) => { if (i >= 3) c.classList.add('wide'); });
}

// ------------------------------------------------------------------ IOC extractor
const FILE_EXTS = new Set('exe dll sys scr bat cmd ps1 psm1 vbs vbe js jse wsf hta lnk msi msp jar py sh pl rb php asp aspx jsp html htm xml json csv txt log ini cfg conf yml yaml doc docx docm xls xlsx xlsm ppt pptx pdf rtf odt zip rar 7z gz tgz tar iso img dmg apk png jpg jpeg gif bmp svg ico tmp dat bin db sqlite bak old eml msg one'.split(' '));
const IOC_TYPES = [
  ['url', 'URLs'], ['domain', 'Domains'], ['ipv4', 'IPv4'], ['ipv6', 'IPv6'], ['email', 'Emails'],
  ['sha256', 'SHA-256'], ['sha1', 'SHA-1'], ['md5', 'MD5'], ['cve', 'CVEs'],
];

export function extractIocs(text, { skipFilenames = true } = {}) {
  const t = refang(text);
  const found = Object.fromEntries(IOC_TYPES.map(([k]) => [k, new Set()]));
  const add = (k, v) => found[k].add(v);
  for (const m of t.matchAll(/\b(?:https?|ftp):\/\/[^\s<>"'`)\]}]+/gi)) add('url', m[0].replace(/[.,;:!?]+$/, ''));
  for (const m of t.matchAll(/\b[a-z0-9._%+-]+@(?:[a-z0-9-]+\.)+[a-z]{2,63}\b/gi)) add('email', m[0].toLowerCase());
  for (const m of t.matchAll(IPV4_G)) add('ipv4', m[0]);
  for (const m of t.matchAll(/(?<![\w:.])(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}(?![\w:])/gi)) {
    const v = m[0];
    if (v.length >= 6 && /[0-9a-f]/i.test(v) && (v.includes('::') || v.split(':').length === 8) && parseIPv6(v) != null) add('ipv6', v.toLowerCase());
  }
  for (const m of t.matchAll(/\b[a-f0-9]{64}\b/gi)) add('sha256', m[0].toLowerCase());
  for (const m of t.matchAll(/\b[a-f0-9]{40}\b/gi)) add('sha1', m[0].toLowerCase());
  for (const m of t.matchAll(/\b[a-f0-9]{32}\b/gi)) add('md5', m[0].toLowerCase());
  for (const m of t.matchAll(/\bCVE-\d{4}-\d{4,7}\b/gi)) add('cve', m[0].toUpperCase());
  for (const m of t.matchAll(/(?<![@\w.-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9](?![\w-]|\.[a-z0-9])/gi)) {
    const d = m[0].toLowerCase();
    if (parseIPv4(d) != null) continue;
    if (skipFilenames && FILE_EXTS.has(d.split('.').pop())) continue;
    add('domain', d);
  }
  for (const u of found.url) {
    const host = (u.match(/^[a-z]+:\/\/(?:[^@/]*@)?([^/:?#]+)/i) || [])[1]?.toLowerCase();
    if (host && parseIPv4(host) == null && !host.startsWith('[')) add('domain', host);
  }
  return Object.fromEntries(Object.entries(found).map(([k, s]) => [k, [...s]]));
}

function iocLink(type, v) {
  const q = encodeURIComponent(v);
  switch (type) {
    case 'ipv4': case 'ipv6': return link(`#/ip?q=${q}`, 'IP lookup');
    case 'domain': return link(`#/domain?q=${q}`, 'Domain intel');
    case 'url': return link(`#/url?q=${q}`, 'Reputation');
    case 'email': return link(`#/mail?q=${encodeURIComponent(v.split('@')[1])}`, 'Mail check');
    case 'sha256': case 'sha1': case 'md5': return link(`#/hash?q=${q}`, 'VirusTotal');
    case 'cve': return ext(`https://nvd.nist.gov/vuln/detail/${v}`, 'NVD');
    default: return null;
  }
}

export function ioc(el, ctx) {
  const ta = textarea({ rows: 10, placeholder: 'Paste a report, an alert, log lines, an email. Defanged indicators (hxxp, [.]) are understood.' });
  let mode = 'defang';
  const modeSeg = segmented([['defang', 'Defang output'], ['refang', 'Refang output']], mode, v => { mode = v; run(); });
  const skip = checkbox('Ignore filenames that look like domains (invoice.pdf, setup.exe)', true);
  skip.input.addEventListener('change', () => run());
  const out = h('div');
  function run() {
    const v = ta.value;
    if (!v.trim()) { clear(out); return; }
    const r = extractIocs(v, { skipFilenames: skip.input.checked });
    const total = Object.values(r).reduce((a, x) => a + x.length, 0);
    const show = (type, s) => (mode === 'defang' ? defang(s, type) : s);
    const cards = IOC_TYPES.filter(([k]) => r[k].length).map(([k, label]) => {
      const vals = r[k].map(s => show(k, s));
      return h('section', { class: 'card' },
        h('div', { class: 'src-head' }, h('h3', null, label), badge(String(vals.length), 'info'),
          h('span', { class: 'right' }, button('Copy all', () => copyText(vals.join('\n')), 'small'))),
        h('div', { class: 'ioc-list' }, r[k].map((s, i) => h('div', { class: 'ioc-item' },
          h('span', { class: 'v' }, vals[i]), iocLink(k, s)))));
    });
    const allVals = IOC_TYPES.flatMap(([k]) => r[k].map(s => show(k, s)));
    clear(out, total
      ? [h('div', { class: 'sec-summary' }, h('span', { style: { fontWeight: 700 } }, `${total} indicator${total === 1 ? '' : 's'}`),
        h('span', { class: 'right' }, button('Copy everything', () => copyText(allVals.join('\n')), 'small'))),
      h('div', { class: 'sec-cards' }, cards)]
      : note('No indicators found.', 'info'));
  }
  ta.addEventListener('input', debounceLocal(run, 250));
  el.append(card(null, h('div', { class: 'stack' }, ta, h('div', { class: 'btn-row' }, modeSeg, skip),
    h('div', { class: 'hint' }, 'Extracted in your browser. Nothing is sent anywhere.'))), out);
  if (ctx.q) { ta.value = ctx.q; run(); } else ta.focus();
}
