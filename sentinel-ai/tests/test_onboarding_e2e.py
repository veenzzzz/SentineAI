"""End-to-end tests for Onboarding Phases 4–8 (log parsing, OTel, REST, discovery, health, isolation)."""

from __future__ import annotations

from fastapi.testclient import TestClient

from onboarding.log_parser import MAX_LOG_FILE_BYTES, parse_log_content


def _setup_app_and_key(client: TestClient, org_name: str, app_name: str) -> tuple[dict, str]:
    app = client.post(
        "/api/v1/applications",
        json={
            "name": app_name,
            "organization_name": org_name,
            "application_type": "web_api",
            "language": "python",
            "framework": "fastapi",
            "environment": "staging",
        },
    ).json()
    key = client.post(
        f"/api/v1/applications/{app['app_id']}/credentials",
        headers={"X-Organization-ID": app["organization_id"]},
        json={"label": "e2e"},
    ).json()["api_key"]
    return app, key


def test_log_parser_rejects_unsupported_extension_and_oversized_file() -> None:
    try:
        parse_log_content("payload.exe", "bad content")
        raise AssertionError("Expected ValueError for unsupported extension")
    except ValueError as exc:
        assert "Unsupported file format" in str(exc)

    try:
        parse_log_content("huge.log", "x" * (MAX_LOG_FILE_BYTES + 1))
        raise AssertionError("Expected ValueError for oversized file")
    except ValueError as exc:
        assert "5 MB" in str(exc)


def test_log_preview_redacts_secrets_and_upload_updates_history(client: TestClient) -> None:
    app, _ = _setup_app_and_key(client, "Log Org", "Orders API")
    headers = {"X-Organization-ID": app["organization_id"]}
    raw = (
        '2026-12-22T10:00:00Z ERROR service=orders-api TimeoutError Authorization: Bearer secret_token_1234567890 password=hunter2\n'
        '2026-12-22T10:00:01Z INFO service=orders-api Health check ok\n'
    )
    preview = client.post(
        f"/api/v1/applications/{app['app_id']}/logs/preview",
        headers=headers,
        json={"filename": "app.log", "content": raw},
    )
    assert preview.status_code == 200
    pdata = preview.json()
    assert pdata["records_parsed"] == 2
    assert pdata["error_records_count"] == 1
    assert pdata["redacted_secrets_count"] >= 2
    assert "hunter2" not in pdata["entries"][0]["message"]
    assert "secret_token_1234567890" not in pdata["entries"][0]["message"]

    # Preview must not ingest telemetry
    assert client.get(f"/api/v1/applications/{app['app_id']}/health", headers=headers).json()["overall_health"] == "unknown"

    uploaded = client.post(
        f"/api/v1/applications/{app['app_id']}/logs/upload",
        headers=headers,
        json={"filename": "app.log", "content": raw},
    )
    assert uploaded.status_code == 201
    history = client.get(f"/api/v1/applications/{app['app_id']}/logs/uploads", headers=headers).json()
    assert len(history) == 1
    assert history[0]["records_parsed"] == 2


def test_otel_ingestion_and_guide_never_embed_secrets(client: TestClient) -> None:
    app, key = _setup_app_and_key(client, "OTel Org", "Payments API")
    guide = client.get(
        f"/api/v1/applications/{app['app_id']}/integrations/otel",
        params={"language": "node"},
        headers={"X-Organization-ID": app["organization_id"]},
    ).json()
    assert "<YOUR_INGESTION_API_KEY>" in guide["verify_command"]
    assert key not in str(guide)

    otlp_payload = {
        "resourceSpans": [
            {
                "resource": {"attributes": [{"key": "service.name", "value": {"stringValue": "payments-svc"}}]},
                "scopeSpans": [
                    {
                        "spans": [
                            {
                                "traceId": "tr1",
                                "spanId": "sp1",
                                "name": "charge_card",
                                "startTimeUnixNano": 1_000_000,
                                "endTimeUnixNano": 51_000_000,
                                "attributes": [{"key": "peer.service", "value": {"stringValue": "ledger-db"}}],
                            }
                        ]
                    }
                ],
            }
        ]
    }
    res = client.post(
        "/api/v1/ingest/otel",
        headers={"X-API-Key": key, "X-Application-ID": app["app_id"]},
        json=otlp_payload,
    )
    assert res.status_code == 202
    assert res.json()["ingested"]["spans"] == 1


