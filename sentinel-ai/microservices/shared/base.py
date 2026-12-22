"""Shared FastAPI instrumentation and controlled fault-injection engine."""

from __future__ import annotations

import asyncio
import logging
import random
import time
import uuid
from dataclasses import dataclass, field
from typing import Literal

from fastapi import FastAPI, HTTPException, Request, Response
from prometheus_client import CONTENT_TYPE_LATEST, Counter, Gauge, Histogram, generate_latest
from pydantic import BaseModel, Field

logger = logging.getLogger(__name__)

FailureMode = Literal[
    "high_latency",
    "db_failure",
    "http_500",
    "cpu_spike",
    "memory_pressure",
    "unavailable",
    "network_delay",
]


class FaultRequest(BaseModel):
    """Controlled failure injection payload."""

    failure_type: FailureMode
    duration_seconds: int | None = Field(default=None, ge=5, le=3600)
    intensity: float = Field(default=1.0, ge=0.1, le=2.0)


@dataclass
class ServiceFaultState:
    """Mutable runtime fault state scoped to a single microservice instance."""

    service_name: str
    active_fault: FailureMode | None = None
    intensity: float = 1.0
    expires_at: float | None = None
    request_count: int = 0
    error_count: int = 0
    last_latency_ms: float = 18.0
    last_db_latency_ms: float = 8.0
    base_cpu: float = 22.0
    base_memory: float = 38.0
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)

    def current_fault(self) -> FailureMode | None:
        if self.active_fault and self.expires_at and time.monotonic() > self.expires_at:
            self.active_fault = None
            self.expires_at = None
        return self.active_fault

    def apply_fault(self, req: FaultRequest) -> None:
        self.active_fault = req.failure_type
        self.intensity = req.intensity
        self.expires_at = (
            time.monotonic() + req.duration_seconds if req.duration_seconds else None
        )

    def clear_fault(self) -> None:
        self.active_fault = None
        self.expires_at = None
        self.intensity = 1.0

    def metrics_snapshot(self) -> dict[str, object]:
        fault = self.current_fault()
        cpu = self.base_cpu + random.uniform(-3.0, 4.0)
        memory = self.base_memory + random.uniform(-2.0, 3.0)
        db_latency = self.last_db_latency_ms
        status = "healthy"

        if fault == "cpu_spike":
            cpu = min(98.5, 86.0 + 9.0 * self.intensity)
            status = "degraded"
        elif fault == "memory_pressure":
            memory = min(97.5, 84.0 + 8.0 * self.intensity)
            status = "degraded"
        elif fault == "db_failure":
            db_latency = round(850.0 * self.intensity, 1)
            status = "degraded"
        elif fault in {"high_latency", "network_delay", "http_500"}:
            status = "degraded"
        elif fault == "unavailable":
            cpu = 0.0
            memory = 0.0
            status = "down"

        err_rate = (
            round((self.error_count / self.request_count) * 100.0, 2)
            if self.request_count > 0
            else 0.0
        )

        return {
            "service": self.service_name,
            "status": status,
            "active_fault": fault,
            "cpu_percent": round(max(0.0, min(100.0, cpu)), 2),
            "memory_percent": round(max(0.0, min(100.0, memory)), 2),
            "api_latency_ms": round(self.last_latency_ms, 2),
            "db_latency_ms": round(db_latency, 2),
            "error_rate_percent": err_rate,
            "request_count": self.request_count,
        }


