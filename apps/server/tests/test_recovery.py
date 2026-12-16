import base64
from collections.abc import Iterator

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app import security
from app.config import get_settings
from app.mailer import MailerNotConfigured, get_mailer
from app.main import app
from app.models import Device, User
from app.ratelimit import reset as reset_rate_limit
from tests.helpers import (
    AUTH_KEY,
    KDF_PARAMS,
    WRAPPED_KEY,
    WRAPPED_NONCE,
    FakeMailer,
    bearer,
    register,
)

EMAIL = "owner@example.com"
NEW_AUTH_KEY = "bmV3LWF1dGgta2V5LTExMTExMTExMTExMTExMTExMTEx"
RECOVERY_AUTH_KEY = "cmVjb3ZlcnktYXV0aC1rZXktMjIyMjIyMjIyMjIyMjIy"
NEXT_RECOVERY_AUTH_KEY = "bmV4dC1yZWNvdmVyeS1rZXktMzMzMzMzMzMzMzMzMzM"
WRONG_KEY = "d3JvbmctcmVjb3Zlcnkta2V5LTQ0NDQ0NDQ0NDQ0NDQ0"
NEW_KDF = {**KDF_PARAMS, "salt": base64.b64encode(b"another-salt-16!").decode()}
NEW_WRAP = base64.b64encode(b"re-wrapped-under-the-new-password").decode()
NEW_NONCE = base64.b64encode(b"m" * 12).decode()
RECOVERY_BLOB_BYTES = b"vault-key-under-the-recovery-key"
RECOVERY_BLOB = base64.b64encode(RECOVERY_BLOB_BYTES).decode()
RECOVERY_NONCE = base64.b64encode(b"r" * 12).decode()
NEXT_BLOB = base64.b64encode(b"vault-key-under-the-next-key!").decode()
NEXT_NONCE = base64.b64encode(b"s" * 12).decode()


def change_body(**overrides: object) -> dict[str, object]:
    body: dict[str, object] = {
        "current_auth_key": AUTH_KEY,
        "auth_key": NEW_AUTH_KEY,
        "kdf_params": NEW_KDF,
        "wrapped_vault_key": NEW_WRAP,
        "wrapped_nonce": NEW_NONCE,
    }
    return {**body, **overrides}


def set_recovery_body(**overrides: object) -> dict[str, object]:
    body: dict[str, object] = {
        "current_auth_key": AUTH_KEY,
        "recovery_auth_key": RECOVERY_AUTH_KEY,
        "recovery_wrapped_vault_key": RECOVERY_BLOB,
        "recovery_wrapped_nonce": RECOVERY_NONCE,
    }
    return {**body, **overrides}


def complete_body(**overrides: object) -> dict[str, object]:
    body: dict[str, object] = {
        "email": EMAIL,
        "recovery_auth_key": RECOVERY_AUTH_KEY,
        "auth_key": NEW_AUTH_KEY,
        "kdf_params": NEW_KDF,
        "wrapped_vault_key": NEW_WRAP,
        "wrapped_nonce": NEW_NONCE,
        "new_recovery_auth_key": NEXT_RECOVERY_AUTH_KEY,
        "new_recovery_wrapped_vault_key": NEXT_BLOB,
        "new_recovery_wrapped_nonce": NEXT_NONCE,
        "device_name": "rescued",
    }
    return {**body, **overrides}


async def login(client: AsyncClient, auth_key: str, email: str = EMAIL) -> dict[str, object]:
    response = await client.post(
        "/api/v1/auth/login",
        json={"email": email, "auth_key": auth_key, "device_name": "second"},
    )
    assert response.status_code == 200, response.text
    body: dict[str, object] = response.json()
    return body


async def enable_recovery(client: AsyncClient, tokens: dict[str, object]) -> None:
    response = await client.put(
        "/api/v1/auth/recovery", json=set_recovery_body(), headers=bearer(tokens)
    )
    assert response.status_code == 204, response.text


async def user_row(session_factory: async_sessionmaker[AsyncSession]) -> User:
    async with session_factory() as session:
        return (await session.execute(select(User).where(User.email == EMAIL))).scalar_one()


class BrokenMailer:
    async def send(self, to: str, subject: str, body: str) -> None:
        raise ConnectionError("smtp is down")


class UnconfiguredMailer:
    async def send(self, to: str, subject: str, body: str) -> None:
        raise MailerNotConfigured


