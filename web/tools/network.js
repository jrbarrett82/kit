// Network tools: DNS lookup, mail auth check, TLS certificate, HTTP headers (server-side
// probes through Kit's API) and a client-side subnet calculator.
import {
  h, card, field, row, input, select, button, badge, kv, table, note, busy, spinner, api, fmtDate, relTime,
  copyLine, clear, store,
} from '/ui.js';
import { parseCidr, parseIP, subnetInfo, splitSubnet, formatIP, contains, fmtBig } from './lib/cidr.js';

if (!document.getElementById('kit-network-css')) {
  document.head.append(h('style', { id: 'kit-network-css' }, `
.net-form { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 14px; }
.net-form .input { height: 38px; }
.net-form .grow { flex: 1 1 260px; }
.net-form .btn { height: 38px; }
.chips { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 16px; }
.chip { border: 1px solid var(--border-strong); background: var(--panel); color: var(--muted); border-radius: 99px; padding: 3px 11px; font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; }
.chip.on { background: var(--accent-soft); border-color: var(--accent); color: var(--accent); }
.net-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 14px; align-items: start; }
.net-cards > .card { margin: 0; }
.net-cards > .card.wide { grid-column: 1 / -1; }
.score-row { display: flex; align-items: center; gap: 16px; margin-bottom: 14px; }
.score-row .big-verdict.ok { color: var(--ok); } .score-row .big-verdict.warn { color: var(--warn); } .score-row .big-verdict.bad { color: var(--bad); }
.rec { font-family: var(--mono); font-size: 12.5px; overflow-wrap: anywhere; }
.rec + .rec { margin-top: 2px; }
.spf-node { font-family: var(--mono); font-size: 12px; padding: 4px 0 4px 10px; border-left: 2px solid var(--border); overflow-wrap: anywhere; }
.spf-node b { font-family: var(--sans); font-size: 12.5px; }
.hop-row { display: grid; grid-template-columns: 56px 1fr auto; gap: 10px; align-items: center; padding: 8px 0; border-top: 1px solid var(--border); }
.hop-row:first-child { border-top: 0; }
.hop-row .u { font-family: var(--mono); font-size: 12.5px; overflow-wrap: anywhere; min-width: 0; }
.check-row { display: grid; grid-template-columns: 22px 1fr; gap: 8px; padding: 7px 0; border-top: 1px solid var(--border); }
.check-row:first-child { border-top: 0; }
.check-row .ok-ico { color: var(--ok); font-weight: 700; } .check-row .no-ico { color: var(--bad); font-weight: 700; }
.check-row .val { font-family: var(--mono); font-size: 12px; color: var(--muted); overflow-wrap: anywhere; }
.chain-n { font-size: 12px; color: var(--faint); font-weight: 600; text-transform: uppercase; letter-spacing: .05em; }
`));
}

const link = (href, text) => h('a', { href }, text);
const mono = t => h('span', { class: 'rec' }, t);
const levelBadge = lvl => badge({ ok: 'ok', warn: 'warn', bad: 'fail', info: 'info' }[lvl] || lvl, lvl === 'bad' ? 'bad' : lvl);
const finding = f => h('div', { class: 'finding' }, levelBadge(f.level), h('span', null, f.area ? h('b', null, `${f.area} `) : null, f.text));

function form(inputs, label, onRun) {
  const btn = button(label, () => go(), 'primary');
  const go = () => busy(btn, onRun);
  for (const i of inputs) if (i.tagName === 'INPUT') i.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  return { el: h('div', { class: 'net-form' }, ...inputs, btn), go };
}

