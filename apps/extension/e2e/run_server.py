"""Starts the real sync server for the end-to-end tests: a fresh SQLite file, no email step,
no rate limit. Run from apps/server with: uv run python <this file> <db path> <port>."""
import asyncio
import os
import sys

db_path, port = sys.argv[1], int(sys.argv[2])
os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{db_path}"
os.environ["REQUIRE_EMAIL_VERIFICATION"] = "false"
os.environ["RATE_LIMIT_ENABLED"] = "false"

import uvicorn  # noqa: E402

from app.db import engine  # noqa: E402
from app.models import Base  # noqa: E402


async def create_tables() -> None:
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)


asyncio.run(create_tables())
uvicorn.run("app.main:app", host="127.0.0.1", port=port, log_level="warning")
