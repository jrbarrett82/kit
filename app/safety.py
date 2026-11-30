"""Target validation for anything Kit fetches on the user's behalf (TLS, HTTP).

Kit usually runs inside a private network, so an unchecked "fetch this URL" is a way
to reach everything else on it. Hostnames are resolved once, every
address is checked, and the connection is pinned to a checked address so a DNS
rebind between check and connect can't redirect it.
"""
from __future__ import annotations

import ipaddress
import re
import socket

from fastapi import HTTPException

from app.config import settings

HOST_RE = re.compile(r"^(?=.{1,253}$)(?!-)[A-Za-z0-9-]{1,63}(?<!-)(\.(?!-)[A-Za-z0-9-]{1,63}(?<!-))*\.?$")


def is_public_ip(ip: ipaddress._BaseAddress) -> bool:
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return ip.is_global and not ip.is_multicast


def parse_ip(value: str) -> ipaddress._BaseAddress:
    try:
        return ipaddress.ip_address(value.strip().strip("[]"))
    except ValueError as exc:
        raise HTTPException(400, f"Not an IP address: {value!r}") from exc


def clean_host(value: str) -> str:
    v = value.strip().lower().rstrip(".")
    v = re.sub(r"^[a-z]+://", "", v).split("/")[0].split("@")[-1]
    if v.startswith("["):  # [v6]:port
        v = v[1:].split("]")[0]
    elif v.count(":") == 1:
        v = v.split(":")[0]
    try:
        ipaddress.ip_address(v)
        return v
    except ValueError:
        pass
    try:
        v = v.encode("idna").decode("ascii")
    except UnicodeError as exc:
        raise HTTPException(400, f"Not a valid hostname: {value!r}") from exc
    if not HOST_RE.match(v) or "." not in v:
        raise HTTPException(400, f"Not a valid hostname: {value!r}")
    return v


def resolve_checked(host: str, port: int) -> list[str]:
    """Resolve host and return its addresses, refusing non-public ones unless allowed."""
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise HTTPException(422, f"Could not resolve {host}: {exc.strerror}") from exc
    addrs = list(dict.fromkeys(i[4][0] for i in infos))
    if not settings().allow_private_targets:
        bad = [a for a in addrs if not is_public_ip(ipaddress.ip_address(a))]
        if bad:
            raise HTTPException(
                403, f"{host} resolves to a private or reserved address ({', '.join(bad)}). "
                     "Set ALLOW_PRIVATE_TARGETS=true in kit/.env to check internal hosts.")
    return addrs
