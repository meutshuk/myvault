import logging
from datetime import timedelta

from fastapi import APIRouter, HTTPException, Request, status
from sqlalchemy import select, update

from app.config import Settings
from app.deps import (
    CurrentContext,
    MailerDep,
    SessionDep,
    SettingsDep,
    b64decode,
    b64encode,
    unauthorized,
)
from app.mailer import Mailer, MailerNotConfigured
from app.models import Device, RegistrationToken, User, as_utc, utcnow
from app.schemas import (
    ChangePasswordRequest,
    HintRequest,
    LoginRequest,
    PreloginRequest,
    PreloginResponse,
    RecoverCompleteRequest,
    RecoverStartRequest,
    RecoverStartResponse,
    RecoveryStatus,
    RefreshRequest,
    RegisterRequest,
    RegisterStartRequest,
    SetRecoveryRequest,
    TokenResponse,
    VerifyOtpRequest,
    VerifyOtpResponse,
)
from app.security import (
    create_access_token,
    hash_auth_key,
    hash_refresh_token,
    hash_token,
    new_otp,
    new_refresh_token,
    verify_against,
    verify_auth_key,
)

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])

MAX_VERIFICATION_ATTEMPTS = 5
MAX_WRAPPED_KEY_BYTES = 1024
NONCE_BYTES = 12

logger = logging.getLogger(__name__)


async def issue_device(
    session: SessionDep, user_id: str, name: str, ip_address: str | None = None
) -> tuple[Device, str]:
    refresh_token = new_refresh_token()
    device = Device(
        user_id=user_id,
        name=name,
        ip_address=ip_address,
        refresh_token_hash=hash_refresh_token(refresh_token),
        last_seen_at=utcnow(),
    )
    session.add(device)
    await session.flush()
    return device, refresh_token


def token_response(
    settings: Settings,
    device: Device,
    refresh_token: str,
    user: User | None = None,
) -> TokenResponse:
    return TokenResponse(
        access_token=create_access_token(
            settings.jwt_secret, device.user_id, device.id, settings.access_token_ttl_seconds
        ),
        refresh_token=refresh_token,
        device_id=device.id,
        kdf_params=user.kdf_params if user else None,
        wrapped_vault_key=b64encode(user.wrapped_vault_key) if user else None,
        wrapped_nonce=b64encode(user.wrapped_nonce) if user else None,
    )


async def find_user(session: SessionDep, email: str) -> User | None:
    result = await session.execute(select(User).where(User.email == email.lower()))
    return result.scalar_one_or_none()


async def validate_registration_token(
    session: SessionDep, email: str, token: str
) -> RegistrationToken:
    result = await session.execute(
        select(RegistrationToken)
        .where(RegistrationToken.email == email.lower())
        .where(RegistrationToken.consumed_at.is_(None))
        .order_by(RegistrationToken.created_at.desc())
        .limit(1)
    )
    record = result.scalar_one_or_none()
    now = utcnow()
    invalid = HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="invalid or expired verification code",
    )
    if record is None or as_utc(record.expires_at) <= now:
        raise invalid
    if record.attempts >= MAX_VERIFICATION_ATTEMPTS:
        raise invalid
    if record.token_hash != hash_token(token):
        record.attempts += 1
        await session.commit()
        raise invalid
    return record


async def consume_registration_token(session: SessionDep, email: str, token: str) -> None:
    record = await validate_registration_token(session, email, token)
    record.consumed_at = utcnow()


@router.post("/register/verify-otp", response_model=VerifyOtpResponse)
async def register_verify_otp(
    payload: VerifyOtpRequest,
    session: SessionDep,
) -> VerifyOtpResponse:
    await validate_registration_token(session, payload.email, payload.token)
    return VerifyOtpResponse(verified=True, email=payload.email.lower())


@router.post("/register/start", status_code=status.HTTP_202_ACCEPTED)
async def register_start(
    payload: RegisterStartRequest,
    session: SessionDep,
    settings: SettingsDep,
    mailer: MailerDep,
) -> None:
    if not settings.require_email_verification:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="email verification is not enabled",
        )
    email = payload.email.lower()
    if await find_user(session, email) is not None:
        return

    token = new_otp()
    session.add(
        RegistrationToken(
            email=email,
            token_hash=hash_token(token),
            expires_at=utcnow() + timedelta(seconds=settings.registration_token_ttl_seconds),
        )
    )
    await session.commit()

    link = f"{settings.public_base_url.rstrip('/')}/verify?token={token}"
    body = (
        "Welcome to MyVault.\n\n"
        f"Your verification code is:\n\n    {token}\n\n"
        f"Or open this link:\n\n    {link}\n\n"
        "Enter the code in the MyVault app to finish creating your account."
    )
    try:
        await mailer.send(email, "Verify your MyVault account", body)
    except MailerNotConfigured as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="email delivery is not configured",
        ) from error


