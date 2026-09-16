from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select

from app.config import Settings
from app.deps import (
    CurrentContext,
    SessionDep,
    SettingsDep,
    b64decode,
    b64encode,
    unauthorized,
)
from app.models import Device, User, utcnow
from app.schemas import (
    LoginRequest,
    PreloginRequest,
    PreloginResponse,
    RefreshRequest,
    RegisterRequest,
    TokenResponse,
)
from app.security import (
    create_access_token,
    hash_auth_key,
    hash_refresh_token,
    new_refresh_token,
    verify_auth_key,
)

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


async def issue_device(
    session: SessionDep, user_id: str, name: str
) -> tuple[Device, str]:
    refresh_token = new_refresh_token()
    device = Device(
        user_id=user_id,
        name=name,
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


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
async def register(
    payload: RegisterRequest, session: SessionDep, settings: SettingsDep
) -> TokenResponse:
    if await find_user(session, payload.email) is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="email already registered"
        )

    wrapped_key = b64decode(payload.wrapped_vault_key, field="wrapped_vault_key")
    wrapped_nonce = b64decode(payload.wrapped_nonce, field="wrapped_nonce")
    user = User(
        email=payload.email.lower(),
        auth_hash=hash_auth_key(payload.auth_key),
        kdf_params=payload.kdf_params,
        wrapped_vault_key=wrapped_key,
        wrapped_nonce=wrapped_nonce,
    )
    session.add(user)
    await session.flush()

    device, refresh_token = await issue_device(session, user.id, payload.device_name)
    await session.commit()
    return token_response(settings, device, refresh_token, user)


@router.post("/prelogin", response_model=PreloginResponse)
async def prelogin(payload: PreloginRequest, session: SessionDep) -> PreloginResponse:
    user = await find_user(session, payload.email)
    return PreloginResponse(kdf_params=user.kdf_params if user else None)


@router.post("/login", response_model=TokenResponse)
async def login(
    payload: LoginRequest, session: SessionDep, settings: SettingsDep
) -> TokenResponse:
    user = await find_user(session, payload.email)
    if (
        user is None
        or user.disabled
        or not verify_auth_key(user.auth_hash, payload.auth_key)
    ):
        raise unauthorized("invalid credentials")

    device, refresh_token = await issue_device(session, user.id, payload.device_name)
    await session.commit()
    return token_response(settings, device, refresh_token, user)


@router.post("/refresh", response_model=TokenResponse)
async def refresh(
    payload: RefreshRequest, session: SessionDep, settings: SettingsDep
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
    await session.commit()
    return token_response(settings, device, rotated)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(context: CurrentContext, session: SessionDep) -> None:
    context.device.revoked = True
    await session.commit()