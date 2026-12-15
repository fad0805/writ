import ipaddress
import json
import logging
import os
import socket
import time
from urllib.parse import urljoin, urlparse

import httpx

from app.config.settings import BASE_URL, DOMAIN
from app.core.federation import federation_allowed

logger = logging.getLogger("writ.http")

WRIT_USER_AGENT = "WRIT/1.0 (+https://daydream.ink)"

_PRIVATE_SUBNETS = [
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.168.0.0/16"),
    ipaddress.ip_network("169.254.0.0/16"),
    ipaddress.ip_network("100.64.0.0/10"),
    ipaddress.ip_network("198.18.0.0/15"),
    ipaddress.ip_network("0.0.0.0/8"),
    ipaddress.ip_network("::1/128"),
    ipaddress.ip_network("fc00::/7"),
    ipaddress.ip_network("fe80::/10"),
    ipaddress.ip_network("::ffff:0:0/96"),
    ipaddress.ip_network("2001:db8::/32"),
]


# 호스트별 DNS 검사 결과 TTL 캐시 — validate_url은 리다이렉트/요청마다 호출되어
# 매번 동기 getaddrinfo를 수행하므로, 같은 호스트는 60초간 재사용한다.
# value = (만료시각, private 여부)
_DNS_RESULT_CACHE: dict[str, tuple[float, bool]] = {}
_DNS_CACHE_TTL = 60.0
_DNS_CACHE_MAX = 4096


def normalize_host(request) -> str:
    """Host 헤더를 공개 도메인으로 정규화한다.

    도커 내부 주소(api:8000/localhost:8000/172.x)가 Host로 오면 CSRF/서명
    검증이 깨질 수 있어, 설정된 DOMAIN으로 치환한다.
    """
    host_header = request.headers.get("Host", "")
    if host_header in ("api:8000", "localhost:8000") or host_header.startswith("172."):
        return DOMAIN
    return host_header


def _dns_resolves_private(host: str) -> bool:
    """Return True if any resolved address of `host` is in a private subnet."""
    now = time.time()
    cached = _DNS_RESULT_CACHE.get(host)
    if cached is not None and cached[0] > now:
        return cached[1]
    is_private = False
    try:
        addrs = socket.getaddrinfo(host, 80, family=socket.AF_UNSPEC)
        for addr in addrs:
            ip = ipaddress.ip_address(addr[4][0])
            for net in _PRIVATE_SUBNETS:
                if ip in net:
                    is_private = True
                    break
            if is_private:
                break
    except (socket.gaierror, OSError, ValueError):
        pass
    if len(_DNS_RESULT_CACHE) >= _DNS_CACHE_MAX:
        _DNS_RESULT_CACHE.clear()
    _DNS_RESULT_CACHE[host] = (now + _DNS_CACHE_TTL, is_private)
    return is_private


def validate_url(url: str) -> bool:
    """Reject URLs pointing to private/internal IPs (SSRF protection)."""
    parsed = urlparse(url)
    host = parsed.hostname or ""
    _SSRF_ALLOWED = {s.strip() for s in os.environ.get("SSRF_ALLOWED_DOMAINS", "").split(",") if s.strip()}
    own_domain = urlparse(BASE_URL).hostname or DOMAIN
    _SSRF_ALLOWED.add(own_domain)
    if host in _SSRF_ALLOWED:
        return True
    if host in ("localhost", "127.0.0.1", "::1", "0.0.0.0"):
        return False
    if host.endswith(".localhost"):
        return False
    if _dns_resolves_private(host):
        return False
    try:
        ip = ipaddress.ip_address(host)
        for net in _PRIVATE_SUBNETS:
            if ip in net:
                return False
    except ValueError:
        pass
    return True


def _read_limited_body(resp, max_size: int, url: str) -> bytes | None:
    """스트리밍 응답을 읽되 max_size를 넘으면 즉시 중단한다."""
    body = bytearray()
    for chunk in resp.iter_bytes():
        body.extend(chunk)
        if len(body) > max_size:
            logger.warning("Response body exceeds %s bytes from %s", max_size, url)
            return None
    return bytes(body)


