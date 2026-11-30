"""Network checks: DNS, mail authentication, TLS certificates, HTTP headers."""
from __future__ import annotations

import asyncio
import base64
import hashlib
import ipaddress
import re
import socket
import ssl
import time
from datetime import datetime, timezone
from urllib.parse import urljoin, urlsplit

import dns.asyncresolver
import dns.exception
import dns.rdatatype
import dns.resolver
import dns.reversename
import httpx
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, ed25519, rsa
from fastapi import HTTPException

from app.intel import UA, err, ok
from app.safety import clean_host, resolve_checked

RESOLVERS = {
    "cloudflare": ["1.1.1.1", "1.0.0.1"],
    "google": ["8.8.8.8", "8.8.4.4"],
    "quad9": ["9.9.9.9", "149.112.112.112"],
    "system": None,
}
DNS_TYPES = ["A", "AAAA", "CNAME", "MX", "TXT", "NS", "SOA", "CAA", "SRV", "PTR", "DS", "DNSKEY", "HTTPS"]


def _resolver(name: str = "cloudflare") -> dns.asyncresolver.Resolver:
    servers = RESOLVERS.get(name, RESOLVERS["cloudflare"])
    if servers is None:
        r = dns.asyncresolver.Resolver()
    else:
        r = dns.asyncresolver.Resolver(configure=False)
        r.nameservers = servers
    r.lifetime = 5.0
    r.timeout = 2.5
    return r


async def _query(res, name: str, rtype: str) -> dict:
    t0 = time.monotonic()
    try:
        ans = await res.resolve(name, rtype, raise_on_no_answer=False)
    except dns.resolver.NXDOMAIN:
        return {"type": rtype, "status": "NXDOMAIN", "records": []}
    except dns.resolver.NoNameservers as exc:
        return {"type": rtype, "status": "SERVFAIL", "records": [], "error": str(exc)[:200]}
    except dns.exception.Timeout:
        return {"type": rtype, "status": "TIMEOUT", "records": []}
    except dns.exception.DNSException as exc:
        return {"type": rtype, "status": "ERROR", "records": [], "error": str(exc)[:200]}
    ms = round((time.monotonic() - t0) * 1000)
    if ans.rrset is None:
        return {"type": rtype, "status": "NOANSWER", "records": [], "ms": ms}
    recs = []
    for rd in ans.rrset:
        if rtype == "TXT":
            value = b"".join(rd.strings).decode("utf-8", "replace")
        else:
            value = rd.to_text()
        recs.append(value)
    out = {"type": rtype, "status": "NOERROR", "ttl": ans.rrset.ttl, "records": recs, "ms": ms}
    if ans.canonical_name and str(ans.canonical_name).rstrip(".") != name.rstrip("."):
        out["cname_chain_to"] = str(ans.canonical_name).rstrip(".")
    return out


async def dns_lookup(name: str, types: list[str], resolver: str = "cloudflare") -> dict:
    name = name.strip().rstrip(".")
    try:
        ip = ipaddress.ip_address(name)
        name = dns.reversename.from_address(str(ip)).to_text().rstrip(".")
        types = ["PTR"]
    except ValueError:
        name = clean_host(name)
    types = [t.upper() for t in types if t.upper() in DNS_TYPES] or ["A", "AAAA", "MX", "TXT", "NS"]
    res = _resolver(resolver)
    results = await asyncio.gather(*(_query(res, name, t) for t in types))
    return {"name": name, "resolver": resolver, "servers": RESOLVERS.get(resolver) or "system", "answers": results}


async def quick_dns(domain: str) -> dict:
    r = await dns_lookup(domain, ["A", "AAAA", "MX", "NS", "TXT"])
    return ok("dns", {a["type"]: a["records"] for a in r["answers"]})


