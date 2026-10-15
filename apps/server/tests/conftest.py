from collections.abc import AsyncIterator, Iterator

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.pool import StaticPool

from app.config import get_settings
from app.db import get_session
from app.mailer import get_mailer
from app.main import app
from app.models import Base
from app.ratelimit import reset as reset_rate_limit
from tests.helpers import FakeMailer


@pytest.fixture(autouse=True)
def _rate_limit_off() -> Iterator[None]:
    settings = get_settings()
    previous = settings.rate_limit_enabled
    settings.rate_limit_enabled = False
    reset_rate_limit()
    yield
    settings.rate_limit_enabled = previous
    reset_rate_limit()


@pytest.fixture(autouse=True)
def _verification_off() -> Iterator[None]:
    settings = get_settings()
    previous = settings.require_email_verification
    settings.require_email_verification = False
    yield
    settings.require_email_verification = previous


@pytest.fixture
def mailer() -> Iterator[FakeMailer]:
    fake = FakeMailer()
    app.dependency_overrides[get_mailer] = lambda: fake
    yield fake
    app.dependency_overrides.pop(get_mailer, None)


@pytest.fixture
def verification_enabled() -> Iterator[None]:
    settings = get_settings()
    previous = settings.require_email_verification
    settings.require_email_verification = True
    yield
    settings.require_email_verification = previous


@pytest.fixture
async def engine() -> AsyncIterator[AsyncEngine]:
    engine = create_async_engine(
        "sqlite+aiosqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    yield engine
    await engine.dispose()


@pytest.fixture
def session_factory(engine: AsyncEngine) -> async_sessionmaker[AsyncSession]:
    return async_sessionmaker(engine, expire_on_commit=False)


@pytest.fixture
async def client(session_factory: async_sessionmaker[AsyncSession]) -> AsyncIterator[AsyncClient]:
    async def override_get_session() -> AsyncIterator[AsyncSession]:
        async with session_factory() as session:
            yield session

    app.dependency_overrides[get_session] = override_get_session
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as http:
        yield http
    app.dependency_overrides.clear()