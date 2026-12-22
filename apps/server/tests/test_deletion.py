import base64
from datetime import timedelta

from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.deletion import delete_due_accounts
from app.mailer import get_mailer
from app.main import app
from app.models import Base, DeletionToken, RegistrationToken, User, as_utc, utcnow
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


# --- from the web page, without the app -------------------------------------------------


async def request_link(client: AsyncClient, email: str = EMAIL) -> None:
    response = await client.post("/api/v1/auth/delete/request", json={"email": email})
    assert response.status_code == 202, response.text


async def press(client: AsyncClient, action: str, token: str) -> int:
    response = await client.post(f"/api/v1/auth/delete/{action}", json={"token": token})
    return response.status_code


async def schedule(client: AsyncClient, mailer: FakeMailer) -> str:
    """Asks and confirms, and hands back the token of the cancel link."""
    await request_link(client)
    assert await press(client, "confirm", mailer.token_for(EMAIL)) == 200
    return mailer.token_for(EMAIL)


async def make_due(factory: Factory) -> None:
    async with factory() as session:
        user = (await session.execute(select(User).where(User.email == EMAIL))).scalar_one()
        user.deletion_due_at = utcnow() - timedelta(seconds=1)
        await session.commit()


async def due_at(factory: Factory) -> object:
    async with factory() as session:
        return (
            await session.execute(select(User.deletion_due_at).where(User.email == EMAIL))
        ).scalar_one()


async def test_a_confirmed_deletion_waits_seven_days_and_then_removes_everything(
    client: AsyncClient, session_factory: Factory, mailer: FakeMailer
) -> None:
    await fill(client, session_factory, OTHER)
    only_other = await rows(session_factory)
    tokens = await fill(client, session_factory, EMAIL)

    await request_link(client)
    assert await due_at(session_factory) is None
    response = await client.post(
        "/api/v1/auth/delete/confirm", json={"token": mailer.token_for(EMAIL)}
    )

    assert response.status_code == 200
    async with session_factory() as session:
        user = (await session.execute(select(User).where(User.email == EMAIL))).scalar_one()
        assert user.deletion_due_at is not None
        wait = as_utc(user.deletion_due_at) - utcnow()
    assert timedelta(days=6, hours=23) < wait <= timedelta(days=7)

    # Until then the account works, and the check leaves it alone.
    assert await delete_due_accounts(session_factory, mailer) == 0
    assert (await client.get("/api/v1/items", headers=bearer(tokens))).status_code == 200

    await make_due(session_factory)
    assert await delete_due_accounts(session_factory, mailer) == 1
    assert await rows(session_factory) == only_other
    assert mailer.messages[-1][:2] == (EMAIL, "Your MyVault account was deleted")
    assert await delete_due_accounts(session_factory, mailer) == 0


async def test_cancelling_keeps_the_account_and_kills_every_link(
    client: AsyncClient, session_factory: Factory, mailer: FakeMailer
) -> None:
    await fill(client, session_factory, EMAIL)
    cancel = await schedule(client, mailer)
    await request_link(client)
    unused_confirm = mailer.token_for(EMAIL)

    assert await press(client, "cancel", cancel) == 204

    assert await due_at(session_factory) is None
    assert await press(client, "confirm", unused_confirm) == 400
    assert await press(client, "cancel", cancel) == 400
    assert await delete_due_accounts(session_factory, mailer) == 0


async def test_links_work_once_only_for_their_purpose_and_only_the_newest(
    client: AsyncClient, session_factory: Factory, mailer: FakeMailer
) -> None:
    await register(client, EMAIL)
    await request_link(client)
    older = mailer.token_for(EMAIL)
    await request_link(client)
    newer = mailer.token_for(EMAIL)

    assert await press(client, "confirm", older) == 400
    assert await press(client, "cancel", newer) == 400
    assert await press(client, "confirm", "not-a-token-anyone-was-sent") == 400
    assert await due_at(session_factory) is None

    assert await press(client, "confirm", newer) == 200
    assert await press(client, "confirm", newer) == 400


async def test_an_expired_link_does_nothing(
    client: AsyncClient, session_factory: Factory, mailer: FakeMailer
) -> None:
    await register(client, EMAIL)
    await request_link(client)
    async with session_factory() as session:
        record = (await session.execute(select(DeletionToken))).scalar_one()
        record.expires_at = utcnow() - timedelta(seconds=1)
        await session.commit()

    assert await press(client, "confirm", mailer.token_for(EMAIL)) == 400
    assert await due_at(session_factory) is None


async def test_confirming_again_does_not_move_the_date(
    client: AsyncClient, session_factory: Factory, mailer: FakeMailer
) -> None:
    await register(client, EMAIL)
    first_cancel = await schedule(client, mailer)
    before = await due_at(session_factory)
    await schedule(client, mailer)

    assert await due_at(session_factory) == before
    assert await press(client, "cancel", first_cancel) == 204


async def test_an_unknown_email_gets_the_same_answer_and_no_mail(
    client: AsyncClient, mailer: FakeMailer
) -> None:
    await register(client, EMAIL)
    known = await client.post("/api/v1/auth/delete/request", json={"email": EMAIL})
    unknown = await client.post("/api/v1/auth/delete/request", json={"email": OTHER})

    assert (known.status_code, known.content) == (unknown.status_code, unknown.content)
    assert [to for to, _, _ in mailer.messages] == [EMAIL]


class BrokenMailer:
    async def send(self, to: str, subject: str, body: str) -> None:
        raise ConnectionError("smtp is down")


async def test_nothing_is_scheduled_when_the_cancel_link_cannot_be_sent(
    client: AsyncClient, session_factory: Factory, mailer: FakeMailer
) -> None:
    await register(client, EMAIL)
    await request_link(client)
    token = mailer.token_for(EMAIL)

    app.dependency_overrides[get_mailer] = lambda: BrokenMailer()
    assert await press(client, "confirm", token) == 503
    assert await due_at(session_factory) is None

    # The link was not used up, so it works once mail is back.
    app.dependency_overrides[get_mailer] = lambda: mailer
    assert await press(client, "confirm", token) == 200


async def test_opening_the_pages_changes_nothing_and_never_asks_for_the_password(
    client: AsyncClient, session_factory: Factory, mailer: FakeMailer
) -> None:
    await register(client, EMAIL)
    await request_link(client)
    before = await rows(session_factory)

    for path in ("", "/confirm", "/cancel"):
        page = await client.get(f"/delete-account{path}")
        assert page.status_code == 200
        assert "MyVault" in page.text
        assert 'type="password"' not in page.text
        assert "frame-ancestors 'none'" in page.headers["content-security-policy"]

    assert await rows(session_factory) == before
    assert await due_at(session_factory) is None
    # The token travels after the #, so it never reaches the server's logs.
    assert "/delete-account/confirm#token=" in mailer.messages[-1][2]
