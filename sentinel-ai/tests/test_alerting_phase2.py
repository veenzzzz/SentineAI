"""Phase 2 tests: Slack, Microsoft Teams, and Generic Webhooks with SSRF & HMAC protection."""

from __future__ import annotations

import time

import pytest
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
from alerting.providers import (
    SlackProvider,
    TeamsProvider,
    WebhookProvider,
    sign_webhook_payload,
    validate_webhook_url,
    verify_webhook_signature,
)
from alerting.service import NotificationService
from backend.main import app


@pytest.mark.parametrize(
    "bad_url,provider",
    [
        ("http://hooks.slack.com/services/T0/B0/abc", "slack"),
        ("https://localhost/webhook", "webhook"),
        ("https://127.0.0.1/hook", "webhook"),
        ("https://169.254.169.254/latest/meta-data/", "webhook"),
        ("https://10.0.0.5/internal", "webhook"),
        ("https://192.168.1.10/internal", "webhook"),
        ("https://[::1]/hook", "webhook"),
        ("https://user:pass@example.com/hook", "webhook"),
        ("https://metadata.google.internal/computeMetadata/v1/", "webhook"),
        ("https://evil.example.com/services/T0/B0/abc", "slack"),
        ("https://evil.example.com/teams/hook", "teams"),
    ],
)
def test_ssrf_validation_blocks_unsafe_and_unauthorized_urls(bad_url: str, provider: str) -> None:
    with pytest.raises(ValueError):
        validate_webhook_url(bad_url, provider=provider, allow_http=False, allow_custom_hosts=False)


def test_slack_block_kit_and_secret_masking() -> None:
    slack = SlackProvider(allow_live_webhooks=False)
    svc = NotificationService(providers={ChannelType.SLACK: slack})
    org_id = "org_p2_slack"
    slack_url = "https://hooks.slack.com/services/T123/B456/SECRETTOKEN999"

    ch = svc.create_channel(
        org_id,
        NotificationChannelCreateRequest(
            name="On-call Slack",
            channel_type=ChannelType.SLACK,
            config={"webhook_url": slack_url},
        ),
    )
    assert ch.has_secret is True
    assert "SECRETTOKEN999" not in str(ch.model_dump())
    assert ch.config["endpoint_host"] == "hooks.slack.com"

    ev, delivs, _ = svc.dispatch_event(
        org_id,
        NotificationDispatchRequest(
            incident_id="inc_slack_1",
            event_type=AlertEventType.CRITICAL_ANOMALY,
            severity=AlertSeverity.CRITICAL,
            service_name="checkout",
            title="Checkout outage",
            description="Error rate hit 45%.",
            investigation_url="https://sentinel.example.com/incidents/inc_slack_1",
        ),
    )
    assert ev.status.value == "delivered"
    assert len(delivs) == 1
    assert len(slack.captured_messages) == 1
    blocks = slack.captured_messages[0]["payload"]["blocks"]
    assert any(b["type"] == "header" for b in blocks)
    assert any(b["type"] == "actions" for b in blocks)


def test_teams_adaptive_card_format_and_masking() -> None:
    teams = TeamsProvider(allow_live_webhooks=False)
    svc = NotificationService(providers={ChannelType.TEAMS: teams})
    org_id = "org_p2_teams"
    teams_url = "https://contoso.webhook.office.com/webhookb2/SECRET_TEAMS_TOKEN"

    ch = svc.create_channel(
        org_id,
        NotificationChannelCreateRequest(
            name="SRE Teams",
            channel_type=ChannelType.TEAMS,
            secret=teams_url,
        ),
    )
    assert ch.has_secret is True
    assert "SECRET_TEAMS_TOKEN" not in str(ch.model_dump())

    svc.dispatch_event(
        org_id,
        NotificationDispatchRequest(
            incident_id="inc_teams_1",
            severity=AlertSeverity.HIGH,
            service_name="billing",
            title="Latency spike",
            description="p95 latency rose above 1800ms.",
            investigation_url="https://sentinel.example.com/incidents/inc_teams_1",
        ),
    )
    assert len(teams.captured_messages) == 1
    payload = teams.captured_messages[0]["payload"]
    assert payload["type"] == "message"
    card = payload["attachments"][0]["content"]
    assert card["type"] == "AdaptiveCard"
    assert card["version"] == "1.4"
    assert "@type" not in payload  # Modern Workflows format, not deprecated MessageCard


def test_webhook_hmac_signature_verification_and_tamper_rejection() -> None:
    secret = "whsec_test_hmac_key_123"
    body = b'{"event_type":"critical_anomaly","incident_id":"inc_1"}'
    ts = int(time.time())
    sig = sign_webhook_payload(secret, ts, body)
    assert sig.startswith(f"t={ts},v1=")
    assert verify_webhook_signature(secret, body, sig, max_age_seconds=300, now_ts=ts + 10) is True
    # Tampered body fails
    assert verify_webhook_signature(secret, body + b" ", sig, max_age_seconds=300, now_ts=ts + 10) is False
    # Wrong secret fails
    assert verify_webhook_signature("wrong-secret", body, sig, max_age_seconds=300, now_ts=ts + 10) is False
    # Expired timestamp fails replay protection
    assert verify_webhook_signature(secret, body, sig, max_age_seconds=60, now_ts=ts + 600) is False


