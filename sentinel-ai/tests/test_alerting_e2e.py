"""End-to-end mocked-provider tests and security validation for Alerting (Phase 6)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from alerting.models import (
    AlertActionRequest,
    AlertEventType,
    AlertSeverity,
    AlertWorkflowStatus,
    ChannelType,
    EscalationPolicyCreateRequest,
    EscalationStepInput,
    MaintenanceWindowCreateRequest,
    NotificationChannelCreateRequest,
    NotificationDispatchRequest,
    NotificationEventRecord,
    NotificationRuleCreateRequest,
    RuleEvaluationRequest,
    ThresholdOperator,
)
from alerting.providers import (
    EmailProvider,
    SlackProvider,
    TeamsProvider,
    WebhookProvider,
    build_email_content,
    validate_webhook_url,
    verify_webhook_signature,
)
from alerting.service import NotificationService, _protect_secret, _unprotect_secret
from backend.main import app


def test_secret_encryption_roundtrip_and_tamper_rejection() -> None:
    secret = "whsec_live_super_secret_token_987654"
    wrapped = _protect_secret(secret)
    assert wrapped.startswith("enc_v2:")
    assert secret not in wrapped
    assert _unprotect_secret(wrapped) == secret

    # Flipping a single character in the ciphertext or MAC must fail authentication
    parts = wrapped.split(":")
    tampered_mac = ("0" if parts[3][0] != "0" else "1") + parts[3][1:]
    tampered = ":".join([parts[0], parts[1], parts[2], tampered_mac])
    assert _unprotect_secret(tampered) is None


def test_email_header_injection_and_unsafe_links_are_sanitized() -> None:
    event = NotificationEventRecord(
        event_id="nev_hdr_test",
        organization_id="org_hdr",
        incident_id="inc_hdr",
        idempotency_key="inc_hdr",
        event_type=AlertEventType.CRITICAL_ANOMALY,
        severity=AlertSeverity.CRITICAL,
        title="DB spike\r\nBcc: attacker@evil.example",
        description="Latency exceeded threshold",
        investigation_url="javascript:alert(1)",
    )
    subject, plain_text, html_body = build_email_content(event)
    assert "\r" not in subject and "\n" not in subject
    assert "javascript:" not in plain_text
    assert "javascript:" not in html_body


def test_cross_tenant_idempotency_keys_do_not_collide() -> None:
    svc = NotificationService()
    payload = NotificationDispatchRequest(
        incident_id="shared-inc-1",
        event_type=AlertEventType.HIGH_ERROR_RATE,
        severity=AlertSeverity.HIGH,
        title="Tenant-scoped error rate",
        description="Error rate crossed configured limit.",
        idempotency_key="same-client-key-001",
    )
    ev_a, _da, dedup_a = svc.dispatch_event("org_alpha_e2e", payload)
    ev_b, _db, dedup_b = svc.dispatch_event("org_beta_e2e", payload)

    assert dedup_a is False
    assert dedup_b is False
    assert ev_a.event_id != ev_b.event_id
    assert ev_a.organization_id == "org_alpha_e2e"
    assert ev_b.organization_id == "org_beta_e2e"
    assert svc.get_event_detail(ev_a.event_id, "org_beta_e2e") is None


def test_full_mocked_multi_channel_lifecycle_with_rules_maintenance_and_escalation() -> None:
    email_p = EmailProvider(allow_live_smtp=False)
    slack_p = SlackProvider(allow_live_webhooks=False)
    teams_p = TeamsProvider(allow_live_webhooks=False)
    hook_p = WebhookProvider(allow_live_webhooks=False)
    svc = NotificationService(
        providers={
            ChannelType.EMAIL: email_p,
            ChannelType.SLACK: slack_p,
            ChannelType.TEAMS: teams_p,
            ChannelType.WEBHOOK: hook_p,
        }
    )
    org = "org_e2e_lifecycle"
    signing_secret = "whsec_e2e_signing_secret"

    c_email = svc.create_channel(
        org,
        NotificationChannelCreateRequest(
            name="SRE Email",
            channel_type=ChannelType.EMAIL,
            config={"recipients": ["sre@example.com"]},
        ),
    )
    c_slack = svc.create_channel(
        org,
        NotificationChannelCreateRequest(
            name="Ops Slack",
            channel_type=ChannelType.SLACK,
            secret="https://hooks.slack.com/services/T00/B00/XXX",
        ),
    )
    c_teams = svc.create_channel(
        org,
        NotificationChannelCreateRequest(
            name="Ops Teams",
            channel_type=ChannelType.TEAMS,
            secret="https://contoso.webhook.office.com/webhookb2/test",
        ),
    )
    c_hook = svc.create_channel(
        org,
        NotificationChannelCreateRequest(
            name="Pager Webhook",
            channel_type=ChannelType.WEBHOOK,
            config={
                "endpoint_url": "https://hooks.example.org/sentinel",
                "event_types": ["high_error_rate", "incident_escalated"],
            },
            secret=signing_secret,
        ),
    )

    # Create configurable threshold rule with cooldown
    rule = svc.rules.create_rule(
        org,
        NotificationRuleCreateRequest(
            name="API Error Burst",
            severity=AlertSeverity.CRITICAL,
            service_name="checkout",
            environment="production",
            metric_type="error_rate",
            threshold_operator=ThresholdOperator.GTE,
            threshold_value=5.0,
            cooldown_seconds=300,
            channel_ids=[c_email.channel_id, c_slack.channel_id, c_teams.channel_id, c_hook.channel_id],
        ),
    )
    assert rule.enabled is True

    # Below threshold -> no alert
    assert svc.evaluate_and_dispatch(
        org,
        RuleEvaluationRequest(service_name="checkout", environment="production", metrics={"error_rate": 2.0}),
    ) == []

    # Above threshold -> delivers to all 4 mocked providers
    first_match = svc.evaluate_and_dispatch(
        org,
        RuleEvaluationRequest(
            service_name="checkout",
            environment="production",
            incident_id="inc_e2e_1",
            metrics={"error_rate": 11.4},
        ),
    )
    assert len(first_match) == 1
    assert first_match[0]["event"]["status"] == "delivered"
    assert len(email_p.captured_messages) == 1
    assert len(slack_p.captured_messages) == 1
    assert len(teams_p.captured_messages) == 1
    assert len(hook_p.captured_messages) == 1

    # Verify HMAC signature on captured webhook payload
    captured_hook = hook_p.captured_messages[0]
    sig_header = captured_hook["headers"]["X-Sentinel-Signature"]
    assert verify_webhook_signature(signing_secret, captured_hook["raw_body"], sig_header) is True
    assert verify_webhook_signature("wrong-secret", captured_hook["raw_body"], sig_header) is False

    # Repeated breach within cooldown -> grouped, no duplicate deliveries
    second_match = svc.evaluate_and_dispatch(
        org,
        RuleEvaluationRequest(
            service_name="checkout",
            environment="production",
            incident_id="inc_e2e_2",
            metrics={"error_rate": 15.0},
        ),
    )
    assert len(second_match) == 1
    assert second_match[0]["event"]["status"] == "grouped"
    assert len(email_p.captured_messages) == 1

    # Maintenance window suppresses new alerts while recording them for audit
    now = datetime.now(tz=UTC)
    svc.maintenance.create_window(
        org,
        MaintenanceWindowCreateRequest(
            service_name="checkout",
            environment="production",
            reason="Planned rollout",
            starts_at=now - timedelta(minutes=5),
            ends_at=now + timedelta(minutes=30),
        ),
    )
    suppressed_ev, sup_delivs, _ = svc.dispatch_event(
        org,
        NotificationDispatchRequest(
            incident_id="inc_e2e_maint",
            event_type=AlertEventType.HIGH_ERROR_RATE,
            severity=AlertSeverity.HIGH,
            service_name="checkout",
            environment="production",
            title="Checkout spike during rollout",
            description="Suppressed for audit.",
        ),
    )
    assert suppressed_ev.status.value == "suppressed"
    assert sup_delivs == []

    # Escalation policy fires Level 1 once, skips duplicates, halts on acknowledgement
    svc.escalations.create_policy(
        org,
        EscalationPolicyCreateRequest(
            name="Critical Ladder",
            min_severity=AlertSeverity.HIGH,
            steps=[
                EscalationStepInput(step_order=1, wait_minutes=5, recipient_role="on-call", channel_ids=[c_email.channel_id]),
                EscalationStepInput(step_order=2, wait_minutes=20, recipient_role="manager", channel_ids=[c_email.channel_id]),
            ],
        ),
    )
    first_event_id = first_match[0]["event"]["event_id"]
    first_ev_obj = svc._events[first_event_id]

    t1 = now + timedelta(minutes=10)
    esc1 = svc.run_escalation_tick(org, now=t1)
    assert len(esc1) == 1
    assert esc1[0]["step_order"] == 1
    # Running again at same time does not duplicate
    assert svc.run_escalation_tick(org, now=t1) == []

    # Acknowledge halts Level 2 escalation
    svc.escalations.record_action(
        first_ev_obj,
        AlertActionRequest(status=AlertWorkflowStatus.ACKNOWLEDGED, assigned_to="alice", actor="alice", comment="Investigating"),
    )
    assert svc.run_escalation_tick(org, now=now + timedelta(minutes=45)) == []

    detail = svc.get_event_detail(first_event_id, org)
    assert detail is not None
    assert detail["workflow_status"] == "acknowledged"
    assert len(detail["actions"]) == 1
    assert len(detail["escalations"]) == 1

    metrics = svc.get_metrics(org)
    assert metrics.total_alerts_generated >= 4
    assert metrics.notifications_delivered >= 5
    assert metrics.grouped_alerts_count == 1
    assert metrics.maintenance_suppressed_count == 1
    assert metrics.failure_rate_percent == 0.0


def test_webhook_ssrf_and_unauthorized_api_checks() -> None:
    for blocked in (
        "http://hooks.slack.com/services/T/B/X",
        "https://127.0.0.1/hook",
        "https://169.254.169.254/latest/meta-data",
        "https://user:pass@hooks.example.org/hook",
    ):
        try:
            validate_webhook_url(blocked, provider="webhook", allow_http=False, allow_custom_hosts=False)
            raise AssertionError(f"Expected SSRF rejection for {blocked}")
        except ValueError:
            pass

    client = TestClient(app)
    assert client.get("/api/v1/alerts/channels").status_code == 400
    assert client.get("/api/v1/alerts/rules").status_code == 400
    assert client.get("/api/v1/alerts/events").status_code == 400
    assert client.get("/api/v1/alerts/preferences").status_code == 400
    assert client.get("/api/v1/alerts/webhooks/spec").status_code == 200
