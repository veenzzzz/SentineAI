"""Prometheus and HTTP telemetry collector for SentinelAI microservices."""

from __future__ import annotations

import asyncio
import json
import logging
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx

from telemetry.schemas import MetricSnapshot, ServiceDependencyEdge

logger = logging.getLogger(__name__)

DEFAULT_SERVICES: dict[str, str] = {
    "auth-service": "http://auth-service:8001",
    "product-service": "http://product-service:8002",
    "order-service": "http://order-service:8003",
    "payment-service": "http://payment-service:8004",
    "notification-service": "http://notification-service:8005",
}

DEFAULT_TOPOLOGY: list[ServiceDependencyEdge] = [
    ServiceDependencyEdge(source="order-service", target="auth-service", protocol="http", avg_latency_ms=18.0, error_rate_percent=0.0),
    ServiceDependencyEdge(source="order-service", target="product-service", protocol="http", avg_latency_ms=26.0, error_rate_percent=0.0),
    ServiceDependencyEdge(source="order-service", target="payment-service", protocol="http", avg_latency_ms=64.0, error_rate_percent=0.0),
    ServiceDependencyEdge(source="order-service", target="notification-service", protocol="async", avg_latency_ms=22.0, error_rate_percent=0.0),
    ServiceDependencyEdge(source="auth-service", target="postgres-db", protocol="postgres", avg_latency_ms=8.0, error_rate_percent=0.0),
    ServiceDependencyEdge(source="product-service", target="postgres-db", protocol="postgres", avg_latency_ms=11.0, error_rate_percent=0.0),
    ServiceDependencyEdge(source="payment-service", target="postgres-db", protocol="postgres", avg_latency_ms=19.0, error_rate_percent=0.0),
]


class TelemetryCollector:
    """Polls microservice /telemetry endpoints and appends structured JSONL snapshots."""

    def __init__(
        self,
        services: dict[str, str] | None = None,
        output_dir: Path | None = None,
        timeout_seconds: float = 4.0,
    ) -> None:
        self.services = services or DEFAULT_SERVICES
        self.output_dir = output_dir or Path("datasets/raw")
        self.timeout_seconds = timeout_seconds

    async def poll_service(
        self,
        client: httpx.AsyncClient,
        service_name: str,
        base_url: str,
    ) -> MetricSnapshot:
        """Fetch live telemetry from one service or mark it unreachable on failure."""
        now = datetime.now(tz=UTC)
        try:
            response = await client.get(f"{base_url}/telemetry", timeout=self.timeout_seconds)
            response.raise_for_status()
            payload: dict[str, Any] = response.json()
            return MetricSnapshot(
                timestamp=now,
                service=service_name,
                cpu_percent=float(payload.get("cpu_percent", 0.0)),
                memory_percent=float(payload.get("memory_percent", 0.0)),
                api_latency_ms=float(payload.get("api_latency_ms", 0.0)),
                error_rate_percent=float(payload.get("error_rate_percent", 0.0)),
                db_latency_ms=float(payload.get("db_latency_ms", 0.0)),
                request_count=int(payload.get("request_count", 0)),
                status=payload.get("status", "healthy"),
                active_fault=payload.get("active_fault"),
            )
        except Exception as exc:  # noqa: BLE001
            logger.warning("Service unreachable during poll", extra={"service": service_name, "error": str(exc)})
            return MetricSnapshot(
                timestamp=now,
                service=service_name,
                cpu_percent=0.0,
                memory_percent=0.0,
                api_latency_ms=0.0,
                error_rate_percent=100.0,
                db_latency_ms=0.0,
                request_count=0,
                status="down",
                active_fault="unavailable",
            )

    async def collect_once(self) -> list[MetricSnapshot]:
        """Poll all configured microservices concurrently."""
        async with httpx.AsyncClient() as client:
            tasks = [
                self.poll_service(client, name, url)
                for name, url in self.services.items()
            ]
            return list(await asyncio.gather(*tasks))

    def persist_snapshots(self, snapshots: list[MetricSnapshot], filename: str = "metrics.jsonl") -> Path:
        """Append validated metric snapshots to a JSONL dataset file."""
        self.output_dir.mkdir(parents=True, exist_ok=True)
        target = self.output_dir / filename
        with target.open("a", encoding="utf-8") as handle:
            for snap in snapshots:
                handle.write(json.dumps(snap.model_dump(mode="json")) + "\n")
        return target


async def run_collector_loop(interval_seconds: float = 5.0) -> None:
    """Continuously collect microservice telemetry snapshots."""
    collector = TelemetryCollector()
    logger.info("Starting SentinelAI telemetry collector", extra={"interval_seconds": interval_seconds})
    while True:
        snapshots = await collector.collect_once()
        collector.persist_snapshots(snapshots)
        await asyncio.sleep(interval_seconds)


if __name__ == "__main__":
    asyncio.run(run_collector_loop())
