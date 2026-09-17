import time
from dataclasses import dataclass
from typing import cast

from starlette import status
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from app.config import Settings, get_settings


@dataclass
class _Window:
    start: float
    count: int


_windows: dict[tuple[str, str], _Window] = {}


def allow(
    bucket: str,
    key: str,
    limit: int,
    window_seconds: int,
    *,
    now: float | None = None,
) -> bool:
    moment = time.monotonic() if now is None else now
    entry = _windows.get((bucket, key))
    if entry is None or moment - entry.start >= window_seconds:
        _windows[(bucket, key)] = _Window(start=moment, count=1)
        return True
    if entry.count >= limit:
        return False
    entry.count += 1
    return True


def reset() -> None:
    _windows.clear()


def bucket_for(path: str) -> str | None:
    if path == "/health":
        return None
    if path == "/api/v1/auth/refresh":
        return "refresh"
    if path.startswith("/api/v1/auth/"):
        return "auth"
    if path.startswith("/api/"):
        return "default"
    return None


def limits(settings: Settings) -> dict[str, int]:
    return {
        "auth": settings.rate_limit_auth,
        "refresh": settings.rate_limit_refresh,
        "default": settings.rate_limit_default,
    }


def _headers(scope: Scope) -> dict[str, str]:
    raw = cast(list[tuple[bytes, bytes]], scope.get("headers", []))
    return {
        name.decode("latin-1").lower(): value.decode("latin-1") for name, value in raw
    }


def client_ip(scope: Scope, trust_proxy: bool) -> str:
    if trust_proxy:
        headers = _headers(scope)
        connecting = headers.get("cf-connecting-ip")
        if connecting:
            return connecting.strip()
        forwarded = headers.get("x-forwarded-for")
        if forwarded:
            first = forwarded.split(",")[0].strip()
            if first:
                return first
    client = scope.get("client")
    if isinstance(client, (tuple, list)) and client:
        return str(client[0])
    return "unknown"


class RateLimitMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        settings = get_settings()
        if settings.rate_limit_enabled:
            bucket = bucket_for(str(scope.get("path", "")))
            if bucket is not None:
                limit = limits(settings)[bucket]
                key = client_ip(scope, settings.trust_proxy)
                if not allow(bucket, key, limit, settings.rate_limit_window_seconds):
                    response = JSONResponse(
                        {"detail": "rate limit exceeded"},
                        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                        headers={"Retry-After": str(settings.rate_limit_window_seconds)},
                    )
                    await response(scope, receive, send)
                    return

        await self.app(scope, receive, send)
