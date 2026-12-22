"""Phase 3 tests for Application Credentials, SHA-256 hashing, rotation, revocation, and rate limiting."""

from __future__ import annotations

from fastapi.testclient import TestClient

from onboarding.credentials import MIGRATION_003_PATH, CredentialService, hash_api_key


def _register_app(client: TestClient, org_name: str = "Cred Org", app_name: str = "Auth API") -> dict:
    res = client.post(
        "/api/v1/applications",
        json={
            "name": app_name,
            "organization_name": org_name,
            "application_type": "api",
            "language": "python",
        },
    )
    assert res.status_code == 201
    return res.json()


def test_migration_003_adds_credential_indexes_and_metadata() -> None:
    sql = MIGRATION_003_PATH.read_text(encoding="utf-8")
    assert "idx_credentials_key_hash" in sql
    assert "idx_credentials_org_app" in sql
    assert "ADD COLUMN IF NOT EXISTS last_used_at" in sql


def test_credential_issued_once_and_never_stored_or_listed_plaintext(client: TestClient) -> None:
    app = _register_app(client, org_name="Once Org", app_name="Orders")
    created = client.post(
        f"/api/v1/applications/{app['app_id']}/credentials",
        headers={"X-Organization-ID": app["organization_id"]},
        json={"label": "prod-otel"},
    )
    assert created.status_code == 201
    data = created.json()
    raw_key = data["api_key"]
    assert raw_key.startswith("sai_")
    assert data["key_prefix"] in raw_key
    assert "key_hash" not in data

    listed = client.get(
        f"/api/v1/applications/{app['app_id']}/credentials",
        headers={"X-Organization-ID": app["organization_id"]},
    )
    assert listed.status_code == 200
    assert len(listed.json()) == 1
    entry = listed.json()[0]
    assert "api_key" not in entry
    assert "key_hash" not in entry
    assert entry["key_prefix"] == data["key_prefix"]


def test_verify_endpoint_and_app_id_binding(client: TestClient) -> None:
    app = _register_app(client, org_name="Verify Org", app_name="Checkout")
    issued = client.post(
        f"/api/v1/applications/{app['app_id']}/credentials",
        headers={"X-Organization-ID": app["organization_id"]},
        json={"label": "ingest"},
    ).json()

    ok = client.post(
        "/api/v1/credentials/verify",
        headers={"X-API-Key": issued["api_key"], "X-Application-ID": app["app_id"]},
    )
    assert ok.status_code == 200
    assert ok.json()["app_id"] == app["app_id"]
    assert ok.json()["organization_id"] == app["organization_id"]

    mismatch = client.post(
        "/api/v1/credentials/verify",
        headers={"Authorization": f"Bearer {issued['api_key']}", "X-Application-ID": "app_wrong_target"},
    )
    assert mismatch.status_code == 403


def test_rotation_revokes_previous_key_immediately(client: TestClient) -> None:
    app = _register_app(client, org_name="Rotate Org", app_name="Billing")
    first = client.post(
        f"/api/v1/applications/{app['app_id']}/credentials",
        headers={"X-Organization-ID": app["organization_id"]},
    ).json()
    second = client.post(
        f"/api/v1/applications/{app['app_id']}/credentials/rotate",
        headers={"X-Organization-ID": app["organization_id"]},
        json={"label": "quarterly-rotation"},
    ).json()

    assert first["api_key"] != second["api_key"]
    assert (
        client.post("/api/v1/credentials/verify", headers={"X-API-Key": first["api_key"]}).status_code == 401
    )
    assert (
        client.post("/api/v1/credentials/verify", headers={"X-API-Key": second["api_key"]}).status_code == 200
    )


def test_manual_revocation_blocks_verification(client: TestClient) -> None:
    app = _register_app(client, org_name="Revoke Org", app_name="Inventory")
    issued = client.post(
        f"/api/v1/applications/{app['app_id']}/credentials",
        headers={"X-Organization-ID": app["organization_id"]},
    ).json()

    revoked = client.delete(
        f"/api/v1/applications/{app['app_id']}/credentials/{issued['credential_id']}",
        headers={"X-Organization-ID": app["organization_id"]},
    )
    assert revoked.status_code == 200
    assert revoked.json()["status"] == "revoked"

    check = client.post("/api/v1/credentials/verify", headers={"X-API-Key": issued["api_key"]})
    assert check.status_code == 401


def test_cross_tenant_credential_isolation(client: TestClient) -> None:
    app_a = _register_app(client, org_name="Iso Alpha", app_name="Alpha API")
    app_b = _register_app(client, org_name="Iso Beta", app_name="Beta API")

    res = client.post(
        f"/api/v1/applications/{app_a['app_id']}/credentials",
        headers={"X-Organization-ID": app_b["organization_id"]},
    )
    assert res.status_code == 404


def test_service_stores_sha256_hash_and_enforces_rate_limit() -> None:
    svc = CredentialService(max_requests_per_minute=2)
    issued = svc.issue_credential(app_id="app_test", organization_id="org_test", label="limit")
    stored = svc._records[issued.credential_id]
    assert stored.key_hash == hash_api_key(issued.api_key)
    assert stored.key_hash != issued.api_key

    assert svc.verify_api_key(issued.api_key)[1] == "ok"
    assert svc.verify_api_key(issued.api_key)[1] == "ok"
    blocked, reason, retry_after = svc.verify_api_key(issued.api_key)
    assert blocked is None
    assert reason == "rate_limited"
    assert retry_after >= 1
