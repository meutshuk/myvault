from datetime import datetime
from typing import Any

from pydantic import BaseModel, EmailStr, Field


class AttachmentOut(BaseModel):
    id: str
    size: int
    created_at: datetime


class AttachmentListResponse(BaseModel):
    items: list[AttachmentOut]
    used_bytes: int
    quota_bytes: int


class RegisterRequest(BaseModel):
    email: EmailStr
    auth_key: str = Field(min_length=16, max_length=512)
    kdf_params: dict[str, Any]
    wrapped_vault_key: str
    wrapped_nonce: str
    device_name: str = Field(default="device", max_length=120)
    token: str | None = Field(default=None, max_length=512)
    hint: str | None = Field(default=None, max_length=255)


class RegisterStartRequest(BaseModel):
    email: EmailStr


class VerifyOtpRequest(BaseModel):
    email: EmailStr
    token: str = Field(min_length=6, max_length=6)


class VerifyOtpResponse(BaseModel):
    verified: bool
    email: str


class HintRequest(BaseModel):
    email: EmailStr


class PreloginRequest(BaseModel):
    email: EmailStr


class PreloginResponse(BaseModel):
    kdf_params: dict[str, Any] | None = None


class LoginRequest(BaseModel):
    email: EmailStr
    auth_key: str = Field(min_length=16, max_length=512)
    device_name: str = Field(default="device", max_length=120)


class RefreshRequest(BaseModel):
    refresh_token: str = Field(min_length=16, max_length=512)


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    device_id: str
    kdf_params: dict[str, Any] | None = None
    wrapped_vault_key: str | None = None
    wrapped_nonce: str | None = None


class DeviceOut(BaseModel):
    id: str
    name: str
    ip_address: str | None = None
    created_at: datetime
    last_seen_at: datetime
    revoked: bool


class ItemIn(BaseModel):
    item_type: str = Field(min_length=1, max_length=32)
    ciphertext: str
    nonce: str
    base_version: int | None = None
    deleted: bool = False


class ItemOut(BaseModel):
    id: str
    item_type: str
    ciphertext: str
    nonce: str
    version: int
    deleted: bool
    updated_at: datetime


class ItemListResponse(BaseModel):
    items: list[ItemOut]
    cursor: datetime