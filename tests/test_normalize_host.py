"""Host normalization for signatures/CSRF behind Next.js rewrites."""

from starlette.requests import Request

from app.config.settings import DOMAIN
from app.utils.http import normalize_host


def _request(host: str) -> Request:
    return Request({
        "type": "http",
        "method": "POST",
        "path": "/users/test/inbox",
        "headers": [(b"host", host.encode())],
    })


def test_loopback_hosts_normalize_to_public_domain():
    for host in (
        "localhost:8000",
        "localhost:8001",
        "127.0.0.1:8000",
        "127.0.0.1:8001",
        "[::1]:8001",
        "0.0.0.0:8000",
        "api:8000",
    ):
        assert normalize_host(_request(host)) == DOMAIN


def test_public_host_is_unchanged():
    assert normalize_host(_request("writ.example.com")) == "writ.example.com"
