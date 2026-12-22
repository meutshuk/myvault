from fastapi import FastAPI

from app import __version__
from app.config import get_settings
from app.deletion import lifespan
from app.deletion_pages import router as deletion_pages_router
from app.pages import router as pages_router
from app.ratelimit import RateLimitMiddleware
from app.routers import attachments, auth, deletion, devices, items

app = FastAPI(
    title="MyVault Sync API",
    version=__version__,
    description="Zero-knowledge encrypted vault synchronization.",
    lifespan=lifespan,
)

_settings = get_settings()
if _settings.cors_origins:
    from fastapi.middleware.cors import CORSMiddleware

    app.add_middleware(
        CORSMiddleware,
        allow_origins=_settings.cors_origins,
        allow_methods=["*"],
        allow_headers=["*"],
    )

app.add_middleware(RateLimitMiddleware)

app.include_router(pages_router)
app.include_router(deletion_pages_router)
app.include_router(auth.router)
app.include_router(deletion.router)
app.include_router(devices.router)
app.include_router(items.router)
app.include_router(attachments.router)


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "version": __version__}