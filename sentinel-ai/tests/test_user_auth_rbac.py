"""Tests for dashboard user authentication, RBAC, and server-side tenant membership checks."""

from __future__ import annotations

from fastapi.testclient import TestClient

from backend.main import create_app


def _make_client() -> TestClient:
    return TestClient(create_app())


def test_register_login_me_and_logout_lifecycle() -> None:
    client = _make_client()

    reg = client.post(
        "/api/v1/auth/register",
        json={
            "email": "alice@example.com",
            "display_name": "Alice Admin",
            "password": "StrongPassword!123",
        },
    )
    assert reg.status_code == 201, reg.text
    body = reg.json()
    assert "password" not in body["user"]
    assert "password_hash" not in body["user"]
    token = body["access_token"]
    assert body["memberships"][0]["role"] == "admin"

    wrong = client.post(
        "/api/v1/auth/login",
        json={"email": "alice@example.com", "password": "wrong-password"},
    )
    assert wrong.status_code == 401

    login = client.post(
        "/api/v1/auth/login",
        json={"email": "alice@example.com", "password": "StrongPassword!123"},
    )
    assert login.status_code == 200
    login_token = login.json()["access_token"]

    me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {login_token}"})
    assert me.status_code == 200
    assert me.json()["user"]["email"] == "alice@example.com"

    logout = client.post("/api/v1/auth/logout", headers={"Authorization": f"Bearer {login_token}"})
    assert logout.status_code == 204

    me_after = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {login_token}"})
    assert me_after.status_code == 401

    # Original registration token remains independent and valid until logged out
    assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code == 200


def test_cross_tenant_claim_is_blocked_for_authenticated_user() -> None:
    client = _make_client()

    alice = client.post(
        "/api/v1/auth/register",
        json={
            "email": "tenant_a@example.com",
            "display_name": "Tenant A",
            "password": "StrongPassword!123",
        },
    )
    bob = client.post(
        "/api/v1/auth/register",
        json={
            "email": "tenant_b@example.com",
            "display_name": "Tenant B",
            "password": "StrongPassword!123",
        },
    )
    assert alice.status_code == 201 and bob.status_code == 201

    org_a = alice.json()["memberships"][0]["organization_id"]
    org_b = bob.json()["memberships"][0]["organization_id"]
    bob_token = bob.json()["access_token"]

    # Bob cannot claim Alice's organization via header or query parameter
    spoof_header = client.get(
        "/api/v1/alerts/events",
        headers={"Authorization": f"Bearer {bob_token}", "X-Organization-ID": org_a},
    )
    assert spoof_header.status_code == 403

    spoof_query = client.get(
        f"/api/v1/organizations/{org_a}",
        headers={"Authorization": f"Bearer {bob_token}"},
    )
    assert spoof_query.status_code == 403

    # Bob cannot self-register into Alice's existing organization
    hijack = client.post(
        "/api/v1/auth/register",
        json={
            "email": "intruder@example.com",
            "display_name": "Intruder",
            "password": "StrongPassword!123",
            "organization_id": org_a,
        },
    )
    assert hijack.status_code == 403

    # Bob can access his own organization normally
    own = client.get(
        f"/api/v1/organizations/{org_b}",
        headers={"Authorization": f"Bearer {bob_token}", "X-Organization-ID": org_b},
    )
    assert own.status_code == 200


def test_rbac_member_management_and_admin_org_guards() -> None:
    client = _make_client()

    admin_res = client.post(
        "/api/v1/auth/register",
        json={
            "email": "owner_rbac@example.com",
            "display_name": "Owner",
            "password": "StrongPassword!123",
        },
    )
    viewer_res = client.post(
        "/api/v1/auth/register",
        json={
            "email": "viewer_rbac@example.com",
            "display_name": "Viewer",
            "password": "StrongPassword!123",
        },
    )
    outsider_res = client.post(
        "/api/v1/auth/register",
        json={
            "email": "outsider_rbac@example.com",
            "display_name": "Outsider",
            "password": "StrongPassword!123",
        },
    )
    assert admin_res.status_code == 201 and viewer_res.status_code == 201 and outsider_res.status_code == 201

    org_id = admin_res.json()["memberships"][0]["organization_id"]
    admin_token = admin_res.json()["access_token"]
    viewer_token = viewer_res.json()["access_token"]
    outsider_token = outsider_res.json()["access_token"]

    # Admin grants viewer role
    grant = client.post(
        f"/api/v1/auth/organizations/{org_id}/members",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"email": "viewer_rbac@example.com", "role": "viewer"},
    )
    assert grant.status_code == 201
    assert grant.json()["role"] == "viewer"

    # Viewer can list members, cannot grant roles, cannot delete/update org
    members_ok = client.get(
        f"/api/v1/auth/organizations/{org_id}/members",
        headers={"Authorization": f"Bearer {viewer_token}"},
    )
    assert members_ok.status_code == 200

    viewer_grant = client.post(
        f"/api/v1/auth/organizations/{org_id}/members",
        headers={"Authorization": f"Bearer {viewer_token}"},
        json={"email": "outsider_rbac@example.com", "role": "responder"},
    )
    assert viewer_grant.status_code == 403

    viewer_patch = client.patch(
        f"/api/v1/organizations/{org_id}",
        headers={"Authorization": f"Bearer {viewer_token}", "X-Organization-ID": org_id},
        json={"name": "Hijacked Name"},
    )
    assert viewer_patch.status_code == 403

    # Outsider cannot list members
    outsider_list = client.get(
        f"/api/v1/auth/organizations/{org_id}/members",
        headers={"Authorization": f"Bearer {outsider_token}"},
    )
    assert outsider_list.status_code == 403


def test_fail_closed_when_auth_required(monkeypatch) -> None:
    monkeypatch.setenv("SENTINEL_REQUIRE_AUTH", "true")
    client = _make_client()

    # Header/query alone are rejected with 401 when auth enforcement is enabled
    unauth = client.get("/api/v1/alerts/events", headers={"X-Organization-ID": "org_demo"})
    assert unauth.status_code == 401

    unauth_orgs = client.get("/api/v1/organizations")
    assert unauth_orgs.status_code == 401

    reg = client.post(
        "/api/v1/auth/register",
        json={
            "email": "enforced@example.com",
            "display_name": "Enforced User",
            "password": "StrongPassword!123",
        },
    )
    assert reg.status_code == 201
    token = reg.json()["access_token"]
    org_id = reg.json()["memberships"][0]["organization_id"]

    authed = client.get(
        "/api/v1/alerts/events",
        headers={"Authorization": f"Bearer {token}", "X-Organization-ID": org_id},
    )
    assert authed.status_code == 200
