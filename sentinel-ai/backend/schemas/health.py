"""Typed request and response schemas for health and system endpoints."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


class HealthResponse(BaseModel):
    """Basic service liveness response."""

    status: Literal["ok"] = "ok"
    service: str
    version: str
    environment: str
    phase: str = "phase-1"
    timestamp: datetime
    uptime_seconds: float = Field(ge=0.0)


class GeminiProbeRequest(BaseModel):
    """Optional diagnostic prompt payload for the Gemini readiness check."""

    prompt: str = Field(
        default="Reply with exactly: SENTINEL_OK",
        min_length=1,
        max_length=500,
    )


class GeminiHealthResponse(BaseModel):
    """Result of executing a live check against the Gemini API."""

    status: Literal["ok", "unconfigured", "error"]
    configured: bool
    model: str
    latency_ms: float | None = Field(default=None, ge=0.0)
    response_preview: str | None = None
    error_type: str | None = None
    error_message: str | None = None
    timestamp: datetime


class SystemInfoResponse(BaseModel):
    """Sanitized runtime metadata with zero secret values exposed."""

    app_name: str
    app_version: str
    app_env: str
    phase: str = "phase-1"
    python_version: str
    api_v1_prefix: str
    log_level: str
    gemini_configured: bool
    gemini_model: str
    gemini_timeout_seconds: float
    cors_origins_count: int
