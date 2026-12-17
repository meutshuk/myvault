from typing import Any, cast

from httpx import AsyncClient
from starlette.types import Scope

from app.config import get_settings
from app.ratelimit import allow, bucket_for, client_ip, reset


def _scope(
    headers: list[tuple[bytes, bytes]] | None = None,
    client: tuple[str, int] | None = ("10.0.0.1", 123),
) -> Scope:
    scope: dict[str, Any] = {"type": "http", "path": "/", "headers": headers or []}
    if client is not None:
        scope["client"] = client
    return cast(Scope, scope)


def test_bucket_mapping() -> None:
    assert bucket_for("/health") is None
    assert bucket_for("/docs") is None
    assert bucket_for("/api/v1/auth/refresh") == "refresh"
    assert bucket_for("/api/v1/auth/login") == "auth"
    assert bucket_for("/api/v1/auth/prelogin") == "auth"
    assert bucket_for("/api/v1/auth/password") == "auth"
    assert bucket_for("/api/v1/auth/recovery") == "auth"
    assert bucket_for("/api/v1/auth/recover/start") == "auth"
    assert bucket_for("/api/v1/auth/recover/complete") == "auth"
    assert bucket_for("/api/v1/items/abc") == "default"


def test_client_ip_prefers_cloudflare_header() -> None:
    scope = _scope(
        [(b"cf-connecting-ip", b"1.2.3.4"), (b"x-forwarded-for", b"5.6.7.8")]
    )
    assert client_ip(scope, True) == "1.2.3.4"
    assert client_ip(scope, False) == "10.0.0.1"


def test_client_ip_uses_forwarded_for_without_cloudflare() -> None:
    scope = _scope([(b"x-forwarded-for", b"5.6.7.8, 9.9.9.9")])
    assert client_ip(scope, True) == "5.6.7.8"


def test_fixed_window_limits_and_resets() -> None:
    reset()
    assert allow("auth", "1.2.3.4", 1, 60, now=0.0) is True
    assert allow("auth", "1.2.3.4", 1, 60, now=1.0) is False
    assert allow("auth", "1.2.3.4", 1, 60, now=61.0) is True
    reset()


def test_buckets_are_independent() -> None:
    reset()
    assert allow("auth", "1.2.3.4", 1, 60, now=0.0) is True
    assert allow("auth", "1.2.3.4", 1, 60, now=0.5) is False
    assert allow("refresh", "1.2.3.4", 1, 60, now=0.5) is True
    reset()


async def test_health_is_exempt(client: AsyncClient) -> None:
    settings = get_settings()
    settings.rate_limit_enabled = True
    settings.rate_limit_default = 1
    reset()
    try:
        for _ in range(5):
            response = await client.get("/health")
            assert response.status_code == 200
    finally:
        settings.rate_limit_enabled = False
        reset()


async def test_auth_bucket_returns_429(client: AsyncClient) -> None:
    settings = get_settings()
    settings.rate_limit_enabled = True
    settings.rate_limit_auth = 2
    settings.rate_limit_window_seconds = 60
    reset()
    try:
        body = {"email": "user@example.com"}
        first = await client.post("/api/v1/auth/prelogin", json=body)
        second = await client.post("/api/v1/auth/prelogin", json=body)
        third = await client.post("/api/v1/auth/prelogin", json=body)
    finally:
        settings.rate_limit_enabled = False
        reset()

    assert first.status_code == 200
    assert second.status_code == 200
    assert third.status_code == 429
    assert third.headers["retry-after"] == "60"
