import base64
import binascii
from dataclasses import dataclass
from typing import Annotated

import jwt
from fastapi import Depends, Header, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings, get_settings
from app.db import get_session
from app.mailer import Mailer, get_mailer
from app.models import Device, User
from app.security import decode_access_token

SessionDep = Annotated[AsyncSession, Depends(get_session)]
SettingsDep = Annotated[Settings, Depends(get_settings)]
MailerDep = Annotated[Mailer, Depends(get_mailer)]


@dataclass(frozen=True)
class AuthContext:
    user: User
    device: Device


def unauthorized(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=detail)


def b64decode(value: str, *, field: str) -> bytes:
    try:
        return base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError) as error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=f"invalid base64: {field}"
        ) from error


def b64encode(value: bytes) -> str:
    return base64.b64encode(value).decode()


async def get_current_context(
    session: SessionDep,
    settings: SettingsDep,
    authorization: Annotated[str | None, Header()] = None,
) -> AuthContext:
    if authorization is None or not authorization.startswith("Bearer "):
        raise unauthorized("missing token")
    token = authorization.removeprefix("Bearer ").strip()
    try:
        payload = decode_access_token(settings.jwt_secret, token)
    except jwt.PyJWTError as error:
        raise unauthorized("invalid token") from error

    device_id = payload.get("did")
    user_id = payload.get("sub")
    if not isinstance(device_id, str) or not isinstance(user_id, str):
        raise unauthorized("invalid token")

    device = await session.get(Device, device_id)
    if device is None or device.revoked or device.user_id != user_id:
        raise unauthorized("device revoked")
    user = await session.get(User, user_id)
    if user is None or user.disabled:
        raise unauthorized("account unavailable")
    return AuthContext(user=user, device=device)


CurrentContext = Annotated[AuthContext, Depends(get_current_context)]