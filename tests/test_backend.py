"""Backend unit tests. Run: docker compose run --rm --no-deps kit python -m pytest -q tests"""
import ipaddress
import time

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import HTTPException

from app import auth, intel, safety
from app.netcheck import _tags


class FakeJWKS:
    def __init__(self, key):
        self.key = key

    def get_signing_key_from_jwt(self, token):
        return type("K", (), {"key": self.key.public_key()})()


def _token(key, **over):
    now = int(time.time())
    claims = {"aud": ["AUD1"], "iss": "https://team.example.com", "email": "Owner@Example.com",
              "iat": now, "exp": now + 600, **over}
    return jwt.encode(claims, key, algorithm="RS256")


@pytest.fixture(scope="module")
def key():
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


def test_valid_token_returns_lowercased_email(key):
    email = auth.verify_token(_token(key), team_domain="team.example.com", aud="AUD1", jwks_client=FakeJWKS(key))
    assert email == "owner@example.com"


@pytest.mark.parametrize("over", [{"aud": ["OTHER"]}, {"iss": "https://evil.example.com"},
                                  {"exp": int(time.time()) - 3600}, {"email": ""}])
def test_bad_tokens_rejected(key, over):
    with pytest.raises(auth.AuthError):
        auth.verify_token(_token(key, **over), team_domain="team.example.com", aud="AUD1", jwks_client=FakeJWKS(key))


def test_wrong_signing_key_rejected(key):
    other = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    with pytest.raises(auth.AuthError):
        auth.verify_token(_token(other), team_domain="team.example.com", aud="AUD1", jwks_client=FakeJWKS(key))


def test_missing_team_domain_config_rejected(key):
    with pytest.raises(auth.AuthError):
        auth.verify_token(_token(key), team_domain="", aud="AUD1", jwks_client=FakeJWKS(key))


def test_missing_aud_config_rejected(key):
    with pytest.raises(auth.AuthError):
        auth.verify_token(_token(key), team_domain="team.example.com", aud="", jwks_client=FakeJWKS(key))


@pytest.mark.parametrize("ip,public", [("8.8.8.8", True), ("10.1.2.3", False), ("192.168.1.10", False),
                                       ("100.64.0.1", False), ("127.0.0.1", False), ("169.254.169.254", False),
                                       ("::ffff:192.168.1.1", False), ("2606:4700::1111", True), ("fd00::1", False)])
def test_public_ip_classification(ip, public):
    assert safety.is_public_ip(ipaddress.ip_address(ip)) is public


@pytest.mark.parametrize("raw,clean", [("https://Example.COM/path", "example.com"), ("example.com:8443", "example.com"),
                                       ("user@mail.example.com", "mail.example.com"), ("[2001:db8::1]:443", "2001:db8::1"),
                                       ("bücher.de", "xn--bcher-kva.de")])
def test_clean_host(raw, clean):
    assert safety.clean_host(raw) == clean


@pytest.mark.parametrize("bad", ["not a host", "localhost", "-bad.com", "a" * 300 + ".com"])
def test_clean_host_rejects(bad):
    with pytest.raises(HTTPException):
        safety.clean_host(bad)


def test_resolve_checked_blocks_loopback(monkeypatch):
    with pytest.raises(HTTPException) as exc:
        safety.resolve_checked("127.0.0.1", 80)
    assert exc.value.status_code == 403


def test_vt_limiter_four_per_minute():
    lim = intel.VTLimiter(per_min=4, per_day=500)
    assert [lim.take() for _ in range(4)] == [0, 0, 0, 0]
    assert lim.take() > 0


def test_vt_url_id_is_unpadded_urlsafe_b64():
    assert intel.vt_url_id("http://example.com/") == "aHR0cDovL2V4YW1wbGUuY29tLw"


def test_dmarc_tag_parse():
    assert _tags("v=DMARC1; p=reject; rua=mailto:a@b.com; pct=50") == {
        "v": "DMARC1", "p": "reject", "rua": "mailto:a@b.com", "pct": "50"}