# ---------------------------------------------------------------- mail
COMMON_DKIM_SELECTORS = ["default", "x", "google", "selector1", "selector2", "k1", "k2", "k3", "s1", "s2",
                         "dkim", "mail", "smtp", "mx", "fm1", "fm2", "fm3", "protonmail", "protonmail2",
                         "protonmail3", "zoho", "mandrill", "mailjet", "sendgrid", "s1024", "cm", "everlytic",
                         "mxvault", "sig1", "key1", "20230601", "20221208", "20210112"]
SPF_LOOKUP_MECHS = ("include:", "a", "mx", "ptr", "exists:", "redirect=")


async def _txt(res, name: str) -> list[str]:
    r = await _query(res, name, "TXT")
    return r["records"]


async def _spf_count(res, domain: str, depth: int, seen: set, tree: list) -> int:
    """Count DNS-querying terms the way RFC 7208 §4.6.4 does (limit 10)."""
    if depth > 10 or domain in seen:
        return 0
    seen.add(domain)
    recs = [t for t in await _txt(res, domain) if t.lower().startswith("v=spf1")]
    if not recs:
        tree.append({"domain": domain, "record": None, "depth": depth})
        return 0
    rec = recs[0]
    tree.append({"domain": domain, "record": rec, "depth": depth})
    count = 0
    for term in rec.split()[1:]:
        t = term.lstrip("+-~?").lower()
        if t.startswith("include:"):
            count += 1 + await _spf_count(res, t.split(":", 1)[1], depth + 1, seen, tree)
        elif t.startswith("redirect="):
            count += 1 + await _spf_count(res, t.split("=", 1)[1], depth + 1, seen, tree)
        elif t in ("a", "mx", "ptr") or t.startswith(("a:", "a/", "mx:", "mx/", "ptr:", "exists:")):
            count += 1
    return count


def _tags(record: str) -> dict:
    out = {}
    for part in record.split(";"):
        if "=" in part:
            k, v = part.split("=", 1)
            out[k.strip().lower()] = v.strip()
    return out


def _dkim_key_bits(p: str) -> tuple[str, int | None]:
    try:
        key = serialization.load_der_public_key(base64.b64decode(p + "=" * (-len(p) % 4)))
    except Exception:
        return "unknown", None
    if isinstance(key, rsa.RSAPublicKey):
        return "rsa", key.key_size
    if isinstance(key, ed25519.Ed25519PublicKey):
        return "ed25519", 256
    return type(key).__name__, None