@router.post("/hint", status_code=status.HTTP_202_ACCEPTED)
async def send_hint(payload: HintRequest, session: SessionDep, mailer: MailerDep) -> None:
    user = await find_user(session, payload.email)
    if user is None or not user.hint:
        return
    body = f"Your MyVault master password hint is:\n\n    {user.hint}\n"
    try:
        await mailer.send(user.email, "MyVault master password hint", body)
    except MailerNotConfigured as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="email delivery is not configured",
        ) from error


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
async def register(
    payload: RegisterRequest, session: SessionDep, settings: SettingsDep, request: Request
) -> TokenResponse:
    if await find_user(session, payload.email) is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="email already registered"
        )

    email_verified = False
    if settings.require_email_verification:
        if not payload.token:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="email verification required",
            )
        await consume_registration_token(session, payload.email, payload.token)
        email_verified = True

    wrapped_key = b64decode(payload.wrapped_vault_key, field="wrapped_vault_key")
    wrapped_nonce = b64decode(payload.wrapped_nonce, field="wrapped_nonce")
    user = User(
        email=payload.email.lower(),
        auth_hash=hash_auth_key(payload.auth_key),
        kdf_params=payload.kdf_params,
        wrapped_vault_key=wrapped_key,
        wrapped_nonce=wrapped_nonce,
        hint=payload.hint,
        email_verified=email_verified,
    )
    session.add(user)
    await session.flush()

    client_ip = request.client.host if request.client else None
    device, refresh_token = await issue_device(
        session, user.id, payload.device_name, ip_address=client_ip
    )
    await session.commit()
    return token_response(settings, device, refresh_token, user)


@router.post("/prelogin", response_model=PreloginResponse)
async def prelogin(payload: PreloginRequest, session: SessionDep) -> PreloginResponse:
    user = await find_user(session, payload.email)
    return PreloginResponse(kdf_params=user.kdf_params if user else None)


@router.post("/login", response_model=TokenResponse)
async def login(
    payload: LoginRequest, session: SessionDep, settings: SettingsDep, request: Request
) -> TokenResponse:
    user = await find_user(session, payload.email)
    if (
        user is None
        or user.disabled
        or not verify_auth_key(user.auth_hash, payload.auth_key)
    ):
        raise unauthorized("invalid credentials")

    client_ip = request.client.host if request.client else None
    device, refresh_token = await issue_device(
        session, user.id, payload.device_name, ip_address=client_ip
    )
    await session.commit()
    return token_response(settings, device, refresh_token, user)


@router.post("/refresh", response_model=TokenResponse)
async def refresh(
    payload: RefreshRequest, session: SessionDep, settings: SettingsDep, request: Request
) -> TokenResponse:
    token_hash = hash_refresh_token(payload.refresh_token)
    result = await session.execute(
        select(Device).where(Device.refresh_token_hash == token_hash)
    )
    device = result.scalar_one_or_none()
    if device is None or device.revoked:
        raise unauthorized("invalid refresh token")

    user = await session.get(User, device.user_id)
    if user is None or user.disabled:
        raise unauthorized("account unavailable")

    rotated = new_refresh_token()
    device.refresh_token_hash = hash_refresh_token(rotated)
    device.last_seen_at = utcnow()
    if request.client and request.client.host:
        device.ip_address = request.client.host
    await session.commit()
    return token_response(settings, device, rotated)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(context: CurrentContext, session: SessionDep) -> None:
    context.device.revoked = True
    await session.commit()


def decode_wrapped(wrapped_key: str, wrapped_nonce: str) -> tuple[bytes, bytes]:
    """Decodes a wrapped Vault Key and its nonce, refusing shapes no client would send."""
    key = b64decode(wrapped_key, field="wrapped_vault_key")
    nonce = b64decode(wrapped_nonce, field="wrapped_nonce")
    if not key or len(key) > MAX_WRAPPED_KEY_BYTES or len(nonce) != NONCE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="invalid wrapped vault key"
        )
    return key, nonce


async def revoke_devices(session: SessionDep, user_id: str, *, keep: str | None) -> None:
    statement = (
        update(Device)
        .where(Device.user_id == user_id)
        .where(Device.revoked.is_(False))
        .values(revoked=True)
    )
    if keep is not None:
        statement = statement.where(Device.id != keep)
    await session.execute(statement)


async def notify_owner(mailer: Mailer, user: User, subject: str, body: str) -> None:
    """Tells the account owner about a security change. Mail trouble never undoes the change."""
    try:
        await mailer.send(user.email, subject, body)
    except MailerNotConfigured:
        pass
    except Exception:
        logger.warning("could not send a security notice")


@router.post("/password", status_code=status.HTTP_204_NO_CONTENT)
async def change_password(
    payload: ChangePasswordRequest,
    context: CurrentContext,
    session: SessionDep,
    mailer: MailerDep,
) -> None:
    """Re-wraps the same Vault Key under a new master password and signs out other devices."""
    user = context.user
    if not verify_auth_key(user.auth_hash, payload.current_auth_key):
        raise unauthorized("invalid credentials")
    wrapped_key, wrapped_nonce = decode_wrapped(payload.wrapped_vault_key, payload.wrapped_nonce)

    user.auth_hash = hash_auth_key(payload.auth_key)
    user.kdf_params = payload.kdf_params
    user.wrapped_vault_key = wrapped_key
    user.wrapped_nonce = wrapped_nonce
    # A hint describes the old password, so it would now point at the wrong thing.
    user.hint = None
    await revoke_devices(session, user.id, keep=context.device.id)
    await session.commit()

    await notify_owner(
        mailer,
        user,
        "Your MyVault master password was changed",
        "The master password for your MyVault account was just changed, and your other "
        "devices were signed out.\n\nIf this was you, there is nothing to do. If it was "
        "not, someone has your master password: use your recovery kit to reset it.\n",
    )


