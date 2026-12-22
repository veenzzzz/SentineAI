"""Shared feature definitions and labeled dataset generation for SentinelAI ML models."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

FEATURE_COLUMNS: list[str] = [
    "cpu_percent",
    "memory_percent",
    "api_latency_ms",
    "error_rate_percent",
    "db_latency_ms",
]

FAILURE_CATEGORIES: list[str] = [
    "healthy",
    "database",
    "network",
    "application",
    "infrastructure",
]

FAILURE_TO_CATEGORY: dict[str, str] = {
    "none": "healthy",
    "db_failure": "database",
    "high_latency": "network",
    "network_delay": "network",
    "http_500": "application",
    "unavailable": "application",
    "cpu_spike": "infrastructure",
    "memory_pressure": "infrastructure",
}

SERVICE_BASELINES: dict[str, dict[str, float]] = {
    "auth-service": {"cpu": 18.0, "mem": 32.0, "lat": 16.0, "db": 7.0},
    "product-service": {"cpu": 21.0, "mem": 41.0, "lat": 24.0, "db": 11.0},
    "order-service": {"cpu": 31.0, "mem": 48.0, "lat": 118.0, "db": 8.0},
    "payment-service": {"cpu": 28.0, "mem": 46.0, "lat": 52.0, "db": 19.0},
    "notification-service": {"cpu": 14.0, "mem": 29.0, "lat": 19.0, "db": 4.0},
}


def generate_labeled_dataset(
    samples_per_class: int = 240,
    seed: int = 42,
) -> pd.DataFrame:
    """Generate a reproducible telemetry dataset grounded in Phase 2 service baselines."""
    rng = np.random.default_rng(seed)
    services = list(SERVICE_BASELINES.keys())
    rows: list[dict[str, object]] = []

    for fault_type, category in FAILURE_TO_CATEGORY.items():
        for i in range(samples_per_class):
            service = services[i % len(services)]
            base = SERVICE_BASELINES[service]

            cpu = float(np.clip(base["cpu"] + rng.normal(0, 3.2), 1.0, 99.0))
            mem = float(np.clip(base["mem"] + rng.normal(0, 2.8), 5.0, 99.0))
            lat = float(max(4.0, base["lat"] + rng.normal(0, 6.0)))
            db_lat = float(max(1.5, base["db"] + rng.normal(0, 2.5)))
            err = float(np.clip(abs(rng.normal(0.15, 0.3)), 0.0, 2.0))

            if fault_type == "db_failure":
                db_lat = float(rng.uniform(620.0, 1180.0))
                lat = float(max(lat, rng.uniform(260.0, 560.0)))
                err = float(rng.uniform(18.0, 95.0))
            elif fault_type == "high_latency":
                lat = float(rng.uniform(460.0, 980.0))
                err = float(rng.uniform(0.5, 6.0))
            elif fault_type == "network_delay":
                lat = float(rng.uniform(360.0, 820.0))
                db_lat = float(max(db_lat, rng.uniform(25.0, 95.0)))
                err = float(rng.uniform(1.0, 10.0))
            elif fault_type == "http_500":
                err = float(rng.uniform(22.0, 98.0))
                lat = float(max(lat, base["lat"] + rng.uniform(10.0, 90.0)))
            elif fault_type == "unavailable":
                cpu = float(rng.uniform(0.0, 1.5))
                mem = float(rng.uniform(0.0, 2.0))
                lat = float(rng.uniform(4.0, 18.0))
                err = float(rng.uniform(85.0, 100.0))
            elif fault_type == "cpu_spike":
                cpu = float(rng.uniform(82.0, 99.0))
                lat = float(base["lat"] + rng.uniform(110.0, 280.0))
                err = float(rng.uniform(0.5, 9.0))
            elif fault_type == "memory_pressure":
                mem = float(rng.uniform(82.0, 98.0))
                lat = float(base["lat"] + rng.uniform(80.0, 210.0))
                err = float(rng.uniform(0.2, 6.0))

            rows.append(
                {
                    "service": service,
                    "fault_type": fault_type,
                    "category": category,
                    "is_anomaly": int(fault_type != "none"),
                    "cpu_percent": round(cpu, 2),
                    "memory_percent": round(mem, 2),
                    "api_latency_ms": round(lat, 2),
                    "error_rate_percent": round(err, 2),
                    "db_latency_ms": round(db_lat, 2),
                }
            )

    return pd.DataFrame(rows)


def load_jsonl_metrics(path: Path) -> pd.DataFrame:
    """Load collected Phase 2 telemetry JSONL records into a DataFrame."""
    records: list[dict[str, object]] = []
    with path.open("r", encoding="utf-8") as handle:
        for line in handle:
            if line.strip():
                records.append(json.loads(line))
    return pd.DataFrame(records)
