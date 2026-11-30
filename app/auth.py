"""Who is asking: Cloudflare Access JWT validation.

Access sits in front of Kit and adds a signed JWT to every
request it lets through (Cf-Access-Jwt-Assertion header, also the
CF_Authorization cookie). Kit verifies it itself rather than trusting that the
port is only reachable through the tunnel, because /api spends the owner's
VirusTotal / AbuseIPDB / Shodan quota and can make outbound requests.

* signature: RS256 against https://<team>/cdn-cgi/access/certs (cached)
* aud: must contain ACCESS_AUD;  iss: https://<team>;  exp/iat enforced, 60 s leeway
* email: must be in ALLOWED_EMAILS
"""
from __future__ import annotations

import logging
from functools import lru_cache
from urllib.parse import urlsplit

import jwt
from fastapi import HTTPException, Request

from app.config import settings

log = logging.getLogger("kit.auth")

PUBLIC_PATHS = ("/healthz",)


class AuthError(Exception):
    pass


@lru_cache(maxsize=4)
def _jwks_client(team_domain: str) -> jwt.PyJWKClient:
    return jwt.PyJWKClient(f"https://{team_domain}/cdn-cgi/access/certs", cache_keys=True, lifespan=3600)


def verify_token(token: str, *, team_domain: str, aud: str, jwks_client=None) -> str:
    """Return the verified email, or raise AuthError."""
    if not token:
        raise AuthError("no Access token")
    if not team_domain:
        raise AuthError("ACCESS_TEAM_DOMAIN is not configured")
    if not aud:
        raise AuthError("ACCESS_AUD is not configured")
    client = jwks_client or _jwks_client(team_domain)
    try:
        key = client.get_signing_key_from_jwt(token).key
        claims = jwt.decode(
            token, key, algorithms=["RS256"], audience=aud, issuer=f"https://{team_domain}",
            leeway=60, options={"require": ["exp", "iat", "aud", "iss"]},
        )
    except jwt.PyJWTError as exc:
        raise AuthError(f"invalid Access token: {exc}") from exc
    email = str(claims.get("email") or "").strip().lower()
    if not email:
        raise AuthError("Access token has no email (service tokens are not accepted)")
    return email


def identify(request: Request) -> str:
    s = settings()
    if s.dev_user_email:
        return s.dev_user_email
    token = request.headers.get("cf-access-jwt-assertion") or request.cookies.get("CF_Authorization", "")
    try:
        email = verify_token(token, team_domain=s.access_team_domain, aud=s.access_aud)
    except AuthError as exc:
        log.warning("rejected %s: %s", request.url.path, exc)
        raise HTTPException(401, "Sign in through Cloudflare Access to use Kit.") from exc
    if email not in s.allowed_emails:
        log.warning("rejected %s: %s is not in ALLOWED_EMAILS", request.url.path, email)
        raise HTTPException(403, "This account has no Kit access.")
    return email


def check_same_origin(request: Request) -> None:
    """Refuse cross-site POSTs: the Access cookie rides along on any request the
    browser makes to this host, so a POST must come from a Kit page."""
    origin = request.headers.get("origin") or request.headers.get("referer") or ""
    host = request.headers.get("x-forwarded-host") or request.headers.get("host") or ""
    if not origin or urlsplit(origin).netloc != host:
        raise HTTPException(403, "Cross-site request refused.")
