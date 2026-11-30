"""Threat-intel lookups: IP, domain, file hash, URL.

Every source returns the same envelope so the UI can render a card per source:
    {"source": "virustotal", "ok": true, "data": {...}}
    {"source": "abuseipdb", "ok": false, "error": "no API key", "missing_key": true}

Nothing here sends a file anywhere: hash lookups are by hash only, and a URL is
only *submitted* to VirusTotal when the user presses "Scan" (scan=True).
"""
from __future__ import annotations

import asyncio
import base64
import ipaddress
import socket
import time
from collections import deque
from typing import Any

import httpx

from app.config import settings

UA = "kit/1.0 (self-hosted toolbox)"
_client: httpx.AsyncClient | None = None


def client() -> httpx.AsyncClient:
    global _client
    if _client is None:
        _client = httpx.AsyncClient(timeout=httpx.Timeout(12.0, connect=6.0),
                                    headers={"User-Agent": UA}, follow_redirects=True)
    return _client


# ---------------------------------------------------------------- cache + limits
_cache: dict[tuple, tuple[float, Any]] = {}
CACHE_TTL = 15 * 60


def _cached(key: tuple):
    hit = _cache.get(key)
    if hit and time.monotonic() - hit[0] < CACHE_TTL:
        return hit[1]
    return None


def _store(key: tuple, value):
    if len(_cache) > 2000:
        _cache.clear()
    _cache[key] = (time.monotonic(), value)
    return value


class VTLimiter:
    """VirusTotal's free tier: 4 requests/minute, 500/day. Refuse locally instead of
    burning the quota and getting a 429 back."""

    def __init__(self, per_min: int = 4, per_day: int = 500):
        self.per_min, self.per_day = per_min, per_day
        self.minute: deque[float] = deque()
        self.day: deque[float] = deque()

    def take(self) -> float:
        """Return 0 if a request may go now, else seconds to wait."""
        now = time.monotonic()
        while self.minute and now - self.minute[0] >= 60:
            self.minute.popleft()
        while self.day and now - self.day[0] >= 86400:
            self.day.popleft()
        if len(self.day) >= self.per_day:
            return 86400 - (now - self.day[0])
        if len(self.minute) >= self.per_min:
            return 60 - (now - self.minute[0])
        self.minute.append(now)
        self.day.append(now)
        return 0.0


vt_limiter = VTLimiter()


def ok(source: str, data: Any, **extra) -> dict:
    return {"source": source, "ok": True, "data": data, **extra}


def err(source: str, error: str, **extra) -> dict:
    return {"source": source, "ok": False, "error": error, **extra}


async def _get_json(source: str, url: str, *, headers=None, params=None, not_found: str | None = None):
    try:
        r = await client().get(url, headers=headers, params=params)
    except httpx.HTTPError as exc:
        return err(source, f"request failed: {type(exc).__name__}")
    if r.status_code == 404 and not_found is not None:
        return ok(source, None, note=not_found)
    if r.status_code == 429:
        return err(source, "rate limited by the provider (HTTP 429)")
    if r.status_code in (401, 403):
        return err(source, f"rejected the API key (HTTP {r.status_code})")
    if r.status_code >= 400:
        return err(source, f"HTTP {r.status_code}: {r.text[:200]}")
    try:
        return ok(source, r.json())
    except ValueError:
        return err(source, "response was not JSON")


# ---------------------------------------------------------------- VirusTotal
VT = "https://www.virustotal.com/api/v3"


def _vt_engines(attrs: dict) -> list[dict]:
    res = attrs.get("last_analysis_results") or {}
    flagged = [
        {"engine": k, "category": v.get("category"), "result": v.get("result")}
        for k, v in res.items() if v.get("category") in ("malicious", "suspicious")
    ]
    return sorted(flagged, key=lambda x: (x["category"] != "malicious", x["engine"].lower()))


def _vt_common(attrs: dict) -> dict:
    return {
        "stats": attrs.get("last_analysis_stats"),
        "reputation": attrs.get("reputation"),
        "votes": attrs.get("total_votes"),
        "tags": attrs.get("tags") or [],
        "last_analysis_date": attrs.get("last_analysis_date"),
        "flagged": _vt_engines(attrs),
    }


async def _vt(path: str, *, not_found: str, method: str = "GET", data=None) -> dict:
    key = settings().vt_api_key
    if not key:
        return err("virustotal", "no API key (VT_API_KEY)", missing_key=True)
    wait = vt_limiter.take()
    if wait:
        return err("virustotal", f"free-tier limit reached; try again in {int(wait) + 1}s", retry_after=int(wait) + 1)
    try:
        r = await client().request(method, f"{VT}{path}", headers={"x-apikey": key}, data=data)
    except httpx.HTTPError as exc:
        return err("virustotal", f"request failed: {type(exc).__name__}")
    if r.status_code == 404:
        return ok("virustotal", None, note=not_found)
    if r.status_code == 429:
        return err("virustotal", "VirusTotal quota exceeded (HTTP 429)")
    if r.status_code in (401, 403):
        return err("virustotal", f"VirusTotal rejected the key (HTTP {r.status_code})")
    if r.status_code >= 400:
        return err("virustotal", f"HTTP {r.status_code}: {r.text[:200]}")
    return ok("virustotal", r.json().get("data") or {})