async def mail_check(domain: str, selectors: list[str]) -> dict:
    domain = clean_host(domain)
    res = _resolver("cloudflare")
    findings: list[dict] = []

    def f(level: str, area: str, text: str):
        findings.append({"level": level, "area": area, "text": text})

    # MX
    mx = await _query(res, domain, "MX")
    mx_hosts = []
    for rec in mx["records"]:
        pref, host = rec.split(None, 1)
        mx_hosts.append({"pref": int(pref), "host": host.rstrip(".")})
    mx_hosts.sort(key=lambda m: m["pref"])
    if not mx_hosts:
        f("bad" if mx["status"] in ("NOERROR", "NOANSWER") else "warn", "MX",
          f"No MX records ({mx['status']}): this domain cannot receive mail")
    elif len(mx_hosts) == 1 and mx_hosts[0]["host"] in ("", "."):
        f("ok", "MX", "Null MX (RFC 7505): domain explicitly accepts no mail")
    else:
        f("ok", "MX", f"{len(mx_hosts)} MX host(s)")

    # SPF
    txts = await _txt(res, domain)
    spfs = [t for t in txts if t.lower().startswith("v=spf1")]
    spf = {"records": spfs}
    if not spfs:
        f("bad", "SPF", "No SPF record: anyone can claim to send as this domain")
    elif len(spfs) > 1:
        f("bad", "SPF", f"{len(spfs)} SPF records: receivers treat this as a permanent error")
    else:
        tree: list = []
        n = await _spf_count(res, domain, 0, set(), tree)
        spf.update(lookups=n, tree=tree)
        allq = re.search(r"([+\-~?]?)all\b", spfs[0])
        q = allq.group(1) if allq else None
        spf["all"] = (q or "+") + "all" if allq else None
        if n > 10:
            f("bad", "SPF", f"{n} DNS lookups (limit is 10): SPF will fail with permerror")
        elif n >= 8:
            f("warn", "SPF", f"{n} DNS lookups, close to the limit of 10")
        else:
            f("ok", "SPF", f"{n} DNS lookup(s)")
        if q in (None, "+", ""):
            f("bad" if allq else "warn", "SPF", "No restrictive 'all': ends with " + (spf["all"] or "nothing") + " (use -all or ~all)")
        elif q == "?":
            f("warn", "SPF", "?all (neutral) gives no protection")
        else:
            f("ok", "SPF", f"ends with {spf['all']}")

    # DMARC
    dm_recs = [t for t in await _txt(res, f"_dmarc.{domain}") if t.lower().startswith("v=dmarc1")]
    dmarc: dict = {"records": dm_recs}
    if not dm_recs:
        labels = domain.split(".")
        if len(labels) > 2:
            org = ".".join(labels[-2:])
            parent = [t for t in await _txt(res, f"_dmarc.{org}") if t.lower().startswith("v=dmarc1")]
            if parent:
                dmarc["inherited_from"] = org
                dm_recs = parent
                dmarc["records"] = parent
                f("ok", "DMARC", f"No record here; inherits from {org} (sp= applies)")
    if not dm_recs:
        f("bad", "DMARC", "No DMARC record")
    else:
        tags = _tags(dm_recs[0])
        dmarc["tags"] = tags
        p = tags.get("sp" if dmarc.get("inherited_from") and "sp" in tags else "p", "").lower()
        if p == "reject":
            f("ok", "DMARC", "policy reject")
        elif p == "quarantine":
            f("ok", "DMARC", "policy quarantine")
        elif p == "none":
            f("warn", "DMARC", "policy none: monitoring only, spoofed mail is still delivered")
        else:
            f("bad", "DMARC", f"invalid or missing p= ({p or 'none given'})")
        if tags.get("pct") and tags["pct"] != "100":
            f("warn", "DMARC", f"pct={tags['pct']}: policy only applies to part of the mail")
        if not tags.get("rua"):
            f("warn", "DMARC", "no rua=: you get no aggregate reports")

    # DKIM
    sels = list(dict.fromkeys([s.strip() for s in selectors if s.strip()] + COMMON_DKIM_SELECTORS))

    async def probe(sel: str):
        recs = await _txt(res, f"{sel}._domainkey.{domain}")
        recs = [r for r in recs if "p=" in r]
        if not recs:
            return None
        tags = _tags(recs[0])
        p = tags.get("p", "")
        ktype, bits = _dkim_key_bits(p) if p else ("revoked", None)
        return {"selector": sel, "key_type": tags.get("k", ktype if ktype != "unknown" else "rsa"),
                "bits": bits, "revoked": not p, "record": recs[0][:300]}

    dkim = [d for d in await asyncio.gather(*(probe(s) for s in sels)) if d]
    if not dkim:
        f("warn", "DKIM", "No DKIM key at the common selectors. Add your selector (from a message's DKIM-Signature s= tag) to check it")
    for d in dkim:
        if d["revoked"]:
            f("warn", "DKIM", f"selector {d['selector']}: key revoked (empty p=)")
        elif d["key_type"] == "rsa" and d["bits"] and d["bits"] < 1024:
            f("bad", "DKIM", f"selector {d['selector']}: RSA {d['bits']}-bit is too weak")
        elif d["key_type"] == "rsa" and d["bits"] == 1024:
            f("warn", "DKIM", f"selector {d['selector']}: RSA 1024-bit; 2048 is recommended")
        else:
            f("ok", "DKIM", f"selector {d['selector']}: {d['key_type']} {d['bits'] or ''}".strip())

    # MTA-STS / TLS-RPT / BIMI
    sts = [t for t in await _txt(res, f"_mta-sts.{domain}") if t.lower().startswith("v=stsv1")]
    mta_sts: dict = {"record": sts[0] if sts else None}
    if sts:
        try:
            resolve_checked(f"mta-sts.{domain}", 443)
            async with httpx.AsyncClient(timeout=8, headers={"User-Agent": UA}) as c:
                r = await c.get(f"https://mta-sts.{domain}/.well-known/mta-sts.txt")
            mta_sts["policy"] = r.text[:1000] if r.status_code == 200 else None
            mode = re.search(r"mode:\s*(\w+)", r.text or "")
            mta_sts["mode"] = mode.group(1) if mode else None
            if r.status_code != 200:
                f("bad", "MTA-STS", f"record present but policy file returned HTTP {r.status_code}")
            else:
                f("ok" if mta_sts["mode"] == "enforce" else "warn", "MTA-STS", f"mode {mta_sts['mode']}")
        except (httpx.HTTPError, HTTPException) as exc:
            f("bad", "MTA-STS", f"record present but the policy file could not be fetched ({getattr(exc, 'detail', type(exc).__name__)})")
    else:
        f("info", "MTA-STS", "not configured (optional)")
    tlsrpt = [t for t in await _txt(res, f"_smtp._tls.{domain}") if t.lower().startswith("v=tlsrptv1")]
    bimi = [t for t in await _txt(res, f"default._bimi.{domain}") if t.lower().startswith("v=bimi1")]
    f("info", "TLS-RPT", "configured" if tlsrpt else "not configured (optional)")
    f("info", "BIMI", "configured" if bimi else "not configured (optional)")

    order = {"bad": 0, "warn": 1, "ok": 2, "info": 3}
    score = sum({"bad": 0, "warn": 1, "ok": 2}.get(x["level"], 0) for x in findings if x["level"] != "info")
    total = 2 * sum(1 for x in findings if x["level"] != "info")
    return {"domain": domain, "mx": mx_hosts, "spf": spf, "dmarc": dmarc, "dkim": dkim, "mta_sts": mta_sts,
            "tlsrpt": tlsrpt, "bimi": bimi, "score": round(100 * score / total) if total else 0,
            "findings": sorted(findings, key=lambda x: order[x["level"]])}


