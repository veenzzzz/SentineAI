"""Verification Agent validating post-recovery telemetry against nominal thresholds."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any, Literal

from pydantic import BaseModel


class VerificationCheck(BaseModel):
    """Single threshold comparison verifying a metric recovered after remediation."""

    metric: str
    before: float
    after: float
    threshold: float
    passed: bool


class VerificationResult(BaseModel):
    """Deterministic post-recovery resolution verdict."""

    service: str
    verdict: Literal["resolved", "unresolved"]
    checked_at: datetime
    summary: str
    checks: list[VerificationCheck]


def verify_recovery(
    service: str,
    before_metrics: dict[str, Any],
    after_metrics: dict[str, Any],
) -> VerificationResult:
    """Compare pre- and post-recovery snapshots to confirm whether incident resolved."""
    checks = [
        VerificationCheck(
            metric="api_latency_ms",
            before=float(before_metrics.get("api_latency_ms", 0.0)),
            after=float(after_metrics.get("api_latency_ms", 0.0)),
            threshold=220.0,
            passed=float(after_metrics.get("api_latency_ms", 0.0)) <= 220.0,
        ),
        VerificationCheck(
            metric="db_latency_ms",
            before=float(before_metrics.get("db_latency_ms", 0.0)),
            after=float(after_metrics.get("db_latency_ms", 0.0)),
            threshold=80.0,
            passed=float(after_metrics.get("db_latency_ms", 0.0)) <= 80.0,
        ),
        VerificationCheck(
            metric="error_rate_percent",
            before=float(before_metrics.get("error_rate_percent", 0.0)),
            after=float(after_metrics.get("error_rate_percent", 0.0)),
            threshold=5.0,
            passed=float(after_metrics.get("error_rate_percent", 0.0)) <= 5.0,
        ),
        VerificationCheck(
            metric="cpu_percent",
            before=float(before_metrics.get("cpu_percent", 0.0)),
            after=float(after_metrics.get("cpu_percent", 0.0)),
            threshold=75.0,
            passed=float(after_metrics.get("cpu_percent", 0.0)) <= 75.0,
        ),
        VerificationCheck(
            metric="memory_percent",
            before=float(before_metrics.get("memory_percent", 0.0)),
            after=float(after_metrics.get("memory_percent", 0.0)),
            threshold=75.0,
            passed=float(after_metrics.get("memory_percent", 0.0)) <= 75.0,
        ),
    ]

    all_passed = all(c.passed for c in checks) and after_metrics.get("status") != "down"
    verdict: Literal["resolved", "unresolved"] = "resolved" if all_passed else "unresolved"
    passed_count = sum(1 for c in checks if c.passed)

    summary = (
        f"All {passed_count}/{len(checks)} post-recovery checks passed for {service}; incident resolved."
        if all_passed
        else f"Only {passed_count}/{len(checks)} checks passed for {service}; further intervention required."
    )

    return VerificationResult(
        service=service,
        verdict=verdict,
        checked_at=datetime.now(tz=UTC),
        summary=summary,
        checks=checks,
    )