@pytest.fixture
def broken_mailer() -> Iterator[None]:
    app.dependency_overrides[get_mailer] = lambda: BrokenMailer()
    yield
    app.dependency_overrides.pop(get_mailer, None)


@pytest.fixture
def unconfigured_mailer() -> Iterator[None]:
    app.dependency_overrides[get_mailer] = lambda: UnconfiguredMailer()
    yield
    app.dependency_overrides.pop(get_mailer, None)


# --- changing the master password -------------------------------------------------------


async def test_after_a_change_the_new_password_works_and_the_old_one_does_not(
    client: AsyncClient, mailer: FakeMailer
) -> None:
    tokens = await register(client, EMAIL)
    changed = await client.post(
        "/api/v1/auth/password", json=change_body(), headers=bearer(tokens)
    )
    assert changed.status_code == 204, changed.text

    old = await client.post(
        "/api/v1/auth/login", json={"email": EMAIL, "auth_key": AUTH_KEY, "device_name": "x"}
    )
    assert old.status_code == 401
    fresh = await login(client, NEW_AUTH_KEY)
    # The next device to sign in gets the re-wrapped key and the new KDF parameters.
    assert fresh["wrapped_vault_key"] == NEW_WRAP
    assert fresh["wrapped_nonce"] == NEW_NONCE
    assert fresh["kdf_params"] == NEW_KDF
    prelogin = await client.post("/api/v1/auth/prelogin", json={"email": EMAIL})
    assert prelogin.json()["kdf_params"] == NEW_KDF


async def test_a_change_signs_out_other_devices_but_not_this_one(
    client: AsyncClient, mailer: FakeMailer
) -> None:
    first = await register(client, EMAIL, device_name="laptop")
    second = await login(client, AUTH_KEY)
    assert (await client.get("/api/v1/devices", headers=bearer(second))).status_code == 200

    changed = await client.post(
        "/api/v1/auth/password", json=change_body(), headers=bearer(first)
    )
    assert changed.status_code == 204

    assert (await client.get("/api/v1/devices", headers=bearer(first))).status_code == 200
    assert (await client.get("/api/v1/devices", headers=bearer(second))).status_code == 401
    refresh = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": second["refresh_token"]}
    )
    assert refresh.status_code == 401


async def test_a_change_needs_the_current_password(
    client: AsyncClient,
    mailer: FakeMailer,
    session_factory: async_sessionmaker[AsyncSession],
) -> None:
    tokens = await register(client, EMAIL)
    before = await user_row(session_factory)

    wrong = await client.post(
        "/api/v1/auth/password",
        json=change_body(current_auth_key=WRONG_KEY),
        headers=bearer(tokens),
    )

    assert wrong.status_code == 401
    after = await user_row(session_factory)
    assert after.auth_hash == before.auth_hash
    assert after.wrapped_vault_key == before.wrapped_vault_key
    assert mailer.messages == []
    # The old password still works.
    await login(client, AUTH_KEY)


async def test_a_change_needs_a_signed_in_device(client: AsyncClient) -> None:
    await register(client, EMAIL)
    response = await client.post("/api/v1/auth/password", json=change_body())
    assert response.status_code == 401


async def test_a_change_clears_the_hint(
    client: AsyncClient,
    mailer: FakeMailer,
    session_factory: async_sessionmaker[AsyncSession],
) -> None:
    created = await client.post(
        "/api/v1/auth/register",
        json={
            "email": EMAIL,
            "auth_key": AUTH_KEY,
            "kdf_params": KDF_PARAMS,
            "wrapped_vault_key": WRAPPED_KEY,
            "wrapped_nonce": WRAPPED_NONCE,
            "hint": "first pet",
        },
    )
    tokens: dict[str, object] = created.json()
    assert (await user_row(session_factory)).hint == "first pet"

    await client.post("/api/v1/auth/password", json=change_body(), headers=bearer(tokens))

    assert (await user_row(session_factory)).hint is None


async def test_a_change_tells_the_owner(client: AsyncClient, mailer: FakeMailer) -> None:
    tokens = await register(client, EMAIL)
    await client.post("/api/v1/auth/password", json=change_body(), headers=bearer(tokens))

    assert len(mailer.messages) == 1
    to, subject, body = mailer.messages[0]
    assert to == EMAIL
    assert "changed" in subject
    assert NEW_AUTH_KEY not in body
    assert AUTH_KEY not in body