@router.get("/recovery", response_model=RecoveryStatus)
async def recovery_status(context: CurrentContext) -> RecoveryStatus:
    user = context.user
    return RecoveryStatus(
        configured=user.recovery_auth_hash is not None,
        created_at=user.recovery_created_at,
    )


@router.put("/recovery", status_code=status.HTTP_204_NO_CONTENT)
async def set_recovery(
    payload: SetRecoveryRequest, context: CurrentContext, session: SessionDep
) -> None:
    """Sets or replaces the recovery key. Only the hash of a key derived from it is kept."""
    user = context.user
    if not verify_auth_key(user.auth_hash, payload.current_auth_key):
        raise unauthorized("invalid credentials")
    wrapped_key, wrapped_nonce = decode_wrapped(
        payload.recovery_wrapped_vault_key, payload.recovery_wrapped_nonce
    )
    user.recovery_auth_hash = hash_auth_key(payload.recovery_auth_key)
    user.recovery_wrapped_vault_key = wrapped_key
    user.recovery_wrapped_nonce = wrapped_nonce
    user.recovery_created_at = utcnow()
    await session.commit()


GENERIC_RECOVERY_FAILURE = "invalid recovery key"


@router.post("/recover/start", response_model=RecoverStartResponse)
async def recover_start(payload: RecoverStartRequest, session: SessionDep) -> RecoverStartResponse:
    """Hands back the recovery-wrapped Vault Key, if the key checks out.

    An unknown email, an account with no recovery key and a wrong key all give the same
    answer after the same hashing work, so this cannot be used to find out who has an account.
    """
    user = await find_user(session, payload.email)
    stored = user.recovery_auth_hash if user is not None and not user.disabled else None
    matches = verify_against(stored, payload.recovery_auth_key)
    if (
        user is None
        or not matches
        or user.recovery_wrapped_vault_key is None
        or user.recovery_wrapped_nonce is None
    ):
        raise unauthorized(GENERIC_RECOVERY_FAILURE)
    return RecoverStartResponse(
        recovery_wrapped_vault_key=b64encode(user.recovery_wrapped_vault_key),
        recovery_wrapped_nonce=b64encode(user.recovery_wrapped_nonce),
    )


@router.post("/recover/complete", response_model=TokenResponse)
async def recover_complete(
    payload: RecoverCompleteRequest,
    session: SessionDep,
    settings: SettingsDep,
    mailer: MailerDep,
    request: Request,
) -> TokenResponse:
    """Resets the master password with the recovery key, and replaces that key with a new one."""
    # Lock the account row, so two requests with the same key cannot both succeed. SQLite
    # (tests) has no row locks and ignores this.
    result = await session.execute(
        select(User).where(User.email == payload.email.lower()).with_for_update()
    )
    user = result.scalar_one_or_none()
    stored = user.recovery_auth_hash if user is not None and not user.disabled else None
    if user is None or not verify_against(stored, payload.recovery_auth_key):
        raise unauthorized(GENERIC_RECOVERY_FAILURE)

    wrapped_key, wrapped_nonce = decode_wrapped(payload.wrapped_vault_key, payload.wrapped_nonce)
    recovery_key, recovery_nonce = decode_wrapped(
        payload.new_recovery_wrapped_vault_key, payload.new_recovery_wrapped_nonce
    )

    user.auth_hash = hash_auth_key(payload.auth_key)
    user.kdf_params = payload.kdf_params
    user.wrapped_vault_key = wrapped_key
    user.wrapped_nonce = wrapped_nonce
    user.hint = None
    user.recovery_auth_hash = hash_auth_key(payload.new_recovery_auth_key)
    user.recovery_wrapped_vault_key = recovery_key
    user.recovery_wrapped_nonce = recovery_nonce
    user.recovery_created_at = utcnow()

    # Everyone is signed out, the device doing the recovery included: it gets a fresh one.
    await revoke_devices(session, user.id, keep=None)
    client_ip = request.client.host if request.client else None
    device, refresh_token = await issue_device(
        session, user.id, payload.device_name, ip_address=client_ip
    )
    await session.commit()

    await notify_owner(
        mailer,
        user,
        "Your MyVault master password was reset",
        "The master password for your MyVault account was just reset with your recovery "
        "key, and every device was signed out. A new recovery key was made, so the old "
        "kit no longer works.\n\nIf this was you, there is nothing to do. If it was not, "
        "someone has your recovery kit: contact the operator of this server.\n",
    )
    return token_response(settings, device, refresh_token, user)
