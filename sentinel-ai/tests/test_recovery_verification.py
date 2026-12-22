"""Unit tests for Phase 5 human-in-the-loop recovery, verification, and incident reports."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest

from agents.recovery import (
    HumanApprovalRequiredError,
    build_recovery_recommendation,
    execute_simulated_recovery,
    generate_incident_report,
)
from agents.verification import verify_recovery


def test_recovery_action_blocked_without_human_approval() -> None:
    rec = build_recovery_recommendation("INC-1001", "payment-service", "database")
    assert rec.action == "reset_db_connection_pool"
    assert rec.requires_human_approval is True

    with pytest.raises(HumanApprovalRequiredError):
        execute_simulated_recovery(rec, human_approved=False, approver="oncall-engineer")


def test_recovery_action_executes_when_approved() -> None:
    rec = build_recovery_recommendation("INC-1002", "payment-service", "database")
    executed = execute_simulated_recovery(rec, human_approved=True, approver="sre-lead")
    assert executed.status == "approved_executed"
    assert executed.approved_by == "sre-lead"
    assert executed.decision_timestamp is not None


def test_verification_agent_distinguishes_resolved_and_unresolved() -> None:
    before = {"status": "degraded", "api_latency_ms": 480, "db_latency_ms": 910, "error_rate_percent": 65, "cpu_percent": 31, "memory_percent": 48}
    healthy_after = {"status": "healthy", "api_latency_ms": 54, "db_latency_ms": 18, "error_rate_percent": 0.4, "cpu_percent": 27, "memory_percent": 46}
    still_bad = {"status": "degraded", "api_latency_ms": 410, "db_latency_ms": 790, "error_rate_percent": 40, "cpu_percent": 29, "memory_percent": 47}

    resolved = verify_recovery("payment-service", before, healthy_after)
    unresolved = verify_recovery("payment-service", before, still_bad)
    assert resolved.verdict == "resolved"
    assert unresolved.verdict == "unresolved"


def test_generate_incident_report_contains_all_required_fields() -> None:
    report = generate_incident_report(
        incident_id="INC-1003",
        detection_timestamp=datetime.now(tz=UTC),
        affected_services=["payment-service", "order-service"],
        severity="critical",
        anomalous_metrics={"db_latency_ms": 910},
        log_evidence=[{"level": "CRITICAL", "message": "DB pool exhausted"}],
        trace_evidence=[{"trace_id": "abc123", "duration_ms": 420}],
        probable_root_cause="payment-service:database",
        confidence=0.91,
        uncertainty_note="High corroboration across signals.",
        recommended_recovery="reset_db_connection_pool",
        verification_result={"verdict": "resolved"},
    )
    assert report.incident_id == "INC-1003"
    assert report.verification_result["verdict"] == "resolved"
    assert len(report.affected_services) == 2
