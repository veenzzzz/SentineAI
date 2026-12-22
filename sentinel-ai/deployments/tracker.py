"""Track service deployments and compute non-causal timing correlation with incidents."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel


class DeploymentEvent(BaseModel):
    deployment_id: str
    service: str
    version: str
    previous_version: str
    author: str
    summary: str
    timestamp: datetime


def correlate_deployments_with_incidents(
    deployments: list[DeploymentEvent],
    incidents: list[dict[str, Any]],
    window_minutes: float = 60.0,
) -> list[dict[str, Any]]:
    """Correlate nearby incidents to deployments while explicitly avoiding causal claims."""
    results: list[dict[str, Any]] = []
    for dep in deployments:
        matches: list[dict[str, Any]] = []
        for inc in incidents:
            inc_time_raw = inc.get("start_time")
            if not isinstance(inc_time_raw, datetime):
                continue
            diff_min = (inc_time_raw - dep.timestamp).total_seconds() / 60.0
            affected = list(inc.get("affected_services", []))
            if -2.0 <= diff_min <= window_minutes and dep.service in affected:
                strength = (
                    "strong"
                    if inc.get("service") == dep.service and diff_min <= 15.0
                    else "moderate"
                    if diff_min <= 30.0
                    else "weak"
                )
                matches.append(
                    {
                        "incident_id": inc.get("incident_id"),
                        "service": inc.get("service"),
                        "minutes_after_deploy": round(max(0.0, diff_min), 2),
                        "correlation_strength": strength,
                    }
                )
        results.append(
            {
                "deployment_id": dep.deployment_id,
                "service": dep.service,
                "version": dep.version,
                "correlated_incidents": matches,
                "disclaimer": "Timing correlation does not prove causation; corroborate with logs, diffs, and traces.",
            }
        )
    return results