@pytest.mark.usefixtures("broken_mailer")
async def test_a_change_goes_through_when_mail_is_down(client: AsyncClient) -> None:
    tokens = await register(client, EMAIL)
    changed = await client.post(
        "/api/v1/auth/password", json=change_body(), headers=bearer(tokens)
    )
    assert changed.status_code == 204
    await login(client, NEW_AUTH_KEY)


@pytest.mark.usefixtures("unconfigured_mailer")
async def test_a_change_goes_through_when_mail_is_not_set_up(client: AsyncClient) -> None:
    tokens = await register(client, EMAIL)
    changed = await client.post(
        "/api/v1/auth/password", json=change_body(), headers=bearer(tokens)
    )
    assert changed.status_code == 204


@pytest.mark.parametrize(
    "overrides",
    [
        {"wrapped_vault_key": "***not base64***"},
        {"wrapped_nonce": base64.b64encode(b"short").decode()},
        {"wrapped_vault_key": ""},
    ],
)
async def test_a_change_with_unusable_key_material_is_refused_and_changes_nothing(
    client: AsyncClient,
    mailer: FakeMailer,
    overrides: dict[str, object],
) -> None:
    tokens = await register(client, EMAIL)
    response = await client.post(
        "/api/v1/auth/password", json=change_body(**overrides), headers=bearer(tokens)
    )
    assert response.status_code == 400
    await login(client, AUTH_KEY)


# --- setting the recovery key -----------------------------------------------------------


async def test_a_new_account_has_no_recovery_key(client: AsyncClient) -> None:
    tokens = await register(client, EMAIL)
    status = await client.get("/api/v1/auth/recovery", headers=bearer(tokens))
    assert status.status_code == 200
    assert status.json() == {"configured": False, "created_at": None}


async def test_setting_a_recovery_key_is_reported(client: AsyncClient) -> None:
    tokens = await register(client, EMAIL)
    await enable_recovery(client, tokens)

    status = await client.get("/api/v1/auth/recovery", headers=bearer(tokens))
    assert status.json()["configured"] is True
    assert status.json()["created_at"] is not None


async def test_setting_a_recovery_key_needs_the_current_password(
    client: AsyncClient,
) -> None:
    tokens = await register(client, EMAIL)
    response = await client.put(
        "/api/v1/auth/recovery",
        json=set_recovery_body(current_auth_key=WRONG_KEY),
        headers=bearer(tokens),
    )
    assert response.status_code == 401
    status = await client.get("/api/v1/auth/recovery", headers=bearer(tokens))
    assert status.json()["configured"] is False


async def test_recovery_needs_a_signed_in_device(client: AsyncClient) -> None:
    await register(client, EMAIL)
    assert (await client.get("/api/v1/auth/recovery")).status_code == 401
    assert (
        await client.put("/api/v1/auth/recovery", json=set_recovery_body())
    ).status_code == 401


async def test_replacing_the_recovery_key_makes_the_old_one_useless(
    client: AsyncClient,
) -> None:
    tokens = await register(client, EMAIL)
    await enable_recovery(client, tokens)
    replaced = await client.put(
        "/api/v1/auth/recovery",
        json=set_recovery_body(
            recovery_auth_key=NEXT_RECOVERY_AUTH_KEY,
            recovery_wrapped_vault_key=NEXT_BLOB,
            recovery_wrapped_nonce=NEXT_NONCE,
        ),
        headers=bearer(tokens),
    )
    assert replaced.status_code == 204

    old = await client.post(
        "/api/v1/auth/recover/start",
        json={"email": EMAIL, "recovery_auth_key": RECOVERY_AUTH_KEY},
    )
    new = await client.post(
        "/api/v1/auth/recover/start",
        json={"email": EMAIL, "recovery_auth_key": NEXT_RECOVERY_AUTH_KEY},
    )
    assert old.status_code == 401
    assert new.status_code == 200
    assert new.json()["recovery_wrapped_vault_key"] == NEXT_BLOB


