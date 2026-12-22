import base64

from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models import Base, RegistrationToken, User, utcnow
from tests.helpers import AUTH_KEY, FakeMailer, bearer, register

EMAIL = "owner@example.com"
OTHER = "other@example.com"
WRONG_KEY = "d3JvbmctYXV0aC1rZXktNDQ0NDQ0NDQ0NDQ0NDQ0NDQ0"

Factory = async_sessionmaker[AsyncSession]


async def fill(client: AsyncClient, factory: Factory, email: str) -> dict[str, object]:
    """An account with a row in every table that can hold one."""
    tokens = await register(client, email)
    item = await client.put(
        "/api/v1/items/11111111-1111-4111-8111-111111111111",
        json={
            "item_type": "login",
            "ciphertext": base64.b64encode(b"ciphertext").decode(),
            "nonce": base64.b64encode(b"n" * 12).decode(),
        },
        headers=bearer(tokens),
    )
    assert item.status_code == 200, item.text
    blob = await client.put(
        "/api/v1/attachments/22222222-2222-4222-8222-222222222222",
        content=b"x" * 64,
        headers={**bearer(tokens), "content-type": "application/octet-stream"},
    )
    assert blob.status_code == 201, blob.text
    async with factory() as session:
        session.add(RegistrationToken(email=email, token_hash="0" * 64, expires_at=utcnow()))
        await session.commit()
    return tokens


async def rows(factory: Factory) -> dict[str, int]:
    async with factory() as session:
        return {
            table.name: (
                await session.execute(select(func.count()).select_from(table))
            ).scalar_one()
            for table in Base.metadata.sorted_tables
        }


async def test_deleting_removes_every_row_and_leaves_other_accounts_alone(
    client: AsyncClient, session_factory: Factory, mailer: FakeMailer
) -> None:
    other = await fill(client, session_factory, OTHER)
    only_other = await rows(session_factory)
    tokens = await fill(client, session_factory, EMAIL)

    response = await client.post(
        "/api/v1/auth/delete", json={"current_auth_key": AUTH_KEY}, headers=bearer(tokens)
    )

    assert response.status_code == 204, response.text
    assert await rows(session_factory) == only_other
    items = await client.get("/api/v1/items", headers=bearer(other))
    assert len(items.json()["items"]) == 1
    assert [(to, subject) for to, subject, _ in mailer.messages] == [
        (EMAIL, "Your MyVault account was deleted")
    ]


async def test_the_wrong_key_or_no_session_deletes_nothing(
    client: AsyncClient, session_factory: Factory, mailer: FakeMailer
) -> None:
    tokens = await fill(client, session_factory, EMAIL)
    before = await rows(session_factory)

    wrong = await client.post(
        "/api/v1/auth/delete", json={"current_auth_key": WRONG_KEY}, headers=bearer(tokens)
    )
    signed_out = await client.post("/api/v1/auth/delete", json={"current_auth_key": AUTH_KEY})

    assert wrong.status_code == 401
    assert signed_out.status_code == 401
    assert await rows(session_factory) == before
    assert mailer.messages == []


async def test_old_tokens_stop_working_and_the_email_can_register_again(
    client: AsyncClient, session_factory: Factory, mailer: FakeMailer
) -> None:
    tokens = await fill(client, session_factory, EMAIL)
    deleted = await client.post(
        "/api/v1/auth/delete", json={"current_auth_key": AUTH_KEY}, headers=bearer(tokens)
    )
    assert deleted.status_code == 204

    assert (await client.get("/api/v1/items", headers=bearer(tokens))).status_code == 401
    refresh = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]}
    )
    assert refresh.status_code == 401

    again = await register(client, EMAIL)
    items = await client.get("/api/v1/items", headers=bearer(again))
    assert items.json()["items"] == []
    async with session_factory() as session:
        assert (await session.execute(select(func.count()).select_from(User))).scalar_one() == 1
