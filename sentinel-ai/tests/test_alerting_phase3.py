"""Phase 3 tests: Configurable alert rules, cooldown grouping, and maintenance windows."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from alerting.models import (
    AlertEventType,
    AlertSeverity,
    ChannelType,
    MaintenanceWindowCreateRequest,
    NotificationChannelCreateRequest,
    NotificationDispatchRequest,
    NotificationEventStatus,
    NotificationRuleCreateRequest,
    RuleEvaluationRequest,
    ThresholdOperator,
)
from alerting.rules import evaluate_threshold
from alerting.service import NotificationService
from backend.main import app


def test_threshold_operators_support_all_comparisons() -> None:
    assert evaluate_threshold(ThresholdOperator.GT, 12.0, 10.0) is True
    assert evaluate_threshold(ThresholdOperator.GT, 10.0, 10.0) is False
    assert evaluate_threshold(ThresholdOperator.GTE, 10.0, 10.0) is True
    assert evaluate_threshold(ThresholdOperator.LT, 4.0, 5.0) is True
    assert evaluate_threshold(ThresholdOperator.LTE, 5.0, 5.0) is True
    assert evaluate_threshold(ThresholdOperator.EQ, 500.0, 500.0) is True


def test_configurable_rule_evaluation_dispatches_only_matching_rules() -> None:
    svc = NotificationService()
    org_id = "org_p3_rules"
    ch = svc.create_channel(
        org_id,
        NotificationChannelCreateRequest(
            name="SRE Email",
            channel_type=ChannelType.EMAIL,
            config={"recipients": ["sre@example.com"]},
        ),
    )
    svc.rules.create_rule(
        org_id,
        NotificationRuleCreateRequest(
            name="High Prod Error Rate",
            app_id="app_checkout",
            environment="production",
            severity=AlertSeverity.CRITICAL,
            metric_type="error_rate_percent",
            threshold_operator=ThresholdOperator.GT,
            threshold_value=7.5,
            channel_ids=[ch.channel_id],
            cooldown_seconds=300,
        ),
    )

    # Below threshold -> zero alerts
    assert (
        svc.evaluate_and_dispatch(
            org_id,
            RuleEvaluationRequest(
                app_id="app_checkout",
                environment="production",
                metrics={"error_rate_percent": 3.2},
            ),
        )
        == []
    )
    # Wrong environment -> zero alerts
    assert (
        svc.evaluate_and_dispatch(
            org_id,
            RuleEvaluationRequest(
                app_id="app_checkout",
                environment="staging",
                metrics={"error_rate_percent": 25.0},
            ),
        )
        == []
    )
    # Matches configured rule -> dispatches notification
    hits = svc.evaluate_and_dispatch(
        org_id,
        RuleEvaluationRequest(
            app_id="app_checkout",
            environment="production",
            service_name="payments",
            metrics={"error_rate_percent": 14.8},
        ),
    )
    assert len(hits) == 1
    assert hits[0]["event"]["status"] == "delivered"
    assert hits[0]["actual_value"] == 14.8


def test_cooldown_groups_repeated_alerts_and_records_audit_event() -> None:
    svc = NotificationService()
    org_id = "org_p3_cooldown"
    svc.create_channel(
        org_id,
        NotificationChannelCreateRequest(
            name="Ops Email",
            channel_type=ChannelType.EMAIL,
            config={"recipients": ["ops@example.com"]},
        ),
    )

    ev1, d1, dedup1 = svc.dispatch_event(
        org_id,
        NotificationDispatchRequest(
            app_id="app_1",
            incident_id="inc_cd_1",
            event_type=AlertEventType.HIGH_ERROR_RATE,
            service_name="api",
            title="Error rate spike 1",
            description="Error rate 15%",
            cooldown_seconds=300,
        ),
    )
    assert dedup1 is False
    assert ev1.status == NotificationEventStatus.DELIVERED
    assert len(d1) == 1

    ev2, d2, dedup2 = svc.dispatch_event(
        org_id,
        NotificationDispatchRequest(
            app_id="app_1",
            incident_id="inc_cd_2",
            event_type=AlertEventType.HIGH_ERROR_RATE,
            service_name="api",
            title="Error rate spike 2",
            description="Error rate 16%",
            cooldown_seconds=300,
        ),
    )
    assert dedup2 is True
    assert ev2.status == NotificationEventStatus.GROUPED
    assert d2 == []
    assert svc.get_metrics(org_id).grouped_alerts_count == 1


def test_maintenance_window_suppresses_matching_scope_and_keeps_audit_trail() -> None:
    svc = NotificationService()
    org_id = "org_p3_maint"
    svc.create_channel(
        org_id,
        NotificationChannelCreateRequest(
            name="Email",
            channel_type=ChannelType.EMAIL,
            config={"recipients": ["ops@example.com"]},
        ),
    )
    now = datetime.now(tz=UTC)
    svc.maintenance.create_window(
        org_id,
        MaintenanceWindowCreateRequest(
            app_id="app_billing",
            environment="production",
            service_name="invoice-worker",
            reason="Database migration",
            starts_at=now - timedelta(minutes=5),
            ends_at=now + timedelta(minutes=30),
        ),
    )

    # Matching scope -> suppressed (not delivered, still recorded)
    sup_ev, sup_delivs, _ = svc.dispatch_event(
        org_id,
        NotificationDispatchRequest(
            app_id="app_billing",
            environment="production",
            service_name="invoice-worker",
            incident_id="inc_mnt_1",
            title="Worker restarted",
            description="Restart during migration",
        ),
    )
    assert sup_ev.status == NotificationEventStatus.SUPPRESSED
    assert "Database migration" in (sup_ev.suppressed_reason or "")
    assert sup_delivs == []

    # Different service -> still delivers normally
    ok_ev, ok_delivs, _ = svc.dispatch_event(
        org_id,
        NotificationDispatchRequest(
            app_id="app_billing",
            environment="production",
            service_name="checkout-api",
            incident_id="inc_mnt_2",
            title="Checkout errors",
            description="Errors outside maintenance scope",
        ),
    )
    assert ok_ev.status == NotificationEventStatus.DELIVERED
    assert len(ok_delivs) == 1
    assert svc.get_metrics(org_id).maintenance_suppressed_count == 1


def test_expired_maintenance_window_restores_alerting_automatically() -> None:
    svc = NotificationService()
    org_id = "org_p3_expired"
    svc.create_channel(
        org_id,
        NotificationChannelCreateRequest(
            name="Email",
            channel_type=ChannelType.EMAIL,
            config={"recipients": ["ops@example.com"]},
        ),
    )
    now = datetime.now(tz=UTC)
    svc.maintenance.create_window(
        org_id,
        MaintenanceWindowCreateRequest(
            app_id="app_x",
            reason="Completed deploy",
            starts_at=now - timedelta(hours=2),
            ends_at=now - timedelta(minutes=1),
        ),
    )
    ev, delivs, _ = svc.dispatch_event(
        org_id,
        NotificationDispatchRequest(
            app_id="app_x",
            incident_id="inc_post_mnt",
            title="Post-maintenance error",
            description="Service failing after window ended",
        ),
    )
    assert ev.status == NotificationEventStatus.DELIVERED
    assert len(delivs) == 1
    assert svc.get_metrics(org_id).active_maintenance_windows_count == 0


def test_test_notification_bypasses_org_wide_maintenance_window() -> None:
    svc = NotificationService()
    org_id = "org_p3_testbypass"
    ch = svc.create_channel(
        org_id,
        NotificationChannelCreateRequest(
            name="Email",
            channel_type=ChannelType.EMAIL,
            config={"recipients": ["ops@example.com"]},
        ),
    )
    now = datetime.now(tz=UTC)
    svc.maintenance.create_window(
        org_id,
        MaintenanceWindowCreateRequest(
            reason="Full platform maintenance",
            starts_at=now - timedelta(minutes=5),
            ends_at=now + timedelta(minutes=5),
        ),
    )
    result = svc.send_test_notification(ch.channel_id, org_id)
    assert result is not None
    ev, delivs = result
    assert ev.status == NotificationEventStatus.DELIVERED
    assert len(delivs) == 1


def test_rules_and_maintenance_api_crud_and_tenant_isolation() -> None:
    client = TestClient(app)
    org_a = {"X-Organization-ID": "org_p3_api_a"}
    org_b = {"X-Organization-ID": "org_p3_api_b"}

    rule_resp = client.post(
        "/api/v1/alerts/rules",
        headers=org_a,
        json={
            "name": "API Latency Rule",
            "metric_type": "avg_latency_ms",
            "threshold_operator": "gte",
            "threshold_value": 500,
            "severity": "high",
            "cooldown_seconds": 120,
        },
    )
    assert rule_resp.status_code == 201
    rule_id = rule_resp.json()["rule_id"]
    assert client.patch(f"/api/v1/alerts/rules/{rule_id}", headers=org_b, json={"enabled": False}).status_code == 404
    assert client.delete(f"/api/v1/alerts/rules/{rule_id}", headers=org_b).status_code == 404

    now = datetime.now(tz=UTC)
    bad_win = client.post(
        "/api/v1/alerts/maintenance",
        headers=org_a,
        json={
            "reason": "Backwards timestamps",
            "starts_at": (now + timedelta(hours=1)).isoformat(),
            "ends_at": now.isoformat(),
        },
    )
    assert bad_win.status_code == 422

    win_resp = client.post(
        "/api/v1/alerts/maintenance",
        headers=org_a,
        json={
            "reason": "Upgrade",
            "starts_at": (now - timedelta(minutes=1)).isoformat(),
            "ends_at": (now + timedelta(minutes=30)).isoformat(),
        },
    )
    assert win_resp.status_code == 201
    win_id = win_resp.json()["window_id"]
    assert client.delete(f"/api/v1/alerts/maintenance/{win_id}", headers=org_b).status_code == 404
    assert client.delete(f"/api/v1/alerts/maintenance/{win_id}", headers=org_a).status_code == 204
    assert client.delete(f"/api/v1/alerts/rules/{rule_id}", headers=org_a).status_code == 204
