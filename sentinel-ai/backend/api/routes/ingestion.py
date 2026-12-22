"""FastAPI routes for Log Upload, OTel/Docker/REST Ingestion, Service Discovery, and Health (Phases 4–8)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field

from backend.api.routes.applications import registry_service
from backend.middleware.auth import require_ingestion_auth
from backend.middleware.tenant import resolve_tenant_context
from onboarding.integrations import build_docker_guide, build_otel_guide, build_rest_api_guide
from onboarding.log_parser import LogParsePreview, parse_log_content
from onboarding.models import (
    ApplicationRecord,
    ConnectionStatus,
    DiscoveredServiceRecord,
    OnboardingAuditLog,
    TelemetryUploadRecord,
    TenantContext,
)
from onboarding.service import _generate_id
from onboarding.telemetry import (
    ApplicationHealthSummary,
    EventIngestItem,
    LogIngestItem,
    MetricIngestItem,
    ServiceUpdateRequest,
    SpanIngestItem,
    TelemetryAndDiscoveryStore,
)

router = APIRouter(tags=["Telemetry Ingestion & Discovery"])
telemetry_store = TelemetryAndDiscoveryStore()


class LogFilePayload(BaseModel):
    filename: str = Field(min_length=1, max_length=180)
    content: str
    default_service: str | None = Field(default=None, max_length=80)


class LogsIngestRequest(BaseModel):
    logs: list[LogIngestItem] = Field(min_length=1, max_length=500)


class MetricsIngestRequest(BaseModel):
    metrics: list[MetricIngestItem] = Field(min_length=1, max_length=500)


class TracesIngestRequest(BaseModel):
    spans: list[SpanIngestItem] = Field(min_length=1, max_length=500)


class EventsIngestRequest(BaseModel):
    events: list[EventIngestItem] = Field(min_length=1, max_length=200)


def _sync_app_telemetry_counters(app: ApplicationRecord, count_delta: int, services_count: int) -> None:
    now = datetime.now(tz=UTC)
    updated_app = app.model_copy(
        update={
            "connection_status": ConnectionStatus.RECEIVING_TELEMETRY,
            "last_telemetry_at": now,
            "received_records_count": app.received_records_count + count_delta,
            "discovered_services_count": services_count,
            "updated_at": now,
        }
    )
    registry_service._apps[app.app_id] = updated_app
    # Emit real threshold-based incidents to NotificationService without blocking ingestion
    try:
        from alerting.models import AlertEventType, AlertSeverity, NotificationDispatchRequest
        from backend.api.routes.alerting import notification_service

        health = telemetry_store.compute_health(updated_app)
        for inc in health.active_incidents:
            sev = AlertSeverity.CRITICAL if inc.severity == "critical" else AlertSeverity.WARNING
            ev_type = (
                AlertEventType.HIGH_ERROR_RATE
                if "error rate" in inc.title.lower()
                else AlertEventType.LATENCY_SPIKE
                if "latency" in inc.title.lower()
                else AlertEventType.RESOURCE_SPIKE
            )
            notification_service.dispatch_event(
                organization_id=updated_app.organization_id,
                payload=NotificationDispatchRequest(
                    app_id=updated_app.app_id,
                    incident_id=inc.incident_id,
                    event_type=ev_type,
                    severity=sev,
                    service_name=inc.service,
                    environment=updated_app.environment.value,
                    title=f"{updated_app.name}: {inc.title}",
                    description=inc.reason,
                    anomaly_details={"overall_health": health.overall_health},
                ),
            )
    except Exception:
        # Notification errors must never interrupt telemetry ingestion.
        pass


def _require_app_for_auth(app_id: str, org_id: str) -> ApplicationRecord:
    app = registry_service.get_application(app_id, organization_id=org_id)
    if not app:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found.")
    return app


def _request_base_url(request: Request) -> str:
    return str(request.base_url).rstrip("/")


# --- Phase 4: Log File Upload & Parsing ---
@router.post(
    "/applications/{app_id}/logs/preview",
    response_model=LogParsePreview,
    summary="Validate, redact secrets, and preview parsed logs without ingesting",
)
async def preview_log_upload(
    app_id: str,
    payload: LogFilePayload,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> LogParsePreview:
    app = registry_service.get_application(app_id, organization_id=tenant.organization_id)
    if not app:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found.")
    try:
        preview, _ = parse_log_content(
            filename=payload.filename,
            content=payload.content,
            default_service=payload.default_service,
        )
        return preview
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post(
    "/applications/{app_id}/logs/upload",
    status_code=status.HTTP_201_CREATED,
    summary="Parse, redact, and ingest an uploaded log file for this application",
)
async def commit_log_upload(
    app_id: str,
    payload: LogFilePayload,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> dict[str, Any]:
    app = registry_service.get_application(app_id, organization_id=tenant.organization_id)
    if not app:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found.")
    try:
        preview, entries = parse_log_content(
            filename=payload.filename,
            content=payload.content,
            default_service=payload.default_service,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    upload_rec = TelemetryUploadRecord(
        upload_id=f"upl_{uuid.uuid4().hex[:10]}",
        app_id=app.app_id,
        organization_id=app.organization_id,
        filename=preview.filename,
        file_format=preview.file_format,
        size_bytes=preview.size_bytes,
        records_parsed=preview.records_parsed,
        parse_errors=preview.parse_errors_count,
    )
    svc_count = telemetry_store.ingest_parsed_upload(app, upload_rec, entries)
    _sync_app_telemetry_counters(app, preview.records_parsed, svc_count)
    registry_service._audit_logs.insert(
        0,
        OnboardingAuditLog(
            audit_id=_generate_id("aud"),
            organization_id=app.organization_id,
            app_id=app.app_id,
            actor=tenant.actor,
            action="logs.uploaded",
            detail=f"Uploaded '{preview.filename}' ({preview.records_parsed} parsed, {preview.redacted_secrets_count} redacted).",
        ),
    )
    return {"upload": upload_rec.model_dump(), "preview": preview.model_dump()}


@router.get(
    "/applications/{app_id}/logs/uploads",
    response_model=list[TelemetryUploadRecord],
    summary="List uploaded log file history for an application",
)
async def list_log_uploads(
    app_id: str,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> list[TelemetryUploadRecord]:
    app = registry_service.get_application(app_id, organization_id=tenant.organization_id)
    if not app:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found.")
    return telemetry_store.list_uploads(app.organization_id, app.app_id)


# --- Phases 5 & 6: Setup Guides ---
@router.get("/applications/{app_id}/integrations/otel", summary="Generate OpenTelemetry integration guide")
async def get_otel_integration_guide(
    app_id: str,
    request: Request,
    language: str | None = Query(default=None, max_length=32),
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> dict[str, Any]:
    app = registry_service.get_application(app_id, organization_id=tenant.organization_id)
    if not app:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found.")
    return build_otel_guide(app, language=language, base_url=_request_base_url(request))


@router.get("/applications/{app_id}/integrations/docker", summary="Generate Docker Compose overlay guide")
async def get_docker_integration_guide(
    app_id: str,
    request: Request,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> dict[str, Any]:
    app = registry_service.get_application(app_id, organization_id=tenant.organization_id)
    if not app:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found.")
    return build_docker_guide(app, base_url=_request_base_url(request))


@router.get("/applications/{app_id}/integrations/rest", summary="Generate REST API ingestion docs")
async def get_rest_integration_guide(
    app_id: str,
    request: Request,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> dict[str, Any]:
    app = registry_service.get_application(app_id, organization_id=tenant.organization_id)
    if not app:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found.")
    return build_rest_api_guide(app, base_url=_request_base_url(request))


# --- Phases 5 & 6: Authenticated Ingestion Endpoints ---
@router.post("/ingest/otel", status_code=status.HTTP_202_ACCEPTED, summary="Ingest OTLP JSON logs, metrics, and traces")
async def ingest_otel(
    payload: dict[str, Any],
    auth=Depends(require_ingestion_auth),
) -> dict[str, Any]:
    app = _require_app_for_auth(auth.app_id, auth.organization_id)
    counts = telemetry_store.ingest_otlp(app, payload)
    total = sum(counts.values())
    if total > 0:
        svc_count = len(telemetry_store.list_services(app.organization_id, app.app_id)["services"])
        _sync_app_telemetry_counters(app, total, svc_count)
    return {"app_id": app.app_id, "ingested": counts}


@router.post("/ingest/logs", status_code=status.HTTP_202_ACCEPTED, summary="Ingest structured logs via REST API")
async def ingest_logs(
    payload: LogsIngestRequest,
    auth=Depends(require_ingestion_auth),
) -> dict[str, Any]:
    app = _require_app_for_auth(auth.app_id, auth.organization_id)
    count = telemetry_store.ingest_logs(app, payload.logs)
    svc_count = len(telemetry_store.list_services(app.organization_id, app.app_id)["services"])
    _sync_app_telemetry_counters(app, count, svc_count)
    return {"app_id": app.app_id, "ingested_logs": count}


@router.post("/ingest/metrics", status_code=status.HTTP_202_ACCEPTED, summary="Ingest metrics via REST API")
async def ingest_metrics(
    payload: MetricsIngestRequest,
    auth=Depends(require_ingestion_auth),
) -> dict[str, Any]:
    app = _require_app_for_auth(auth.app_id, auth.organization_id)
    count = telemetry_store.ingest_metrics(app, payload.metrics)
    svc_count = len(telemetry_store.list_services(app.organization_id, app.app_id)["services"])
    _sync_app_telemetry_counters(app, count, svc_count)
    return {"app_id": app.app_id, "ingested_metrics": count}


@router.post("/ingest/traces", status_code=status.HTTP_202_ACCEPTED, summary="Ingest distributed spans via REST API")
async def ingest_traces(
    payload: TracesIngestRequest,
    auth=Depends(require_ingestion_auth),
) -> dict[str, Any]:
    app = _require_app_for_auth(auth.app_id, auth.organization_id)
    count = telemetry_store.ingest_traces(app, payload.spans)
    svc_count = len(telemetry_store.list_services(app.organization_id, app.app_id)["services"])
    _sync_app_telemetry_counters(app, count, svc_count)
    return {"app_id": app.app_id, "ingested_spans": count}


@router.post("/ingest/events", status_code=status.HTTP_202_ACCEPTED, summary="Ingest operational events via REST API")
async def ingest_events(
    payload: EventsIngestRequest,
    auth=Depends(require_ingestion_auth),
) -> dict[str, Any]:
    app = _require_app_for_auth(auth.app_id, auth.organization_id)
    count = telemetry_store.ingest_events(app, payload.events)
    svc_count = len(telemetry_store.list_services(app.organization_id, app.app_id)["services"])
    _sync_app_telemetry_counters(app, count, svc_count)
    return {"app_id": app.app_id, "ingested_events": count}


# --- Phase 7: Automatic Service Discovery & Manual Corrections ---
@router.get("/applications/{app_id}/services", summary="List discovered services and dependency graph")
async def list_discovered_services(
    app_id: str,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> dict[str, Any]:
    app = registry_service.get_application(app_id, organization_id=tenant.organization_id)
    if not app:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found.")
    return telemetry_store.list_services(app.organization_id, app.app_id)


@router.patch(
    "/applications/{app_id}/services/{service_id}",
    response_model=DiscoveredServiceRecord,
    summary="Manually correct discovered service name, metadata, or dependencies",
)
async def update_discovered_service(
    app_id: str,
    service_id: str,
    payload: ServiceUpdateRequest,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> DiscoveredServiceRecord:
    app = registry_service.get_application(app_id, organization_id=tenant.organization_id)
    if not app:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found.")
    updated = telemetry_store.update_service(app.organization_id, app.app_id, service_id, payload)
    if not updated:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Discovered service not found.")
    return updated


# --- Phase 8: Application Health Monitoring & Isolated Telemetry ---
@router.get(
    "/applications/{app_id}/health",
    response_model=ApplicationHealthSummary,
    summary="Compute real telemetry-based health for a single application",
)
async def get_application_health(
    app_id: str,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> ApplicationHealthSummary:
    app = registry_service.get_application(app_id, organization_id=tenant.organization_id)
    if not app:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found.")
    return telemetry_store.compute_health(app)


@router.get("/applications/{app_id}/telemetry", summary="Inspect recent isolated telemetry records")
async def get_application_telemetry(
    app_id: str,
    limit: int = Query(default=50, ge=1, le=200),
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> dict[str, Any]:
    app = registry_service.get_application(app_id, organization_id=tenant.organization_id)
    if not app:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found.")
    return telemetry_store.get_recent_telemetry(app.organization_id, app.app_id, limit=limit)
