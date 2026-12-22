"""Health-check, Gemini readiness probe, and system info endpoints."""

from __future__ import annotations

import logging
import sys
import time
from datetime import UTC, datetime
from functools import lru_cache

from fastapi import APIRouter, Depends, Request, Response, status
from google.genai import errors as genai_errors

from backend.core.config import Settings, get_settings
from backend.schemas.health import (
    GeminiHealthResponse,
    GeminiProbeRequest,
    HealthResponse,
    SystemInfoResponse,
)
from backend.services.gemini_service import GeminiNotConfiguredError, GeminiService

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Health & Diagnostics"])


@lru_cache(maxsize=1)
def get_gemini_service() -> GeminiService:
    """Provide a cached GeminiService instance wired to process settings."""
    return GeminiService(get_settings())


@router.get("/health", response_model=HealthResponse, summary="Service liveness check")
async def health_check(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> HealthResponse:
    """Return service liveness, runtime environment, and process uptime."""
    started_at: float = getattr(request.app.state, "started_at", time.monotonic())
    uptime_seconds = round(max(0.0, time.monotonic() - started_at), 3)

    return HealthResponse(
        status="ok",
        service=settings.app_name,
        version=settings.app_version,
        environment=settings.app_env,
        phase="phase-1",
        timestamp=datetime.now(tz=UTC),
        uptime_seconds=uptime_seconds,
    )


@router.get(
    "/system/info",
    response_model=SystemInfoResponse,
    summary="Sanitized runtime configuration summary",
)
async def system_info(
    settings: Settings = Depends(get_settings),
) -> SystemInfoResponse:
    """Return non-sensitive runtime metadata for Phase 1 operational checks."""
    return SystemInfoResponse(
        app_name=settings.app_name,
        app_version=settings.app_version,
        app_env=settings.app_env,
        phase="phase-1",
        python_version=f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}",
        api_v1_prefix=settings.api_v1_prefix,
        log_level=settings.log_level,
        gemini_configured=settings.has_gemini_api_key,
        gemini_model=settings.gemini_model,
        gemini_timeout_seconds=settings.gemini_timeout_seconds,
        cors_origins_count=len(settings.cors_origin_list),
    )


@router.post(
    "/health/gemini",
    response_model=GeminiHealthResponse,
    summary="Live Gemini API connectivity probe",
)
async def gemini_health_probe(
    response: Response,
    payload: GeminiProbeRequest | None = None,
    gemini: GeminiService = Depends(get_gemini_service),
) -> GeminiHealthResponse:
    """Verify real connectivity to the Gemini API without exposing credentials."""
    prompt = payload.prompt if payload is not None else "Reply with exactly: SENTINEL_OK"
    now = datetime.now(tz=UTC)

    try:
        result = await gemini.probe(prompt=prompt)
        return GeminiHealthResponse(
            status="ok",
            configured=True,
            model=result.model,
            latency_ms=result.latency_ms,
            response_preview=result.response_text[:240],
            timestamp=now,
        )
    except GeminiNotConfiguredError as exc:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return GeminiHealthResponse(
            status="unconfigured",
            configured=False,
            model=gemini.model,
            error_type=type(exc).__name__,
            error_message=str(exc),
            timestamp=now,
        )
    except TimeoutError:
        response.status_code = status.HTTP_504_GATEWAY_TIMEOUT
        return GeminiHealthResponse(
            status="error",
            configured=True,
            model=gemini.model,
            error_type="TimeoutError",
            error_message="Gemini API request timed out before returning a response.",
            timestamp=now,
        )
    except genai_errors.APIError as exc:
        response.status_code = status.HTTP_502_BAD_GATEWAY
        logger.error("Gemini API error during probe", extra={"error_code": getattr(exc, "code", None)})
        return GeminiHealthResponse(
            status="error",
            configured=True,
            model=gemini.model,
            error_type="APIError",
            error_message=str(exc)[:300],
            timestamp=now,
        )
    except Exception as exc:  # noqa: BLE001
        response.status_code = status.HTTP_500_INTERNAL_SERVER_ERROR
        logger.exception("Unexpected error during Gemini probe")
        return GeminiHealthResponse(
            status="error",
            configured=gemini.is_configured,
            model=gemini.model,
            error_type=type(exc).__name__,
            error_message="Unexpected server error while probing Gemini API.",
            timestamp=now,
        )
