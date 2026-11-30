"""Kit: a personal toolbox. Static single-page app + a small API for the tools
that need a server (threat-intel keys, DNS/TLS/HTTP probes, Ghostscript/qpdf/OCR).
"""
from __future__ import annotations

import logging
import os
import re
from urllib.parse import quote

from fastapi import FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from starlette.background import BackgroundTask

from app import intel, netcheck, pdfops
from app.auth import PUBLIC_PATHS, check_same_origin, identify
from app.config import settings
from app.safety import clean_host, parse_ip

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("kit")

app = FastAPI(title="Kit", docs_url=None, redoc_url=None, openapi_url=None)

CSP = ("default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; "
       "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; "
       "connect-src 'self' blob: data:; frame-src 'self' blob:; media-src 'self' blob:; object-src 'none'; "
       "base-uri 'none'; form-action 'self'; frame-ancestors 'none'")


@app.middleware("http")
async def gate(request: Request, call_next):
    path = request.url.path
    if path not in PUBLIC_PATHS:
        try:
            request.state.email = identify(request)
            if request.method not in ("GET", "HEAD", "OPTIONS"):
                check_same_origin(request)
        except HTTPException as exc:
            return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)
    resp = await call_next(request)
    resp.headers.setdefault("Content-Security-Policy", CSP)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "no-referrer")
    resp.headers.setdefault("Permissions-Policy", "camera=(self), microphone=(), geolocation=()")
    if path.startswith("/api/"):
        resp.headers["Cache-Control"] = "no-store"
    else:
        # Cross-origin isolation lets ONNX Runtime use threads (SharedArrayBuffer) for the
        # background remover. Everything Kit loads is same-origin, so nothing else changes.
        resp.headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
        resp.headers.setdefault("Cross-Origin-Embedder-Policy", "require-corp")
    return resp


@app.get("/healthz")
async def healthz():
    missing = [b for b in ("qpdf", "gs", "ocrmypdf", "tesseract") if not _which(b)]
    web_ok = os.path.exists(os.path.join(settings().web_dir, "vendor", "pdf-lib.esm.min.js"))
    status = 200 if not missing and web_ok else 503
    return JSONResponse({"ok": status == 200, "missing_binaries": missing, "vendor": web_ok}, status_code=status)


def _which(b: str) -> bool:
    from shutil import which
    return which(b) is not None


_BUILD: str | None = None


def build_id() -> str:
    """A fingerprint of the web files, so open tabs can tell they're running old code."""
    global _BUILD
    if _BUILD is None:
        import hashlib
        h = hashlib.sha256()
        root = settings().web_dir
        for dirpath, dirs, files in sorted(os.walk(root)):
            dirs.sort()
            if os.path.relpath(dirpath, root).split(os.sep)[0] in ("vendor", "models"):
                continue
            for name in sorted(files):
                full = os.path.join(dirpath, name)
                h.update(os.path.relpath(full, root).encode())
                with open(full, "rb") as fh:
                    h.update(fh.read())
        _BUILD = h.hexdigest()[:12]
    return _BUILD


@app.get("/api/version")
async def version():
    return {"build": build_id()}


@app.get("/api/me")
async def me(request: Request):
    s = settings()
    return {"email": request.state.email,
            "keys": {"ipinfo": bool(s.ipinfo_token), "virustotal": bool(s.vt_api_key),
                     "abuseipdb": bool(s.abuseipdb_key), "shodan": bool(s.shodan_key)},
            "allow_private_targets": s.allow_private_targets,
            "client_ip": _client_ip(request)}


