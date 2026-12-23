"""FastAPI routes for Intelligent Alerting & Notification Management (Phase 1)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status

from alerting.models import (
    AlertAcknowledgementRecord,
    AlertActionRequest,
    EscalationPolicyCreateRequest,
    EscalationPolicyRecord,
    EscalationPolicyUpdateRequest,
    MaintenanceWindowCreateRequest,
    MaintenanceWindowRecord,
    NotificationChannelCreateRequest,
    NotificationChannelRecord,
    NotificationChannelUpdateRequest,
    NotificationDispatchRequest,
    NotificationEventRecord,
    NotificationMetricsSummary,
    NotificationPreferencesRecord,
    NotificationPreferencesUpdateRequest,
    NotificationRuleCreateRequest,
    NotificationRuleRecord,
    NotificationRuleUpdateRequest,
    RuleEvaluationRequest,
)
from alerting.service import NotificationService
from backend.middleware.tenant import resolve_tenant_context
from onboarding.models import TenantContext

router = APIRouter(prefix="/alerts", tags=["Alerting & Notifications"])
notification_service = NotificationService()


def _require_org_id(tenant: TenantContext) -> str:
    if not tenant.organization_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="X-Organization-ID header or organization_id query parameter is required.",
        )
    return tenant.organization_id


@router.post(
    "/channels",
    response_model=NotificationChannelRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Create a notification channel (write-only secrets)",
)
async def create_channel(
    payload: NotificationChannelCreateRequest,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> NotificationChannelRecord:
    org_id = _require_org_id(tenant)
    try:
        return notification_service.create_channel(org_id, payload)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.get(
    "/channels",
    response_model=list[NotificationChannelRecord],
    summary="List organization notification channels (never exposes secrets)",
)
async def list_channels(
    app_id: str | None = Query(default=None, max_length=64),
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> list[NotificationChannelRecord]:
    org_id = _require_org_id(tenant)
    return notification_service.list_channels(org_id, app_id=app_id)


@router.patch(
    "/channels/{channel_id}",
    response_model=NotificationChannelRecord,
    summary="Update notification channel settings or rotate secret",
)
async def update_channel(
    channel_id: str,
    payload: NotificationChannelUpdateRequest,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> NotificationChannelRecord:
    org_id = _require_org_id(tenant)
    try:
        updated = notification_service.update_channel(channel_id, org_id, payload)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    if not updated:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification channel not found.")
    return updated


@router.delete(
    "/channels/{channel_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a notification channel",
)
async def delete_channel(
    channel_id: str,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> None:
    org_id = _require_org_id(tenant)
    if not notification_service.delete_channel(channel_id, org_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification channel not found.")


@router.post(
    "/channels/{channel_id}/test",
    summary="Send a test notification through the configured channel",
)
async def test_channel(
    channel_id: str,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> dict[str, Any]:
    org_id = _require_org_id(tenant)
    result = notification_service.send_test_notification(channel_id, org_id)
    if not result:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification channel not found.")
    ev, deliveries = result
    return {"event": ev.model_dump(), "deliveries": [d.model_dump() for d in deliveries]}


@router.post(
    "/dispatch",
    status_code=status.HTTP_202_ACCEPTED,
    summary="Dispatch a real incident notification event idempotently",
)
async def dispatch_alert_event(
    payload: NotificationDispatchRequest,
    background_tasks: BackgroundTasks,
    sync: bool = Query(default=True, description="Deliver synchronously when true, or queue in background when false"),
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> dict[str, Any]:
    org_id = _require_org_id(tenant)
    if not sync:
        background_tasks.add_task(notification_service.dispatch_event, org_id, payload)
        return {"queued": True, "incident_id": payload.incident_id}
    ev, deliveries, deduplicated = notification_service.dispatch_event(org_id, payload)
    return {
        "deduplicated": deduplicated,
        "event": ev.model_dump(),
        "deliveries": [d.model_dump() for d in deliveries],
    }


@router.get(
    "/events",
    response_model=list[NotificationEventRecord],
    summary="List organization notification events",
)
async def list_alert_events(
    app_id: str | None = Query(default=None, max_length=64),
    status_filter: str | None = Query(default=None, alias="status", max_length=24),
    limit: int = Query(default=100, ge=1, le=200),
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> list[NotificationEventRecord]:
    org_id = _require_org_id(tenant)
    return notification_service.list_events(org_id, app_id=app_id, status=status_filter, limit=limit)


@router.get(
    "/events/{event_id}",
    summary="Get full notification event details and delivery attempts",
)
async def get_alert_event_detail(
    event_id: str,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> dict[str, Any]:
    org_id = _require_org_id(tenant)
    detail = notification_service.get_event_detail(event_id, org_id)
    if not detail:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification event not found.")
    return detail


@router.get(
    "/metrics",
    response_model=NotificationMetricsSummary,
    summary="Get real alerting and notification delivery metrics",
)
async def get_alert_metrics(
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> NotificationMetricsSummary:
    org_id = _require_org_id(tenant)
    return notification_service.get_metrics(org_id)


@router.get(
    "/webhooks/spec",
    summary="Get supported webhook event types and HMAC signature verification specification",
)
async def get_webhook_spec() -> dict[str, Any]:
    from alerting.models import AlertEventType

    return {
        "signature_header": "X-Sentinel-Signature",
        "signature_format": "t=<unix_timestamp>,v1=<hmac_sha256_hex>",
        "signed_payload": "<unix_timestamp>.<raw_json_body>",
        "timestamp_header": "X-Sentinel-Timestamp",
        "event_header": "X-Sentinel-Event",
        "recommended_replay_window_seconds": 300,
        "supported_event_types": [e.value for e in AlertEventType],
        "slack_format": "Block Kit",
        "teams_format": "Adaptive Card v1.4 (Workflows webhook)",
    }


# --- Phase 3: Configurable Alert Rules ---
@router.post("/rules", response_model=NotificationRuleRecord, status_code=status.HTTP_201_CREATED)
async def create_alert_rule(
    payload: NotificationRuleCreateRequest,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> NotificationRuleRecord:
    org_id = _require_org_id(tenant)
    return notification_service.rules.create_rule(org_id, payload)


@router.get("/rules", response_model=list[NotificationRuleRecord])
async def list_alert_rules(
    app_id: str | None = Query(default=None, max_length=64),
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> list[NotificationRuleRecord]:
    org_id = _require_org_id(tenant)
    return notification_service.rules.list_rules(org_id, app_id=app_id)


@router.patch("/rules/{rule_id}", response_model=NotificationRuleRecord)
async def update_alert_rule(
    rule_id: str,
    payload: NotificationRuleUpdateRequest,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> NotificationRuleRecord:
    org_id = _require_org_id(tenant)
    updated = notification_service.rules.update_rule(rule_id, org_id, payload)
    if not updated:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Alert rule not found.")
    return updated


@router.delete("/rules/{rule_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_alert_rule(
    rule_id: str,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> None:
    org_id = _require_org_id(tenant)
    if not notification_service.rules.delete_rule(rule_id, org_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Alert rule not found.")


@router.post("/rules/evaluate")
async def evaluate_alert_rules(
    payload: RuleEvaluationRequest,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> dict[str, Any]:
    org_id = _require_org_id(tenant)
    matched = notification_service.evaluate_and_dispatch(org_id, payload)
    return {"matched_count": len(matched), "results": matched}


# --- Phase 3: Maintenance Windows & Suppression ---
@router.post("/maintenance", response_model=MaintenanceWindowRecord, status_code=status.HTTP_201_CREATED)
async def create_maintenance_window(
    payload: MaintenanceWindowCreateRequest,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> MaintenanceWindowRecord:
    org_id = _require_org_id(tenant)
    try:
        return notification_service.maintenance.create_window(org_id, payload)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.get("/maintenance", response_model=list[MaintenanceWindowRecord])
async def list_maintenance_windows(
    app_id: str | None = Query(default=None, max_length=64),
    active_only: bool = Query(default=False),
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> list[MaintenanceWindowRecord]:
    org_id = _require_org_id(tenant)
    return notification_service.maintenance.list_windows(org_id, app_id=app_id, active_only=active_only)


@router.delete("/maintenance/{window_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_maintenance_window(
    window_id: str,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> None:
    org_id = _require_org_id(tenant)
    if not notification_service.maintenance.delete_window(window_id, org_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Maintenance window not found.")


# --- Phase 4: Escalation Policies & History ---
@router.post("/escalations/policies", response_model=EscalationPolicyRecord, status_code=status.HTTP_201_CREATED)
async def create_escalation_policy(
    payload: EscalationPolicyCreateRequest,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> EscalationPolicyRecord:
    org_id = _require_org_id(tenant)
    try:
        return notification_service.escalations.create_policy(org_id, payload)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.get("/escalations/policies", response_model=list[EscalationPolicyRecord])
async def list_escalation_policies(
    app_id: str | None = Query(default=None, max_length=64),
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> list[EscalationPolicyRecord]:
    org_id = _require_org_id(tenant)
    return notification_service.escalations.list_policies(org_id, app_id=app_id)


@router.patch("/escalations/policies/{policy_id}", response_model=EscalationPolicyRecord)
async def update_escalation_policy(
    policy_id: str,
    payload: EscalationPolicyUpdateRequest,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> EscalationPolicyRecord:
    org_id = _require_org_id(tenant)
    try:
        updated = notification_service.escalations.update_policy(policy_id, org_id, payload)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    if not updated:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Escalation policy not found.")
    return updated


@router.delete("/escalations/policies/{policy_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_escalation_policy(
    policy_id: str,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> None:
    org_id = _require_org_id(tenant)
    if not notification_service.escalations.delete_policy(policy_id, org_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Escalation policy not found.")


@router.post("/escalations/run")
async def run_escalations(
    as_of: str | None = Query(default=None, description="Optional ISO timestamp override for deterministic scheduling"),
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> dict[str, Any]:
    from datetime import datetime

    org_id = _require_org_id(tenant)
    now_dt = None
    if as_of:
        try:
            now_dt = datetime.fromisoformat(as_of.replace("Z", "+00:00"))
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invalid as_of ISO timestamp.") from exc
    triggered = notification_service.run_escalation_tick(org_id, now=now_dt)
    return {"triggered_count": len(triggered), "escalations": triggered}


@router.get("/escalations/history")
async def list_escalation_history(
    event_id: str | None = Query(default=None, max_length=64),
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> list[dict[str, Any]]:
    org_id = _require_org_id(tenant)
    return [h.model_dump() for h in notification_service.escalations.list_history(org_id, event_id=event_id)]


# --- Phase 4: Alert Acknowledgement, Assignment, Comments & Resolution ---
@router.post("/events/{event_id}/actions", response_model=AlertAcknowledgementRecord, status_code=status.HTTP_201_CREATED)
async def add_alert_action(
    event_id: str,
    payload: AlertActionRequest,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> AlertAcknowledgementRecord:
    org_id = _require_org_id(tenant)
    ev = notification_service._events.get(event_id)
    if not ev or ev.organization_id != org_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification event not found.")
    return notification_service.escalations.record_action(ev, payload)


@router.get("/events/{event_id}/actions", response_model=list[AlertAcknowledgementRecord])
async def list_alert_actions(
    event_id: str,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> list[AlertAcknowledgementRecord]:
    org_id = _require_org_id(tenant)
    ev = notification_service._events.get(event_id)
    if not ev or ev.organization_id != org_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification event not found.")
    return notification_service.escalations.list_actions(event_id, org_id)


# --- Phase 4: Notification Preferences ---
@router.get("/preferences", response_model=NotificationPreferencesRecord)
async def get_notification_preferences(
    app_id: str | None = Query(default=None, max_length=64),
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> NotificationPreferencesRecord:
    org_id = _require_org_id(tenant)
    return notification_service.preferences.get(org_id, app_id=app_id)


@router.put("/preferences", response_model=NotificationPreferencesRecord)
async def update_notification_preferences(
    payload: NotificationPreferencesUpdateRequest,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> NotificationPreferencesRecord:
    org_id = _require_org_id(tenant)
    try:
        return notification_service.preferences.update(org_id, payload)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc



