"""Unit tests for Phase 4 multi-agent investigation nodes and tool audit trail."""

from __future__ import annotations

from agents.nodes import (
    coordinator_node,
    dependency_analysis_node,
    log_analysis_node,
    metrics_analysis_node,
    root_cause_node,
)
from agents.state import InvestigationState


def test_agent_nodes_produce_grounded_conclusions_and_audit_trail() -> None:
    state: InvestigationState = {
        "incident_id": "INV-TEST01",
        "metrics_snapshot": [
            {"service": "order-service", "status": "degraded", "cpu_percent": 32, "memory_percent": 49, "api_latency_ms": 480, "db_latency_ms": 9, "error_rate_percent": 55},
            {"service": "payment-service", "status": "degraded", "cpu_percent": 29, "memory_percent": 47, "api_latency_ms": 340, "db_latency_ms": 910, "error_rate_percent": 70},
            {"service": "auth-service", "status": "healthy", "cpu_percent": 18, "memory_percent": 31, "api_latency_ms": 17, "db_latency_ms": 7, "error_rate_percent": 0},
        ],
        "log_records": [
            {"service": "payment-service", "level": "CRITICAL", "trace_id": "t1", "message": "DB pool exhausted"},
            {"service": "order-service", "level": "ERROR", "trace_id": "t1", "message": "Downstream payment failed"},
            {"service": "order-service", "level": "ERROR", "trace_id": "t2", "message": "Downstream payment failed"},
        ],
        "dependency_edges": [
            {"source": "gateway", "target": "order-service"},
            {"source": "order-service", "target": "payment-service"},
            {"source": "order-service", "target": "auth-service"},
            {"source": "payment-service", "target": "postgres-db"},
        ],
        "ml_predictions": [
            {"service": "order-service", "anomaly_score": 0.72, "is_anomaly": True, "category": "application"},
            {"service": "payment-service", "anomaly_score": 0.94, "is_anomaly": True, "category": "database"},
            {"service": "auth-service", "anomaly_score": 0.08, "is_anomaly": False, "category": "healthy"},
        ],
    }

    state = {**state, **coordinator_node(state)}
    state = {**state, **log_analysis_node(state)}
    state = {**state, **metrics_analysis_node(state)}
    state = {**state, **dependency_analysis_node(state)}
    state = {**state, **root_cause_node(state)}

    assert state["status"] == "completed"
    assert state["unsupported_claims"] == 0
    assert state["evidence_coverage"] == 1.0
    assert len(state["tool_audit"]) == 4
    assert state["conclusions"][0]["service"] == "payment-service"
    assert state["conclusions"][0]["category"] == "database"
