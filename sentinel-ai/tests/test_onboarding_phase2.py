"""Phase 2 tests for Organization Management, tenant isolation middleware, and audit logs."""

from __future__ import annotations

from fastapi.testclient import TestClient

from onboarding.service import MIGRATION_002_PATH


def test_migration_002_adds_org_metadata_and_audit_index() -> None:
    sql = MIGRATION_002_PATH.read_text(encoding="utf-8")
    assert "ADD COLUMN IF NOT EXISTS description" in sql
    assert "ADD COLUMN IF NOT EXISTS updated_at" in sql
    assert "idx_audit_logs_org_created" in sql


def test_organization_crud_and_duplicate_slug_conflict(client: TestClient) -> None:
    created = client.post(
        "/api/v1/organizations",
        json={"name": "Northstar Cloud", "description": "Platform SRE team"},
        headers={"X-Actor": "ops-lead"},
    )
    assert created.status_code == 201
    org = created.json()
    assert org["org_id"].startswith("org_")
    assert org["slug"] == "northstar-cloud"

    dup = client.post(
        "/api/v1/organizations",
        json={"name": "northstar cloud"},
    )
    assert dup.status_code == 409

    fetched = client.get(
        f"/api/v1/organizations/{org['org_id']}",
        headers={"X-Organization-ID": org["org_id"]},
    )
    assert fetched.status_code == 200
    assert fetched.json()["application_count"] == 0

    updated = client.patch(
        f"/api/v1/organizations/{org['org_id']}",
        headers={"X-Organization-ID": org["org_id"]},
        json={"description": "Global SRE group"},
    )
    assert updated.status_code == 200
    assert updated.json()["description"] == "Global SRE group"

    assert client.delete(
        f"/api/v1/organizations/{org['org_id']}",
        headers={"X-Organization-ID": org["org_id"]},
    ).status_code == 204


def test_conflicting_tenant_header_and_query_rejected(client: TestClient) -> None:
    res = client.get(
        "/api/v1/applications",
        params={"organization_id": "org_beta_123"},
        headers={"X-Organization-ID": "org_alpha_123"},
    )
    assert res.status_code == 403


def test_conflicting_tenant_header_and_body_rejected_on_register(client: TestClient) -> None:
    res = client.post(
        "/api/v1/applications",
        headers={"X-Organization-ID": "org_alpha_123"},
        json={
            "name": "Payments API",
            "organization_name": "Alpha",
            "organization_id": "org_beta_456",
            "application_type": "api",
            "language": "python",
        },
    )
    assert res.status_code == 403


def test_invalid_tenant_id_format_returns_422(client: TestClient) -> None:
    res = client.get(
        "/api/v1/applications",
        headers={"X-Organization-ID": "org; DROP TABLE organizations;--"},
    )
    assert res.status_code == 422


def test_org_cascade_delete_and_audit_log_isolation(client: TestClient) -> None:
    org_a = client.post("/api/v1/organizations", json={"name": "Tenant One"}).json()
    org_b = client.post("/api/v1/organizations", json={"name": "Tenant Two"}).json()

    app_a = client.post(
        "/api/v1/applications",
        headers={"X-Organization-ID": org_a["org_id"], "X-Actor": "alice"},
        json={
            "name": "Orders API",
            "organization_name": "Tenant One",
            "application_type": "api",
            "language": "python",
        },
    ).json()

    # Cross-tenant organization & audit log access must be forbidden
    assert client.get(
        f"/api/v1/organizations/{org_a['org_id']}/audit-logs",
        headers={"X-Organization-ID": org_b["org_id"]},
    ).status_code == 403
    assert client.get(
        f"/api/v1/organizations/{org_a['org_id']}/applications",
        headers={"X-Organization-ID": org_b["org_id"]},
    ).status_code == 403

    logs_res = client.get(
        f"/api/v1/organizations/{org_a['org_id']}/audit-logs",
        headers={"X-Organization-ID": org_a["org_id"]},
    )
    assert logs_res.status_code == 200
    actions = [entry["action"] for entry in logs_res.json()]
    assert "application.registered" in actions
    assert "organization.created" in actions

    # Deleting org_a cascades removal of app_a
    assert client.delete(
        f"/api/v1/organizations/{org_a['org_id']}",
        headers={"X-Organization-ID": org_a["org_id"]},
    ).status_code == 204
    assert client.get(f"/api/v1/applications/{app_a['app_id']}").status_code == 404
    assert client.get(f"/api/v1/organizations/{org_b['org_id']}").status_code == 200
    client.delete(f"/api/v1/organizations/{org_b['org_id']}")
