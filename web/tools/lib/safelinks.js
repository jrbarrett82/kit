// Unwrap email-security and redirect wrappers back to the real URL: Microsoft Safe Links,
// Proofpoint URL Defense v1/v2/v3, Barracuda, Sophos, Google, Facebook, LinkedIn, Slack.
// Pure string work: never fetches anything. Tested by tests/netx.test.mjs.

const B64_RUNS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function b64urlToUtf8(s) {
  let t = s.replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '');
  while (t.length % 4) t += '=';
  const bin = typeof atob === 'function' ? atob(t) : Buffer.from(t, 'base64').toString('binary');
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

const safeDecode = s => { try { return decodeURIComponent(s); } catch { return s; } };

/** Proofpoint v3: https://urldefense.com/v3/__URL__;BASE64!!...$ — `*` takes one character from
 *  the decoded bytes, `**X` takes a run whose length is X's index in B64_RUNS + 2. */
export function decodeProofpointV3(url) {
  const m = url.match(/\/v3\/__(.+?)__;(.*?)!/);
  if (!m) return null;
  const encoded = safeDecode(m[1]);
  const chars = Array.from(m[2] ? b64urlToUtf8(m[2]) : '');
  let i = 0;
  return encoded.replace(/\*(\*.)?/g, tok => {
    if (tok === '*') return chars[i++] ?? '';
    const len = B64_RUNS.indexOf(tok[2]) + 2;
    const run = chars.slice(i, i + len).join('');
    i += len;
    return run;
  });
}

function param(url, ...names) {
  let u;
  try { u = new URL(url); } catch { return null; }
  for (const n of names) { const v = u.searchParams.get(n); if (v) return v; }
  return null;
}

/** One layer. Returns {kind, url} (decoded), {kind, error} (wrapped but not decodable), or null. */
export function decodeOnce(raw) {
  const url = raw.trim();
  let host = '', path = '';
  try { const u = new URL(url); host = u.hostname.toLowerCase(); path = u.pathname; } catch { return null; }

  if (/(^|\.)safelinks\.protection\.(outlook\.com|office365\.us|apps\.mil|outlook\.cn)$/.test(host)) {
    const v = param(url, 'url');
    return v ? { kind: 'Microsoft Safe Links', url: v } : { kind: 'Microsoft Safe Links', error: 'No url= parameter' };
  }
  if (host === 'urldefense.com' || host === 'urldefense.proofpoint.com' || host.endsWith('.urldefense.com')) {
    if (path.startsWith('/v3/')) {
      const v = decodeProofpointV3(url);
      return v ? { kind: 'Proofpoint v3', url: v } : { kind: 'Proofpoint v3', error: 'Malformed v3 link' };
    }
    if (path.startsWith('/v2/')) {
      const u = param(url, 'u');
      return u ? { kind: 'Proofpoint v2', url: safeDecode(u.replace(/-/g, '%').replace(/_/g, '/')) } : { kind: 'Proofpoint v2', error: 'No u= parameter' };
    }
    if (path.startsWith('/v1/')) {
      const u = param(url, 'u');
      return u ? { kind: 'Proofpoint v1', url: u } : { kind: 'Proofpoint v1', error: 'No u= parameter' };
    }
  }
  if (host === 'linkprotect.cudasvc.com') {
    const v = param(url, 'a');
    return v ? { kind: 'Barracuda', url: v } : { kind: 'Barracuda', error: 'No a= parameter' };
  }
  if (/(^|\.)protection\.sophos\.com$/.test(host)) {
    const v = param(url, 'u');
    if (v) { try { return { kind: 'Sophos', url: b64urlToUtf8(v) }; } catch { /* fallthrough */ } }
    return { kind: 'Sophos', error: 'No decodable u= parameter' };
  }
  if (/(^|\.)mimecast(protect)?\.com$/.test(host) && /^\/s\//.test(path)) {
    return { kind: 'Mimecast', error: 'Mimecast links are opaque tokens; only Mimecast knows the target. Not fetched.' };
  }
  if (host === 'secure-web.cisco.com') {
    return { kind: 'Cisco Secure Email', error: 'Encrypted by Cisco; only the gateway can decode it. Not fetched.' };
  }
  if (/^(www\.)?google\.[a-z.]+$/.test(host) && path === '/url') {
    const v = param(url, 'q', 'url');
    return v ? { kind: 'Google redirect', url: v } : null;
  }
  if (/^(l|lm)\.facebook\.com$/.test(host) || (/(^|\.)facebook\.com$/.test(host) && path === '/l.php')) {
    const v = param(url, 'u');
    return v ? { kind: 'Facebook redirect', url: v } : null;
  }
  if (/(^|\.)linkedin\.com$/.test(host) && /^\/(redir\/redirect|safety\/go)/.test(path)) {
    const v = param(url, 'url');
    return v ? { kind: 'LinkedIn redirect', url: v } : null;
  }
  if (host === 'slack-redir.net') {
    const v = param(url, 'url');
    return v ? { kind: 'Slack redirect', url: v } : null;
  }
  return null;
}

/** Peel every layer (wrappers nest, e.g. Safe Links around Proofpoint). */
export function unwrap(raw, maxDepth = 8) {
  let url = raw.trim();
  const layers = [];
  for (let i = 0; i < maxDepth; i++) {
    const r = decodeOnce(url);
    if (!r) break;
    layers.push(r.kind);
    if (r.error) return { url, layers, error: r.error, kind: r.kind };
    if (r.url === url) break;
    url = r.url;
  }
  return { url, layers };
}

/** URLs in free text (email bodies, HTML source). Trailing sentence punctuation is dropped,
 *  but Proofpoint v3's closing `$` is kept. */
export function extractUrls(text) {
  const out = [], seen = new Set();
  const t = String(text).replace(/&amp;/g, '&');
  for (const m of t.matchAll(/https?:\/\/[^\s<>"'`]+/gi)) {
    let u = m[0];
    if (/\/v3\/__/.test(u)) { const end = u.indexOf('$'); if (end > 0) u = u.slice(0, end + 1); }
    else u = u.replace(/[.,;:!?)\]}>]+$/, '');
    if (!seen.has(u)) { seen.add(u); out.push(u); }
  }
  return out;
}

/** hxxps://example[.]com/path — safe to paste into tickets and chat. */
export function defangUrl(u) {
  return u.replace(/^http/i, m => (m[0] === 'H' ? 'HXXP' : 'hxxp')).replace(/^(\w+:\/\/)([^/?#]+)/, (all, s, host) => s + host.replace(/\./g, '[.]'));
}
