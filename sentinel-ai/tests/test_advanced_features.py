"""Unit tests for SentinelAI advanced features (detection, predictions, KB, deployments, reports)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from deployments.tracker import DeploymentEvent, correlate_deployments_with_incidents
from knowledge_base.store import IncidentKnowledgeRecord, InMemoryKnowledgeStore
from ml_engine.advanced_detection import (
    compute_adaptive_threshold,
    correlate_anomalies,
    detect_log_anomalies,
    predict_resource_exhaustion,
)
from reports.pdf_generator import build_postmortem_sections


def test_adaptive_threshold_flags_outlier() -> None:
    res = compute_adaptive_threshold("payment-service", "latency_ms", [45, 50, 48, 52, 49], 220.0)
    assert res.breached is True
    assert res.adaptive_upper_bound < 220.0


def test_log_anomaly_groups_normalized_messages() -> None:
    logs = [
        {"service": "payment-service", "level": "ERROR", "message": "Query slow: 510 ms"},
        {"service": "payment-service", "level": "ERROR", "message": "Query slow: 620 ms"},
        {"service": "auth-service", "level": "INFO", "message": "Login ok"},
    ]
    anomalies = detect_log_anomalies(logs)
    assert len(anomalies) == 1
    assert anomalies[0].count == 2
    assert anomalies[0].service == "payment-service"


def test_predictive_warning_stays_distinct_from_incident() -> None:
    warning = predict_resource_exhaustion("order-service", "cpu_percent", [48, 54, 60, 68, 74], threshold=85.0)
    assert warning is not None
    assert warning.kind == "prediction"
    assert warning.projected_value > 74


def test_correlate_anomalies_centers_on_top_rca() -> None:
    group = correlate_anomalies(
        ["order-service", "payment-service"],
        [{"service": "payment-service"}, {"service": "order-service"}],
    )
    assert group is not None
    assert group["probable_root_cause"] == "payment-service"
    assert group["severity"] == "high"


def test_deployment_correlation_includes_non_causal_disclaimer() -> None:
    now = datetime.now(tz=UTC)
    dep = DeploymentEvent(
        deployment_id="DEP-1",
        service="payment-service",
        version="v2.5.0",
        previous_version="v2.4.9",
        author="ci",
        summary="Updated pool retry",
        timestamp=now - timedelta(minutes=10),
    )
    result = correlate_deployments_with_incidents(
        [dep],
        [{"incident_id": "INC-1", "service": "payment-service", "affected_services": ["payment-service", "order-service"], "start_time": now}],
    )
    assert len(result[0]["correlated_incidents"]) == 1
    assert result[0]["correlated_incidents"][0]["correlation_strength"] == "strong"
    assert "does not prove causation" in result[0]["disclaimer"]


def test_knowledge_base_retrieves_similar_incident() -> None:
    store = InMemoryKnowledgeStore()
    store.add(
        IncidentKnowledgeRecord(
            kb_id="KB-1",
            incident_id="INC-9",
            title="Payment database pool exhaustion",
            affected_services=["payment-service", "order-service"],
            root_cause="payment-service:database",
            supporting_evidence=["DB latency 920 ms"],
            recovery_action="reset_db_connection_pool",
            verification_verdict="resolved",
            prevention_recommendations=["Tune PgBouncer pool size"],
        )
    )
    matches = store.search_similar("payment database pool failure")
    assert len(matches) == 1
    assert matches[0]["record"].incident_id == "INC-9"


def test_postmortem_sections_preserve_missing_fields() -> None:
    sections = dict(build_postmortem_sections({"incident_id": "INC-42", "severity": "critical"}))
    assert "INC-42" in sections["Incident Summary"]
    assert sections["Affected Services"] == "Not recorded"
