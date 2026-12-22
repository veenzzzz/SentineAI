"""Shared pytest fixtures for SentinelAI Phase 1 backend tests."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from backend.core.config import Settings, get_settings
from backend.main import create_app


@pytest.fixture()
def test_settings() -> Settings:
    """Provide deterministic test settings without reading real secrets."""
    return Settings(
        app_name="SentinelAI-Test",
        app_env="test",
        app_version="0.1.0",
        log_level="WARNING",
        gemini_api_key=None,
        gemini_model="gemini-helium",
        gemini_timeout_seconds=5.0,
        gemini_max_retries=1,
    )


@pytest.fixture()
def client(test_settings: Settings) -> TestClient:
    """Return a FastAPI TestClient wired to isolated test settings."""
    app = create_app(settings=test_settings)
    app.dependency_overrides[get_settings] = lambda: test_settings
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()
