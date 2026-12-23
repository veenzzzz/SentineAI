"""Isolated Telemetry Ingestion, Auto Service Discovery, and Health Monitoring (Phases 4–8).

Guarantees:
- Every record is scoped strictly to (organization_id, app_id).
- Services and dependency edges are discovered ONLY from real incoming telemetry.
- Health metrics return `None` when telemetry does not supply them — never fabricated.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from pydantic import BaseModel, Field

from onboarding.log_parser import ParsedLogEntry, redact_secrets
from onboarding.models import (
    ApplicationRecord,
    ConnectionStatus,
    DiscoveredServiceRecord,
    TelemetryUploadRecord,
)


class LogIngestItem(BaseModel):
    service: str | None = Field(default=None, max_length=80)
    level: str = Field(default="INFO", max_length=16)
    message: str = Field(min_length=1, max_length=2000)
    timestamp: str | None = None
    version: str | None = Field(default=None, max_length=48)
    environment: str | None = Field(default=None, max_length=48)
    host_metadata: dict[str, Any] = Field(default_factory=dict)


class MetricIngestItem(BaseModel):
    service: str | None = Field(default=None, max_length=80)
    name: str = Field(min_length=1, max_length=80)
    value: float
    unit: str = Field(default="", max_length=24)
    timestamp: str | None = None
    version: str | None = Field(default=None, max_length=48)
    host_metadata: dict[str, Any] = Field(default_factory=dict)


class SpanIngestItem(BaseModel):
    trace_id: str = Field(min_length=1, max_length=128)
    span_id: str = Field(min_length=1, max_length=128)
    parent_span_id: str | None = Field(default=None, max_length=128)
    service: str = Field(min_length=1, max_length=80)
    downstream_service: str | None = Field(default=None, max_length=80)
    operation: str = Field(default="request", max_length=120)
    duration_ms: float = Field(ge=0)
    status: str = Field(default="ok", max_length=24)
    timestamp: str | None = None
    version: str | None = Field(default=None, max_length=48)
    host_metadata: dict[str, Any] = Field(default_factory=dict)


class EventIngestItem(BaseModel):
    service: str | None = Field(default=None, max_length=80)
    type: str = Field(default="event", max_length=48)
    message: str = Field(min_length=1, max_length=1000)
    version: str | None = Field(default=None, max_length=48)
    timestamp: str | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class ServiceUpdateRequest(BaseModel):
    service_name: str | None = Field(default=None, min_length=1, max_length=80)
    version: str | None = Field(default=None, max_length=48)
    environment: str | None = Field(default=None, max_length=48)
    dependencies: list[str] | None = None


class IsolatedIncident(BaseModel):
    incident_id: str
    app_id: str
    organization_id: str
    severity: str
    title: str
    reason: str
    service: str | None = None
    detected_at: str


class ApplicationHealthSummary(BaseModel):
    app_id: str
    organization_id: str
    overall_health: str
    connection_status: ConnectionStatus
    discovered_services_count: int
    request_volume: int | None = None
    error_rate_percent: float | None = None
    avg_latency_ms: float | None = None
    cpu_percent: float | None = None
    memory_percent: float | None = None
    active_incidents: list[IsolatedIncident] = Field(default_factory=list)
    last_telemetry_at: str | None = None
    received_records_count: int = 0
    unavailable_metrics: list[str] = Field(default_factory=list)


class AppTelemetryBucket:
    def __init__(self) -> None:
        self.logs: list[dict[str, Any]] = []
        self.metrics: list[dict[str, Any]] = []
        self.traces: list[dict[str, Any]] = []
        self.events: list[dict[str, Any]] = []
        self.uploads: list[TelemetryUploadRecord] = []
        self.services: dict[str, DiscoveredServiceRecord] = {}
        self.total_received: int = 0
        self.last_telemetry_at: str | None = None


class TelemetryAndDiscoveryStore:
    """In-memory multi-tenant telemetry store with automatic service discovery and health scoring."""

    def __init__(self, max_items_per_bucket: int = 500) -> None:
        self._buckets: dict[tuple[str, str], AppTelemetryBucket] = {}
        self._max_items = max_items_per_bucket

    def _bucket(self, org_id: str, app_id: str) -> AppTelemetryBucket:
        key = (org_id, app_id)
        if key not in self._buckets:
            self._buckets[key] = AppTelemetryBucket()
        return self._buckets[key]

    def _touch(self, bucket: AppTelemetryBucket, count: int) -> str:
        now = datetime.now(tz=UTC).isoformat()
        bucket.total_received += count
        bucket.last_telemetry_at = now
        return now

    def _register_service(
        self,
        bucket: AppTelemetryBucket,
        org_id: str,
        app_id: str,
        service_name: str | None,
        version: str | None = None,
        environment: str | None = None,
        host_metadata: dict[str, Any] | None = None,
        dependency: str | None = None,
    ) -> None:
        if not service_name or not service_name.strip():
            return
        clean = service_name.strip()[:80]
        now_dt = datetime.now(tz=UTC)
        existing = next(
            (s for s in bucket.services.values() if s.service_name.lower() == clean.lower()),
            None,
        )
        if not existing:
            deps = [dependency.strip()[:80]] if dependency and dependency.strip() and dependency.strip().lower() != clean.lower() else []
            rec = DiscoveredServiceRecord(
                service_id=f"svc_{uuid.uuid4().hex[:10]}",
                app_id=app_id,
                organization_id=org_id,
                service_name=clean,
                version=version,
                environment=environment,
                host_metadata=host_metadata or {},
                dependencies=deps,
                manually_corrected=False,
                last_seen_at=now_dt,
            )
            bucket.services[rec.service_id] = rec
            return

        deps = list(existing.dependencies)
        if (
            not existing.manually_corrected
            and dependency
            and dependency.strip()
            and dependency.strip().lower() != existing.service_name.lower()
            and dependency.strip()[:80] not in deps
        ):
            deps.append(dependency.strip()[:80])
        bucket.services[existing.service_id] = existing.model_copy(
            update={
                "version": version or existing.version,
                "environment": environment or existing.environment,
                "host_metadata": {**existing.host_metadata, **(host_metadata or {})},
                "dependencies": deps,
                "last_seen_at": now_dt,
            }
        )

    def ingest_parsed_upload(
        self,
        app: ApplicationRecord,
        upload: TelemetryUploadRecord,
        entries: list[ParsedLogEntry],
    ) -> int:
        bucket = self._bucket(app.organization_id, app.app_id)
        bucket.uploads.insert(0, upload)
        bucket.uploads = bucket.uploads[:50]
        for entry in entries:
            rec = {
                "timestamp": entry.timestamp or datetime.now(tz=UTC).isoformat(),
                "level": entry.level,
                "service": entry.service_name,
                "message": entry.message,
                "is_error": entry.is_error,
                "source": "upload",
            }
            bucket.logs.insert(0, rec)
            self._register_service(bucket, app.organization_id, app.app_id, entry.service_name, environment=app.environment.value)
        bucket.logs = bucket.logs[: self._max_items]
        self._touch(bucket, len(entries))
        return len(bucket.services)

    def ingest_logs(self, app: ApplicationRecord, items: list[LogIngestItem]) -> int:
        bucket = self._bucket(app.organization_id, app.app_id)
        now = self._touch(bucket, len(items))
        for item in items:
            clean_msg, _ = redact_secrets(item.message)
            level = item.level.upper()
            is_error = level in {"ERROR", "FATAL", "CRITICAL"}
            bucket.logs.insert(
                0,
                {
                    "timestamp": item.timestamp or now,
                    "level": level,
                    "service": item.service,
                    "message": clean_msg,
                    "is_error": is_error,
                    "source": "api",
                },
            )
            self._register_service(
                bucket,
                app.organization_id,
                app.app_id,
                item.service,
                version=item.version,
                environment=item.environment or app.environment.value,
                host_metadata=item.host_metadata,
            )
        bucket.logs = bucket.logs[: self._max_items]
        return len(items)

    def ingest_metrics(self, app: ApplicationRecord, items: list[MetricIngestItem]) -> int:
        bucket = self._bucket(app.organization_id, app.app_id)
        now = self._touch(bucket, len(items))
        for item in items:
            bucket.metrics.insert(
                0,
                {
                    "timestamp": item.timestamp or now,
                    "service": item.service,
                    "name": item.name.strip().lower(),
                    "value": item.value,
                    "unit": item.unit,
                },
            )
            self._register_service(
                bucket,
                app.organization_id,
                app.app_id,
                item.service,
                version=item.version,
                environment=app.environment.value,
                host_metadata=item.host_metadata,
            )
        bucket.metrics = bucket.metrics[: self._max_items]
        return len(items)

    def ingest_traces(self, app: ApplicationRecord, items: list[SpanIngestItem]) -> int:
        bucket = self._bucket(app.organization_id, app.app_id)
        now = self._touch(bucket, len(items))
        span_service_by_id: dict[str, str] = {}
        for item in items:
            span_service_by_id[item.span_id] = item.service
        for item in items:
            parent_svc = span_service_by_id.get(item.parent_span_id or "")
            bucket.traces.insert(
                0,
                {
                    "timestamp": item.timestamp or now,
                    "trace_id": item.trace_id,
                    "span_id": item.span_id,
                    "parent_span_id": item.parent_span_id,
                    "service": item.service,
                    "downstream_service": item.downstream_service,
                    "operation": item.operation,
                    "duration_ms": item.duration_ms,
                    "status": item.status.lower(),
                },
            )
            self._register_service(
                bucket,
                app.organization_id,
                app.app_id,
                item.service,
                version=item.version,
                environment=app.environment.value,
                host_metadata=item.host_metadata,
                dependency=item.downstream_service,
            )
            if item.downstream_service:
                self._register_service(
                    bucket,
                    app.organization_id,
                    app.app_id,
                    item.downstream_service,
                    environment=app.environment.value,
                )
            if parent_svc and parent_svc != item.service:
                self._register_service(
                    bucket,
                    app.organization_id,
                    app.app_id,
                    parent_svc,
                    dependency=item.service,
                )
        bucket.traces = bucket.traces[: self._max_items]
        return len(items)

    def ingest_events(self, app: ApplicationRecord, items: list[EventIngestItem]) -> int:
        bucket = self._bucket(app.organization_id, app.app_id)
        now = self._touch(bucket, len(items))
        for item in items:
            clean_msg, _ = redact_secrets(item.message)
            bucket.events.insert(
                0,
                {
                    "timestamp": item.timestamp or now,
                    "service": item.service,
                    "type": item.type,
                    "message": clean_msg,
                    "version": item.version,
                    "metadata": item.metadata,
                },
            )
            self._register_service(
                bucket,
                app.organization_id,
                app.app_id,
                item.service,
                version=item.version,
                environment=app.environment.value,
            )
        bucket.events = bucket.events[: self._max_items]
        return len(items)

    def ingest_otlp(self, app: ApplicationRecord, payload: dict[str, Any]) -> dict[str, int]:
        logs_in: list[LogIngestItem] = []
        metrics_in: list[MetricIngestItem] = []
        spans_in: list[SpanIngestItem] = []

        def _attr_map(attrs: list[dict[str, Any]] | None) -> dict[str, str]:
            out: dict[str, str] = {}
            for a in attrs or []:
                k = str(a.get("key", ""))
                v = a.get("value", {})
                if isinstance(v, dict):
                    val = v.get("stringValue") or v.get("intValue") or v.get("doubleValue") or v.get("boolValue")
                    if k and val is not None:
                        out[k] = str(val)
            return out

        for rl in payload.get("resourceLogs", []) or []:
            attrs = _attr_map((rl.get("resource") or {}).get("attributes"))
            svc = attrs.get("service.name")
            for sl in rl.get("scopeLogs", []) or []:
                for lr in sl.get("logRecords", []) or []:
                    body = lr.get("body") or {}
                    msg = body.get("stringValue") if isinstance(body, dict) else str(body)
                    if msg:
                        logs_in.append(
                            LogIngestItem(
                                service=svc,
                                level=str(lr.get("severityText") or "INFO"),
                                message=str(msg),
                                version=attrs.get("service.version"),
                                environment=attrs.get("deployment.environment"),
                            )
                        )

        for rm in payload.get("resourceMetrics", []) or []:
            attrs = _attr_map((rm.get("resource") or {}).get("attributes"))
            svc = attrs.get("service.name")
            for sm in rm.get("scopeMetrics", []) or []:
                for m in sm.get("metrics", []) or []:
                    m_name = str(m.get("name") or "")
                    gauge_pts = ((m.get("gauge") or {}).get("dataPoints")) or []
                    sum_pts = ((m.get("sum") or {}).get("dataPoints")) or []
                    for pt in [*gauge_pts, *sum_pts]:
                        val = pt.get("asDouble") if pt.get("asDouble") is not None else pt.get("asInt")
                        if m_name and val is not None:
                            metrics_in.append(
                                MetricIngestItem(
                                    service=svc,
                                    name=m_name,
                                    value=float(val),
                                    unit=str(m.get("unit") or ""),
                                    version=attrs.get("service.version"),
                                )
                            )

        for rs in payload.get("resourceSpans", []) or []:
            attrs = _attr_map((rs.get("resource") or {}).get("attributes"))
            svc = attrs.get("service.name") or "unknown-service"
            for ss in rs.get("scopeSpans", []) or []:
                for sp in ss.get("spans", []) or []:
                    sp_attrs = _attr_map(sp.get("attributes"))
                    start_ns = float(sp.get("startTimeUnixNano") or 0)
                    end_ns = float(sp.get("endTimeUnixNano") or start_ns)
                    dur_ms = max(0.0, (end_ns - start_ns) / 1_000_000.0)
                    st_code = (sp.get("status") or {}).get("code")
                    spans_in.append(
                        SpanIngestItem(
                            trace_id=str(sp.get("traceId") or uuid.uuid4().hex),
                            span_id=str(sp.get("spanId") or uuid.uuid4().hex[:16]),
                            parent_span_id=sp.get("parentSpanId"),
                            service=svc,
                            downstream_service=sp_attrs.get("peer.service") or sp_attrs.get("downstream.service"),
                            operation=str(sp.get("name") or "request"),
                            duration_ms=dur_ms,
                            status="error" if st_code in {2, "STATUS_CODE_ERROR"} else "ok",
                            version=attrs.get("service.version"),
                        )
                    )

        return {
            "logs": self.ingest_logs(app, logs_in) if logs_in else 0,
            "metrics": self.ingest_metrics(app, metrics_in) if metrics_in else 0,
            "spans": self.ingest_traces(app, spans_in) if spans_in else 0,
        }

    def list_uploads(self, org_id: str, app_id: str) -> list[TelemetryUploadRecord]:
        return list(self._bucket(org_id, app_id).uploads)

    def list_services(self, org_id: str, app_id: str) -> dict[str, Any]:
        bucket = self._bucket(org_id, app_id)
        services = sorted(bucket.services.values(), key=lambda s: s.service_name)
        edges = [
            {"source": s.service_name, "target": dep}
            for s in services
            for dep in s.dependencies
        ]
        return {"services": [s.model_dump() for s in services], "edges": edges}

    def update_service(
        self,
        org_id: str,
        app_id: str,
        service_id: str,
        patch: ServiceUpdateRequest,
    ) -> DiscoveredServiceRecord | None:
        bucket = self._bucket(org_id, app_id)
        existing = bucket.services.get(service_id)
        if not existing:
            return None
        updates = patch.model_dump(exclude_none=True)
        updates["manually_corrected"] = True
        updated = existing.model_copy(update=updates)
        bucket.services[service_id] = updated
        return updated

    def get_recent_telemetry(self, org_id: str, app_id: str, limit: int = 50) -> dict[str, Any]:
        bucket = self._bucket(org_id, app_id)
        safe = max(1, min(limit, 200))
        return {
            "logs": bucket.logs[:safe],
            "metrics": bucket.metrics[:safe],
            "traces": bucket.traces[:safe],
            "events": bucket.events[:safe],
        }

    def compute_health(self, app: ApplicationRecord) -> ApplicationHealthSummary:
        bucket = self._bucket(app.organization_id, app.app_id)
        if bucket.total_received == 0:
            return ApplicationHealthSummary(
                app_id=app.app_id,
                organization_id=app.organization_id,
                overall_health="unknown",
                connection_status=app.connection_status,
                discovered_services_count=0,
                request_volume=None,
                error_rate_percent=None,
                avg_latency_ms=None,
                cpu_percent=None,
                memory_percent=None,
                active_incidents=[],
                last_telemetry_at=None,
                received_records_count=0,
                unavailable_metrics=["request_volume", "error_rate_percent", "avg_latency_ms", "cpu_percent", "memory_percent"],
            )

        lat_vals = [float(m["value"]) for m in bucket.metrics if m["name"] in {"latency_ms", "http_latency_ms", "response_time_ms"}]
        lat_vals.extend(float(t["duration_ms"]) for t in bucket.traces if float(t["duration_ms"]) >= 0)
        cpu_vals = [float(m["value"]) for m in bucket.metrics if m["name"] in {"cpu_percent", "cpu", "system.cpu.utilization"}]
        mem_vals = [float(m["value"]) for m in bucket.metrics if m["name"] in {"memory_percent", "memory", "system.memory.utilization"}]

        req_volume: int | None = (len(bucket.traces) + len(bucket.logs)) if (bucket.traces or bucket.logs) else None
        total_err_sources = len(bucket.logs) + len(bucket.traces)
        error_count = sum(1 for log in bucket.logs if log.get("is_error")) + sum(1 for t in bucket.traces if t.get("status") == "error")
        error_rate: float | None = round((error_count / total_err_sources) * 100.0, 2) if total_err_sources > 0 else None
        avg_lat: float | None = round(sum(lat_vals) / len(lat_vals), 2) if lat_vals else None
        cpu_pct: float | None = round(cpu_vals[0], 2) if cpu_vals else None
        mem_pct: float | None = round(mem_vals[0], 2) if mem_vals else None

        unavailable: list[str] = []
        if req_volume is None:
            unavailable.append("request_volume")
        if error_rate is None:
            unavailable.append("error_rate_percent")
        if avg_lat is None:
            unavailable.append("avg_latency_ms")
        if cpu_pct is None:
            unavailable.append("cpu_percent")
        if mem_pct is None:
            unavailable.append("memory_percent")

        incidents: list[IsolatedIncident] = []
        th = app.alert_thresholds
        now = datetime.now(tz=UTC).isoformat()
        if error_rate is not None and error_rate > th.error_rate_percent:
            incidents.append(
                IsolatedIncident(
                    incident_id=f"inc_{app.app_id[-6:]}_err",
                    app_id=app.app_id,
                    organization_id=app.organization_id,
                    severity="critical" if error_rate > th.error_rate_percent * 2 else "warning",
                    title="Elevated error rate",
                    reason=f"Error rate {error_rate}% exceeds threshold {th.error_rate_percent}%.",
                    detected_at=now,
                )
            )
        if avg_lat is not None and avg_lat > th.latency_ms:
            incidents.append(
                IsolatedIncident(
                    incident_id=f"inc_{app.app_id[-6:]}_lat",
                    app_id=app.app_id,
                    organization_id=app.organization_id,
                    severity="warning",
                    title="High response latency",
                    reason=f"Average latency {avg_lat} ms exceeds threshold {th.latency_ms} ms.",
                    detected_at=now,
                )
            )
        if cpu_pct is not None and cpu_pct > th.cpu_percent:
            incidents.append(
                IsolatedIncident(
                    incident_id=f"inc_{app.app_id[-6:]}_cpu",
                    app_id=app.app_id,
                    organization_id=app.organization_id,
                    severity="warning",
                    title="High CPU utilization",
                    reason=f"CPU {cpu_pct}% exceeds threshold {th.cpu_percent}%.",
                    detected_at=now,
                )
            )
        if mem_pct is not None and mem_pct > th.memory_percent:
            incidents.append(
                IsolatedIncident(
                    incident_id=f"inc_{app.app_id[-6:]}_mem",
                    app_id=app.app_id,
                    organization_id=app.organization_id,
                    severity="warning",
                    title="High memory utilization",
                    reason=f"Memory {mem_pct}% exceeds threshold {th.memory_percent}%.",
                    detected_at=now,
                )
            )

        if any(i.severity == "critical" for i in incidents):
            overall = "critical"
        elif incidents:
            overall = "degraded"
        else:
            overall = "healthy"

        return ApplicationHealthSummary(
            app_id=app.app_id,
            organization_id=app.organization_id,
            overall_health=overall,
            connection_status=ConnectionStatus.RECEIVING_TELEMETRY,
            discovered_services_count=len(bucket.services),
            request_volume=req_volume,
            error_rate_percent=error_rate,
            avg_latency_ms=avg_lat,
            cpu_percent=cpu_pct,
            memory_percent=mem_pct,
            active_incidents=incidents,
            last_telemetry_at=bucket.last_telemetry_at,
            received_records_count=bucket.total_received,
            unavailable_metrics=unavailable,
        )

    def purge_for_app(self, app_id: str) -> None:
        for key in [k for k in self._buckets if k[1] == app_id]:
            del self._buckets[key]

    def purge_for_org(self, org_id: str) -> None:
        for key in [k for k in self._buckets if k[0] == org_id]:
            del self._buckets[key]
