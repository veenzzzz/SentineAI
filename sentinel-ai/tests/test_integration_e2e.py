"""End-to-end integration tests covering SentinelAI's complete incident lifecycle.

Workflow exercised:
Telemetry -> ML RCA predictions -> Multi-Agent Investigation ->
Recovery Proposal -> Human Approval Gate -> Simulated Execution ->
Post-Recovery Verification -> 11-field IncidentReport.
"""

from __future__ import annotations

from datetime import UTC, datetime

import pytest

from agents.nodes import (
    coordinator_node,
    dependency_analysis_node,
    log_analysis_node,
    metrics_analysis_node,
    root_cause_node,
)
from agents.recovery import (
    HumanApprovalRequiredError,
    IncidentReport,
    build_recovery_recommendation,
    execute_simulated_recovery,
    generate_incident_report,
)
from agents.state import InvestigationState
from agents.verification import verify_recovery
from agents.workflow import run_investigation


def _sample_incident_state(incident_id: str = "INV-E2E01") -> InvestigationState:
    return {
        "incident_id": incident_id,
        "metrics_snapshot": [
            {
                "service": "order-service",
                "status": "degraded",
                "cpu_percent": 34.0,
                "memory_percent": 50.0,
                "api_latency_ms": 510.0,
                "db_latency_ms": 11.0,
                "error_rate_percent": 48.0,
            },
            {
                "service": "payment-service",
                "status": "degraded",
                "cpu_percent": 31.0,
                "memory_percent": 49.0,
                "api_latency_ms": 390.0,
                "db_latency_ms": 940.0,
                "error_rate_percent": 68.0,
            },
            {
                "service": "auth-service",
                "status": "healthy",
                "cpu_percent": 17.0,
                "memory_percent": 30.0,
                "api_latency_ms": 18.0,
                "db_latency_ms": 7.0,
                "error_rate_percent": 0.0,
            },
        ],
        "log_records": [
            {
                "service": "payment-service",
                "level": "CRITICAL",
                "trace_id": "trace-e2e-1",
                "message": "PostgreSQL connection pool exhausted on payment-service",
            },
            {
                "service": "order-service",
                "level": "ERROR",
                "trace_id": "trace-e2e-1",
                "message": "Upstream timeout calling payment-service",
            },
            {
                "service": "order-service",
                "level": "ERROR",
                "trace_id": "trace-e2e-2",
                "message": "Checkout request failed due to payment dependency",
            },
        ],
        "dependency_edges": [
            {"source": "gateway", "target": "order-service"},
            {"source": "order-service", "target": "payment-service"},
            {"source": "order-service", "target": "auth-service"},
            {"source": "payment-service", "target": "postgres-db"},
        ],
        "ml_predictions": [
            {
                "service": "order-service",
                "anomaly_score": 0.74,
                "is_anomaly": True,
                "category": "application",
            },
            {
                "service": "payment-service",
                "anomaly_score": 0.95,
                "is_anomaly": True,
                "category": "database",
            },
            {
                "service": "auth-service",
                "anomaly_score": 0.06,
                "is_anomaly": False,
                "category": "healthy",
            },
        ],
    }


def _run_nodes_synchronously(state: InvestigationState) -> InvestigationState:
    current: InvestigationState = {**state}
    for node in (
        coordinator_node,
        log_analysis_node,
        metrics_analysis_node,
        dependency_analysis_node,
        root_cause_node,
    ):
        current = {**current, **node(current)}
    return current


def test_full_incident_lifecycle_resolves_and_generates_report() -> None:
    """Verify full deterministic lifecycle from telemetry through verified incident report."""
    initial = _sample_incident_state("INV-E2E-RESOLVE")
    final_state = _run_nodes_synchronously(initial)

    assert final_state["status"] == "completed"
    assert final_state["unsupported_claims"] == 0
    assert final_state["evidence_coverage"] == 1.0
    assert len(final_state["tool_audit"]) == 4

    top_conclusion = final_state["conclusions"][0]
    assert top_conclusion["service"] == "payment-service"
    assert top_conclusion["category"] == "database"

    recommendation = build_recovery_recommendation(
        incident_id=final_state["incident_id"],
        target_service=top_conclusion["service"],
        failure_category=top_conclusion["category"],
    )
    assert recommendation.action == "reset_db_connection_pool"
    assert recommendation.requires_human_approval is True

    with pytest.raises(HumanApprovalRequiredError):
        execute_simulated_recovery(
            recommendation,
            human_approved=False,
            approver="automated-policy",
        )

    executed = execute_simulated_recovery(
        recommendation,
        human_approved=True,
        approver="oncall-engineer",
    )
    assert executed.status == "approved_executed"
    assert executed.approved_by == "oncall-engineer"
    assert executed.decision_timestamp is not None

    before_metrics = {
        "api_latency_ms": 390.0,
        "db_latency_ms": 940.0,
        "error_rate_percent": 68.0,
        "cpu_percent": 31.0,
        "memory_percent": 49.0,
        "status": "degraded",
    }
    after_metrics = {
        "api_latency_ms": 42.0,
        "db_latency_ms": 9.0,
        "error_rate_percent": 0.2,
        "cpu_percent": 22.0,
        "memory_percent": 41.0,
        "status": "healthy",
    }
    verification = verify_recovery(
        top_conclusion["service"],
        before_metrics=before_metrics,
        after_metrics=after_metrics,
    )
    assert verification.verdict == "resolved"
    assert all(check.passed for check in verification.checks)

    report = generate_incident_report(
        incident_id=final_state["incident_id"],
        detection_timestamp=datetime.now(tz=UTC),
        affected_services=["payment-service", "order-service"],
        severity="critical",
        anomalous_metrics=before_metrics,
        log_evidence=initial["log_records"],
        trace_evidence=[{"trace_id": "trace-e2e-1", "root_service": "order-service"}],
        probable_root_cause=f"{top_conclusion['service']} ({top_conclusion['category']})",
        confidence=top_conclusion["confidence"],
        uncertainty_note=top_conclusion["uncertainty_note"],
        recommended_recovery=f"{executed.action}: {executed.description}",
        verification_result=verification.model_dump(mode="json"),
    )

    serialized = IncidentReport.model_validate(report.model_dump(mode="json"))
    assert serialized.incident_id == "INV-E2E-RESOLVE"
    assert serialized.verification_result["verdict"] == "resolved"
    assert "payment-service" in serialized.affected_services


def test_unresolved_recovery_is_flagged_by_verification_agent() -> None:
    """Confirm post-recovery verification catches lingering latency and error rates."""
    verification = verify_recovery(
        "payment-service",
        before_metrics={
            "api_latency_ms": 450.0,
            "db_latency_ms": 900.0,
            "error_rate_percent": 60.0,
            "cpu_percent": 40.0,
            "memory_percent": 50.0,
            "status": "degraded",
        },
        after_metrics={
            "api_latency_ms": 310.0,
            "db_latency_ms": 420.0,
            "error_rate_percent": 18.0,
            "cpu_percent": 38.0,
            "memory_percent": 49.0,
            "status": "degraded",
        },
    )
    assert verification.verdict == "unresolved"
    assert any(not check.passed for check in verification.checks)


@pytest.mark.asyncio
async def test_compiled_langgraph_workflow_end_to_end() -> None:
    """Execute the compiled LangGraph StateGraph workflow when langgraph is installed."""
    final_state = await run_investigation(_sample_incident_state("INV-LANGGRAPH-E2E"))
    assert final_state["status"] == "completed"
    assert final_state["unsupported_claims"] == 0
    assert final_state["conclusions"][0]["service"] == "payment-service"
