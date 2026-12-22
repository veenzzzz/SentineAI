"""Phase 1 tests for Intelligent Alerting & Notification Management."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from alerting.models import (
    AlertEventType,
    AlertSeverity,
    ChannelType,
    DeliveryStatus,
    NotificationChannelCreateRequest,
    NotificationDispatchRequest,
    NotificationEventRecord,
)
from alerting.providers import EmailProvider, ProviderDeliveryResult, build_email_content
from alerting.service import NotificationService
from backend.main import app


def test_alerting_migration_defines_all_ten_tables() -> None:
    sql_path = Path(__file__).resolve().parent.parent / "alerting" / "migrations" / "005_alerting_schema.sql"
    sql = sql_path.read_text(encoding="utf-8")
    expected_tables = [
        "notification_channels",
        "webhook_configurations",
        "notification_rules",
        "notification_events",
        "notification_deliveries",
        "escalation_policies",
        "escalation_steps",
        "alert_acknowledgements",
        "maintenance_windows",
        "notification_preferences",
    ]
    for table in expected_tables:
        assert f"CREATE TABLE IF NOT EXISTS {table}" in sql


def test_email_channel_crud_hides_smtp_secrets() -> None:
    client = TestClient(app)
    org_headers = {"X-Organization-ID": "org_alert_p1_crud"}

    create_resp = client.post(
        "/api/v1/alerts/channels",
        headers=org_headers,
        json={
            "name": "On-call Email",
            "channel_type": "email",
            "config": {
                "recipients": ["oncall@example.com"],
                "smtp_host": "smtp.example.com",
                "smtp_password": "should-be-stripped",
            },
            "secret": "super-secret-smtp-token-123",
        },
    )
    assert create_resp.status_code == 201
    created = create_resp.json()
    assert created["has_secret"] is True
    assert "super-secret-smtp-token-123" not in create_resp.text
    assert "smtp_password" not in created["config"]

    list_resp = client.get("/api/v1/alerts/channels", headers=org_headers)
    assert list_resp.status_code == 200
    assert "super-secret-smtp-token-123" not in list_resp.text
    channel_id = created["channel_id"]

    patch_resp = client.patch(
        f"/api/v1/alerts/channels/{channel_id}",
        headers=org_headers,
        json={"name": "Primary On-call Email", "enabled": False, "secret": "rotated-secret-456"},
    )
    assert patch_resp.status_code == 200
    assert patch_resp.json()["name"] == "Primary On-call Email"
    assert patch_resp.json()["enabled"] is False
    assert "rotated-secret-456" not in patch_resp.text

    del_resp = client.delete(f"/api/v1/alerts/channels/{channel_id}", headers=org_headers)
    assert del_resp.status_code == 204


def test_email_html_template_escapes_injected_markup() -> None:
    event = NotificationEventRecord(
        event_id="nev_escape_test",
        organization_id="org_escape",
        incident_id="inc_xss",
        idempotency_key="org_escape:inc_xss",
        event_type=AlertEventType.CRITICAL_ANOMALY,
        severity=AlertSeverity.CRITICAL,
        service_name="<img src=x onerror=alert(1)>",
        title="<script>alert('xss')</script> DB outage",
        description="Error <b>timeout</b> on query",
        root_cause_summary="<svg onload=alert(2)>",
        investigation_url="javascript:alert(3)",
    )
    subject, _text, html = build_email_content(event)
    assert "[SentinelAI CRITICAL]" in subject
    assert "<script>" not in html
    assert "&lt;script&gt;" in html
    assert "<img src=x" not in html
    assert "<svg onload" not in html
    assert "javascript:alert(3)" not in html


def test_idempotency_prevents_duplicate_deliveries_and_counts_suppressed() -> None:
    svc = NotificationService()
    org_id = "org_idem_test"
    ch = svc.create_channel(
        org_id,
        NotificationChannelCreateRequest(
            name="Ops Email",
            channel_type=ChannelType.EMAIL,
            config={"recipients": ["ops@example.com"]},
        ),
    )

    payload = NotificationDispatchRequest(
        incident_id="inc_dup_001",
        event_type=AlertEventType.HIGH_ERROR_RATE,
        severity=AlertSeverity.CRITICAL,
        service_name="checkout-api",
        title="Elevated error rate",
        description="Error rate reached 28%.",
        channel_ids=[ch.channel_id],
    )
    ev1, deliv1, dedup1 = svc.dispatch_event(org_id, payload)
    assert dedup1 is False
    assert len(deliv1) == 1
    assert deliv1[0].status == DeliveryStatus.DELIVERED

    ev2, deliv2, dedup2 = svc.dispatch_event(org_id, payload)
    assert dedup2 is True
    assert ev2.event_id == ev1.event_id
    assert len(deliv2) == 1

    metrics = svc.get_metrics(org_id)
    assert metrics.total_alerts_generated == 1
    assert metrics.notifications_delivered == 1
    assert metrics.duplicate_alerts_suppressed == 1


class _AlwaysFailProvider:
    channel_type = ChannelType.EMAIL

    def send(self, channel, event, secret=None) -> ProviderDeliveryResult:
        return ProviderDeliveryResult(
            ok=False,
            http_status=503,
            error_message="SMTP upstream unavailable",
            latency_ms=12.5,
        )


def test_failing_provider_marks_retrying_and_tracks_metrics() -> None:
    svc = NotificationService(providers={ChannelType.EMAIL: _AlwaysFailProvider()})
    org_id = "org_retry_test"
    svc.create_channel(
        org_id,
        NotificationChannelCreateRequest(
            name="Unreachable SMTP",
            channel_type=ChannelType.EMAIL,
            config={"recipients": ["team@example.com"]},
        ),
    )
    ev, delivs, dedup = svc.dispatch_event(
        org_id,
        NotificationDispatchRequest(
            incident_id="inc_fail_01",
            title="Database latency spike",
            description="Avg latency hit 1400ms.",
            severity=AlertSeverity.HIGH,
        ),
    )
    assert dedup is False
    assert ev.status.value == "failed"
    assert len(delivs) == 1
    assert delivs[0].status == DeliveryStatus.RETRYING
    assert delivs[0].next_retry_at is not None
    assert delivs[0].error_message == "SMTP upstream unavailable"

    metrics = svc.get_metrics(org_id)
    assert metrics.notifications_retrying == 1
    assert metrics.failure_rate_percent == 100.0
    assert metrics.avg_delivery_latency_ms == 12.5


def test_tenant_isolation_and_auto_notification_from_real_incident() -> None:
    client = TestClient(app)
    # Missing organization header is rejected
    assert client.get("/api/v1/alerts/channels").status_code == 400

    org_a = {"X-Organization-ID": "org_alert_iso_a"}
    org_b = {"X-Organization-ID": "org_alert_iso_b"}

    ch_resp = client.post(
        "/api/v1/alerts/channels",
        headers=org_a,
        json={
            "name": "Tenant A Email",
            "channel_type": "email",
            "config": {"recipients": ["alerts-a@example.com"]},
        },
    )
    assert ch_resp.status_code == 201
    ch_id = ch_resp.json()["channel_id"]

    # Cross-tenant access returns 404
    assert client.patch(f"/api/v1/alerts/channels/{ch_id}", headers=org_b, json={"name": "Hack"}).status_code == 404
    assert client.delete(f"/api/v1/alerts/channels/{ch_id}", headers=org_b).status_code == 404
    assert client.post(f"/api/v1/alerts/channels/{ch_id}/test", headers=org_b).status_code == 404

    # Register app in org A and upload error-heavy logs to trigger a real incident notification
    app_resp = client.post(
        "/api/v1/applications",
        headers=org_a,
        json={
            "name": "Alerting Probe App",
            "organization_name": "Tenant A",
            "application_type": "api",
            "language": "python",
            "environment": "production",
        },
    )
    assert app_resp.status_code == 201
    app_id = app_resp.json()["app_id"]

    upload_resp = client.post(
        f"/api/v1/applications/{app_id}/logs/upload",
        headers=org_a,
        json={
            "filename": "errors.log",
            "content": (
                "2026-03-01T10:00:00Z ERROR [payments] ConnectionTimeoutException: database timeout\n"
                "2026-03-01T10:00:01Z ERROR [payments] HTTP 500 Internal Server Error\n"
            ),
        },
    )
    assert upload_resp.status_code == 201

    events_a = client.get("/api/v1/alerts/events", headers=org_a)
    assert events_a.status_code == 200
    assert len(events_a.json()) >= 1
    ev_id = events_a.json()[0]["event_id"]
    assert events_a.json()[0]["app_id"] == app_id

    # Tenant B cannot read Tenant A's notification events
    assert client.get(f"/api/v1/alerts/events/{ev_id}", headers=org_b).status_code == 404
    assert client.get("/api/v1/alerts/events", headers=org_b).json() == []
