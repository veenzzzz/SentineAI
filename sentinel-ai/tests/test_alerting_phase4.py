"""Phase 4 tests: Escalation policies, acknowledgement/resolution workflows, and preferences."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from alerting.models import (
    AlertActionRequest,
    AlertSeverity,
    AlertWorkflowStatus,
    ChannelType,
    EscalationPolicyCreateRequest,
    EscalationStepInput,
    NotificationChannelCreateRequest,
    NotificationDispatchRequest,
    NotificationPreferencesUpdateRequest,
)
from alerting.service import NotificationService
from backend.main import app


def test_escalation_policy_rejects_duplicate_step_orders() -> None:
    client = TestClient(app)
    resp = client.post(
        "/api/v1/alerts/escalations/policies",
        headers={"X-Organization-ID": "org_p4_dupstep"},
        json={
            "name": "Broken Policy",
            "min_severity": "high",
            "steps": [
                {"step_order": 1, "wait_minutes": 0, "recipient_role": "Owner"},
                {"step_order": 1, "wait_minutes": 15, "recipient_role": "Lead"},
            ],
        },
    )
    assert resp.status_code == 422


def test_multilevel_escalation_triggers_without_duplicates() -> None:
    svc = NotificationService()
    org_id = "org_p4_levels"
    ch = svc.create_channel(
        org_id,
        NotificationChannelCreateRequest(
            name="Oncall Email",
            channel_type=ChannelType.EMAIL,
            config={"recipients": ["oncall@example.com"]},
        ),
    )
    svc.escalations.create_policy(
        org_id,
        EscalationPolicyCreateRequest(
            name="Critical Ladder",
            min_severity=AlertSeverity.HIGH,
            steps=[
                EscalationStepInput(step_order=1, wait_minutes=0, recipient_role="App Owner", channel_ids=[ch.channel_id]),
                EscalationStepInput(step_order=2, wait_minutes=15, recipient_role="Tech Team", channel_ids=[ch.channel_id]),
                EscalationStepInput(step_order=3, wait_minutes=30, recipient_role="Administrator", channel_ids=[ch.channel_id]),
            ],
        ),
    )
    ev, _delivs, _ = svc.dispatch_event(
        org_id,
        NotificationDispatchRequest(
            incident_id="inc_esc_1",
            severity=AlertSeverity.CRITICAL,
            title="Production outage",
            description="Primary API returning 503.",
        ),
    )

    t0 = ev.detected_at
    # At +0 min: only level 1 fires
    r1 = svc.run_escalation_tick(org_id, now=t0 + timedelta(minutes=1))
    assert [h["step_order"] for h in r1] == [1]

    # Re-running at +5 min: zero duplicate escalations
    assert svc.run_escalation_tick(org_id, now=t0 + timedelta(minutes=5)) == []

    # At +20 min: only level 2 fires
    r2 = svc.run_escalation_tick(org_id, now=t0 + timedelta(minutes=20))
    assert [h["step_order"] for h in r2] == [2]

    # At +35 min: level 3 fires
    r3 = svc.run_escalation_tick(org_id, now=t0 + timedelta(minutes=35))
    assert [h["step_order"] for h in r3] == [3]


def test_acknowledgement_stops_further_escalation() -> None:
    svc = NotificationService()
    org_id = "org_p4_ackstop"
    svc.create_channel(
        org_id,
        NotificationChannelCreateRequest(
            name="Ops Email",
            channel_type=ChannelType.EMAIL,
            config={"recipients": ["ops@example.com"]},
        ),
    )
    svc.escalations.create_policy(
        org_id,
        EscalationPolicyCreateRequest(
            name="Two-Step Ladder",
            min_severity=AlertSeverity.WARNING,
            steps=[
                EscalationStepInput(step_order=1, wait_minutes=0, recipient_role="Owner"),
                EscalationStepInput(step_order=2, wait_minutes=10, recipient_role="Admin"),
            ],
        ),
    )
    ev, _, _ = svc.dispatch_event(
        org_id,
        NotificationDispatchRequest(
            incident_id="inc_ack_1",
            severity=AlertSeverity.CRITICAL,
            title="DB CPU spike",
            description="CPU at 98%",
        ),
    )
    assert len(svc.run_escalation_tick(org_id, now=ev.detected_at + timedelta(minutes=1))) == 1

    ack = svc.escalations.record_action(
        ev,
        AlertActionRequest(
            status=AlertWorkflowStatus.ACKNOWLEDGED,
            assigned_to="alex@example.com",
            actor="alex@example.com",
            comment="Investigating pool saturation",
        ),
    )
    assert ack.acknowledged_at is not None
    # Even 2 hours later, Level 2 must NOT fire once acknowledged
    assert svc.run_escalation_tick(org_id, now=ev.detected_at + timedelta(hours=2)) == []


def test_severity_gate_skips_low_severity_events() -> None:
    svc = NotificationService()
    org_id = "org_p4_sev"
    svc.escalations.create_policy(
        org_id,
        EscalationPolicyCreateRequest(
            name="Critical Only",
            min_severity=AlertSeverity.CRITICAL,
            steps=[EscalationStepInput(step_order=1, wait_minutes=0, recipient_role="VP Eng")],
        ),
    )
    ev, _, _ = svc.dispatch_event(
        org_id,
        NotificationDispatchRequest(
            incident_id="inc_info_1",
            severity=AlertSeverity.INFO,
            title="Deployment completed",
            description="Rollout finished cleanly.",
        ),
    )
    assert svc.run_escalation_tick(org_id, now=ev.detected_at + timedelta(hours=1)) == []


def test_assignment_comments_and_resolution_audit_trail() -> None:
    svc = NotificationService()
    org_id = "org_p4_workflow"
    ev, _, _ = svc.dispatch_event(
        org_id,
        NotificationDispatchRequest(
            incident_id="inc_wf_1",
            severity=AlertSeverity.HIGH,
            title="Memory leak warning",
            description="Heap usage rising steadily.",
        ),
    )
    svc.escalations.record_action(
        ev,
        AlertActionRequest(status=AlertWorkflowStatus.INVESTIGATING, assigned_to="priya", actor="priya", comment="Checking heap dump"),
    )
    svc.escalations.record_action(
        ev,
        AlertActionRequest(status=AlertWorkflowStatus.RESOLVED, actor="priya", comment="Rolled back offending release"),
    )
    detail = svc.get_event_detail(ev.event_id, org_id)
    assert detail is not None
    assert detail["workflow_status"] == "resolved"
    assert detail["assigned_to"] == "priya"
    assert detail["acknowledged_at"] is not None
    assert detail["resolved_at"] is not None
    assert len(detail["actions"]) == 2


def test_preferences_validation_and_persistence() -> None:
    svc = NotificationService()
    org_id = "org_p4_prefs"
    updated = svc.preferences.update(
        org_id,
        NotificationPreferencesUpdateRequest(
            digest_enabled=True,
            default_email_recipients=["sre-team@example.com"],
            severity_routing={"critical": ["chn_1", "chn_2"], "ignored": ["bad"]},
        ),
    )
    assert updated.digest_enabled is True
    assert updated.default_email_recipients == ["sre-team@example.com"]
    assert "ignored" not in updated.severity_routing
    assert "critical" in updated.severity_routing


def test_phase4_api_routes_and_cross_tenant_isolation() -> None:
    client = TestClient(app)
    org_a = {"X-Organization-ID": "org_p4_api_a"}
    org_b = {"X-Organization-ID": "org_p4_api_b"}

    pol = client.post(
        "/api/v1/alerts/escalations/policies",
        headers=org_a,
        json={
            "name": "API Escalation",
            "min_severity": "high",
            "steps": [{"step_order": 1, "wait_minutes": 0, "recipient_role": "Owner"}],
        },
    )
    assert pol.status_code == 201
    pol_id = pol.json()["policy_id"]
    assert client.patch(f"/api/v1/alerts/escalations/policies/{pol_id}", headers=org_b, json={"enabled": False}).status_code == 404
    assert client.delete(f"/api/v1/alerts/escalations/policies/{pol_id}", headers=org_b).status_code == 404

    disp = client.post(
        "/api/v1/alerts/dispatch",
        headers=org_a,
        json={"incident_id": "inc_p4_api", "severity": "critical", "title": "API Down", "description": "502 errors"},
    )
    ev_id = disp.json()["event"]["event_id"]
    assert client.post(f"/api/v1/alerts/events/{ev_id}/actions", headers=org_b, json={"status": "acknowledged"}).status_code == 404
    assert client.get(f"/api/v1/alerts/events/{ev_id}/actions", headers=org_b).status_code == 404

    bad_pref = client.put(
        "/api/v1/alerts/preferences",
        headers=org_a,
        json={"default_email_recipients": ["not-an-email"]},
    )
    assert bad_pref.status_code == 422

    assert client.delete(f"/api/v1/alerts/escalations/policies/{pol_id}", headers=org_a).status_code == 204
