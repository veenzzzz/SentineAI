"""Unit tests for Pydantic Settings configuration management."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from backend.core.config import Settings
from backend.core.logging import redact_secrets


def test_default_settings_do_not_require_api_key() -> None:
    settings = Settings(_env_file=None, gemini_api_key=None)
    assert settings.app_name == "SentinelAI"
    assert settings.has_gemini_api_key is False
    assert settings.api_v1_prefix == "/api/v1"


def test_whitespace_api_key_is_normalized_to_none() -> None:
    settings = Settings(_env_file=None, gemini_api_key="   ")
    assert settings.gemini_api_key is None
    assert settings.has_gemini_api_key is False


def test_secret_api_key_is_masked_in_repr() -> None:
    fake_value = "AIzaSyDummyKeyValueForUnitTestOnly12345"
    settings = Settings(_env_file=None, gemini_api_key=fake_value)
    assert settings.has_gemini_api_key is True
    assert fake_value not in repr(settings)


def test_cors_origins_parsing() -> None:
    settings = Settings(
        _env_file=None,
        cors_origins="http://localhost:3000, http://localhost:5173 ,",
    )
    assert settings.cors_origin_list == ["http://localhost:3000", "http://localhost:5173"]


def test_invalid_port_raises_validation_error() -> None:
    with pytest.raises(ValidationError):
        Settings(_env_file=None, port=99999)


def test_secret_redaction_masks_tokens() -> None:
    sample = "Failed request with key AIzaSyDummyKeyValueForUnitTestOnly12345 and Bearer abc.def.ghi"
    redacted = redact_secrets(sample)
    assert "AIzaSyDummyKeyValueForUnitTestOnly12345" not in redacted
    assert "Bearer abc.def.ghi" not in redacted
    assert "[REDACTED]" in redacted
