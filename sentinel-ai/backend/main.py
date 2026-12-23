"""FastAPI application factory and entrypoint for SentinelAI Phase 1."""

from __future__ import annotations

import logging
import time
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from backend.api.routes.advanced import router as advanced_router
from backend.api.routes.alerting import router as alerting_router
from backend.api.routes.applications import router as applications_router
from backend.api.routes.auth import router as auth_router
from backend.api.routes.credentials import router as credentials_router
from backend.api.routes.health import router as health_router
from backend.api.routes.ingestion import router as ingestion_router
from backend.api.routes.organizations import router as organizations_router
from backend.core.config import Settings, get_settings
from backend.core.logging import configure_logging

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Initialize startup timestamp and emit structured lifecycle events."""
    settings: Settings = app.state.settings
    app.state.started_at = time.monotonic()
    logger.info(
        "SentinelAI backend starting",
        extra={
            "app_env": settings.app_env,
            "version": settings.app_version,
            "gemini_configured": settings.has_gemini_api_key,
            "gemini_model": settings.gemini_model,
        },
    )
    yield
    logger.info("SentinelAI backend shutting down")


def create_app(settings: Settings | None = None) -> FastAPI:
    """Construct and configure the FastAPI application instance."""
    resolved_settings = settings or get_settings()
    configure_logging(resolved_settings.log_level)

    app = FastAPI(
        title=f"{resolved_settings.app_name} API",
        description="Autonomous AI Incident Investigator — Phase 1 Backend Foundation",
        version=resolved_settings.app_version,
        debug=resolved_settings.debug,
        lifespan=lifespan,
    )
    app.state.settings = resolved_settings
    app.state.started_at = time.monotonic()

    app.add_middleware(
        CORSMiddleware,
        allow_origins=resolved_settings.cors_origin_list,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=[
            "Content-Type",
            "X-Request-ID",
            "X-Organization-ID",
            "X-Actor",
            "X-API-Key",
            "Authorization",
            "X-Application-ID",
        ],
    )

    @app.middleware("http")
    async def attach_request_id(request: Request, call_next):
        request_id = request.headers.get("X-Request-ID") or str(uuid.uuid4())
        started = time.perf_counter()
        response = await call_next(request)
        duration_ms = round((time.perf_counter() - started) * 1000.0, 2)
        response.headers["X-Request-ID"] = request_id
        logger.info(
            "HTTP request handled",
            extra={
                "request_id": request_id,
                "method": request.method,
                "path": request.url.path,
                "status_code": response.status_code,
                "duration_ms": duration_ms,
            },
        )
        return response

    @app.exception_handler(RequestValidationError)
    async def validation_exception_handler(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            content={
                "error": "validation_error",
                "message": "Request validation failed.",
                "details": exc.errors(),
                "path": request.url.path,
            },
        )

    @app.get("/", tags=["Root"], summary="Root metadata endpoint")
    async def root() -> dict[str, str]:
        return {
            "service": resolved_settings.app_name,
            "version": resolved_settings.app_version,
            "phase": "phase-1",
            "docs": "/docs",
            "health": f"{resolved_settings.api_v1_prefix}/health",
        }

    app.include_router(health_router, prefix=resolved_settings.api_v1_prefix)
    app.include_router(advanced_router, prefix=resolved_settings.api_v1_prefix)
    app.include_router(auth_router, prefix=resolved_settings.api_v1_prefix)
    app.include_router(applications_router, prefix=resolved_settings.api_v1_prefix)
    app.include_router(organizations_router, prefix=resolved_settings.api_v1_prefix)
    app.include_router(credentials_router, prefix=resolved_settings.api_v1_prefix)
    app.include_router(ingestion_router, prefix=resolved_settings.api_v1_prefix)
    app.include_router(alerting_router, prefix=resolved_settings.api_v1_prefix)
    return app


app = create_app()
