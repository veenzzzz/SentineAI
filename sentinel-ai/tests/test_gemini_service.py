"""Unit tests for GeminiService using mocked SDK calls (no network required)."""

from __future__ import annotations

from unittest.mock import MagicMock

import pytest

from backend.core.config import Settings
from backend.services.gemini_service import GeminiNotConfiguredError, GeminiService


@pytest.mark.asyncio
async def test_probe_raises_when_unconfigured() -> None:
    settings = Settings(_env_file=None, gemini_api_key=None)
    service = GeminiService(settings)

    with pytest.raises(GeminiNotConfiguredError):
        await service.probe("ping")


@pytest.mark.asyncio
async def test_probe_returns_structured_result_on_success() -> None:
    settings = Settings(
        _env_file=None,
        gemini_api_key="AIzaSyMockedKeyForUnitTestingOnly123456",
        gemini_model="gemini-helium",
        gemini_timeout_seconds=5.0,
        gemini_max_retries=0,
    )
    service = GeminiService(settings)

    mock_response = MagicMock()
    mock_response.text = "  SENTINEL_OK  "
    mock_client = MagicMock()
    mock_client.models.generate_content.return_value = mock_response
    service._client = mock_client

    result = await service.probe("Reply with exactly: SENTINEL_OK")

    assert result.model == "gemini-helium"
    assert result.response_text == "SENTINEL_OK"
    assert result.latency_ms >= 0.0
    mock_client.models.generate_content.assert_called_once_with(
        model="gemini-helium",
        contents="Reply with exactly: SENTINEL_OK",
    )


@pytest.mark.asyncio
async def test_probe_propagates_timeout_error() -> None:
    settings = Settings(
        _env_file=None,
        gemini_api_key="AIzaSyMockedKeyForUnitTestingOnly123456",
        gemini_model="gemini-helium",
        gemini_timeout_seconds=1.0,
        gemini_max_retries=0,
    )
    service = GeminiService(settings)

    def slow_call(_prompt: str) -> str:
        import time

        time.sleep(1.5)
        return "too late"

    service._generate_sync = slow_call  # type: ignore[method-assign]

    with pytest.raises(TimeoutError):
        await service.probe("ping")
