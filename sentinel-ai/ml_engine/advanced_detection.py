"""Advanced anomaly detection, adaptive thresholds, log grouping, correlation, and predictive warnings."""

from __future__ import annotations

import math
import re
from collections import Counter
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class AdaptiveThresholdResult:
    service: str
    metric: str
    current_value: float
    baseline_mean: float
    adaptive_upper_bound: float
    breached: bool


@dataclass(frozen=True)
class LogAnomaly:
    service: str
    pattern: str
    count: int
    severity: str


@dataclass(frozen=True)
class PredictiveWarning:
    kind: str  # Always "prediction" to stay distinct from confirmed incidents
    service: str
    metric: str
    current_value: float
    projected_value: float
    threshold: float
    predicted_severity: str
    early_warning: str


def compute_adaptive_threshold(
    service: str,
    metric: str,
    history: list[float],
    current_value: float,
    k_sigma: float = 2.5,
    min_margin: float = 10.0,
) -> AdaptiveThresholdResult:
    """Compute rolling mean + k*std upper bound derived from historical service telemetry."""
    if not history:
        bound = current_value + min_margin
        return AdaptiveThresholdResult(
            service=service,
            metric=metric,
            current_value=current_value,
            baseline_mean=current_value,
            adaptive_upper_bound=round(bound, 2),
            breached=False,
        )

    mean = sum(history) / len(history)
    variance = sum((val - mean) ** 2 for val in history) / len(history)
    std = math.sqrt(variance)
    bound = mean + max(min_margin, k_sigma * std)
    return AdaptiveThresholdResult(
        service=service,
        metric=metric,
        current_value=round(current_value, 2),
        baseline_mean=round(mean, 2),
        adaptive_upper_bound=round(bound, 2),
        breached=current_value > bound,
    )


def detect_log_anomalies(log_records: list[dict[str, Any]]) -> list[LogAnomaly]:
    """Group error/warning log records by normalized message template and flag bursts."""
    counts: Counter[tuple[str, str, str]] = Counter()
    for rec in log_records:
        level = str(rec.get("level", "INFO")).upper()
        if level == "INFO":
            continue
        service = str(rec.get("service", "unknown"))
        raw = str(rec.get("message", ""))
        pattern = re.sub(r"\d+(\.\d+)?\s*ms", "<MS>", raw, flags=re.IGNORECASE)[:80]
        counts[(service, level, pattern)] += 1

    anomalies: list[LogAnomaly] = []
    for (service, level, pattern), count in counts.most_common():
        severity = (
            "high"
            if level == "CRITICAL" or count >= 4
            else "medium"
            if level == "ERROR" or count >= 2
            else "low"
        )
        anomalies.append(
            LogAnomaly(service=service, pattern=pattern, count=count, severity=severity)
        )
    return anomalies


def correlate_anomalies(
    anomalous_services: list[str],
    rca_ranking: list[dict[str, Any]],
) -> dict[str, Any] | None:
    """Group co-occurring service anomalies into a single unified incident hypothesis."""
    if not anomalous_services:
        return None
    top_service = str(rca_ranking[0]["service"]) if rca_ranking else anomalous_services[0]
    severity = "critical" if len(anomalous_services) >= 3 else "high" if len(anomalous_services) == 2 else "medium"
    return {
        "services": sorted(set(anomalous_services)),
        "probable_root_cause": top_service,
        "severity": severity,
        "summary": f"Correlated {len(anomalous_services)} anomalous service(s) centered on {top_service}.",
    }


def predict_resource_exhaustion(
    service: str,
    metric: str,
    history: list[float],
    threshold: float,
    horizon_steps: int = 5,
) -> PredictiveWarning | None:
    """Forecast linear trend over recent window and emit an early warning before threshold breach."""
    if len(history) < 2:
        return None
    window = history[-5:]
    slope = (window[-1] - window[0]) / max(1, len(window) - 1)
    projected = min(10000.0, max(0.0, window[-1] + slope * horizon_steps))
    if projected < threshold and window[-1] < threshold * 0.85:
        return None

    severity = "high" if projected >= threshold * 1.1 else "medium"
    return PredictiveWarning(
        kind="prediction",
        service=service,
        metric=metric,
        current_value=round(window[-1], 2),
        projected_value=round(projected, 2),
        threshold=round(threshold, 2),
        predicted_severity=severity,
        early_warning=f"Predicted {metric} ({projected:.1f}) approaching threshold ({threshold:.1f}) within {horizon_steps} intervals.",
    )
