"""Phase 1 tests for multi-tenant Application Registration models, migration, and API."""

from __future__ import annotations

from fastapi.testclient import TestClient

from onboarding.service import MIGRATION_PATH


def test_migration_sql_contains_core_onboarding_tables() -> None:
    sql = MIGRATION_PATH.read_text(encoding="utf-8")
    for table in (
        "organizations",
        "applications",
        "application_credentials",
        "discovered_services",
        "telemetry_uploads",
        "onboarding_audit_logs",
    ):
        assert f"CREATE TABLE IF NOT EXISTS {table}" in sql


def test_register_application_starts_not_configured_without_fake_telemetry(client: TestClient) -> None:
    res = client.post(
        "/api/v1/applications",
        json={
            "name": "Checkout API",
            "description": "Core checkout service",
            "organization_name": "Acme Corp",
            "application_type": "backend-api",
            "language": "python",
            "framework": "fastapi",
            "environment": "staging",
            "architecture": "microservices",
        },
    )
    assert res.status_code == 201
    app = res.json()
    assert app["app_id"].startswith("app_")
    assert app["organization_id"].startswith("org_")
    assert app["connection_status"] == "not_configured"
    assert app["last_telemetry_at"] is None
    assert app["received_records_count"] == 0
    assert app["discovered_services_count"] == 0


def test_application_tenant_isolation_and_lifecycle(client: TestClient) -> None:
    org_a = client.post(
        "/api/v1/applications",
        json={
            "name": "Billing Service",
            "organization_name": "Org Alpha",
            "application_type": "service",
            "language": "node",
        },
    ).json()
    org_b = client.post(
        "/api/v1/applications",
        json={
            "name": "Inventory Service",
            "organization_name": "Org Beta",
            "application_type": "service",
            "language": "java",
        },
    ).json()

    # Cross-tenant lookup must return 404
    cross = client.get(
        f"/api/v1/applications/{org_a['app_id']}",
        params={"organization_id": org_b["organization_id"]},
    )
    assert cross.status_code == 404

    # Update within owning tenant succeeds
    patched = client.patch(
        f"/api/v1/applications/{org_a['app_id']}",
        params={"organization_id": org_a["organization_id"]},
        json={"environment": "production", "framework": "express"},
    )
    assert patched.status_code == 200
    assert patched.json()["environment"] == "production"
    assert patched.json()["framework"] == "express"

    # Delete within owning tenant succeeds
    deleted = client.delete(
        f"/api/v1/applications/{org_a['app_id']}",
        params={"organization_id": org_a["organization_id"]},
    )
    assert deleted.status_code == 204
