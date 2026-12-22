"""Endpoint tests for root, health-check, and system info routes."""

from __future__ import annotations

from fastapi.testclient import TestClient


def test_root_endpoint_returns_phase_metadata(client: TestClient) -> None:
    response = client.get("/")
    assert response.status_code == 200
    payload = response.json()
    assert payload["service"] == "SentinelAI-Test"
    assert payload["phase"] == "phase-1"
    assert payload["health"] == "/api/v1/health"


def test_health_endpoint_returns_ok_and_request_id(client: TestClient) -> None:
    response = client.get("/api/v1/health", headers={"X-Request-ID": "req-phase1-check"})
    assert response.status_code == 200
    assert response.headers["X-Request-ID"] == "req-phase1-check"

    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["service"] == "SentinelAI-Test"
    assert payload["environment"] == "test"
    assert payload["phase"] == "phase-1"
    assert payload["uptime_seconds"] >= 0.0
    assert "timestamp" in payload


def test_system_info_never_exposes_api_key(client: TestClient) -> None:
    response = client.get("/api/v1/system/info")
    assert response.status_code == 200
    payload = response.json()
    assert payload["gemini_configured"] is False
    assert payload["gemini_model"] == "gemini-helium"
    assert "gemini_api_key" not in payload
    assert "api_key" not in payload


def test_gemini_probe_returns_503_when_unconfigured(client: TestClient) -> None:
    response = client.post("/api/v1/health/gemini", json={"prompt": "Reply with OK"})
    assert response.status_code == 503
    payload = response.json()
    assert payload["status"] == "unconfigured"
    assert payload["configured"] is False
    assert payload["error_type"] == "GeminiNotConfiguredError"


def test_gemini_probe_rejects_empty_prompt(client: TestClient) -> None:
    response = client.post("/api/v1/health/gemini", json={"prompt": ""})
    assert response.status_code == 422
    payload = response.json()
    assert payload["error"] == "validation_error"
