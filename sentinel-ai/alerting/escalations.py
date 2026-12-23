"""Escalation policies, alert acknowledgement/assignment/comment workflow, and preferences (Phase 4)."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

from alerting.models import (
    AlertAcknowledgementRecord,
    AlertActionRequest,
    AlertWorkflowStatus,
    EscalationHistoryRecord,
    EscalationPolicyCreateRequest,
    EscalationPolicyRecord,
    EscalationPolicyUpdateRequest,
    EscalationStepInput,
    EscalationStepRecord,
    NotificationEventRecord,
    NotificationEventStatus,
    NotificationPreferencesRecord,
    NotificationPreferencesUpdateRequest,
)
from alerting.providers import validate_email_recipients

SEVERITY_RANK: dict[str, int] = {
    "info": 1,
    "warning": 2,
    "high": 3,
    "critical": 4,
}


def _normalize_steps(steps: list[EscalationStepInput]) -> list[EscalationStepRecord]:
    if not steps:
        raise ValueError("Escalation policy must contain at least one step.")
    seen_orders: set[int] = set()
    normalized: list[EscalationStepRecord] = []
    for step in sorted(steps, key=lambda s: s.step_order):
        if step.step_order in seen_orders:
            raise ValueError(f"Duplicate escalation step_order: {step.step_order}.")
        seen_orders.add(step.step_order)
        normalized.append(
            EscalationStepRecord(
                step_id=f"stp_{uuid.uuid4().hex[:10]}",
                step_order=step.step_order,
                wait_minutes=step.wait_minutes,
                recipient_role=step.recipient_role.strip(),
                channel_ids=list(dict.fromkeys(step.channel_ids)),
            )
        )
    return normalized


class EscalationService:
    """Manages multi-level escalation policies, history, and alert acknowledgement/resolution workflows."""

    def __init__(self) -> None:
        self._policies: dict[str, EscalationPolicyRecord] = {}
        self._actions_by_event: dict[str, list[AlertAcknowledgementRecord]] = {}
        self._history: list[EscalationHistoryRecord] = []
        self._sent_keys: set[tuple[str, str, int]] = set()

    def create_policy(
        self,
        organization_id: str,
        payload: EscalationPolicyCreateRequest,
    ) -> EscalationPolicyRecord:
        steps = _normalize_steps(payload.steps)
        now = datetime.now(tz=UTC)
        policy = EscalationPolicyRecord(
            policy_id=f"esc_{uuid.uuid4().hex[:12]}",
            organization_id=organization_id,
            app_id=payload.app_id,
            name=payload.name.strip(),
            description=payload.description.strip(),
            min_severity=payload.min_severity,
            enabled=payload.enabled,
            steps=steps,
            created_at=now,
            updated_at=now,
        )
        self._policies[policy.policy_id] = policy
        return policy

    def list_policies(self, organization_id: str, app_id: str | None = None) -> list[EscalationPolicyRecord]:
        items = [p for p in self._policies.values() if p.organization_id == organization_id]
        if app_id:
            items = [p for p in items if p.app_id is None or p.app_id == app_id]
        return sorted(items, key=lambda p: p.created_at, reverse=True)

    def get_policy(self, policy_id: str, organization_id: str) -> EscalationPolicyRecord | None:
        rec = self._policies.get(policy_id)
        if not rec or rec.organization_id != organization_id:
            return None
        return rec

    def update_policy(
        self,
        policy_id: str,
        organization_id: str,
        payload: EscalationPolicyUpdateRequest,
    ) -> EscalationPolicyRecord | None:
        existing = self.get_policy(policy_id, organization_id)
        if not existing:
            return None
        updates: dict[str, Any] = {"updated_at": datetime.now(tz=UTC)}
        if payload.name is not None:
            updates["name"] = payload.name.strip()
        if payload.description is not None:
            updates["description"] = payload.description.strip()
        if payload.min_severity is not None:
            updates["min_severity"] = payload.min_severity
        if payload.enabled is not None:
            updates["enabled"] = payload.enabled
        if payload.steps is not None:
            updates["steps"] = _normalize_steps(payload.steps)
        updated = existing.model_copy(update=updates)
        self._policies[policy_id] = updated
        return updated

    def delete_policy(self, policy_id: str, organization_id: str) -> bool:
        existing = self.get_policy(policy_id, organization_id)
        if not existing:
            return False
        del self._policies[policy_id]
        return True

    def record_action(
        self,
        event: NotificationEventRecord,
        payload: AlertActionRequest,
    ) -> AlertAcknowledgementRecord:
        history = self._actions_by_event.setdefault(event.event_id, [])
        prev_status = history[0].status if history else AlertWorkflowStatus.OPEN
        prev_assignee = history[0].assigned_to if history else None
        prev_ack_at = next((a.acknowledged_at for a in history if a.acknowledged_at is not None), None)
        prev_res_at = next((a.resolved_at for a in history if a.resolved_at is not None), None)

        new_status = payload.status or prev_status
        new_assignee = payload.assigned_to.strip() if payload.assigned_to is not None else prev_assignee
        now = datetime.now(tz=UTC)
        ack_at = prev_ack_at
        res_at = prev_res_at

        if new_status in {AlertWorkflowStatus.ACKNOWLEDGED, AlertWorkflowStatus.INVESTIGATING} and ack_at is None:
            ack_at = now
        if new_status == AlertWorkflowStatus.RESOLVED:
            if ack_at is None:
                ack_at = now
            res_at = now

        rec = AlertAcknowledgementRecord(
            ack_id=f"ack_{uuid.uuid4().hex[:12]}",
            event_id=event.event_id,
            organization_id=event.organization_id,
            incident_id=event.incident_id,
            status=new_status,
            assigned_to=new_assignee or None,
            actor=payload.actor.strip() or "workspace",
            comment=payload.comment.strip(),
            acknowledged_at=ack_at,
            resolved_at=res_at,
            created_at=now,
        )
        history.insert(0, rec)
        return rec

    def list_actions(self, event_id: str, organization_id: str) -> list[AlertAcknowledgementRecord]:
        return [
            a for a in self._actions_by_event.get(event_id, [])
            if a.organization_id == organization_id
        ]

    def get_workflow_state(self, event_id: str, organization_id: str) -> dict[str, Any]:
        actions = self.list_actions(event_id, organization_id)
        if not actions:
            return {
                "workflow_status": AlertWorkflowStatus.OPEN.value,
                "assigned_to": None,
                "acknowledged_at": None,
                "resolved_at": None,
            }
        latest = actions[0]
        return {
            "workflow_status": latest.status.value,
            "assigned_to": latest.assigned_to,
            "acknowledged_at": latest.acknowledged_at.isoformat() if latest.acknowledged_at else None,
            "resolved_at": latest.resolved_at.isoformat() if latest.resolved_at else None,
        }

    def evaluate_escalations(
        self,
        organization_id: str,
        events: list[NotificationEventRecord],
        dispatch_escalation: Callable[[NotificationEventRecord, EscalationPolicyRecord, EscalationStepRecord], str | None],
        *,
        now: datetime | None = None,
    ) -> list[EscalationHistoryRecord]:
        ts = now or datetime.now(tz=UTC)
        if ts.tzinfo is None:
            ts = ts.replace(tzinfo=UTC)

        policies = [p for p in self.list_policies(organization_id) if p.enabled]
        if not policies:
            return []

        triggered: list[EscalationHistoryRecord] = []
        for ev in events:
            if ev.event_type.value in {"test_notification", "incident_escalated", "incident_acknowledged", "incident_resolved"}:
                continue
            if ev.status in {NotificationEventStatus.SUPPRESSED, NotificationEventStatus.GROUPED}:
                continue
            wf = self.get_workflow_state(ev.event_id, organization_id)
            if wf["workflow_status"] in {
                AlertWorkflowStatus.ACKNOWLEDGED.value,
                AlertWorkflowStatus.INVESTIGATING.value,
                AlertWorkflowStatus.RESOLVED.value,
            }:
                continue

            detected = ev.detected_at if ev.detected_at.tzinfo else ev.detected_at.replace(tzinfo=UTC)
            elapsed_minutes = (ts - detected).total_seconds() / 60.0
            ev_rank = SEVERITY_RANK.get(ev.severity.value, 0)

            for policy in policies:
                if policy.app_id and policy.app_id != ev.app_id:
                    continue
                if ev_rank < SEVERITY_RANK.get(policy.min_severity.value, 99):
                    continue
                for step in policy.steps:
                    key = (policy.policy_id, ev.event_id, step.step_order)
                    if key in self._sent_keys:
                        continue
                    if elapsed_minutes < step.wait_minutes:
                        continue
                    self._sent_keys.add(key)
                    delivery_event_id = dispatch_escalation(ev, policy, step)
                    hist = EscalationHistoryRecord(
                        escalation_id=f"ehs_{uuid.uuid4().hex[:12]}",
                        policy_id=policy.policy_id,
                        event_id=ev.event_id,
                        organization_id=organization_id,
                        incident_id=ev.incident_id,
                        step_order=step.step_order,
                        recipient_role=step.recipient_role,
                        channel_ids=list(step.channel_ids),
                        delivery_event_id=delivery_event_id,
                        triggered_at=ts,
                    )
                    self._history.insert(0, hist)
                    triggered.append(hist)
        return triggered

    def list_history(
        self,
        organization_id: str,
        event_id: str | None = None,
    ) -> list[EscalationHistoryRecord]:
        return [
            h for h in self._history
            if h.organization_id == organization_id and (event_id is None or h.event_id == event_id)
        ]


class PreferencesService:
    """Tenant-isolated notification preferences (severity routing, digest flag, default email recipients)."""

    def __init__(self) -> None:
        self._prefs: dict[tuple[str, str | None], NotificationPreferencesRecord] = {}

    def get(self, organization_id: str, app_id: str | None = None) -> NotificationPreferencesRecord:
        key = (organization_id, app_id)
        if key not in self._prefs:
            self._prefs[key] = NotificationPreferencesRecord(
                preference_id=f"prf_{uuid.uuid4().hex[:10]}",
                organization_id=organization_id,
                app_id=app_id,
            )
        return self._prefs[key]

    def update(
        self,
        organization_id: str,
        payload: NotificationPreferencesUpdateRequest,
    ) -> NotificationPreferencesRecord:
        existing = self.get(organization_id, app_id=payload.app_id)
        updates: dict[str, Any] = {"updated_at": datetime.now(tz=UTC)}
        if payload.digest_enabled is not None:
            updates["digest_enabled"] = payload.digest_enabled
        if payload.severity_routing is not None:
            updates["severity_routing"] = {
                str(k).lower(): list(dict.fromkeys(v))
                for k, v in payload.severity_routing.items()
                if str(k).lower() in SEVERITY_RANK
            }
        if payload.default_email_recipients is not None:
            updates["default_email_recipients"] = (
                validate_email_recipients(payload.default_email_recipients)
                if payload.default_email_recipients
                else []
            )
        updated = existing.model_copy(update=updates)
        self._prefs[(organization_id, payload.app_id)] = updated
        return updated
