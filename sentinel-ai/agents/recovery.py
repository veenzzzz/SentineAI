"""Recovery Agent recommendations, human-in-the-loop approval gate, and incident reports."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

AllowedAction = Literal[
    "reset_db_connection_pool",
    "flush_network_routes_and_reset_circuit",
    "restart_service_deployment",
    "scale_service_replicas",
    "monitor_only",
]


class RecoveryRecommendation(BaseModel):
    """Allowlisted corrective action requiring human approval before execution."""

    proposal_id: str
    incident_id: str
    target_service: str
    failure_category: str
    action: AllowedAction
    description: str
    risk_level: Literal["low", "medium", "high"]
    requires_human_approval: bool = True
    rollback_plan: str
    status: Literal["awaiting_approval", "approved_executed", "rejected"] = "awaiting_approval"
    approved_by: str | None = None
    decision_timestamp: datetime | None = None
    created_at: datetime


class HumanApprovalRequiredError(PermissionError):
    """Raised when an impactful recovery action is attempted without explicit human approval."""


class IncidentReport(BaseModel):
    """Complete 11-field structured SentinelAI incident report."""

    incident_id: str
    detection_timestamp: datetime
    affected_services: list[str]
    severity: Literal["low", "medium", "high", "critical"]
    anomalous_metrics: dict[str, Any]
    log_evidence: list[dict[str, Any]]
    trace_evidence: list[dict[str, Any]]
    probable_root_cause: str
    confidence: float = Field(ge=0.0, le=1.0)
    uncertainty_note: str
    recommended_recovery: str
    verification_result: dict[str, Any]


_ACTION_MAP: dict[str, tuple[AllowedAction, str, Literal["low", "medium", "high"], str]] = {
    "database": (
        "reset_db_connection_pool",
        "Drain stalled PostgreSQL connections, recycle pool workers, and re-run health check.",
        "high",
        "Restore previous pool sizing configuration and route reads to standby replica.",
    ),
    "network": (
        "flush_network_routes_and_reset_circuit",
        "Clear transient network delay rules and reset upstream circuit breaker state.",
        "medium",
        "Re-enable previous routing table snapshot and increase retry backoff.",
    ),
    "application": (
        "restart_service_deployment",
        "Perform graceful rolling restart of the affected service container instance.",
        "medium",
        "Roll back container image tag to the last known healthy release.",
    ),
    "infrastructure": (
        "scale_service_replicas",
        "Scale service replica count horizontally and rebalance request load across pods.",
        "low",
        "Scale back down to baseline replica count once CPU/memory stabilize.",
    ),
}


def build_recovery_recommendation(
    incident_id: str,
    target_service: str,
    failure_category: str,
) -> RecoveryRecommendation:
    """Create a structured, allowlisted recovery proposal strictly gated by human approval."""
    action, description, risk_level, rollback = _ACTION_MAP.get(
        failure_category,
        (
            "monitor_only",
            "Service metrics are within nominal thresholds; continue passive monitoring.",
            "low",
            "No rollback needed for passive monitoring.",
        ),
    )
    return RecoveryRecommendation(
        proposal_id=f"REC-{uuid.uuid4().hex[:8].upper()}",
        incident_id=incident_id,
        target_service=target_service,
        failure_category=failure_category,
        action=action,
        description=description,
        risk_level=risk_level,
        requires_human_approval=action != "monitor_only",
        rollback_plan=rollback,
        created_at=datetime.now(tz=UTC),
    )


def execute_simulated_recovery(
    recommendation: RecoveryRecommendation,
    *,
    human_approved: bool,
    approver: str,
) -> RecoveryRecommendation:
    """Execute an allowlisted simulated recovery only after explicit human sign-off."""
    if recommendation.requires_human_approval and not human_approved:
        raise HumanApprovalRequiredError(
            f"Recovery action '{recommendation.action}' requires explicit human approval."
        )

    return recommendation.model_copy(
        update={
            "status": "approved_executed" if human_approved else "rejected",
            "approved_by": approver,
            "decision_timestamp": datetime.now(tz=UTC),
        }
    )


def generate_incident_report(
    *,
    incident_id: str,
    detection_timestamp: datetime,
    affected_services: list[str],
    severity: Literal["low", "medium", "high", "critical"],
    anomalous_metrics: dict[str, Any],
    log_evidence: list[dict[str, Any]],
    trace_evidence: list[dict[str, Any]],
    probable_root_cause: str,
    confidence: float,
    uncertainty_note: str,
    recommended_recovery: str,
    verification_result: dict[str, Any],
) -> IncidentReport:
    """Assemble the complete 11-field post-incident engineering report."""
    return IncidentReport(
        incident_id=incident_id,
        detection_timestamp=detection_timestamp,
        affected_services=affected_services,
        severity=severity,
        anomalous_metrics=anomalous_metrics,
        log_evidence=log_evidence,
        trace_evidence=trace_evidence,
        probable_root_cause=probable_root_cause,
        confidence=round(max(0.0, min(1.0, confidence)), 3),
        uncertainty_note=uncertainty_note,
        recommended_recovery=recommended_recovery,
        verification_result=verification_result,
    )