@pytest.mark.parametrize(
    "overrides",
    [
        {"recovery_wrapped_nonce": base64.b64encode(b"short").decode()},
        {"recovery_wrapped_vault_key": "***"},
    ],
)
async def test_unusable_recovery_material_is_refused(
    client: AsyncClient, overrides: dict[str, object]
) -> None:
    tokens = await register(client, EMAIL)
    response = await client.put(
        "/api/v1/auth/recovery", json=set_recovery_body(**overrides), headers=bearer(tokens)
    )
    assert response.status_code == 400
    status = await client.get("/api/v1/auth/recovery", headers=bearer(tokens))
    assert status.json()["configured"] is False


# --- starting a recovery ----------------------------------------------------------------


async def test_the_right_key_gets_the_wrapped_vault_key_back(client: AsyncClient) -> None:
    tokens = await register(client, EMAIL)
    await enable_recovery(client, tokens)

    response = await client.post(
        "/api/v1/auth/recover/start",
        json={"email": EMAIL.upper(), "recovery_auth_key": RECOVERY_AUTH_KEY},
    )

    assert response.status_code == 200, response.text
    assert response.json() == {
        "recovery_wrapped_vault_key": RECOVERY_BLOB,
        "recovery_wrapped_nonce": RECOVERY_NONCE,
    }


async def test_unknown_email_no_key_and_wrong_key_all_look_the_same(
    client: AsyncClient,
) -> None:
    tokens = await register(client, EMAIL)
    await register(client, "nokey@example.com")
    await enable_recovery(client, tokens)

    async def attempt(email: str, key: str) -> tuple[int, object]:
        response = await client.post(
            "/api/v1/auth/recover/start", json={"email": email, "recovery_auth_key": key}
        )
        return response.status_code, response.json()

    unknown = await attempt("nobody@example.com", RECOVERY_AUTH_KEY)
    no_key = await attempt("nokey@example.com", RECOVERY_AUTH_KEY)
    wrong = await attempt(EMAIL, WRONG_KEY)

    assert unknown[0] == 401
    assert unknown == no_key == wrong