def _client_ip(request: Request) -> str | None:
    return (request.headers.get("cf-connecting-ip")
            or (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
            or (request.client.host if request.client else None))


# ---------------------------------------------------------------- intel
HASH_RE = re.compile(r"^(?:[a-f0-9]{32}|[a-f0-9]{40}|[a-f0-9]{64})$")


@app.get("/api/ip")
async def ip_self(request: Request):
    ip = _client_ip(request)
    if not ip:
        raise HTTPException(400, "Could not tell your IP")
    return await intel.lookup_ip(ip)


@app.get("/api/ip/{ip}")
async def ip_lookup(ip: str):
    return await intel.lookup_ip(str(parse_ip(ip)))


@app.get("/api/domain/{domain}")
async def domain_lookup(domain: str):
    return await intel.lookup_domain(clean_host(domain))


@app.get("/api/hash/{h}")
async def hash_lookup(h: str):
    h = h.strip().lower()
    if not HASH_RE.match(h):
        raise HTTPException(400, "Give an MD5, SHA-1 or SHA-256 hash")
    return await intel.lookup_hash(h)


@app.get("/api/url")
async def url_lookup(u: str = Query(..., max_length=4000), scan: bool = False):
    u = u.strip()
    if not re.match(r"^[a-z][a-z0-9+.-]*://", u, re.I):
        u = "http://" + u
    return await intel.lookup_url(u, scan=scan)


@app.get("/api/vt/analysis/{analysis_id}")
async def vt_analysis(analysis_id: str):
    if not re.match(r"^[A-Za-z0-9_=-]{8,200}$", analysis_id):
        raise HTTPException(400, "bad analysis id")
    return await intel.vt_analysis(analysis_id)


# ---------------------------------------------------------------- network
@app.get("/api/dns")
async def dns(name: str = Query(..., max_length=260), types: str = "A,AAAA,MX,TXT,NS", resolver: str = "cloudflare"):
    return await netcheck.dns_lookup(name, types.split(","), resolver)


@app.get("/api/mail")
async def mail(domain: str = Query(..., max_length=260), selectors: str = ""):
    return await netcheck.mail_check(domain, selectors.split(",")[:20])


@app.get("/api/tls")
async def tls(host: str = Query(..., max_length=260), port: int = Query(443, ge=1, le=65535), sni: str | None = None):
    return await netcheck.tls_check(host, port, clean_host(sni) if sni else None)


@app.get("/api/http")
async def http(url: str = Query(..., max_length=4000), method: str = "GET"):
    return await netcheck.http_check(url, method)


# ---------------------------------------------------------------- PDF
def _pdf_response(job: pdfops.Job, name: str, meta: dict | None = None) -> FileResponse:
    stem = re.sub(r"\.pdf$", "", name or "document", flags=re.I)[:120]
    headers = {}
    for k, v in (meta or {}).items():
        if v is not None:
            headers[f"X-Kit-{k.replace('_', '-').title()}"] = quote(str(v))
    return FileResponse(job.out, media_type="application/pdf", filename=f"{stem}.pdf",
                        headers=headers, background=BackgroundTask(job.cleanup))


async def _with_job(file: UploadFile, fn):
    job = await pdfops.receive(file)
    try:
        meta = await fn(job)
    except BaseException:
        job.cleanup()
        raise
    return job, meta


@app.post("/api/pdf/compress")
async def pdf_compress(file: UploadFile = File(...), preset: str = Form("ebook")):
    job, meta = await _with_job(file, lambda j: pdfops.compress(j, preset))
    return _pdf_response(job, f"{(file.filename or "document").removesuffix('.pdf')}-compressed", meta)


@app.post("/api/pdf/protect")
async def pdf_protect(file: UploadFile = File(...), user_password: str = Form(""), owner_password: str = Form(""),
                      allow_print: bool = Form(True), allow_copy: bool = Form(False), allow_modify: bool = Form(False)):
    job, _ = await _with_job(file, lambda j: pdfops.protect(j, user_password, owner_password, allow_print,
                                                            allow_copy, allow_modify))
    return _pdf_response(job, f"{(file.filename or "document").removesuffix('.pdf')}-protected")


@app.post("/api/pdf/unlock")
async def pdf_unlock(file: UploadFile = File(...), password: str = Form("")):
    job, _ = await _with_job(file, lambda j: pdfops.unlock(j, password))
    return _pdf_response(job, f"{(file.filename or "document").removesuffix('.pdf')}-unlocked")


@app.post("/api/pdf/ocr")
async def pdf_ocr(file: UploadFile = File(...), lang: str = Form("eng"), force: bool = Form(False),
                  deskew: bool = Form(False)):
    job, meta = await _with_job(file, lambda j: pdfops.ocr(j, lang, force, deskew))
    return _pdf_response(job, f"{(file.filename or "document").removesuffix('.pdf')}-ocr", meta)


# ---------------------------------------------------------------- static app
WEB = os.path.realpath(settings().web_dir)


@app.get("/{path:path}")
async def static(path: str):
    if path.startswith("api/"):
        raise HTTPException(404, "no such endpoint")
    target = os.path.realpath(os.path.join(WEB, path)) if path else os.path.join(WEB, "index.html")
    if not target.startswith(WEB + os.sep) and target != WEB:
        raise HTTPException(404)
    if os.path.isdir(target) or not os.path.exists(target):
        if "." in os.path.basename(path):  # a missing asset is a 404, not the app shell
            raise HTTPException(404)
        target = os.path.join(WEB, "index.html")
    # No hashed filenames, so everything revalidates (ETag -> 304). Stale HTML pointing at
    # missing assets fails silently; this can't do that.
    resp = FileResponse(target, headers={"Cache-Control": "no-cache"})
    if target.endswith(".mjs"):
        resp.media_type = "text/javascript"
    return resp
