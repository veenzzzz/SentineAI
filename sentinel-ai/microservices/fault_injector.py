"""Controlled failure-injection runner that produces labeled incidents for ML evaluation."""

from __future__ import annotations

import asyncio
import json
import uuid
from datetime import UTC, datetime
from pathlib import Path

import httpx

from telemetry.schemas import FailureType, LabeledIncident, ServiceName

SERVICE_URLS: dict[ServiceName, str] = {
    "auth-service": "http://localhost:8001",
    "product-service": "http://localhost:8002",
    "order-service": "http://localhost:8003",
    "payment-service": "http://localhost:8004",
    "notification-service": "http://localhost:8005",
}

SEVERITY_BY_FAILURE: dict[FailureType, str] = {
    "high_latency": "medium",
    "network_delay": "medium",
    "cpu_spike": "high",
    "memory_pressure": "high",
    "http_500": "high",
    "db_failure": "critical",
    "unavailable": "critical",
}

DOWNSTREAM_IMPACT: dict[ServiceName, list[str]] = {
    "auth-service": ["auth-service", "order-service"],
    "product-service": ["product-service", "order-service"],
    "payment-service": ["payment-service", "order-service"],
    "notification-service": ["notification-service", "order-service"],
    "order-service": ["order-service"],
}


def build_labeled_incident(
    service: ServiceName,
    failure_type: FailureType,
    end_time: datetime | None = None,
) -> LabeledIncident:
    """Create a structured ground-truth incident record for ML training and RCA scoring."""
    incident_id = f"INC-{uuid.uuid4().hex[:8].upper()}"
    return LabeledIncident(
        incident_id=incident_id,
        service=service,
        failure_type=failure_type,
        severity=SEVERITY_BY_FAILURE[failure_type],  # type: ignore[arg-type]
        start_time=datetime.now(tz=UTC),
        end_time=end_time,
        ground_truth_root_cause=f"{service}:{failure_type}",
        affected_services=DOWNSTREAM_IMPACT[service],
        status="resolved" if end_time else "active",
    )


async def run_fault_scenario(
    service: ServiceName,
    failure_type: FailureType,
    traffic_requests: int = 12,
    output_path: Path = Path("datasets/raw/labeled_incidents.jsonl"),
) -> LabeledIncident:
    """Inject a controlled fault, send checkout traffic, clear the fault, and persist label."""
    incident = build_labeled_incident(service, failure_type)
    target_url = SERVICE_URLS[service]
    order_url = SERVICE_URLS["order-service"]

    async with httpx.AsyncClient(timeout=5.0) as client:
        await client.post(
            f"{target_url}/fault/inject",
            json={"failure_type": failure_type, "intensity": 1.0},
        )
        for _ in range(traffic_requests):
            try:
                await client.post(
                    f"{order_url}/orders/checkout",
                    json={"sku": "SKU-101", "amount": 129.0},
                )
            except httpx.HTTPError:
                pass
        await client.post(f"{target_url}/fault/clear")

    resolved = incident.model_copy(update={"end_time": datetime.now(tz=UTC), "status": "resolved"})
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with output_path.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(resolved.model_dump(mode="json")) + "\n")
    return resolved


if __name__ == "__main__":
    result = asyncio.run(run_fault_scenario("payment-service", "db_failure"))
    print(result.model_dump_json(indent=2))
