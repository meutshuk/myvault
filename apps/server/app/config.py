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
    cors_origins: list[str] = []


@lru_cache
def get_settings() -> Settings:
    return Settings()
