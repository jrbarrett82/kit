"""Settings from the environment (.env). Read once per process."""
from __future__ import annotations

import os
from dataclasses import dataclass
from functools import lru_cache


def _bool(name: str, default: bool = False) -> bool:
    return os.environ.get(name, str(default)).strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Settings:
    access_team_domain: str
    access_aud: str
    allowed_emails: frozenset[str]
    dev_user_email: str          # non-empty = skip Access (local testing only)
    ipinfo_token: str
    vt_api_key: str
    abuseipdb_key: str
    shodan_key: str
    allow_private_targets: bool  # let DNS/TLS/HTTP checks reach LAN / loopback / container IPs
    max_upload_mb: int
    web_dir: str


@lru_cache(maxsize=1)
def settings() -> Settings:
    e = os.environ.get
    return Settings(
        access_team_domain=e("ACCESS_TEAM_DOMAIN", "").strip(),
        access_aud=e("ACCESS_AUD", ""),
        allowed_emails=frozenset(x.strip().lower() for x in e("ALLOWED_EMAILS", "").split(",") if x.strip()),
        dev_user_email=e("DEV_USER_EMAIL", "").strip().lower(),
        ipinfo_token=e("IPINFO_TOKEN", ""),
        vt_api_key=e("VT_API_KEY", ""),
        abuseipdb_key=e("ABUSEIPDB_KEY", ""),
        shodan_key=e("SHODAN_KEY", ""),
        allow_private_targets=_bool("ALLOW_PRIVATE_TARGETS"),
        max_upload_mb=int(e("MAX_UPLOAD_MB", "200")),
        web_dir=e("WEB_DIR", os.path.join(os.path.dirname(os.path.dirname(__file__)), "web")),
    )
