import base64
import uuid

from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models import Item, User
from tests.helpers import AUTH_KEY, bearer, register

FORBIDDEN_COLUMNS = {"password", "plaintext", "secret", "note", "content", "private_key"}
ITEM_BYTES = b"opaque-ciphertext-bytes"
CIPHERTEXT = base64.b64encode(ITEM_BYTES).decode()
NONCE = base64.b64encode(b"n" * 12).decode()


def test_item_columns_never_hold_plaintext() -> None:
    assert FORBIDDEN_COLUMNS.isdisjoint({column.name for column in Item.__table__.columns})


def test_user_table_has_no_plaintext_secret_columns() -> None:
    assert FORBIDDEN_COLUMNS.isdisjoint({column.name for column in User.__table__.columns})


async def test_server_stores_opaque_bytes_unchanged(
    client: AsyncClient,
    session_factory: async_sessionmaker[AsyncSession],
) -> None:
    tokens = await register(client, "sec@example.com")
    item_id = str(uuid.uuid4())
    await client.put(
        f"/api/v1/items/{item_id}",
        json={
            "item_type": "login",
            "ciphertext": CIPHERTEXT,
            "nonce": NONCE,
            "base_version": 0,
        },
        headers=bearer(tokens),
    )

    async with session_factory() as session:
        user = (
            await session.execute(select(User).where(User.email == "sec@example.com"))
        ).scalar_one()
        item = await session.get(Item, (user.id, item_id))

    assert item is not None
    assert item.ciphertext == ITEM_BYTES
    assert item.nonce == b"n" * 12


async def test_auth_key_is_hashed_not_stored(
    client: AsyncClient,
    session_factory: async_sessionmaker[AsyncSession],
) -> None:
    await register(client, "hash@example.com")
    async with session_factory() as session:
        user = (
            await session.execute(select(User).where(User.email == "hash@example.com"))
        ).scalar_one()

    assert user.auth_hash != AUTH_KEY
    assert AUTH_KEY not in user.auth_hash
    assert len(user.auth_hash) > len(AUTH_KEY)


async def test_cross_user_writes_do_not_touch_other_accounts(
    client: AsyncClient,
    session_factory: async_sessionmaker[AsyncSession],
) -> None:
    alice = bearer(await register(client, "alice@example.com"))
    bob = bearer(await register(client, "bob@example.com"))
    shared_id = str(uuid.uuid4())

    await client.put(
        f"/api/v1/items/{shared_id}",
        json={"item_type": "login", "ciphertext": CIPHERTEXT, "nonce": NONCE, "base_version": 0},
        headers=alice,
    )
    bob_ciphertext = base64.b64encode(b"bob-bytes").decode()
    await client.put(
        f"/api/v1/items/{shared_id}",
        json={
            "item_type": "note",
            "ciphertext": bob_ciphertext,
            "nonce": NONCE,
            "base_version": 0,
        },
        headers=bob,
    )

    async with session_factory() as session:
        alice_user = (
            await session.execute(select(User).where(User.email == "alice@example.com"))
        ).scalar_one()
        row = await session.get(Item, (alice_user.id, shared_id))

    assert row is not None
    assert row.ciphertext == ITEM_BYTES