def vt_link(kind: str, value: str) -> str:
    return f"https://www.virustotal.com/gui/{kind}/{value}"


# ---------------------------------------------------------------- IP
async def _rdns(ip: str) -> dict:
    try:
        name, aliases, _ = await asyncio.to_thread(socket.gethostbyaddr, ip)
        return ok("rdns", {"ptr": name, "aliases": aliases})
    except (socket.herror, socket.gaierror):
        return ok("rdns", None, note="no PTR record")
    except OSError as exc:
        return err("rdns", str(exc))


async def _ipinfo(ip: str) -> dict:
    tok = settings().ipinfo_token
    r = await _get_json("ipinfo", f"https://ipinfo.io/{ip}/json", params={"token": tok} if tok else None)
    if r["ok"] and not tok:
        r["note"] = "no IPINFO_TOKEN: anonymous, rate-limited"
    return r


async def _internetdb(ip: str) -> dict:
    return await _get_json("shodan", f"https://internetdb.shodan.io/{ip}", not_found="Shodan has no data for this IP")


async def _shodan_host(ip: str) -> dict:
    key = settings().shodan_key
    if not key:
        return await _internetdb(ip)
    r = await _get_json("shodan", f"https://api.shodan.io/shodan/host/{ip}", params={"key": key, "minify": "true"},
                        not_found="Shodan has no data for this IP")
    if not r["ok"]:  # free keys can't always call host/; InternetDB still answers
        fallback = await _internetdb(ip)
        fallback["note"] = f"host API failed ({r['error']}); showing InternetDB"
        return fallback
    d = r["data"] or {}
    if d:
        r["data"] = {k: d.get(k) for k in ("ports", "hostnames", "domains", "org", "isp", "os", "tags", "vulns",
                                           "last_update", "country_name", "city", "asn")}
    return r


async def _abuseipdb(ip: str) -> dict:
    key = settings().abuseipdb_key
    if not key:
        return err("abuseipdb", "no API key (ABUSEIPDB_KEY)", missing_key=True)
    r = await _get_json("abuseipdb", "https://api.abuseipdb.com/api/v2/check",
                        headers={"Key": key, "Accept": "application/json"},
                        params={"ipAddress": ip, "maxAgeInDays": "90"})
    if r["ok"]:
        r["data"] = (r["data"] or {}).get("data")
    return r


def _rdap_entities(entities: list, out: list, depth: int = 0) -> None:
    for ent in entities or []:
        vcard = ent.get("vcardArray") or [None, []]
        props = {p[0]: p[3] for p in vcard[1] if isinstance(p, list) and len(p) >= 4}
        out.append({"roles": ent.get("roles") or [], "handle": ent.get("handle"),
                    "name": props.get("fn") or props.get("org"), "email": props.get("email")})
        if depth < 2:
            _rdap_entities(ent.get("entities"), out, depth + 1)


async def _rdap_ip(ip: str) -> dict:
    r = await _get_json("rdap", f"https://rdap.org/ip/{ip}", not_found="no RDAP record")
    if r["ok"] and r["data"]:
        d = r["data"]
        ents: list = []
        _rdap_entities(d.get("entities"), ents)
        r["data"] = {"name": d.get("name"), "handle": d.get("handle"), "type": d.get("type"),
                     "range": f"{d.get('startAddress')} – {d.get('endAddress')}", "country": d.get("country"),
                     "entities": ents, "port43": d.get("port43")}
    return r


async def _vt_ip(ip: str) -> dict:
    r = await _vt(f"/ip_addresses/{ip}", not_found="VirusTotal has no record of this IP")
    if r["ok"] and r["data"]:
        a = r["data"].get("attributes", {})
        r["data"] = {**_vt_common(a), "as_owner": a.get("as_owner"), "asn": a.get("asn"),
                     "country": a.get("country"), "network": a.get("network")}
    r["link"] = vt_link("ip-address", ip)
    return r


async def lookup_ip(ip: str) -> dict:
    addr = ipaddress.ip_address(ip)
    ip = str(addr)
    if not addr.is_global:
        kind = ("private" if addr.is_private else "loopback" if addr.is_loopback else
                "link-local" if addr.is_link_local else "reserved")
        return {"query": ip, "public": False, "kind": kind, "sources": [await _rdns(ip)]}
    key = ("ip", ip)
    if (hit := _cached(key)) is not None:
        return {**hit, "cached": True}
    sources = await asyncio.gather(_ipinfo(ip), _rdns(ip), _rdap_ip(ip), _shodan_host(ip), _abuseipdb(ip), _vt_ip(ip))
    result = {"query": ip, "public": True, "sources": list(sources)}
    if all(s["ok"] for s in sources if not s.get("missing_key")):
        _store(key, result)
    return result


