from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "sqlite+aiosqlite:///./myvault.db"
    jwt_secret: str = "dev-secret-change-me-0123456789abcdef0123"
    access_token_ttl_seconds: int = 900
    refresh_token_ttl_seconds: int = 60 * 60 * 24 * 30
    max_blob_bytes: int = 256 * 1024
    max_items_per_request: int = 500
    # One attachment's plaintext, and everything one account may store. The server only
    # ever sees ciphertext, which is 28 bytes longer than the file (nonce and tag).
    max_attachment_bytes: int = 10 * 1024 * 1024
    attachment_quota_bytes: int = 100 * 1024 * 1024
    cors_origins: list[str] = []
    rate_limit_enabled: bool = True
    rate_limit_window_seconds: int = 60
    rate_limit_auth: int = 15
    rate_limit_refresh: int = 120
    rate_limit_default: int = 1200
    trust_proxy: bool = False
    require_email_verification: bool = True
    dev_console_mailer: bool = True
    public_base_url: str = "http://127.0.0.1:8000"
    registration_token_ttl_seconds: int = 10 * 60
    deletion_token_ttl_seconds: int = 60 * 60
    # How long a deletion asked for on the web page waits, so its owner can cancel it.
    deletion_grace_days: int = 7
    # Shown on the deletion page: how long encrypted backups keep deleted data.
    backup_retention_days: int = 14
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    smtp_starttls: bool = True


@lru_cache
def get_settings() -> Settings:
    return Settings()