async def test_every_failed_attempt_does_the_same_hashing_work(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    tokens = await register(client, EMAIL)
    await register(client, "nokey@example.com")
    await enable_recovery(client, tokens)
    calls: list[str] = []
    real = security.verify_auth_key

    def spy(auth_hash: str, auth_key: str) -> bool:
        calls.append(auth_hash)
        return real(auth_hash, auth_key)

    monkeypatch.setattr(security, "verify_auth_key", spy)

    for email, key in [
        ("nobody@example.com", RECOVERY_AUTH_KEY),
        ("nokey@example.com", RECOVERY_AUTH_KEY),
        (EMAIL, WRONG_KEY),
    ]:
        calls.clear()
        response = await client.post(
            "/api/v1/auth/recover/start", json={"email": email, "recovery_auth_key": key}
        )
        assert response.status_code == 401
        assert len(calls) == 1, f"{email} did {len(calls)} hash checks"


async def test_a_disabled_account_cannot_be_recovered(
    client: AsyncClient, session_factory: async_sessionmaker[AsyncSession]
) -> None:
    tokens = await register(client, EMAIL)
    await enable_recovery(client, tokens)
    async with session_factory() as session:
        user = (await session.execute(select(User).where(User.email == EMAIL))).scalar_one()
        user.disabled = True
        await session.commit()

    response = await client.post(
        "/api/v1/auth/recover/start",
        json={"email": EMAIL, "recovery_auth_key": RECOVERY_AUTH_KEY},
    )
    assert response.status_code == 401


async def test_the_password_does_not_open_the_recovery_door(client: AsyncClient) -> None:
    tokens = await register(client, EMAIL)
    await enable_recovery(client, tokens)
    response = await client.post(
        "/api/v1/auth/recover/start", json={"email": EMAIL, "recovery_auth_key": AUTH_KEY}
    )
    assert response.status_code == 401


# --- finishing a recovery ---------------------------------------------------------------


async def test_recovering_resets_the_password_and_issues_a_new_recovery_key(
    client: AsyncClient, mailer: FakeMailer
) -> None:
    tokens = await register(client, EMAIL)
    await enable_recovery(client, tokens)

    done = await client.post("/api/v1/auth/recover/complete", json=complete_body())

    assert done.status_code == 200, done.text
    result = done.json()
    assert result["wrapped_vault_key"] == NEW_WRAP
    assert result["wrapped_nonce"] == NEW_NONCE
    assert result["kdf_params"] == NEW_KDF
    assert result["access_token"] and result["refresh_token"]

    # The new password works and the old one does not.
    await login(client, NEW_AUTH_KEY)
    old = await client.post(
        "/api/v1/auth/login", json={"email": EMAIL, "auth_key": AUTH_KEY, "device_name": "x"}
    )
    assert old.status_code == 401

    # The key that was just used is gone; the one that came with the reset is live.
    used = await client.post(
        "/api/v1/auth/recover/start",
        json={"email": EMAIL, "recovery_auth_key": RECOVERY_AUTH_KEY},
    )
    next_key = await client.post(
        "/api/v1/auth/recover/start",
        json={"email": EMAIL, "recovery_auth_key": NEXT_RECOVERY_AUTH_KEY},
    )
    assert used.status_code == 401
    assert next_key.status_code == 200
    assert next_key.json()["recovery_wrapped_vault_key"] == NEXT_BLOB


async def test_recovering_signs_out_every_device_and_signs_in_the_new_one(
    client: AsyncClient, mailer: FakeMailer
) -> None:
    first = await register(client, EMAIL, device_name="laptop")
    second = await login(client, AUTH_KEY)
    await enable_recovery(client, first)

    done = await client.post("/api/v1/auth/recover/complete", json=complete_body())
    rescued: dict[str, object] = done.json()

    for old in (first, second):
        assert (await client.get("/api/v1/devices", headers=bearer(old))).status_code == 401
    assert (await client.get("/api/v1/devices", headers=bearer(rescued))).status_code == 200
    names = [
        device["name"]
        for device in (await client.get("/api/v1/devices", headers=bearer(rescued))).json()
        if not device["revoked"]
    ]
    assert names == ["rescued"]


async def test_recovering_clears_the_hint_and_tells_the_owner(
    client: AsyncClient,
    mailer: FakeMailer,
    session_factory: async_sessionmaker[AsyncSession],
) -> None:
    created = await client.post(
        "/api/v1/auth/register",
        json={
            "email": EMAIL,
            "auth_key": AUTH_KEY,
            "kdf_params": KDF_PARAMS,
            "wrapped_vault_key": WRAPPED_KEY,
            "wrapped_nonce": WRAPPED_NONCE,
            "hint": "first pet",
        },
    )
    await enable_recovery(client, created.json())

    await client.post("/api/v1/auth/recover/complete", json=complete_body())

    assert (await user_row(session_factory)).hint is None
    assert len(mailer.messages) == 1
    to, subject, body = mailer.messages[0]
    assert to == EMAIL
    assert "reset" in subject
    assert RECOVERY_AUTH_KEY not in body
    assert NEW_AUTH_KEY not in body


async def test_a_wrong_key_changes_nothing(
    client: AsyncClient,
    mailer: FakeMailer,
    session_factory: async_sessionmaker[AsyncSession],
) -> None:
    tokens = await register(client, EMAIL)
    await enable_recovery(client, tokens)
    before = await user_row(session_factory)

    done = await client.post(
        "/api/v1/auth/recover/complete", json=complete_body(recovery_auth_key=WRONG_KEY)
    )

    assert done.status_code == 401
    after = await user_row(session_factory)
    assert after.auth_hash == before.auth_hash
    assert after.wrapped_vault_key == before.wrapped_vault_key
    assert after.recovery_auth_hash == before.recovery_auth_hash
    assert mailer.messages == []
    # Nobody was signed out, and the old password still works.
    assert (await client.get("/api/v1/devices", headers=bearer(tokens))).status_code == 200
    await login(client, AUTH_KEY)


async def test_a_recovery_key_can_only_be_used_once(
    client: AsyncClient, mailer: FakeMailer
) -> None:
    tokens = await register(client, EMAIL)
    await enable_recovery(client, tokens)

    first = await client.post("/api/v1/auth/recover/complete", json=complete_body())
    second = await client.post(
        "/api/v1/auth/recover/complete",
        json=complete_body(auth_key="YXR0YWNrZXItY2hvc2UtdGhpcy1wYXNzd29yZA"),
    )

    assert first.status_code == 200
    assert second.status_code == 401
    # The attacker's password was not set.
    await login(client, NEW_AUTH_KEY)


async def test_recovering_an_account_with_no_key_fails_like_a_wrong_key(
    client: AsyncClient,
) -> None:
    await register(client, EMAIL)
    done = await client.post("/api/v1/auth/recover/complete", json=complete_body())
    assert done.status_code == 401
    assert done.json() == {"detail": "invalid recovery key"}


@pytest.mark.parametrize(
    "overrides",
    [
        {"wrapped_nonce": base64.b64encode(b"short").decode()},
        {"new_recovery_wrapped_nonce": base64.b64encode(b"short").decode()},
        {"new_recovery_wrapped_vault_key": ""},
    ],
)
async def test_recovering_with_unusable_key_material_changes_nothing(
    client: AsyncClient, overrides: dict[str, object]
) -> None:
    tokens = await register(client, EMAIL)
    await enable_recovery(client, tokens)

    done = await client.post(
        "/api/v1/auth/recover/complete", json=complete_body(**overrides)
    )

    assert done.status_code == 400
    # The key was not used up and nobody was signed out.
    assert (await client.get("/api/v1/devices", headers=bearer(tokens))).status_code == 200
    again = await client.post(
        "/api/v1/auth/recover/start",
        json={"email": EMAIL, "recovery_auth_key": RECOVERY_AUTH_KEY},
    )
    assert again.status_code == 200


@pytest.mark.usefixtures("broken_mailer")
async def test_recovering_goes_through_when_mail_is_down(client: AsyncClient) -> None:
    tokens = await register(client, EMAIL)
    await enable_recovery(client, tokens)
    done = await client.post("/api/v1/auth/recover/complete", json=complete_body())
    assert done.status_code == 200


# --- what the server keeps --------------------------------------------------------------


async def test_the_recovery_key_is_never_stored(
    client: AsyncClient, session_factory: async_sessionmaker[AsyncSession]
) -> None:
    tokens = await register(client, EMAIL)
    await enable_recovery(client, tokens)
    user = await user_row(session_factory)

    assert user.recovery_auth_hash is not None
    assert user.recovery_auth_hash != RECOVERY_AUTH_KEY
    assert RECOVERY_AUTH_KEY not in user.recovery_auth_hash
    assert user.recovery_auth_hash.startswith("$argon2")
    assert user.recovery_created_at is not None


async def test_the_recovery_blob_is_stored_exactly_as_sent(
    client: AsyncClient, session_factory: async_sessionmaker[AsyncSession]
) -> None:
    tokens = await register(client, EMAIL)
    await enable_recovery(client, tokens)
    user = await user_row(session_factory)

    assert user.recovery_wrapped_vault_key == RECOVERY_BLOB_BYTES
    assert user.recovery_wrapped_nonce == b"r" * 12


def test_the_user_table_has_no_column_that_could_hold_the_recovery_key() -> None:
    names = {column.name for column in User.__table__.columns}
    assert names.isdisjoint({"recovery_key", "recovery_auth_key", "recovery_wrap_key"})
    assert {
        "recovery_auth_hash",
        "recovery_wrapped_vault_key",
        "recovery_wrapped_nonce",
        "recovery_created_at",
    } <= names


async def test_revoked_devices_are_marked_not_deleted(
    client: AsyncClient, session_factory: async_sessionmaker[AsyncSession]
) -> None:
    first = await register(client, EMAIL)
    await login(client, AUTH_KEY)
    await client.post("/api/v1/auth/password", json=change_body(), headers=bearer(first))

    async with session_factory() as session:
        devices = (await session.execute(select(Device))).scalars().all()
    assert sorted(device.revoked for device in devices) == [False, True]


# --- limits -----------------------------------------------------------------------------


async def test_recovery_attempts_are_rate_limited(client: AsyncClient) -> None:
    settings = get_settings()
    settings.rate_limit_enabled = True
    settings.rate_limit_auth = 2
    settings.rate_limit_window_seconds = 60
    reset_rate_limit()
    try:
        body = {"email": EMAIL, "recovery_auth_key": WRONG_KEY}
        first = await client.post("/api/v1/auth/recover/start", json=body)
        second = await client.post("/api/v1/auth/recover/start", json=body)
        third = await client.post("/api/v1/auth/recover/start", json=body)
        complete = await client.post("/api/v1/auth/recover/complete", json=complete_body())
    finally:
        settings.rate_limit_enabled = False
        reset_rate_limit()

    assert (first.status_code, second.status_code) == (401, 401)
    assert third.status_code == 429
    assert complete.status_code == 429