# ---------------------------------------------------------------- domain
async def _rdap_domain(domain: str) -> dict:
    r = await _get_json("rdap", f"https://rdap.org/domain/{domain}", not_found="no RDAP record (unregistered, or the TLD has no RDAP)")
    if r["ok"] and r["data"]:
        d = r["data"]
        ents: list = []
        _rdap_entities(d.get("entities"), ents)
        events = {e.get("eventAction"): e.get("eventDate") for e in d.get("events") or []}
        r["data"] = {
            "name": d.get("ldhName"), "status": d.get("status") or [],
            "registered": events.get("registration"), "expires": events.get("expiration"),
            "changed": events.get("last changed"),
            "nameservers": [n.get("ldhName") for n in d.get("nameservers") or []],
            "dnssec": (d.get("secureDNS") or {}).get("delegationSigned"),
            "registrar": next((e["name"] for e in ents if "registrar" in e["roles"]), None),
            "abuse": next((e["email"] for e in ents if "abuse" in e["roles"] and e.get("email")), None),
            "entities": ents,
        }
    return r


async def _vt_domain(domain: str) -> dict:
    r = await _vt(f"/domains/{domain}", not_found="VirusTotal has no record of this domain")
    if r["ok"] and r["data"]:
        a = r["data"].get("attributes", {})
        r["data"] = {**_vt_common(a), "categories": a.get("categories") or {}, "creation_date": a.get("creation_date"),
                     "registrar": a.get("registrar"), "popularity": a.get("popularity_ranks") or {}}
    r["link"] = vt_link("domain", domain)
    return r


async def lookup_domain(domain: str) -> dict:
    from app.netcheck import quick_dns  # avoid an import cycle at module load
    key = ("domain", domain)
    if (hit := _cached(key)) is not None:
        return {**hit, "cached": True}
    sources = await asyncio.gather(_rdap_domain(domain), quick_dns(domain), _vt_domain(domain))
    result = {"query": domain, "sources": list(sources)}
    if all(s["ok"] for s in sources if not s.get("missing_key")):
        _store(key, result)
    return result


# ---------------------------------------------------------------- hash
async def lookup_hash(h: str) -> dict:
    key = ("hash", h)
    if (hit := _cached(key)) is not None:
        return {**hit, "cached": True}
    r = await _vt(f"/files/{h}", not_found="VirusTotal has never seen this file")
    if r["ok"] and r["data"]:
        a = r["data"].get("attributes", {})
        ptc = a.get("popular_threat_classification") or {}
        r["data"] = {**_vt_common(a), "name": a.get("meaningful_name"), "names": (a.get("names") or [])[:15],
                     "type": a.get("type_description"), "size": a.get("size"),
                     "md5": a.get("md5"), "sha1": a.get("sha1"), "sha256": a.get("sha256"),
                     "first_seen": a.get("first_submission_date"), "last_seen": a.get("last_submission_date"),
                     "threat_label": ptc.get("suggested_threat_label"),
                     "signature": (a.get("signature_info") or {}).get("product")}
    r["link"] = vt_link("file", h)
    result = {"query": h, "sources": [r]}
    if r["ok"]:
        _store(key, result)
    return result


# ---------------------------------------------------------------- URL
def vt_url_id(url: str) -> str:
    return base64.urlsafe_b64encode(url.encode()).decode().rstrip("=")


async def lookup_url(url: str, scan: bool = False) -> dict:
    if scan:
        r = await _vt("/urls", not_found="", method="POST", data={"url": url})
        if r["ok"]:
            return {"query": url, "submitted": True, "analysis_id": (r["data"] or {}).get("id"), "sources": []}
        return {"query": url, "submitted": False, "sources": [r]}
    uid = vt_url_id(url)
    r = await _vt(f"/urls/{uid}", not_found="VirusTotal has not scanned this URL. Press Scan to submit it.")
    if r["ok"] and r["data"]:
        a = r["data"].get("attributes", {})
        r["data"] = {**_vt_common(a), "final_url": a.get("last_final_url"), "title": a.get("title"),
                     "categories": a.get("categories") or {}, "http_code": a.get("last_http_response_code"),
                     "first_seen": a.get("first_submission_date")}
    r["link"] = vt_link("url", uid)
    return {"query": url, "sources": [r]}


async def vt_analysis(analysis_id: str) -> dict:
    r = await _vt(f"/analyses/{analysis_id}", not_found="no such analysis")
    if r["ok"] and r["data"]:
        a = r["data"].get("attributes", {})
        r["data"] = {"status": a.get("status"), "stats": a.get("stats"),
                     "flagged": [{"engine": k, "category": v.get("category"), "result": v.get("result")}
                                 for k, v in (a.get("results") or {}).items()
                                 if v.get("category") in ("malicious", "suspicious")]}
    return r
