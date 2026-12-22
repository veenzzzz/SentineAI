"""Configurable alert rules, deduplication/grouping cooldown, and maintenance window services (Phase 3)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from alerting.models import (
    MaintenanceWindowCreateRequest,
    MaintenanceWindowRecord,
    NotificationRuleCreateRequest,
    NotificationRuleRecord,
    NotificationRuleUpdateRequest,
    ThresholdOperator,
)


def evaluate_threshold(operator: ThresholdOperator, actual: float, threshold: float) -> bool:
    if operator == ThresholdOperator.GT:
        return actual > threshold
    if operator == ThresholdOperator.GTE:
        return actual >= threshold
    if operator == ThresholdOperator.LT:
        return actual < threshold
    if operator == ThresholdOperator.LTE:
        return actual <= threshold
    if operator == ThresholdOperator.EQ:
        return actual == threshold
    return False


class NotificationRuleService:
    """Tenant-isolated CRUD and real-metric evaluation for configurable alert rules (no hardcoded thresholds)."""

    def __init__(self) -> None:
        self._rules: dict[str, NotificationRuleRecord] = {}

    def create_rule(
        self,
        organization_id: str,
        payload: NotificationRuleCreateRequest,
    ) -> NotificationRuleRecord:
        now = datetime.now(tz=UTC)
        rule = NotificationRuleRecord(
            rule_id=f"rul_{uuid.uuid4().hex[:12]}",
            organization_id=organization_id,
            app_id=payload.app_id,
            name=payload.name.strip(),
            description=payload.description.strip(),
            environment=payload.environment.strip() if payload.environment else None,
            service_name=payload.service_name.strip() if payload.service_name else None,
            severity=payload.severity,
            metric_type=payload.metric_type.strip(),
            threshold_operator=payload.threshold_operator,
            threshold_value=float(payload.threshold_value),
            evaluation_window_seconds=payload.evaluation_window_seconds,
            channel_ids=list(dict.fromkeys(payload.channel_ids)),
            notification_frequency_seconds=payload.notification_frequency_seconds,
            cooldown_seconds=payload.cooldown_seconds,
            enabled=payload.enabled,
            created_at=now,
            updated_at=now,
        )
        self._rules[rule.rule_id] = rule
        return rule

    def list_rules(
        self,
        organization_id: str,
        app_id: str | None = None,
        enabled_only: bool = False,
    ) -> list[NotificationRuleRecord]:
        items = [r for r in self._rules.values() if r.organization_id == organization_id]
        if app_id:
            items = [r for r in items if r.app_id is None or r.app_id == app_id]
        if enabled_only:
            items = [r for r in items if r.enabled]
        return sorted(items, key=lambda r: r.created_at, reverse=True)

    def get_rule(self, rule_id: str, organization_id: str) -> NotificationRuleRecord | None:
        rec = self._rules.get(rule_id)
        if not rec or rec.organization_id != organization_id:
            return None
        return rec

    def update_rule(
        self,
        rule_id: str,
        organization_id: str,
        payload: NotificationRuleUpdateRequest,
    ) -> NotificationRuleRecord | None:
        existing = self.get_rule(rule_id, organization_id)
        if not existing:
            return None
        updates: dict[str, Any] = {"updated_at": datetime.now(tz=UTC)}
        for field in (
            "name",
            "description",
            "environment",
            "service_name",
            "severity",
            "metric_type",
            "threshold_operator",
            "threshold_value",
            "evaluation_window_seconds",
            "notification_frequency_seconds",
            "cooldown_seconds",
            "enabled",
        ):
            val = getattr(payload, field)
            if val is not None:
                updates[field] = val.strip() if isinstance(val, str) else val
        if payload.channel_ids is not None:
            updates["channel_ids"] = list(dict.fromkeys(payload.channel_ids))
        updated = existing.model_copy(update=updates)
        self._rules[rule_id] = updated
        return updated

    def delete_rule(self, rule_id: str, organization_id: str) -> bool:
        existing = self.get_rule(rule_id, organization_id)
        if not existing:
            return False
        del self._rules[rule_id]
        return True

    def count_active(self, organization_id: str) -> int:
        return sum(1 for r in self._rules.values() if r.organization_id == organization_id and r.enabled)

    def match_rules(
        self,
        organization_id: str,
        *,
        app_id: str | None = None,
        environment: str | None = None,
        service_name: str | None = None,
        metrics: dict[str, float],
    ) -> list[tuple[NotificationRuleRecord, float]]:
        matched: list[tuple[NotificationRuleRecord, float]] = []
        for rule in self.list_rules(organization_id, app_id=app_id, enabled_only=True):
            if rule.environment and environment and rule.environment.lower() != environment.lower():
                continue
            if rule.environment and not environment:
                continue
            if rule.service_name and service_name and rule.service_name.lower() != service_name.lower():
                continue
            if rule.service_name and not service_name:
                continue
            if rule.metric_type not in metrics:
                continue
            actual = float(metrics[rule.metric_type])
            if evaluate_threshold(rule.threshold_operator, actual, rule.threshold_value):
                matched.append((rule, actual))
        return matched


class MaintenanceWindowService:
    """Scheduled maintenance window suppression with automatic restoration after ends_at."""

    def __init__(self) -> None:
        self._windows: dict[str, MaintenanceWindowRecord] = {}

    @staticmethod
    def _ensure_utc(dt: datetime) -> datetime:
        if dt.tzinfo is None:
            return dt.replace(tzinfo=UTC)
        return dt.astimezone(UTC)

    def create_window(
        self,
        organization_id: str,
        payload: MaintenanceWindowCreateRequest,
    ) -> MaintenanceWindowRecord:
        starts_at = self._ensure_utc(payload.starts_at)
        ends_at = self._ensure_utc(payload.ends_at)
        if ends_at <= starts_at:
            raise ValueError("Maintenance window ends_at must be after starts_at.")
        win = MaintenanceWindowRecord(
            window_id=f"mnt_{uuid.uuid4().hex[:12]}",
            organization_id=organization_id,
            app_id=payload.app_id,
            service_name=payload.service_name.strip() if payload.service_name else None,
            environment=payload.environment.strip() if payload.environment else None,
            reason=payload.reason.strip(),
            starts_at=starts_at,
            ends_at=ends_at,
            created_by=payload.created_by.strip() or "workspace",
            created_at=datetime.now(tz=UTC),
        )
        self._windows[win.window_id] = win
        return win

    def list_windows(
        self,
        organization_id: str,
        app_id: str | None = None,
        active_only: bool = False,
        now: datetime | None = None,
    ) -> list[MaintenanceWindowRecord]:
        ts = self._ensure_utc(now or datetime.now(tz=UTC))
        items = [w for w in self._windows.values() if w.organization_id == organization_id]
        if app_id:
            items = [w for w in items if w.app_id is None or w.app_id == app_id]
        if active_only:
            items = [w for w in items if w.starts_at <= ts < w.ends_at]
        return sorted(items, key=lambda w: w.starts_at, reverse=True)

    def delete_window(self, window_id: str, organization_id: str) -> bool:
        existing = self._windows.get(window_id)
        if not existing or existing.organization_id != organization_id:
            return False
        del self._windows[window_id]
        return True

    def count_active(self, organization_id: str, now: datetime | None = None) -> int:
        return len(self.list_windows(organization_id, active_only=True, now=now))

    def find_active_window(
        self,
        organization_id: str,
        *,
        app_id: str | None = None,
        environment: str | None = None,
        service_name: str | None = None,
        now: datetime | None = None,
    ) -> MaintenanceWindowRecord | None:
        ts = self._ensure_utc(now or datetime.now(tz=UTC))
        for win in self._windows.values():
            if win.organization_id != organization_id:
                continue
            if not (win.starts_at <= ts < win.ends_at):
                continue
            if win.app_id and win.app_id != app_id:
                continue
            if win.environment and (not environment or win.environment.lower() != environment.lower()):
                continue
            if win.service_name and (not service_name or win.service_name.lower() != service_name.lower()):
                continue
            return win
        return None


class AlertDeduplicationService:
    """Tracks recent alert group timestamps for cooldown-based grouping and suppression."""

    def __init__(self) -> None:
        self._last_sent_by_group: dict[str, datetime] = {}

    @staticmethod
    def build_group_key(
        organization_id: str,
        app_id: str | None,
        service_name: str | None,
        event_type: str,
    ) -> str:
        return f"{organization_id}:{app_id or 'global'}:{service_name or 'all'}:{event_type}"

    def is_in_cooldown(self, group_key: str, cooldown_seconds: int, now: datetime | None = None) -> bool:
        if cooldown_seconds <= 0:
            return False
        last = self._last_sent_by_group.get(group_key)
        if last is None:
            return False
        current = now or datetime.now(tz=UTC)
        return (current - last).total_seconds() < cooldown_seconds

    def mark_sent(self, group_key: str, now: datetime | None = None) -> None:
        self._last_sent_by_group[group_key] = now or datetime.now(tz=UTC)