# ---------------------------------------------------------------- TLS
def _name(n: x509.Name) -> str:
    return n.rfc4514_string()


def _cert_info(der: bytes) -> dict:
    c = x509.load_der_x509_certificate(der)
    pub = c.public_key()
    if isinstance(pub, rsa.RSAPublicKey):
        key = f"RSA {pub.key_size}"
    elif isinstance(pub, ec.EllipticCurvePublicKey):
        key = f"EC {pub.curve.name}"
    elif isinstance(pub, ed25519.Ed25519PublicKey):
        key = "Ed25519"
    else:
        key = type(pub).__name__
    try:
        sans = c.extensions.get_extension_for_class(x509.SubjectAlternativeName).value
        san_list = [str(v) for v in sans.get_values_for_type(x509.DNSName)] + \
                   [str(v) for v in sans.get_values_for_type(x509.IPAddress)]
    except x509.ExtensionNotFound:
        san_list = []
    nb, na = c.not_valid_before_utc, c.not_valid_after_utc
    now = datetime.now(timezone.utc)
    try:
        sig = c.signature_hash_algorithm.name if c.signature_hash_algorithm else "none"
    except Exception:
        sig = "unknown"
    return {
        "subject": _name(c.subject), "issuer": _name(c.issuer), "serial": format(c.serial_number, "X"),
        "not_before": nb.isoformat(), "not_after": na.isoformat(), "days_left": (na - now).days,
        "expired": now > na, "not_yet_valid": now < nb, "sans": san_list, "key": key,
        "signature_hash": sig, "self_signed": c.issuer == c.subject,
        "sha256": c.fingerprint(hashes.SHA256()).hex(":").upper(),
        "sha1": c.fingerprint(hashes.SHA1()).hex(":").upper(),
    }