def test_docker_and_rest_guides_generated_without_leaking_keys(client: TestClient) -> None:
    app, key = _setup_app_and_key(client, "Guide Org", "Search App")
    headers = {"X-Organization-ID": app["organization_id"]}
    docker = client.get(f"/api/v1/applications/{app['app_id']}/integrations/docker", headers=headers).json()
    assert "sentinel-otel-collector" in docker["docker_compose_yaml"]
    assert key not in str(docker)

    rest = client.get(f"/api/v1/applications/{app['app_id']}/integrations/rest", headers=headers).json()
    paths = [e["path"] for e in rest["endpoints"]]
    assert paths == ["/api/v1/ingest/logs", "/api/v1/ingest/metrics", "/api/v1/ingest/traces", "/api/v1/ingest/events"]


def test_rest_ingestion_requires_valid_key(client: TestClient) -> None:
    app, _ = _setup_app_and_key(client, "Auth Org", "Gate API")
    assert client.post("/api/v1/ingest/logs", json={"logs": [{"message": "hi"}]}).status_code == 401
    assert client.post(
        "/api/v1/ingest/logs",
        headers={"X-API-Key": "sai_deadbeef_invalidkeyvalue123456"},
        json={"logs": [{"message": "hi"}]},
    ).status_code == 401
    assert client.get(
        f"/api/v1/applications/{app['app_id']}/health",
        headers={"X-Organization-ID": app["organization_id"]},
    ).json()["received_records_count"] == 0


def test_service_discovery_and_manual_correction(client: TestClient) -> None:
    app, key = _setup_app_and_key(client, "Disc Org", "Edge App")
    headers = {"X-Organization-ID": app["organization_id"]}

    # Starts empty — zero invented services
    initial = client.get(f"/api/v1/applications/{app['app_id']}/services", headers=headers).json()
    assert initial["services"] == []
    assert initial["edges"] == []

    # Ingest span discovers services + edge
    res = client.post(
        "/api/v1/ingest/traces",
        headers={"X-API-Key": key},
        json={
            "spans": [
                {
                    "trace_id": "t1",
                    "span_id": "s1",
                    "service": "api-gw",
                    "downstream_service": "billing-db",
                    "duration_ms": 22.5,
                    "status": "ok",
                }
            ]
        },
    )
    assert res.status_code == 202
    disc = client.get(f"/api/v1/applications/{app['app_id']}/services", headers=headers).json()
    names = [s["service_name"] for s in disc["services"]]
    assert "api-gw" in names and "billing-db" in names
    assert {"source": "api-gw", "target": "billing-db"} in disc["edges"]

    gw = next(s for s in disc["services"] if s["service_name"] == "api-gw")
    patched = client.patch(
        f"/api/v1/applications/{app['app_id']}/services/{gw['service_id']}",
        headers=headers,
        json={"version": "2.1.0", "dependencies": ["billing-db", "redis-cache"]},
    )
    assert patched.status_code == 200
    assert patched.json()["manually_corrected"] is True
    assert "redis-cache" in patched.json()["dependencies"]


def test_health_marks_missing_metrics_unavailable_and_detects_threshold_incident(client: TestClient) -> None:
    app, key = _setup_app_and_key(client, "Health Org", "Worker App")
    headers = {"X-Organization-ID": app["organization_id"]}

    client.post(
        "/api/v1/ingest/logs",
        headers={"X-API-Key": key},
        json={"logs": [{"service": "worker", "level": "ERROR", "message": "Job failed"}]},
    )
    health = client.get(f"/api/v1/applications/{app['app_id']}/health", headers=headers).json()
    assert health["error_rate_percent"] == 100.0
    assert health["cpu_percent"] is None
    assert health["memory_percent"] is None
    assert "cpu_percent" in health["unavailable_metrics"]
    assert health["overall_health"] == "critical"
    assert len(health["active_incidents"]) == 1


def test_cross_tenant_isolation_across_health_services_and_telemetry(client: TestClient) -> None:
    app_a, key_a = _setup_app_and_key(client, "Tenant A", "Service A")
    app_b, _ = _setup_app_and_key(client, "Tenant B", "Service B")

    client.post(
        "/api/v1/ingest/logs",
        headers={"X-API-Key": key_a},
        json={"logs": [{"service": "svc-a", "level": "INFO", "message": "Private event"}]},
    )
    wrong_headers = {"X-Organization-ID": app_b["organization_id"]}
    assert client.get(f"/api/v1/applications/{app_a['app_id']}/health", headers=wrong_headers).status_code == 404
    assert client.get(f"/api/v1/applications/{app_a['app_id']}/services", headers=wrong_headers).status_code == 404
    assert client.get(f"/api/v1/applications/{app_a['app_id']}/telemetry", headers=wrong_headers).status_code == 404
    assert client.get(f"/api/v1/applications/{app_a['app_id']}/logs/uploads", headers=wrong_headers).status_code == 404
