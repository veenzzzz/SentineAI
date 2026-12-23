"""Application configuration management using Pydantic Settings."""

from __future__ import annotations

from functools import lru_cache
from typing import Literal

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Typed runtime settings loaded from environment variables and optional .env file."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    app_name: str = Field(default="SentinelAI", min_length=1, max_length=64)
    app_env: Literal["development", "staging", "production", "test"] = "development"
    app_version: str = Field(default="0.1.0", min_length=1, max_length=32)
    api_v1_prefix: str = Field(default="/api/v1", pattern=r"^/[a-zA-Z0-9/_-]+$")
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] = "INFO"
    debug: bool = False

    host: str = Field(default="0.0.0.0", min_length=1)
    port: int = Field(default=8000, ge=1, le=65535)

    cors_origins: str = Field(default="http://localhost:3000,http://localhost:5173")

    gemini_api_key: SecretStr | None = Field(default=None)
    gemini_model: str = Field(default="gemini-helium", min_length=1, max_length=100)
    gemini_timeout_seconds: float = Field(default=20.0, ge=1.0, le=120.0)
    gemini_max_retries: int = Field(default=2, ge=0, le=5)

    auth_token_secret: SecretStr | None = Field(default=None)
    sentinel_require_auth: bool | None = Field(default=None)
    auth_token_ttl_seconds: int = Field(default=28800, ge=300, le=604800)

    @field_validator("gemini_api_key", mode="before")
    @classmethod
    def normalize_empty_api_key(cls, value: str | None) -> str | None:
        """Treat empty or whitespace-only API keys as unset."""
        if value is None:
            return None
        if isinstance(value, str) and not value.strip():
            return None
        return value.strip() if isinstance(value, str) else value

    @property
    def cors_origin_list(self) -> list[str]:
        """Parse comma-separated CORS origins safely."""
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def has_gemini_api_key(self) -> bool:
        """Return whether a non-empty Gemini API key is configured."""
        return self.gemini_api_key is not None and bool(self.gemini_api_key.get_secret_value())


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return a cached Settings instance for the current process."""
    return Settings()