def build_base_service(service_name: str, base_cpu: float = 22.0, base_memory: float = 38.0) -> tuple[FastAPI, ServiceFaultState]:
    """Create a FastAPI microservice wired with Prometheus metrics and fault endpoints."""
    app = FastAPI(title=f"SentinelAI {service_name}", version="0.2.0")
    state = ServiceFaultState(
        service_name=service_name,
        base_cpu=base_cpu,
        base_memory=base_memory,
    )

    req_counter = Counter(
        "sentinel_http_requests_total",
        "Total HTTP requests handled by service",
        ["service", "method", "status"],
    )
    latency_hist = Histogram(
        "sentinel_http_request_duration_seconds",
        "HTTP request latency distribution",
        ["service"],
    )
    cpu_gauge = Gauge("sentinel_cpu_percent", "Simulated service CPU usage", ["service"])
    mem_gauge = Gauge("sentinel_memory_percent", "Simulated service memory usage", ["service"])

    @app.middleware("http")
    async def trace_and_metrics(request: Request, call_next):
        trace_id = request.headers.get("X-Trace-ID") or uuid.uuid4().hex
        span_id = uuid.uuid4().hex[:16]
        started = time.perf_counter()
        response = await call_next(request)
        elapsed = time.perf_counter() - started
        elapsed_ms = elapsed * 1000.0

        response.headers["X-Trace-ID"] = trace_id
        response.headers["X-Span-ID"] = span_id

        if not request.url.path.startswith(("/metrics", "/telemetry", "/fault", "/health")):
            state.request_count += 1
            state.last_latency_ms = elapsed_ms
            if response.status_code >= 500:
                state.error_count += 1
            req_counter.labels(service=service_name, method=request.method, status=str(response.status_code)).inc()
            latency_hist.labels(service=service_name).observe(elapsed)
            snap = state.metrics_snapshot()
            cpu_gauge.labels(service=service_name).set(float(snap["cpu_percent"]))
            mem_gauge.labels(service=service_name).set(float(snap["memory_percent"]))

        return response

    @app.get("/health")
    async def health() -> dict[str, object]:
        fault = state.current_fault()
        if fault == "unavailable":
            raise HTTPException(status_code=503, detail=f"{service_name} is unavailable")
        return {"service": service_name, "status": "degraded" if fault else "ok", "active_fault": fault}

    @app.get("/telemetry")
    async def telemetry() -> dict[str, object]:
        return state.metrics_snapshot()

    @app.get("/metrics")
    async def metrics() -> Response:
        return Response(content=generate_latest(), media_type=CONTENT_TYPE_LATEST)

    @app.post("/fault/inject")
    async def inject_fault(payload: FaultRequest) -> dict[str, object]:
        state.apply_fault(payload)
        logger.warning("Fault injected", extra={"service": service_name, "fault": payload.failure_type})
        return {"service": service_name, "active_fault": state.current_fault(), "status": "injected"}

    @app.post("/fault/clear")
    async def clear_fault() -> dict[str, object]:
        state.clear_fault()
        logger.info("Fault cleared", extra={"service": service_name})
        return {"service": service_name, "active_fault": None, "status": "cleared"}

    return app, state


async def simulate_fault_behavior(state: ServiceFaultState, base_latency_ms: float = 20.0, base_db_ms: float = 9.0) -> None:
    """Apply delay or raise structured errors based on active fault state."""
    fault = state.current_fault()
    state.last_db_latency_ms = base_db_ms + random.uniform(0.5, 4.0)

    if fault == "unavailable":
        raise HTTPException(status_code=503, detail=f"{state.service_name}: service unavailable")
    if fault == "db_failure":
        state.last_db_latency_ms = 920.0 * state.intensity
        await asyncio.sleep(min(1.5, 0.35 * state.intensity))
        raise HTTPException(status_code=500, detail=f"{state.service_name}: database connection pool exhausted")
    if fault == "http_500":
        raise HTTPException(status_code=500, detail=f"{state.service_name}: unhandled internal server error")
    if fault == "high_latency":
        await asyncio.sleep(min(2.0, 0.65 * state.intensity))
        return
    if fault == "network_delay":
        await asyncio.sleep(min(2.0, 0.55 * state.intensity))
        return
    if fault == "cpu_spike":
        await asyncio.sleep(0.18 * state.intensity)
        return
    if fault == "memory_pressure":
        await asyncio.sleep(0.12 * state.intensity)
        return

    await asyncio.sleep(max(0.005, (base_latency_ms + random.uniform(-4.0, 8.0)) / 1000.0))
