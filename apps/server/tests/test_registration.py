from datetime import timedelta

from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import get_settings
from app.models import RegistrationToken, User, utcnow
from tests.helpers import AUTH_KEY, KDF_PARAMS, WRAPPED_KEY, WRAPPED_NONCE, FakeMailer


def _body(
    email: str, token: str | None = None, hint: str | None = None
) -> dict[str, object]:
    body: dict[str, object] = {
        "email": email,
        "auth_key": AUTH_KEY,
        "kdf_params": KDF_PARAMS,
        "wrapped_vault_key": WRAPPED_KEY,
        "wrapped_nonce": WRAPPED_NONCE,
        "device_name": "test",
    }
    if token is not None:
        body["token"] = token
    if hint is not None:
        body["hint"] = hint
    return body


async def test_register_start_is_rejected_when_verification_is_off(
    client: AsyncClient,
) -> None:
    settings = get_settings()
    previous = settings.require_email_verification
    settings.require_email_verification = False
    try:
        response = await client.post(
            "/api/v1/auth/register/start", json={"email": "off@example.com"}
        )
        assert response.status_code == 403
    finally:
        settings.require_email_verification = previous


async def test_register_requires_a_token_when_verification_is_on(
    client: AsyncClient, verification_enabled: None
) -> None:
    response = await client.post(
        "/api/v1/auth/register", json=_body("verify@example.com")
    )
    assert response.status_code == 403


async def test_register_start_emails_a_code_and_completes(
    client: AsyncClient,
    mailer: FakeMailer,
    verification_enabled: None,
    session_factory: async_sessionmaker[AsyncSession],
) -> None:
    start = await client.post(
        "/api/v1/auth/register/start", json={"email": "new@example.com"}
    )
    assert start.status_code == 202
    token = mailer.token_for("new@example.com")

    complete = await client.post(
        "/api/v1/auth/register",
        json=_body("new@example.com", token=token, hint="first pet"),
    )
    assert complete.status_code == 201, complete.text
    assert complete.json()["wrapped_vault_key"] == WRAPPED_KEY

    async with session_factory() as session:
        user = (
            await session.execute(select(User).where(User.email == "new@example.com"))
        ).scalar_one()
        assert user.email_verified is True
        assert user.hint == "first pet"


async def test_invalid_token_is_rejected(
    client: AsyncClient, verification_enabled: None
) -> None:
    response = await client.post(
        "/api/v1/auth/register", json=_body("bad@example.com", token="not-a-real-token")
    )
    assert response.status_code == 400


async def test_code_is_six_digits(
    client: AsyncClient, mailer: FakeMailer, verification_enabled: None
) -> None:
    await client.post("/api/v1/auth/register/start", json={"email": "otp@example.com"})
    token = mailer.token_for("otp@example.com")
    assert len(token) == 6
    assert token.isdigit()


async def test_five_wrong_attempts_invalidate_the_code(
    client: AsyncClient, mailer: FakeMailer, verification_enabled: None
) -> None:
    await client.post(
        "/api/v1/auth/register/start", json={"email": "brute@example.com"}
    )
    token = mailer.token_for("brute@example.com")
    wrong = "000000" if token != "000000" else "111111"
    for _ in range(5):
        rejected = await client.post(
            "/api/v1/auth/register", json=_body("brute@example.com", token=wrong)
        )
        assert rejected.status_code == 400

    response = await client.post(
        "/api/v1/auth/register", json=_body("brute@example.com", token=token)
    )
    assert response.status_code == 400


async def test_code_still_works_after_a_few_wrong_attempts(
    client: AsyncClient, mailer: FakeMailer, verification_enabled: None
) -> None:
    await client.post(
        "/api/v1/auth/register/start", json={"email": "patient@example.com"}
    )
    token = mailer.token_for("patient@example.com")
    wrong = "999999" if token != "999999" else "888888"
    for _ in range(3):
        await client.post(
            "/api/v1/auth/register", json=_body("patient@example.com", token=wrong)
        )

    response = await client.post(
        "/api/v1/auth/register", json=_body("patient@example.com", token=token)
    )
    assert response.status_code == 201, response.text


