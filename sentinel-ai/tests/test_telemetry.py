"""Unit tests for Phase 2 telemetry schemas and snapshot persistence."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path

from telemetry.collector import DEFAULT_TOPOLOGY, TelemetryCollector
from telemetry.schemas import MetricSnapshot


def test_default_topology_contains_core_dependencies() -> None:
    edges = {(edge.source, edge.target) for edge in DEFAULT_TOPOLOGY}
    assert ("order-service", "auth-service") in edges
    assert ("order-service", "product-service") in edges
    assert ("order-service", "payment-service") in edges
    assert ("order-service", "notification-service") in edges
    assert ("payment-service", "postgres-db") in edges


def test_persist_snapshots_writes_valid_jsonl(tmp_path: Path) -> None:
    collector = TelemetryCollector(output_dir=tmp_path)
    snapshot = MetricSnapshot(
        timestamp=datetime.now(tz=UTC),
        service="payment-service",
        cpu_percent=41.5,
        memory_percent=52.0,
        api_latency_ms=63.2,
        error_rate_percent=0.0,
        db_latency_ms=18.4,
        request_count=10,
        status="healthy",
    )

    output_file = collector.persist_snapshots([snapshot], filename="metrics.jsonl")
    assert output_file.exists()

    lines = output_file.read_text(encoding="utf-8").strip().splitlines()
    assert len(lines) == 1
    parsed = json.loads(lines[0])
    assert parsed["service"] == "payment-service"
    assert parsed["status"] == "healthy"
