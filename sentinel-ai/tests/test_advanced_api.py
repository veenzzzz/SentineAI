"""FastAPI TestClient tests for mounted /api/v1/advanced routes."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient


def test_advanced_detection_endpoint_flags_breach_and_prediction(client: TestClient) -> None:
    response = client.post(
        "/api/v1/advanced/detection",
        json={
            "service": "order-service",
            "metric": "cpu_percent",
            "history": [42.0, 50.0, 58.0, 66.0],
            "current_value": 74.0,
            "prediction_threshold": 85.0,
            "logs": [
                {"service": "order-service", "level": "ERROR", "message": "CPU wait queue 420 ms"},
                {"service": "order-service", "level": "ERROR", "message": "CPU wait queue 510 ms"},
            ],
        },
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["adaptive_threshold"]["service"] == "order-service"
    assert len(payload["log_anomalies"]) == 1
    assert payload["log_anomalies"][0]["count"] == 2
    assert payload["prediction"]["kind"] == "prediction"


def test_advanced_knowledge_store_and_similarity_search(client: TestClient) -> None:
    create_res = client.post(
        "/api/v1/advanced/knowledge",
        json={
            "kb_id": "KB-API-1",
            "incident_id": "INC-API-1",
            "title": "Payment DB timeout spike",
            "affected_services": ["payment-service", "order-service"],
            "root_cause": "payment-service:database",
            "supporting_evidence": ["DB latency 890 ms"],
            "recovery_action": "reset_db_connection_pool",
            "verification_verdict": "resolved",
            "prevention_recommendations": ["Tune connection pool limits"],
        },
    )
    assert create_res.status_code == 200
    assert create_res.json()["total"] >= 1

    search_res = client.get("/api/v1/advanced/knowledge", params={"q": "payment timeout"})
    assert search_res.status_code == 200
    matches = search_res.json()["matches"]
    assert len(matches) >= 1
    assert matches[0]["record"]["kb_id"] == "KB-API-1"


def test_advanced_deployments_non_causal_correlation(client: TestClient) -> None:
    now = datetime.now(tz=UTC)
    deploy_ts = (now - timedelta(minutes=8)).isoformat()
    dep_res = client.post(
        "/api/v1/advanced/deployments",
        json={
            "deployment_id": "DEP-API-1",
            "service": "payment-service",
            "version": "v2.6.0",
            "previous_version": "v2.5.9",
            "author": "ci",
            "summary": "Adjusted timeout",
            "timestamp": deploy_ts,
        },
    )
    assert dep_res.status_code == 200

    corr_res = client.post(
        "/api/v1/advanced/deployments/correlate",
        json={
            "window_minutes": 60,
            "incidents": [
                {
                    "incident_id": "INC-API-9",
                    "service": "payment-service",
                    "affected_services": ["payment-service", "order-service"],
                    "start_time": now.isoformat(),
                }
            ],
        },
    )
    assert corr_res.status_code == 200
    corrs = corr_res.json()["correlations"]
    assert len(corrs) >= 1
    assert "does not prove causation" in corrs[0]["disclaimer"]


def test_advanced_postmortem_sections_endpoint(client: TestClient) -> None:
    res = client.post(
        "/api/v1/advanced/postmortem/sections",
        json={"incident_id": "INC-PM-1", "severity": "high"},
    )
    assert res.status_code == 200
    headings = [s["heading"] for s in res.json()["sections"]]
    assert "Incident Summary" in headings
    assert "Verification Result" in headings
