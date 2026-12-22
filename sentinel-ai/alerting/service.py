"""Core NotificationService, NotificationDeliveryTracker, and Postgres adapter (Phase 1).

Features implemented in Phase 1:
- Tenant-isolated notification channel management with write-only secret handling.
- Idempotent event creation (prevents duplicate deliveries for the same idempotency_key).
- Non-blocking outbox delivery tracking with exponential backoff retry metadata.
- Real metrics computed strictly from recorded events and delivery attempts.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from alerting.models import (
    AlertEventType,
    AlertSeverity,
    ChannelType,
    DeliveryStatus,
    NotificationChannelCreateRequest,
    NotificationChannelRecord,
    NotificationChannelUpdateRequest,
    NotificationDeliveryRecord,
    NotificationDispatchRequest,
    NotificationEventRecord,
    NotificationEventStatus,
    NotificationMetricsSummary,
    RuleEvaluationRequest,
)
from alerting.providers import (
    EmailProvider,
    NotificationProvider,
    SlackProvider,
    TeamsProvider,
    WebhookProvider,
    validate_email_recipients,
    validate_webhook_url,
)
from alerting.rules import (
    AlertDeduplicationService,
    MaintenanceWindowService,
    NotificationRuleService,
)
from alerting.escalations import EscalationService, PreferencesService

MIGRATION_005_PATH = Path(__file__).parent / "migrations" / "005_alerting_schema.sql"


_EPHEMERAL_SECRET_KEY = secrets.token_bytes(32)


def _derive_secret_keys() -> tuple[bytes, bytes]:
    env_key = os.getenv("ALERT_SECRET_KEY", "").strip()
    master = env_key.encode("utf-8") if env_key else _EPHEMERAL_SECRET_KEY
    enc_key = hashlib.sha256(b"enc:" + master).digest()
    mac_key = hashlib.sha256(b"mac:" + master).digest()
    return enc_key, mac_key


def _protect_secret(secret: str) -> str:
    """Wrap write-only channel secrets with nonce-based Encrypt-then-MAC (never exposed via API)."""
    enc_key, mac_key = _derive_secret_keys()
    nonce = secrets.token_bytes(16)
    raw = secret.encode("utf-8")
    keystream = bytearray()
    counter = 0
    while len(keystream) < len(raw):
        keystream.extend(hashlib.sha256(enc_key + nonce + counter.to_bytes(4, "big")).digest())
        counter += 1
    ct = bytes(b ^ keystream[i] for i, b in enumerate(raw))
    mac_hex = hmac.new(mac_key, nonce + ct, hashlib.sha256).hexdigest()
    return f"enc_v2:{base64.b64encode(nonce).decode('ascii')}:{base64.b64encode(ct).decode('ascii')}:{mac_hex}"


def _unprotect_secret(stored: str | None) -> str | None:
    if not stored or not stored.startswith("enc_v2:"):
        return None
    parts = stored.split(":")
    if len(parts) != 4:
        return None
    try:
        nonce = base64.b64decode(parts[1].encode("ascii"))
        ct = base64.b64decode(parts[2].encode("ascii"))
        provided_mac = parts[3]
    except Exception:
        return None
    enc_key, mac_key = _derive_secret_keys()
    expected_mac = hmac.new(mac_key, nonce + ct, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected_mac, provided_mac):
        return None
    keystream = bytearray()
    counter = 0
    while len(keystream) < len(ct):
        keystream.extend(hashlib.sha256(enc_key + nonce + counter.to_bytes(4, "big")).digest())
        counter += 1
    return bytes(b ^ keystream[i] for i, b in enumerate(ct)).decode("utf-8")


class NotificationDeliveryTracker:
    """Records every delivery attempt, latency, failure reason, and retry schedule."""

    def __init__(self) -> None:
        self._deliveries: dict[str, NotificationDeliveryRecord] = {}

    def record(self, delivery: NotificationDeliveryRecord) -> None:
        self._deliveries[delivery.delivery_id] = delivery

    def list_for_event(self, event_id: str, organization_id: str) -> list[NotificationDeliveryRecord]:
        items = [
            d for d in self._deliveries.values()
            if d.event_id == event_id and d.organization_id == organization_id
        ]
        return sorted(items, key=lambda d: d.created_at, reverse=True)

    def list_for_org(self, organization_id: str) -> list[NotificationDeliveryRecord]:
        return [d for d in self._deliveries.values() if d.organization_id == organization_id]

    def purge_for_org(self, organization_id: str) -> None:
        for did in [k for k, v in self._deliveries.items() if v.organization_id == organization_id]:
            del self._deliveries[did]


class NotificationService:
    """Event-driven multi-tenant notification service (Phase 1: channels, events, email delivery)."""

    def __init__(
        self,
        email_provider: NotificationProvider | None = None,
        providers: dict[ChannelType, NotificationProvider] | None = None,
    ) -> None:
        self._channels: dict[str, NotificationChannelRecord] = {}
        self._secrets: dict[str, str] = {}
        self._events: dict[str, NotificationEventRecord] = {}
        self._idempotency_index: dict[str, str] = {}
        self._duplicate_suppressed_by_org: dict[str, int] = {}
        self.tracker = NotificationDeliveryTracker()
        self.rules = NotificationRuleService()
        self.maintenance = MaintenanceWindowService()
        self.dedup = AlertDeduplicationService()
        self.escalations = EscalationService()
        self.preferences = PreferencesService()
        self.providers: dict[ChannelType, NotificationProvider] = {
            ChannelType.EMAIL: email_provider or EmailProvider(),
            ChannelType.SLACK: SlackProvider(),
            ChannelType.TEAMS: TeamsProvider(),
            ChannelType.WEBHOOK: WebhookProvider(),
        }
        if providers:
            self.providers.update(providers)

    @staticmethod
    def _sanitize_channel_inputs(
        channel_type: ChannelType,
        raw_config: dict[str, Any],
        raw_secret: str | None,
        existing_secret: str | None = None,
    ) -> tuple[dict[str, Any], str | None]:
        """Validate channel config/URLs and strip all sensitive credentials from public config."""
        cfg = dict(raw_config)
        secret_to_store: str | None = raw_secret.strip() if raw_secret and raw_secret.strip() else None

        if channel_type == ChannelType.EMAIL:
            if "recipients" in cfg:
                cfg["recipients"] = validate_email_recipients(list(cfg.get("recipients", [])))
            cfg.pop("smtp_password", None)
            cfg.pop("password", None)
            return cfg, secret_to_store

        if channel_type in {ChannelType.SLACK, ChannelType.TEAMS}:
            url_candidate = str(
                secret_to_store
                or cfg.pop("webhook_url", "")
                or cfg.pop("webhookUrl", "")
                or cfg.pop("endpoint_url", "")
                or cfg.pop("endpointUrl", "")
                or ""
            ).strip()
            cfg.pop("webhook_url", None)
            cfg.pop("webhookUrl", None)
            cfg.pop("endpoint_url", None)
            cfg.pop("endpointUrl", None)
            if url_candidate:
                validated, host = validate_webhook_url(url_candidate, provider=channel_type.value)
                cfg["endpoint_host"] = host
                secret_to_store = validated
            elif existing_secret is None:
                raise ValueError(f"{channel_type.value.title()} webhook URL is required.")
            return cfg, secret_to_store

        # Generic webhook
        endpoint_candidate = str(
            cfg.pop("endpoint_url", "")
            or cfg.pop("endpointUrl", "")
            or cfg.pop("webhook_url", "")
            or cfg.pop("webhookUrl", "")
            or ""
        ).strip()
        signing_candidate = str(
            secret_to_store
            or cfg.pop("signing_secret", "")
            or cfg.pop("signingSecret", "")
            or ""
        ).strip()
        cfg.pop("signing_secret", None)
        cfg.pop("signingSecret", None)
        cfg.pop("endpoint_url", None)
        cfg.pop("endpointUrl", None)
        cfg.pop("webhook_url", None)
        cfg.pop("webhookUrl", None)

        if "timeout_seconds" in cfg:
            cfg["timeout_seconds"] = max(1, min(int(cfg["timeout_seconds"]), 30))
        if "event_types" in cfg:
            if not isinstance(cfg["event_types"], list):
                raise ValueError("event_types must be a list of alert event type strings.")
            valid_types = {e.value for e in AlertEventType}
            cleaned_types = [str(t).strip() for t in cfg["event_types"] if str(t).strip()]
            invalid = [t for t in cleaned_types if t not in valid_types]
            if invalid:
                raise ValueError(f"Unsupported webhook event types: {', '.join(invalid[:5])}.")
            cfg["event_types"] = cleaned_types

        prev_url = ""
        prev_signing = ""
        if existing_secret and existing_secret.startswith("{"):
            try:
                prev_obj = json.loads(existing_secret)
                prev_url = str(prev_obj.get("endpoint_url") or "")
                prev_signing = str(prev_obj.get("signing_secret") or "")
            except json.JSONDecodeError:
                pass
        elif existing_secret:
            prev_url = existing_secret

        final_url = endpoint_candidate or prev_url
        final_signing = signing_candidate or prev_signing
        if not final_url:
            raise ValueError("Webhook endpoint_url is required.")
        if endpoint_candidate or existing_secret is None:
            validated_url, host = validate_webhook_url(final_url, provider="webhook")
            cfg["endpoint_host"] = host
            final_url = validated_url

        if endpoint_candidate or signing_candidate or existing_secret is None:
            secret_to_store = json.dumps({"endpoint_url": final_url, "signing_secret": final_signing})
        else:
            secret_to_store = None
        if final_signing:
            cfg["signing_enabled"] = True
        return cfg, secret_to_store

    def create_channel(
        self,
        organization_id: str,
        payload: NotificationChannelCreateRequest,
    ) -> NotificationChannelRecord:
        config, secret_to_store = self._sanitize_channel_inputs(
            payload.channel_type,
            payload.config,
            payload.secret,
            existing_secret=None,
        )

        channel_id = f"chn_{uuid.uuid4().hex[:12]}"
        now = datetime.now(tz=UTC)
        has_secret = bool(secret_to_store)
        if has_secret and secret_to_store:
            self._secrets[channel_id] = _protect_secret(secret_to_store)

        rec = NotificationChannelRecord(
            channel_id=channel_id,
            organization_id=organization_id,
            app_id=payload.app_id,
            name=payload.name.strip(),
            channel_type=payload.channel_type,
            enabled=payload.enabled,
            config=config,
            has_secret=has_secret,
            created_at=now,
            updated_at=now,
        )
        self._channels[channel_id] = rec
        return rec

    def list_channels(self, organization_id: str, app_id: str | None = None) -> list[NotificationChannelRecord]:
        items = [c for c in self._channels.values() if c.organization_id == organization_id]
        if app_id:
            items = [c for c in items if c.app_id is None or c.app_id == app_id]
        return sorted(items, key=lambda c: c.created_at, reverse=True)

    def get_channel(self, channel_id: str, organization_id: str) -> NotificationChannelRecord | None:
        rec = self._channels.get(channel_id)
        if not rec or rec.organization_id != organization_id:
            return None
        return rec

    def update_channel(
        self,
        channel_id: str,
        organization_id: str,
        payload: NotificationChannelUpdateRequest,
    ) -> NotificationChannelRecord | None:
        existing = self.get_channel(channel_id, organization_id)
        if not existing:
            return None
        updates: dict[str, Any] = {"updated_at": datetime.now(tz=UTC)}
        if payload.name is not None:
            updates["name"] = payload.name.strip()
        if payload.enabled is not None:
            updates["enabled"] = payload.enabled
        if payload.config is not None or (payload.secret is not None and payload.secret.strip()):
            merged_cfg = {**existing.config, **(payload.config or {})}
            existing_plain = _unprotect_secret(self._secrets.get(channel_id))
            cfg, secret_to_store = self._sanitize_channel_inputs(
                existing.channel_type,
                merged_cfg,
                payload.secret,
                existing_secret=existing_plain,
            )
            updates["config"] = cfg
            if secret_to_store:
                self._secrets[channel_id] = _protect_secret(secret_to_store)
                updates["has_secret"] = True
        updated = existing.model_copy(update=updates)
        self._channels[channel_id] = updated
        return updated

    def delete_channel(self, channel_id: str, organization_id: str) -> bool:
        existing = self.get_channel(channel_id, organization_id)
        if not existing:
            return False
        del self._channels[channel_id]
        self._secrets.pop(channel_id, None)
        return True

    def dispatch_event(
        self,
        organization_id: str,
        payload: NotificationDispatchRequest,
    ) -> tuple[NotificationEventRecord, list[NotificationDeliveryRecord], bool]:
        """Publish an alert event idempotently and deliver to enabled matching channels.

        Returns (event, deliveries, deduplicated).
        """
        idem_key = (
            payload.idempotency_key.strip()
            if payload.idempotency_key and payload.idempotency_key.strip()
            else f"{payload.app_id or 'global'}:{payload.incident_id}:{payload.event_type.value}"
        )
        scoped_idem_key = f"{organization_id}::{idem_key}"
        existing_event_id = self._idempotency_index.get(scoped_idem_key)
        if existing_event_id and existing_event_id in self._events:
            existing_ev = self._events[existing_event_id]
            if existing_ev.organization_id == organization_id:
                self._duplicate_suppressed_by_org[organization_id] = (
                    self._duplicate_suppressed_by_org.get(organization_id, 0) + 1
                )
                return existing_ev, self.tracker.list_for_event(existing_ev.event_id, organization_id), True

        event_id = f"nev_{uuid.uuid4().hex[:12]}"
        now = datetime.now(tz=UTC)
        group_key = self.dedup.build_group_key(
            organization_id,
            payload.app_id,
            payload.service_name,
            payload.event_type.value,
        )
        event = NotificationEventRecord(
            event_id=event_id,
            organization_id=organization_id,
            app_id=payload.app_id,
            incident_id=payload.incident_id,
            idempotency_key=idem_key,
            event_type=payload.event_type,
            severity=payload.severity,
            service_name=payload.service_name,
            environment=payload.environment,
            title=payload.title,
            description=payload.description,
            root_cause_summary=payload.root_cause_summary,
            recommended_action=payload.recommended_action,
            investigation_url=payload.investigation_url,
            anomaly_details=payload.anomaly_details,
            group_key=group_key,
            status=NotificationEventStatus.PENDING,
            detected_at=now,
            created_at=now,
        )

        # Phase 3: Maintenance window suppression (test notifications always bypass)
        if payload.respect_maintenance and payload.event_type != AlertEventType.TEST_NOTIFICATION:
            active_win = self.maintenance.find_active_window(
                organization_id,
                app_id=payload.app_id,
                environment=payload.environment,
                service_name=payload.service_name,
                now=now,
            )
            if active_win is not None:
                event = event.model_copy(
                    update={
                        "status": NotificationEventStatus.SUPPRESSED,
                        "suppressed_reason": f"Maintenance window '{active_win.window_id}': {active_win.reason}",
                    }
                )
                self._events[event_id] = event
                self._idempotency_index[scoped_idem_key] = event_id
                return event, [], False

        # Phase 3: Cooldown-based alert grouping/suppression
        if (
            payload.cooldown_seconds > 0
            and payload.event_type != AlertEventType.TEST_NOTIFICATION
            and self.dedup.is_in_cooldown(group_key, payload.cooldown_seconds, now=now)
        ):
            event = event.model_copy(
                update={
                    "status": NotificationEventStatus.GROUPED,
                    "suppressed_reason": f"Grouped within {payload.cooldown_seconds}s cooldown window.",
                }
            )
            self._events[event_id] = event
            self._idempotency_index[scoped_idem_key] = event_id
            return event, [], True

        self._events[event_id] = event
        self._idempotency_index[scoped_idem_key] = event_id

        target_channels = [
            c
            for c in self.list_channels(organization_id, app_id=payload.app_id)
            if c.enabled and (payload.channel_ids is None or c.channel_id in payload.channel_ids)
        ]

        deliveries: list[NotificationDeliveryRecord] = []
        ok_count = 0
        fail_count = 0

        for ch in target_channels:
            provider = self.providers.get(ch.channel_type)
            if not provider:
                continue
            secret = _unprotect_secret(self._secrets.get(ch.channel_id))
            result = provider.send(ch, event, secret=secret)
            if result.skipped:
                continue
            attempt_count = 1
            if result.ok:
                ok_count += 1
                status_val = DeliveryStatus.DELIVERED
                next_retry = None
                delivered_at = datetime.now(tz=UTC)
            else:
                fail_count += 1
                status_val = DeliveryStatus.RETRYING
                backoff_seconds = 30 * (2 ** (attempt_count - 1))
                next_retry = datetime.now(tz=UTC) + timedelta(seconds=backoff_seconds)
                delivered_at = None

            delivery = NotificationDeliveryRecord(
                delivery_id=f"ndl_{uuid.uuid4().hex[:12]}",
                event_id=event_id,
                channel_id=ch.channel_id,
                organization_id=organization_id,
                channel_type=ch.channel_type,
                status=status_val,
                attempt_count=attempt_count,
                max_attempts=4,
                latency_ms=result.latency_ms,
                http_status=result.http_status,
                error_message=result.error_message,
                rendered_subject=result.subject,
                next_retry_at=next_retry,
                delivered_at=delivered_at,
                created_at=now,
                updated_at=datetime.now(tz=UTC),
            )
            self.tracker.record(delivery)
            deliveries.append(delivery)

        if deliveries:
            if ok_count == len(deliveries):
                final_status = NotificationEventStatus.DELIVERED
            elif ok_count > 0:
                final_status = NotificationEventStatus.PARTIAL
            else:
                final_status = NotificationEventStatus.FAILED
            event = event.model_copy(update={"status": final_status})
            self._events[event_id] = event
            if ok_count > 0:
                self.dedup.mark_sent(group_key, now=now)

        return event, deliveries, False

    def evaluate_and_dispatch(
        self,
        organization_id: str,
        payload: RuleEvaluationRequest,
    ) -> list[dict[str, Any]]:
        """Evaluate real telemetry metrics against configured tenant rules and dispatch matches."""
        matches = self.rules.match_rules(
            organization_id,
            app_id=payload.app_id,
            environment=payload.environment,
            service_name=payload.service_name,
            metrics=payload.metrics,
        )
        results: list[dict[str, Any]] = []
        for rule, actual_val in matches:
            incident_id = payload.incident_id or f"rule_{rule.rule_id}_{int(datetime.now(tz=UTC).timestamp())}"
            metric_lower = rule.metric_type.lower()
            event_type = (
                AlertEventType.HIGH_ERROR_RATE
                if "error" in metric_lower
                else AlertEventType.LATENCY_SPIKE
                if "latency" in metric_lower
                else AlertEventType.RESOURCE_SPIKE
                if any(k in metric_lower for k in ("cpu", "memory", "disk"))
                else AlertEventType.CRITICAL_ANOMALY
            )
            ev, delivs, deduped = self.dispatch_event(
                organization_id,
                NotificationDispatchRequest(
                    app_id=payload.app_id,
                    incident_id=incident_id,
                    event_type=event_type,
                    severity=rule.severity,
                    service_name=payload.service_name,
                    environment=payload.environment,
                    title=f"Rule triggered: {rule.name}",
                    description=f"{rule.metric_type} measured {actual_val} ({rule.threshold_operator.value} {rule.threshold_value}).",
                    anomaly_details={
                        "rule_id": rule.rule_id,
                        "metric_type": rule.metric_type,
                        "actual_value": actual_val,
                        "threshold_operator": rule.threshold_operator.value,
                        "threshold_value": rule.threshold_value,
                        "evaluation_window_seconds": rule.evaluation_window_seconds,
                    },
                    channel_ids=rule.channel_ids or None,
                    cooldown_seconds=rule.cooldown_seconds,
                ),
            )
            results.append(
                {
                    "rule_id": rule.rule_id,
                    "rule_name": rule.name,
                    "actual_value": actual_val,
                    "deduplicated": deduped,
                    "event": ev.model_dump(),
                    "deliveries": [d.model_dump() for d in delivs],
                }
            )
        return results

    def send_test_notification(
        self,
        channel_id: str,
        organization_id: str,
    ) -> tuple[NotificationEventRecord, list[NotificationDeliveryRecord]] | None:
        ch = self.get_channel(channel_id, organization_id)
        if not ch:
            return None
        ev, deliveries, _ = self.dispatch_event(
            organization_id=organization_id,
            payload=NotificationDispatchRequest(
                app_id=ch.app_id,
                incident_id=f"test_{uuid.uuid4().hex[:8]}",
                event_type=AlertEventType.TEST_NOTIFICATION,
                severity=AlertSeverity.INFO,
                title=f"Test notification for {ch.name}",
                description="This confirms your SentinelAI notification channel is reachable.",
                channel_ids=[ch.channel_id],
                idempotency_key=f"test:{ch.channel_id}:{uuid.uuid4().hex[:8]}",
                respect_maintenance=False,
            ),
        )
        return ev, deliveries

    def list_events(
        self,
        organization_id: str,
        app_id: str | None = None,
        status: str | None = None,
        limit: int = 100,
    ) -> list[NotificationEventRecord]:
        safe_limit = max(1, min(limit, 200))
        items = [e for e in self._events.values() if e.organization_id == organization_id]
        if app_id:
            items = [e for e in items if e.app_id == app_id]
        if status:
            items = [e for e in items if e.status.value == status.lower()]
        return sorted(items, key=lambda e: e.created_at, reverse=True)[:safe_limit]

    def run_escalation_tick(
        self,
        organization_id: str,
        *,
        now: datetime | None = None,
    ) -> list[dict[str, Any]]:
        """Evaluate unacknowledged open events against enabled escalation policies without duplicates."""
        org_events = [e for e in self._events.values() if e.organization_id == organization_id]

        def _dispatch_step(ev: NotificationEventRecord, policy, step) -> str | None:
            esc_ev, _delivs, _dedup = self.dispatch_event(
                organization_id,
                NotificationDispatchRequest(
                    app_id=ev.app_id,
                    incident_id=ev.incident_id,
                    event_type=AlertEventType.INCIDENT_ESCALATED,
                    severity=ev.severity,
                    service_name=ev.service_name,
                    environment=ev.environment,
                    title=f"Escalated (Level {step.step_order} -> {step.recipient_role}): {ev.title}",
                    description=(
                        f"Alert {ev.event_id} remained unacknowledged beyond {step.wait_minutes} min "
                        f"under policy '{policy.name}'."
                    ),
                    root_cause_summary=ev.root_cause_summary,
                    recommended_action=ev.recommended_action,
                    investigation_url=ev.investigation_url,
                    channel_ids=step.channel_ids or None,
                    idempotency_key=f"esc:{policy.policy_id}:{ev.event_id}:step:{step.step_order}",
                ),
            )
            return esc_ev.event_id

        triggered = self.escalations.evaluate_escalations(
            organization_id,
            org_events,
            _dispatch_step,
            now=now,
        )
        return [h.model_dump() for h in triggered]

    def get_event_detail(self, event_id: str, organization_id: str) -> dict[str, Any] | None:
        ev = self._events.get(event_id)
        if not ev or ev.organization_id != organization_id:
            return None
        wf = self.escalations.get_workflow_state(event_id, organization_id)
        return {
            "event": ev.model_dump(),
            "deliveries": [d.model_dump() for d in self.tracker.list_for_event(event_id, organization_id)],
            **wf,
            "actions": [a.model_dump() for a in self.escalations.list_actions(event_id, organization_id)],
            "escalations": [h.model_dump() for h in self.escalations.list_history(organization_id, event_id=event_id)],
        }

    def get_metrics(self, organization_id: str) -> NotificationMetricsSummary:
        events = [e for e in self._events.values() if e.organization_id == organization_id]
        deliveries = self.tracker.list_for_org(organization_id)
        delivered = sum(1 for d in deliveries if d.status == DeliveryStatus.DELIVERED)
        failed = sum(1 for d in deliveries if d.status == DeliveryStatus.FAILED)
        retrying = sum(1 for d in deliveries if d.status == DeliveryStatus.RETRYING)
        latencies = [d.latency_ms for d in deliveries if d.latency_ms is not None]
        total_d = len(deliveries)
        fail_rate = round(((failed + retrying) / total_d) * 100.0, 2) if total_d > 0 else 0.0
        avg_lat = round(sum(latencies) / len(latencies), 2) if latencies else None
        active_channels = sum(1 for c in self._channels.values() if c.organization_id == organization_id and c.enabled)
        grouped_count = sum(1 for e in events if e.status == NotificationEventStatus.GROUPED)
        maint_count = sum(1 for e in events if e.status == NotificationEventStatus.SUPPRESSED)
        return NotificationMetricsSummary(
            total_alerts_generated=len(events),
            notifications_delivered=delivered,
            notifications_failed=failed,
            notifications_retrying=retrying,
            failure_rate_percent=fail_rate,
            avg_delivery_latency_ms=avg_lat,
            duplicate_alerts_suppressed=self._duplicate_suppressed_by_org.get(organization_id, 0),
            grouped_alerts_count=grouped_count,
            maintenance_suppressed_count=maint_count,
            active_channels_count=active_channels,
            active_rules_count=self.rules.count_active(organization_id),
            active_maintenance_windows_count=self.maintenance.count_active(organization_id),
        )


class PostgresNotificationStore:
    """Parameterized PostgreSQL adapter for Phase 1 alerting schema."""

    def __init__(self, dsn: str) -> None:
        self._dsn = dsn

    def apply_migration(self) -> None:
        import psycopg

        with psycopg.connect(self._dsn) as conn, conn.cursor() as cur:
            cur.execute(MIGRATION_005_PATH.read_text(encoding="utf-8"))
            conn.commit()

    def insert_channel(self, channel: NotificationChannelRecord, encrypted_secret: str | None) -> None:
        import psycopg

        with psycopg.connect(self._dsn) as conn, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO notification_channels (
                    channel_id, organization_id, app_id, name, channel_type,
                    enabled, config, encrypted_secret, has_secret, created_at, updated_at
                ) VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s, %s)
                """,
                (
                    channel.channel_id,
                    channel.organization_id,
                    channel.app_id,
                    channel.name,
                    channel.channel_type.value,
                    channel.enabled,
                    json.dumps(channel.config),
                    encrypted_secret,
                    channel.has_secret,
                    channel.created_at,
                    channel.updated_at,
                ),
            )
            conn.commit()