def _tls_probe(host: str, addr: str, port: int, sni: str) -> dict:
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    t0 = time.monotonic()
    with socket.create_connection((addr, port), timeout=8) as raw:
        with ctx.wrap_socket(raw, server_hostname=sni) as s:
            ms = round((time.monotonic() - t0) * 1000)
            chain = s.get_unverified_chain() or []
            ders = [c.public_bytes(ssl._ssl.ENCODING_DER) if hasattr(c, "public_bytes") else c for c in chain]
            if not ders:
                ders = [s.getpeercert(binary_form=True)]
            info = {"protocol": s.version(), "cipher": s.cipher()[0], "bits": s.cipher()[2],
                    "alpn": s.selected_alpn_protocol(), "handshake_ms": ms}
    # separate, verifying handshake: is this chain trusted for this name?
    vctx = ssl.create_default_context()
    try:
        with socket.create_connection((addr, port), timeout=8) as raw:
            with vctx.wrap_socket(raw, server_hostname=sni):
                pass
        info["trusted"], info["verify_error"] = True, None
    except ssl.SSLCertVerificationError as exc:
        info["trusted"], info["verify_error"] = False, exc.verify_message or str(exc)
    except (ssl.SSLError, OSError) as exc:
        info["trusted"], info["verify_error"] = False, str(exc)
    info["chain"] = [_cert_info(d) for d in ders]
    return info


async def tls_check(host: str, port: int = 443, sni: str | None = None) -> dict:
    host = clean_host(host)
    addrs = resolve_checked(host, port)
    addr = next((a for a in addrs if ":" not in a), addrs[0])
    try:
        info = await asyncio.to_thread(_tls_probe, host, addr, port, sni or host)
    except (OSError, ssl.SSLError) as exc:
        raise HTTPException(502, f"TLS handshake with {host}:{port} failed: {exc}") from exc
    leaf = info["chain"][0] if info["chain"] else {}
    findings = []
    if leaf.get("expired"):
        findings.append({"level": "bad", "text": "Certificate has expired"})
    elif leaf.get("days_left", 999) < 14:
        findings.append({"level": "warn", "text": f"Expires in {leaf['days_left']} days"})
    if not info["trusted"]:
        findings.append({"level": "bad", "text": f"Not trusted: {info['verify_error']}"})
    if info["protocol"] in ("TLSv1", "TLSv1.1", "SSLv3"):
        findings.append({"level": "bad", "text": f"Obsolete protocol {info['protocol']}"})
    if leaf.get("signature_hash") in ("sha1", "md5"):
        findings.append({"level": "bad", "text": f"Weak signature hash {leaf['signature_hash']}"})
    if not findings:
        findings.append({"level": "ok", "text": f"Trusted, {leaf.get('days_left')} days left, {info['protocol']}"})
    return {"host": host, "port": port, "address": addr, "addresses": addrs, **info, "findings": findings}


# ---------------------------------------------------------------- HTTP
SECURITY_HEADERS = {
    "strict-transport-security": "HSTS forces HTTPS on return visits",
    "content-security-policy": "CSP limits where scripts and content can load from",
    "x-content-type-options": "nosniff stops MIME sniffing",
    "x-frame-options": "blocks clickjacking (or use CSP frame-ancestors)",
    "referrer-policy": "controls how much of the URL leaks in Referer",
    "permissions-policy": "limits camera, mic, geolocation and other APIs",
}