async def test_token_is_bound_to_the_email(
    client: AsyncClient, mailer: FakeMailer, verification_enabled: None
) -> None:
    await client.post("/api/v1/auth/register/start", json={"email": "one@example.com"})
    token = mailer.token_for("one@example.com")

    response = await client.post(
        "/api/v1/auth/register", json=_body("two@example.com", token=token)
    )
    assert response.status_code == 400


async def test_expired_token_is_rejected(
    client: AsyncClient,
    mailer: FakeMailer,
    verification_enabled: None,
    session_factory: async_sessionmaker[AsyncSession],
) -> None:
    await client.post("/api/v1/auth/register/start", json={"email": "late@example.com"})
    token = mailer.token_for("late@example.com")

    async with session_factory() as session:
        record = (
            await session.execute(
                select(RegistrationToken).where(
                    RegistrationToken.email == "late@example.com"
                )
            )
        ).scalar_one()
        record.expires_at = utcnow() - timedelta(seconds=1)
        await session.commit()

    response = await client.post(
        "/api/v1/auth/register", json=_body("late@example.com", token=token)
    )
    assert response.status_code == 400


async def test_register_start_skips_existing_accounts(
    client: AsyncClient, mailer: FakeMailer, verification_enabled: None
) -> None:
    await client.post("/api/v1/auth/register/start", json={"email": "dup@example.com"})
    token = mailer.token_for("dup@example.com")
    await client.post(
        "/api/v1/auth/register", json=_body("dup@example.com", token=token)
    )
    sent = len(mailer.messages)

    again = await client.post(
        "/api/v1/auth/register/start", json={"email": "dup@example.com"}
    )
    assert again.status_code == 202
    assert len(mailer.messages) == sent


async def test_hint_is_emailed_on_request(client: AsyncClient, mailer: FakeMailer) -> None:
    registered = await client.post(
        "/api/v1/auth/register", json=_body("hint@example.com", hint="first pet")
    )
    assert registered.status_code == 201

    response = await client.post(
        "/api/v1/auth/hint", json={"email": "hint@example.com"}
    )
    assert response.status_code == 202
    assert len(mailer.messages) == 1
    assert "first pet" in mailer.messages[0][2]


async def test_hint_for_unknown_email_sends_nothing(
    client: AsyncClient, mailer: FakeMailer
) -> None:
    response = await client.post(
        "/api/v1/auth/hint", json={"email": "nobody@example.com"}
    )
    assert response.status_code == 202
    assert mailer.messages == []


async def test_register_and_verify_pages_are_served(client: AsyncClient) -> None:
    register_page = await client.get("/register")
    assert register_page.status_code == 200
    assert "Create a MyVault account" in register_page.text

    verify_page = await client.get("/verify", params={"token": "abc123"})
    assert verify_page.status_code == 200
    assert "abc123" in verify_page.text


async def test_register_verify_otp_validates_without_consuming(
    client: AsyncClient, mailer: FakeMailer, verification_enabled: None
) -> None:
    await client.post("/api/v1/auth/register/start", json={"email": "otp@example.com"})
    token = mailer.token_for("otp@example.com")

    # Step 2: Verify OTP
    verify_resp = await client.post(
        "/api/v1/auth/register/verify-otp",
        json={"email": "otp@example.com", "token": token},
    )
    assert verify_resp.status_code == 200
    data = verify_resp.json()
    assert data["verified"] is True
    assert data["email"] == "otp@example.com"

    # Step 3: Complete registration using same token (ensures verify-otp did not consume it)
    complete = await client.post(
        "/api/v1/auth/register", json=_body("otp@example.com", token=token)
    )
    assert complete.status_code == 201


async def test_register_verify_otp_rejects_invalid_token(
    client: AsyncClient, mailer: FakeMailer, verification_enabled: None
) -> None:
    await client.post("/api/v1/auth/register/start", json={"email": "badotp@example.com"})
    response = await client.post(
        "/api/v1/auth/register/verify-otp",
        json={"email": "badotp@example.com", "token": "999999"},
    )
    assert response.status_code == 400
    assert "invalid or expired" in response.json()["detail"]