def safe_fetch(url, timeout=10, max_size=5*1024*1024, headers=None):
    """HTTP GET with redirect validation and streaming size limit."""
    if not validate_url(url):
        return None
    domain = urlparse(url).hostname or ""
    if not federation_allowed(domain):
        logger.info("Federation blocked for domain: %s", domain)
        return None
    client = httpx.Client(follow_redirects=True, timeout=timeout)
    original_send = client.send
    def _validated_send(request, **kwargs):
        if validate_url(str(request.url)):
            return original_send(request, **kwargs)
        raise httpx.InvalidURL(f"Blocked redirect to {request.url}")
    client.send = _validated_send
    try:
        with client.stream("GET", url, headers=headers or {}) as resp:
            if resp.status_code != 200:
                return None
            body = _read_limited_body(resp, max_size, str(resp.url))
            if body is None:
                return None
            # 호출자가 resp.content/.text/.json()을 그대로 쓸 수 있게 캐시한다.
            resp._content = body
            return resp
    except Exception:
        return None
    finally:
        client.close()


def safe_post_json(url, payload, timeout=10, max_size=1024 * 1024, headers=None):
    """HTTP POST JSON with SSRF, redirect, federation, and response-size guards."""
    if not validate_url(url):
        return None
    domain = urlparse(url).hostname or ""
    if not federation_allowed(domain):
        logger.info("Federation blocked for domain: %s", domain)
        return None
    client = httpx.Client(follow_redirects=True, timeout=timeout)
    original_send = client.send

    def _validated_send(request, **kwargs):
        if validate_url(str(request.url)):
            return original_send(request, **kwargs)
        raise httpx.InvalidURL(f"Blocked redirect to {request.url}")

    client.send = _validated_send
    try:
        with client.stream("POST", url, json=payload, headers=headers or {}) as resp:
            if resp.status_code != 200:
                return None
            body = _read_limited_body(resp, max_size, str(resp.url))
            if body is None:
                return None
            return json.loads(body)
    except Exception:
        return None
    finally:
        client.close()


def safe_fetch_status(url, timeout=10, headers=None):
    """Return the HTTP status for a safe GET without downloading the body.

    Unlike ``safe_fetch`` this keeps non-200 responses, which lets callers
    distinguish "gone" (410) from a transient network error. SSRF validation and
    federation checks are identical. Returns ``None`` when the request could not
    be made safely.
    """
    if not validate_url(url):
        return None
    domain = urlparse(url).hostname or ""
    if not federation_allowed(domain):
        logger.info("Federation blocked for domain: %s", domain)
        return None
    client = httpx.Client(follow_redirects=True, timeout=timeout)
    original_send = client.send
    def _validated_send(request, **kwargs):
        if validate_url(str(request.url)):
            return original_send(request, **kwargs)
        raise httpx.InvalidURL(f"Blocked redirect to {request.url}")
    client.send = _validated_send
    try:
        with client.stream("GET", url, headers=headers or {}) as resp:
            return resp.status_code
    except Exception:
        return None
    finally:
        client.close()


def validated_get(url: str, headers: dict | None = None, timeout: int = 15, max_redirects: int = 5, max_size: int = 30 * 1024 * 1024):
    """HTTP GET with SSRF-safe redirect validation and bounded response body size."""
    if not validate_url(url):
        return None
    client = httpx.Client(follow_redirects=False, timeout=timeout)
    try:
        for _ in range(max_redirects + 1):
            with client.stream("GET", url, headers=headers or {}) as resp:
                if resp.status_code in (301, 302, 307, 308):
                    location = resp.headers.get("location", "")
                    if not location:
                        return resp
                    next_url = urljoin(url, location)
                    if not validate_url(next_url):
                        logger.warning("SSRF blocked redirect to %s", next_url)
                        return None
                    url = next_url
                    continue
                body = _read_limited_body(resp, max_size, url)
                if body is None:
                    return None
                resp._content = body
                return resp
        return None
    except Exception:
        return None
    finally:
        client.close()