async def _one_hop(url: str, method: str) -> dict:
    u = urlsplit(url)
    if u.scheme not in ("http", "https"):
        raise HTTPException(400, f"Only http and https URLs are supported (got {u.scheme or 'none'})")
    host = clean_host(u.hostname or "")
    port = u.port or (443 if u.scheme == "https" else 80)
    addrs = resolve_checked(host, port)
    addr = next((a for a in addrs if ":" not in a), addrs[0])
    netloc_ip = f"[{addr}]" if ":" in addr else addr
    pinned = f"{u.scheme}://{netloc_ip}:{port}{u.path or '/'}" + (f"?{u.query}" if u.query else "")
    host_header = host if (u.port is None) else f"{host}:{port}"
    headers = {"Host": host_header, "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) kit-header-check",
               "Accept": "*/*"}
    ext = {"sni_hostname": host} if u.scheme == "https" else {}
    tls_error = None
    t0 = time.monotonic()
    for verify in (True, False):
        try:
            async with httpx.AsyncClient(verify=verify, timeout=10, follow_redirects=False) as c:
                req = c.build_request(method, pinned, headers=headers, extensions=ext)
                r = await c.send(req, stream=True)
                await r.aclose()
            break
        except httpx.ConnectError as exc:
            if verify and u.scheme == "https" and ("CERTIFICATE" in str(exc).upper() or "SSL" in str(exc).upper()):
                tls_error = str(exc)[:300]
                continue
            raise HTTPException(502, f"Could not connect to {host}:{port}: {exc}") from exc
        except httpx.HTTPError as exc:
            raise HTTPException(502, f"Request to {host} failed: {type(exc).__name__}: {exc}") from exc
    return {"url": url, "status": r.status_code, "reason": r.reason_phrase, "address": addr,
            "ms": round((time.monotonic() - t0) * 1000), "http_version": r.http_version,
            "headers": [[k, v] for k, v in r.headers.multi_items()], "tls_error": tls_error}


def _cookie_flags(raw: str) -> dict:
    parts = [p.strip() for p in raw.split(";")]
    name = parts[0].split("=", 1)[0]
    attrs = {p.split("=", 1)[0].lower(): (p.split("=", 1)[1] if "=" in p else True) for p in parts[1:]}
    return {"name": name, "secure": "secure" in attrs, "httponly": "httponly" in attrs,
            "samesite": attrs.get("samesite"), "raw": raw[:300]}


async def http_check(url: str, method: str = "GET") -> dict:
    url = url.strip()
    if not re.match(r"^[a-z]+://", url, re.I):
        url = "https://" + url
    method = method.upper() if method.upper() in ("GET", "HEAD") else "GET"
    hops = []
    for _ in range(10):
        hop = await _one_hop(url, method)
        hops.append(hop)
        loc = next((v for k, v in hop["headers"] if k.lower() == "location"), None)
        if hop["status"] in (301, 302, 303, 307, 308) and loc:
            url = urljoin(url, loc)
            continue
        break
    final = hops[-1]
    hdrs = {}
    for k, v in final["headers"]:
        hdrs.setdefault(k.lower(), []).append(v)
    sec = []
    for name, why in SECURITY_HEADERS.items():
        present = name in hdrs
        if name == "x-frame-options" and not present:
            csp = " ".join(hdrs.get("content-security-policy", []))
            if "frame-ancestors" in csp:
                present = True
        sec.append({"header": name, "present": present, "value": "; ".join(hdrs.get(name, [])) or None, "why": why})
    if urlsplit(final["url"]).scheme != "https":
        sec = [s for s in sec if s["header"] != "strict-transport-security"]
    cookies = [_cookie_flags(c) for _, c in [(k, v) for k, v in final["headers"] if k.lower() == "set-cookie"]]
    leaks = [{"header": h, "value": "; ".join(hdrs[h])} for h in ("server", "x-powered-by", "x-aspnet-version", "via")
             if h in hdrs]
    grade_pts = sum(1 for s in sec if s["present"])
    return {"hops": hops, "final": final, "security": sec, "cookies": cookies, "disclosure": leaks,
            "score": f"{grade_pts}/{len(sec)}"}
