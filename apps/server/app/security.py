import hashlib
import secrets
from datetime import UTC, datetime, timedelta

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

_hasher = PasswordHasher()


def hash_auth_key(auth_key: str) -> str:
    return _hasher.hash(auth_key)


def verify_auth_key(auth_hash: str, auth_key: str) -> bool:
    try:
        return _hasher.verify(auth_hash, auth_key)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def create_access_token(
    secret: str, user_id: str, device_id: str, ttl_seconds: int
) -> str:
    now = datetime.now(UTC)
    payload = {
        "sub": user_id,
        "did": device_id,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=ttl_seconds)).timestamp()),
    }
    return jwt.encode(payload, secret, algorithm="HS256")


def decode_access_token(secret: str, token: str) -> dict[str, object]:
    return jwt.decode(token, secret, algorithms=["HS256"])


def new_token() -> str:
    return secrets.token_urlsafe(32)


def new_otp() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def new_refresh_token() -> str:
    return new_token()


def hash_refresh_token(token: str) -> str:
    return hash_token(token)