def test_webhook_event_filtering_and_signed_delivery() -> None:
    webhook = WebhookProvider(allow_live_webhooks=False)
    svc = NotificationService(providers={ChannelType.WEBHOOK: webhook})
    org_id = "org_p2_webhook"

    ch = svc.create_channel(
        org_id,
        NotificationChannelCreateRequest(
            name="Pager Bridge",
            channel_type=ChannelType.WEBHOOK,
            config={
                "endpoint_url": "https://alerts.example-customer.com/hooks/sentinel",
                "event_types": ["critical_anomaly", "incident_escalated"],
                "timeout_seconds": 8,
            },
            secret="whsec_customer_secret_abc",
        ),
    )
    assert ch.config["endpoint_host"] == "alerts.example-customer.com"
    assert ch.config["signing_enabled"] is True
    assert "whsec_customer_secret_abc" not in str(ch.model_dump())
    assert "endpoint_url" not in ch.config

    # Unsubscribed event type is skipped cleanly without recording a delivery failure
    _ev_skip, delivs_skip, _ = svc.dispatch_event(
        org_id,
        NotificationDispatchRequest(
            incident_id="inc_wh_skip",
            event_type=AlertEventType.INCIDENT_ACKNOWLEDGED,
            severity=AlertSeverity.INFO,
            title="Acknowledged",
            description="Operator acknowledged alert.",
        ),
    )
    assert delivs_skip == []
    assert len(webhook.captured_messages) == 0

    # Subscribed event delivers with valid HMAC signature header
    _ev_ok, delivs_ok, _ = svc.dispatch_event(
        org_id,
        NotificationDispatchRequest(
            incident_id="inc_wh_ok",
            event_type=AlertEventType.CRITICAL_ANOMALY,
            severity=AlertSeverity.CRITICAL,
            title="DB Pool Exhausted",
            description="Active connections hit 100%.",
        ),
    )
    assert len(delivs_ok) == 1
    assert delivs_ok[0].status == DeliveryStatus.DELIVERED
    captured = webhook.captured_messages[0]
    assert verify_webhook_signature(
        "whsec_customer_secret_abc",
        captured["raw_body"],
        captured["headers"]["X-Sentinel-Signature"],
    )


def test_api_rejects_ssrf_url_and_exposes_webhook_spec() -> None:
    client = TestClient(app)
    org_headers = {"X-Organization-ID": "org_p2_api"}

    bad = client.post(
        "/api/v1/alerts/channels",
        headers=org_headers,
        json={
            "name": "Bad Metadata Webhook",
            "channel_type": "webhook",
            "config": {"endpoint_url": "https://169.254.169.254/latest/meta-data/"},
        },
    )
    assert bad.status_code == 422

    spec = client.get("/api/v1/alerts/webhooks/spec")
    assert spec.status_code == 200
    assert spec.json()["signature_header"] == "X-Sentinel-Signature"
    assert "Adaptive Card v1.4" in spec.json()["teams_format"]


def test_multi_channel_dispatch_and_cross_tenant_isolation() -> None:
    client = TestClient(app)
    org_a = {"X-Organization-ID": "org_p2_multi_a"}
    org_b = {"X-Organization-ID": "org_p2_multi_b"}

    c_email = client.post(
        "/api/v1/alerts/channels",
        headers=org_a,
        json={"name": "Email A", "channel_type": "email", "config": {"recipients": ["a@example.com"]}},
    )
    c_slack = client.post(
        "/api/v1/alerts/channels",
        headers=org_a,
        json={"name": "Slack A", "channel_type": "slack", "secret": "https://hooks.slack.com/services/T1/B1/TOK1"},
    )
    c_teams = client.post(
        "/api/v1/alerts/channels",
        headers=org_a,
        json={"name": "Teams A", "channel_type": "teams", "secret": "https://acme.logic.azure.com/workflows/TOK2"},
    )
    c_wh = client.post(
        "/api/v1/alerts/channels",
        headers=org_a,
        json={
            "name": "Webhook A",
            "channel_type": "webhook",
            "config": {"endpoint_url": "https://hooks.acme.example.com/ingest"},
            "secret": "whsec_multi_secret",
        },
    )
    for r in (c_email, c_slack, c_teams, c_wh):
        assert r.status_code == 201
    assert "TOK1" not in c_slack.text
    assert "TOK2" not in c_teams.text
    assert "whsec_multi_secret" not in c_wh.text

    # Cross-tenant delete rejected
    assert client.delete(f"/api/v1/alerts/channels/{c_slack.json()['channel_id']}", headers=org_b).status_code == 404

    dispatch = client.post(
        "/api/v1/alerts/dispatch",
        headers=org_a,
        json={
            "incident_id": "inc_multi_01",
            "event_type": "critical_anomaly",
            "severity": "critical",
            "title": "Service outage",
            "description": "All health probes failing.",
        },
    )
    assert dispatch.status_code == 202
    data = dispatch.json()
    assert len(data["deliveries"]) == 4
    assert {d["channel_type"] for d in data["deliveries"]} == {"email", "slack", "teams", "webhook"}