/** Strip scheme/path from a pasted URL or email, keep host. */
function hostOf(v) {
  v = v.trim();
  const m = v.match(/^[a-z]+:\/\/(?:[^@/]*@)?([^/?#]+)/i);
  if (m) v = m[1];
  if (v.includes('@') && !v.includes('/')) v = v.split('@').pop();
  return v.replace(/\/.*$/, '').replace(/\.$/, '');
}

// ------------------------------------------------------------------ DNS
const ALL_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SOA', 'CAA', 'SRV', 'PTR', 'DS', 'DNSKEY', 'HTTPS'];
const DEFAULT_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SOA', 'CAA'];

export function dns(el, ctx) {
  const name = input({ class: 'input mono grow', placeholder: 'example.com, or an IP for reverse DNS' });
  const resolver = select([['cloudflare', 'Cloudflare 1.1.1.1'], ['google', 'Google 8.8.8.8'], ['quad9', 'Quad9 9.9.9.9'], ['system', 'System resolver']],
    store.get('dns:resolver', 'cloudflare'), { style: { width: 'auto' } });
  const picked = new Set(store.get('dns:types', DEFAULT_TYPES));
  const chips = h('div', { class: 'chips' }, ALL_TYPES.map(t => {
    const c = h('button', { type: 'button', class: `chip ${picked.has(t) ? 'on' : ''}`, onclick: () => {
      picked.has(t) ? picked.delete(t) : picked.add(t);
      c.classList.toggle('on', picked.has(t));
      store.set('dns:types', [...picked]);
    } }, t);
    return c;
  }));
  const out = h('div');
  const f = form([name, resolver], 'Look up', async () => {
    const q = hostOf(name.value);
    if (!q) return name.focus();
    name.value = q;
    ctx.setQuery(q);
    store.set('dns:resolver', resolver.value);
    clear(out, spinner(`Querying ${resolver.selectedOptions[0].textContent}…`));
    const types = ALL_TYPES.filter(t => picked.has(t));
    try {
      const r = await api(`/api/dns?name=${encodeURIComponent(q)}&types=${types.join(',')}&resolver=${resolver.value}`);
      renderDns(out, r);
    } catch (e) { clear(out, note(e.message, 'bad')); }
  });
  el.append(f.el, chips, out);
  name.value = ctx.q;
  if (ctx.q) f.go(); else name.focus();
}

const STATUS_KIND = { NOERROR: 'ok', NOANSWER: '', NXDOMAIN: 'bad', SERVFAIL: 'bad', TIMEOUT: 'warn', ERROR: 'warn' };

function recordCell(type, v) {
  if (type === 'A' || type === 'AAAA') return h('div', { class: 'rec' }, link(`#/ip?q=${encodeURIComponent(v)}`, v));
  if (type === 'PTR' || type === 'CNAME' || type === 'NS') return h('div', { class: 'rec' }, v.replace(/\.$/, ''));
  if (type === 'MX') {
    const [pref, host] = v.split(/\s+/);
    return h('div', { class: 'rec' }, h('span', { class: 'faint' }, `${pref} `), host === '.' ? h('span', { class: 'faint' }, '. (null MX: accepts no mail)') : host.replace(/\.$/, ''));
  }
  return h('div', { class: 'rec' }, v);
}

function renderDns(out, r) {
  const answered = r.answers.filter(a => a.records.length);
  const nx = r.answers.every(a => a.status === 'NXDOMAIN');
  clear(out,
    h('div', { class: 'sec-summary', style: { display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '12px' } },
      h('span', { style: { fontWeight: 700, fontFamily: 'var(--mono)', fontSize: '16px' } }, r.name),
      nx ? badge('NXDOMAIN: name does not exist', 'bad') : badge(`${answered.length} of ${r.answers.length} types answered`, 'info'),
      h('span', { class: 'hint' }, `via ${Array.isArray(r.servers) ? r.servers.join(', ') : r.servers}`),
      h('span', { class: 'right' }, link(`#/domain?q=${encodeURIComponent(r.name)}`, 'Domain intel'), ' · ', link(`#/mail?q=${encodeURIComponent(r.name)}`, 'Mail auth'))),
    table(['Type', 'Status', 'TTL', 'Records'], r.answers.map(a => [
      h('b', null, a.type),
      h('span', null, badge(a.status, STATUS_KIND[a.status] ?? ''), a.ms != null ? h('span', { class: 'hint' }, ` ${a.ms} ms`) : null),
      a.ttl != null ? h('span', { class: 'nowrap', title: `${a.ttl} seconds` }, fmtTtl(a.ttl)) : '',
      a.records.length
        ? h('div', null, a.cname_chain_to ? h('div', { class: 'hint' }, `via CNAME → ${a.cname_chain_to}`) : null, a.records.map(v => recordCell(a.type, v)))
        : h('span', { class: 'faint' }, a.error || (a.status === 'NOANSWER' ? 'no records of this type' : '')),
    ])));
}

function fmtTtl(s) {
  if (s < 120) return `${s}s`;
  if (s < 7200) return `${Math.round(s / 60)}m`;
  if (s < 172800) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

// ------------------------------------------------------------------ mail auth
export function mail(el, ctx) {
  const dom = input({ class: 'input mono grow', placeholder: 'example.com or you@example.com' });
  const sels = input({ class: 'input mono', placeholder: 'DKIM selectors (optional, comma-separated)', style: { flex: '0 1 280px' } });
  const out = h('div');
  const f = form([dom, sels], 'Check', async () => {
    const d = hostOf(dom.value).toLowerCase();
    if (!d) return dom.focus();
    dom.value = d;
    ctx.setQuery(d);
    clear(out, spinner('Checking MX, SPF, DMARC, DKIM, MTA-STS…'));
    try {
      renderMail(out, await api(`/api/mail?domain=${encodeURIComponent(d)}&selectors=${encodeURIComponent(sels.value.replace(/\s+/g, ''))}`));
    } catch (e) { clear(out, note(e.message, 'bad')); }
  });
  el.append(f.el, h('p', { class: 'hint', style: { margin: '-6px 0 14px' } },
    'Kit tries about 30 common DKIM selectors. To check yours, look for s= in a message’s DKIM-Signature header.'), out);
  dom.value = ctx.q;
  if (ctx.q) f.go(); else dom.focus();
}

function renderMail(out, r) {
  const kind = r.score >= 85 ? 'ok' : r.score >= 60 ? 'warn' : 'bad';
  const counts = ['bad', 'warn', 'ok'].map(l => [l, r.findings.filter(x => x.level === l).length]);
  const spf = r.spf || {};
  const dm = r.dmarc || {};
  const DMARC_TAGS = { p: 'Policy', sp: 'Subdomain policy', pct: 'Percent', rua: 'Aggregate reports to', ruf: 'Forensic reports to',
    adkim: 'DKIM alignment', aspf: 'SPF alignment', fo: 'Failure options' };
  clear(out,
    h('div', { class: 'score-row' },
      h('div', { class: `big-verdict ${kind}` }, `${r.score}`, h('span', { class: 'faint', style: { fontSize: '16px' } }, '/100')),
      h('div', null, h('div', { style: { fontWeight: 700, fontFamily: 'var(--mono)' } }, r.domain),
        h('div', { class: 'btn-row', style: { marginTop: '4px' } }, counts.filter(([, n]) => n).map(([l, n]) => badge(`${n} ${l === 'bad' ? 'fail' : l}`, l))))),
    h('div', { class: 'net-cards' },
      h('section', { class: 'card wide' }, h('h3', { class: 'card-title' }, 'Findings'), r.findings.map(finding)),
      card('MX', r.mx.length ? table(['Pref', 'Host'], r.mx.map(m => [String(m.pref), m.host ? mono(m.host) : h('span', { class: 'faint' }, '. (null MX)')]))
        : h('div', { class: 'muted' }, 'No MX records')),
      card(h('span', null, 'SPF ', spf.lookups != null ? badge(`${spf.lookups}/10 lookups`, spf.lookups > 10 ? 'bad' : spf.lookups >= 8 ? 'warn' : 'ok') : null),
        spf.records?.length ? h('div', null,
          spf.records.map(rec => h('div', { class: 'rec', style: { marginBottom: '10px' } }, rec)),
          spf.tree?.length > 1 ? h('details', null, h('summary', { class: 'muted', style: { cursor: 'pointer' } }, `Include tree (${spf.tree.length - 1} included record${spf.tree.length === 2 ? '' : 's'})`),
            h('div', { style: { marginTop: '8px' } }, spf.tree.map(n => h('div', { class: 'spf-node', style: { marginLeft: `${n.depth * 18}px` } },
              h('b', null, n.domain), h('div', null, n.record || h('span', { class: 'faint' }, 'no SPF record')))))) : null)
          : h('div', { class: 'muted' }, 'No SPF record')),
      card(h('span', null, 'DMARC ', dm.inherited_from ? badge(`inherited from ${dm.inherited_from}`, 'info') : null),
        dm.records?.length ? h('div', null, h('div', { class: 'rec', style: { marginBottom: '10px' } }, dm.records[0]),
          kv(Object.entries(dm.tags || {}).filter(([k]) => k !== 'v').map(([k, v]) => [DMARC_TAGS[k] || k, mono(v)])))
          : h('div', { class: 'muted' }, 'No DMARC record')),
      card(h('span', null, 'DKIM ', badge(`${r.dkim.length} key${r.dkim.length === 1 ? '' : 's'} found`, r.dkim.length ? 'ok' : 'warn')),
        r.dkim.length ? table(['Selector', 'Key', 'Record'], r.dkim.map(d => [h('b', null, d.selector),
          d.revoked ? badge('revoked', 'warn') : h('span', { class: 'nowrap' }, `${d.key_type} ${d.bits || ''}`, ' ',
            d.key_type === 'rsa' && d.bits && d.bits < 2048 ? badge(d.bits < 1024 ? 'weak' : '1024', d.bits < 1024 ? 'bad' : 'warn') : null),
          h('details', null, h('summary', { class: 'muted', style: { cursor: 'pointer' } }, 'show'), mono(d.record))]))
          : h('div', { class: 'muted' }, 'No key at the selectors tried')),
      card('MTA-STS, TLS-RPT, BIMI', kv([
        ['MTA-STS record', r.mta_sts?.record ? mono(r.mta_sts.record) : 'none'],
        ['MTA-STS mode', r.mta_sts?.mode ? badge(r.mta_sts.mode, r.mta_sts.mode === 'enforce' ? 'ok' : 'warn') : null],
        ['MTA-STS policy', r.mta_sts?.policy ? h('pre', { class: 'out wrap', style: { padding: '8px' } }, r.mta_sts.policy) : null],
        ['TLS-RPT', r.tlsrpt?.length ? mono(r.tlsrpt[0]) : 'none'],
        ['BIMI', r.bimi?.length ? mono(r.bimi[0]) : 'none'],
      ]))));
}

// ------------------------------------------------------------------ TLS
export function tls(el, ctx) {
  const host = input({ class: 'input mono grow', placeholder: 'example.com or host:port' });
  const port = input({ class: 'input mono', placeholder: '443', inputmode: 'numeric', style: { width: '90px' } });
  const out = h('div');
  const f = form([host, port], 'Check', async () => {
    let hst = hostOf(host.value), p = port.value.trim();
    const m = hst.match(/^\[?([^\]]+?)\]?:(\d{1,5})$/);
    if (m && !hst.includes('::')) { hst = m[1]; p = m[2]; }
    if (!hst) return host.focus();
    host.value = hst;
    port.value = p && p !== '443' ? p : '';
    ctx.setQuery(p && p !== '443' ? `${hst}:${p}` : hst);
    clear(out, spinner(`Connecting to ${hst}:${p || 443}…`));
    try { renderTls(out, await api(`/api/tls?host=${encodeURIComponent(hst)}&port=${p || 443}`)); }
    catch (e) { clear(out, note(e.message, 'bad')); }
  });
  el.append(f.el, out);
  host.value = ctx.q;
  if (ctx.q) f.go(); else host.focus();
}

const cn = dn => (dn.match(/(?:^|,)CN=([^,]+)/) || [])[1] || dn;

function renderTls(out, r) {
  const leaf = r.chain[0] || {};
  const head = h('div', { class: 'score-row' },
    h('div', null, h('div', { style: { fontWeight: 700, fontFamily: 'var(--mono)', fontSize: '16px' } }, `${r.host}:${r.port}`),
      h('div', { class: 'btn-row', style: { marginTop: '4px' } },
        r.trusted ? badge('trusted', 'ok') : badge('not trusted', 'bad'),
        leaf.days_left != null ? badge(leaf.expired ? 'expired' : `${leaf.days_left} days left`, leaf.expired ? 'bad' : leaf.days_left < 14 ? 'warn' : 'ok') : null,
        badge(r.protocol, ['TLSv1.3', 'TLSv1.2'].includes(r.protocol) ? 'info' : 'bad'))));
  const certCard = (c, i) => {
    const role = i === 0 ? 'Leaf' : c.self_signed ? 'Root' : 'Intermediate';
    const sans = c.sans || [];
    return h('section', { class: `card ${i === 0 ? 'wide' : ''}`.trim() },
      h('div', { class: 'chain-n' }, `${i + 1} · ${role}`),
      h('h3', { class: 'card-title', style: { marginTop: '4px' } }, cn(c.subject),
        c.expired ? badge('expired', 'bad') : c.not_yet_valid ? badge('not yet valid', 'bad') : badge(`${c.days_left}d left`, c.days_left < 14 ? 'warn' : 'ok')),
      kv([
        ['Subject', mono(c.subject)], ['Issuer', mono(c.issuer)],
        ['SANs', sans.length ? (sans.length > 8
          ? h('details', null, h('summary', { style: { cursor: 'pointer' } }, `${sans.slice(0, 4).join(', ')} … (${sans.length} names)`), h('div', null, sans.map(s => h('div', { class: 'rec' }, s))))
          : h('div', null, sans.map(s => h('div', { class: 'rec' }, s)))) : null],
        ['Valid from', fmtDate(c.not_before)],
        ['Valid until', `${fmtDate(c.not_after)} (${relTime(c.not_after)})`],
        ['Key', c.key], ['Signature', c.signature_hash],
        ['Serial', mono(c.serial)],
        ['SHA-256', mono(c.sha256)], ['SHA-1', mono(c.sha1)],
      ]));
  };
  clear(out, head, h('div', { class: 'net-cards' },
    card('Findings', r.findings.map(finding)),
    card('Connection', kv([
      ['Address', h('span', null, link(`#/ip?q=${encodeURIComponent(r.address)}`, r.address), r.addresses.length > 1 ? h('span', { class: 'hint' }, ` (of ${r.addresses.length})`) : null)],
      ['Protocol', r.protocol], ['Cipher', mono(r.cipher)], ['Key bits', r.bits], ['ALPN', r.alpn || 'none negotiated'],
      ['Handshake', `${r.handshake_ms} ms`], ['Verification', r.trusted ? 'chain and hostname verified' : r.verify_error],
    ])),
    r.chain.map(certCard)));
}

// ------------------------------------------------------------------ HTTP headers
export function http(el, ctx) {
  const url = input({ class: 'input mono grow', placeholder: 'https://example.com/path' });
  const method = select([['GET', 'GET'], ['HEAD', 'HEAD']], 'GET', { style: { width: 'auto' } });
  const out = h('div');
  const f = form([url, method], 'Fetch', async () => {
    let u = url.value.trim().replace(/^hxxp/i, 'http').replace(/\[\.\]/g, '.');
    if (!u) return url.focus();
    if (!/^[a-z]+:\/\//i.test(u)) u = `https://${u}`;
    url.value = u;
    ctx.setQuery(u);
    clear(out, spinner('Following redirects…'));
    try { renderHttp(out, await api(`/api/http?url=${encodeURIComponent(u)}&method=${method.value}`)); }
    catch (e) { clear(out, note(e.message, 'bad')); }
  });
  el.append(f.el, h('p', { class: 'hint', style: { margin: '-6px 0 14px' } },
    'Fetched from the Kit server, headers only. LAN and private addresses are refused unless ALLOW_PRIVATE_TARGETS is set.'), out);
  url.value = ctx.q;
  if (ctx.q) f.go(); else url.focus();
}

const statusKind = s => (s < 300 ? 'ok' : s < 400 ? 'info' : s < 500 ? 'warn' : 'bad');

function renderHttp(out, r) {
  const fin = r.final;
  const secOk = r.security.filter(s => s.present).length;
  clear(out,
    h('div', { class: 'score-row' },
      h('div', null, h('div', { style: { fontWeight: 700, fontFamily: 'var(--mono)', overflowWrap: 'anywhere' } }, fin.url),
        h('div', { class: 'btn-row', style: { marginTop: '4px' } }, badge(`${fin.status} ${fin.reason || ''}`.trim(), statusKind(fin.status)),
          badge(`${r.hops.length - 1} redirect${r.hops.length === 2 ? '' : 's'}`), badge(`security headers ${r.score}`, secOk >= r.security.length - 1 ? 'ok' : secOk >= 2 ? 'warn' : 'bad'),
          badge(fin.http_version)))),
    r.hops.some(x => x.tls_error) ? note(`TLS verification failed, so the headers were fetched without verifying the certificate: ${r.hops.find(x => x.tls_error).tls_error}`, 'bad') : null,
    h('div', { class: 'net-cards', style: { marginTop: '12px' } },
      h('section', { class: 'card wide' }, h('h3', { class: 'card-title' }, 'Redirect chain'),
        r.hops.map(hp => h('div', { class: 'hop-row' }, badge(String(hp.status), statusKind(hp.status)),
          h('div', { class: 'u' }, hp.url, hp.status >= 300 && hp.status < 400 ? h('div', { class: 'faint' }, '→ ', (hp.headers.find(([k]) => k.toLowerCase() === 'location') || [])[1] || '') : null),
          h('span', { class: 'hint nowrap' }, link(`#/ip?q=${encodeURIComponent(hp.address)}`, hp.address), ` · ${hp.ms} ms`)))),
      card('Security headers', r.security.map(s => h('div', { class: 'check-row' },
        h('span', { class: s.present ? 'ok-ico' : 'no-ico' }, s.present ? '✓' : '✗'),
        h('div', null, h('b', null, s.header), h('div', { class: 'hint' }, s.why), s.value ? h('div', { class: 'val' }, s.value) : null)))),
      h('div', null,
        r.cookies.length ? card(`Cookies (${r.cookies.length})`, table(['Name', 'Secure', 'HttpOnly', 'SameSite'], r.cookies.map(c => [
          h('span', { class: 'rec', title: c.raw }, c.name), c.secure ? badge('yes', 'ok') : badge('no', 'bad'),
          c.httponly ? badge('yes', 'ok') : badge('no', 'warn'), c.samesite ? String(c.samesite) : badge('unset', 'warn')]))) : null,
        r.disclosure.length ? card('Software disclosure', kv(r.disclosure.map(d => [d.header, mono(d.value)])),
          h('div', { class: 'hint', style: { marginTop: '6px' } }, 'These headers tell visitors what the server runs.')) : null),
      h('section', { class: 'card wide' }, h('h3', { class: 'card-title' }, `Response headers (${fin.headers.length})`),
        table(['Header', 'Value'], fin.headers.map(([k, v]) => [h('b', null, k), mono(v)])))));
}

// ------------------------------------------------------------------ subnet calculator
export function subnet(el, ctx) {
  const cidr = input({ class: 'input mono grow', placeholder: '10.0.0.0/22, 192.168.1.10 255.255.255.0, or 2001:db8::/48' });
  const out = h('div');
  const run = () => {
    const v = cidr.value.trim();
    cidr.classList.remove('invalid');
    if (!v) { clear(out); return; }
    try {
      const info = subnetInfo(parseCidr(v));
      ctx.setQuery(v);
      renderSubnet(out, info);
    } catch (e) { cidr.classList.add('invalid'); clear(out, note(e.message, 'warn')); }
  };
  cidr.addEventListener('input', run);
  el.append(h('div', { class: 'net-form' }, cidr), out);
  cidr.value = ctx.q;
  if (ctx.q) run(); else cidr.focus();
}

function renderSubnet(out, i) {
  const f = n => formatIP(n, i.v);
  const lines = [
    ['Network', `${f(i.network)}/${i.prefix}`],
    i.v === 4 ? ['Broadcast', f(i.last)] : ['Last address', f(i.last)],
    ['First usable', f(i.first)], ['Last usable', f(i.lastUsable)],
    ['Total addresses', fmtBig(i.total)], ['Usable hosts', fmtBig(i.usable)],
    ['Netmask', i.v === 4 ? f(i.mask) : `/${i.prefix}`],
    i.v === 4 ? ['Wildcard', f(i.wildcard)] : null,
  ].filter(Boolean);
  // split
  const maxP = i.v === 4 ? 32 : 128;
  const splitInp = input({ class: 'input mono', type: 'number', min: i.prefix, max: maxP, value: Math.min(i.prefix + (i.v === 4 ? 2 : 16), maxP), style: { width: '90px' } });
  const splitOut = h('div');
  const doSplit = () => {
    try {
      const s = splitSubnet(i, +splitInp.value, 256);
      clear(splitOut, h('div', { class: 'hint', style: { margin: '8px 0' } }, `${fmtBig(s.count)} subnet${s.count === 1n ? '' : 's'} of ${fmtBig(s.step)} addresses${s.count > 256n ? ' (first 256 shown)' : ''}`),
        table(['#', 'Subnet', 'Range'], s.subnets.map((x, n) => [String(n + 1), h('span', { class: 'rec' }, x.cidr), h('span', { class: 'rec' }, `${f(x.network)} – ${f(x.last)}`)])));
    } catch (e) { clear(splitOut, note(e.message, 'warn')); }
  };
  splitInp.addEventListener('input', doSplit);
  // membership
  const memInp = input({ class: 'input mono', placeholder: 'IP to test', style: { flex: '1 1 200px' } });
  const memOut = h('span');
  memInp.addEventListener('input', () => {
    const v = memInp.value.trim();
    if (!v) return clear(memOut);
    const ipv = parseIP(v);
    if (!ipv) return clear(memOut, badge('not an IP', 'warn'));
    clear(memOut, contains(i, ipv.n, ipv.v) ? badge(`inside ${i.cidr}`, 'ok') : badge(`outside ${i.cidr}`, 'bad'));
  });
  clear(out, h('div', { class: 'net-cards' },
    card(h('span', null, i.cidr, ' ', badge(i.type, /Public|Global/.test(i.type) ? 'info' : ''), i.cls ? badge(`class ${i.cls}`) : null),
      h('div', { class: 'stack', style: { gap: '6px' } }, lines.map(([k, v]) => copyLine(k, v))),
      !i.hostIsNetwork ? h('div', { class: 'hint', style: { marginTop: '8px' } }, `${f(i.input)} is a host inside this network.`) : null,
      i.maskBinary ? h('div', { style: { marginTop: '10px' } }, h('div', { class: 'field-label' }, 'Mask in binary'),
        h('div', { class: 'rec' }, i.maskBinary)) : null),
    h('div', null,
      card('Split into smaller subnets', h('div', { class: 'row', style: { alignItems: 'center' } }, h('span', null, 'New prefix /'), splitInp), splitOut),
      card('Does an IP belong?', h('div', { class: 'row', style: { alignItems: 'center' } }, memInp, memOut)))));
  doSplit();
}
