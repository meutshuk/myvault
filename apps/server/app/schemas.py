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


class ChangePasswordRequest(BaseModel):
    current_auth_key: str = Field(min_length=16, max_length=512)
    auth_key: str = Field(min_length=16, max_length=512)
    kdf_params: dict[str, Any]
    wrapped_vault_key: str = Field(max_length=2048)
    wrapped_nonce: str = Field(max_length=64)


class SetRecoveryRequest(BaseModel):
    current_auth_key: str = Field(min_length=16, max_length=512)
    recovery_auth_key: str = Field(min_length=16, max_length=512)
    recovery_wrapped_vault_key: str = Field(max_length=2048)
    recovery_wrapped_nonce: str = Field(max_length=64)


class RecoveryStatus(BaseModel):
    configured: bool
    created_at: datetime | None = None


class RecoverStartRequest(BaseModel):
    email: EmailStr
    recovery_auth_key: str = Field(min_length=16, max_length=512)


class RecoverStartResponse(BaseModel):
    recovery_wrapped_vault_key: str
    recovery_wrapped_nonce: str


class RecoverCompleteRequest(BaseModel):
    email: EmailStr
    recovery_auth_key: str = Field(min_length=16, max_length=512)
    # The new master password's material.
    auth_key: str = Field(min_length=16, max_length=512)
    kdf_params: dict[str, Any]
    wrapped_vault_key: str = Field(max_length=2048)
    wrapped_nonce: str = Field(max_length=64)
    # Recovering uses the key up, so the next one comes with it.
    new_recovery_auth_key: str = Field(min_length=16, max_length=512)
    new_recovery_wrapped_vault_key: str = Field(max_length=2048)
    new_recovery_wrapped_nonce: str = Field(max_length=64)
    device_name: str = Field(default="device", max_length=120)


class DeleteAccountRequest(BaseModel):
    current_auth_key: str = Field(min_length=16, max_length=512)


class DeletionRequest(BaseModel):
    email: EmailStr


class DeletionTokenRequest(BaseModel):
    token: str = Field(min_length=16, max_length=128)


class DeletionScheduled(BaseModel):
    due_at: datetime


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