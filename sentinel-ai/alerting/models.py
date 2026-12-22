"""Pydantic schemas and enums for Intelligent Alerting & Notification Management (Phase 1)."""

from __future__ import annotations

from datetime import UTC, datetime
from enum import Enum
from typing import Any

from pydantic import BaseModel, Field


class AlertSeverity(str, Enum):
    INFO = "info"
    WARNING = "warning"
    HIGH = "high"
    CRITICAL = "critical"


class ChannelType(str, Enum):
    EMAIL = "email"
    SLACK = "slack"
    TEAMS = "teams"
    WEBHOOK = "webhook"


class AlertEventType(str, Enum):
    CRITICAL_ANOMALY = "critical_anomaly"
    APPLICATION_DOWNTIME = "application_downtime"
    HIGH_ERROR_RATE = "high_error_rate"
    LATENCY_SPIKE = "latency_spike"
    RESOURCE_SPIKE = "resource_spike"
    DATABASE_FAILURE = "database_failure"
    DEPENDENCY_FAILURE = "dependency_failure"
    INCIDENT_CREATED = "incident_created"
    INCIDENT_ESCALATED = "incident_escalated"
    INCIDENT_ACKNOWLEDGED = "incident_acknowledged"
    INCIDENT_RESOLVED = "incident_resolved"
    TEST_NOTIFICATION = "test_notification"


class DeliveryStatus(str, Enum):
    PENDING = "pending"
    RETRYING = "retrying"
    DELIVERED = "delivered"
    FAILED = "failed"


class NotificationEventStatus(str, Enum):
    PENDING = "pending"
    DELIVERED = "delivered"
    PARTIAL = "partial"
    FAILED = "failed"
    SUPPRESSED = "suppressed"
    GROUPED = "grouped"


class EmailChannelConfig(BaseModel):
    recipients: list[str] = Field(min_length=1, max_length=50)
    smtp_host: str | None = Field(default=None, max_length=255)
    smtp_port: int = Field(default=587, ge=1, le=65535)
    use_tls: bool = True
    from_address: str = Field(default="alerts@sentinelai.local", max_length=255)
    smtp_username: str | None = Field(default=None, max_length=255)


class NotificationChannelCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    channel_type: ChannelType = ChannelType.EMAIL
    app_id: str | None = Field(default=None, max_length=64)
    enabled: bool = True
    config: dict[str, Any] = Field(default_factory=dict)
    # Write-only secret (SMTP password, webhook URL/secret) — never returned in responses
    secret: str | None = Field(default=None, max_length=512)


class NotificationChannelUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    enabled: bool | None = None
    config: dict[str, Any] | None = None
    secret: str | None = Field(default=None, max_length=512)


class NotificationChannelRecord(BaseModel):
    """Public channel model — strictly omits secrets and passwords."""

    channel_id: str
    organization_id: str
    app_id: str | None = None
    name: str
    channel_type: ChannelType
    enabled: bool = True
    config: dict[str, Any] = Field(default_factory=dict)
    has_secret: bool = False
    created_at: datetime = Field(default_factory=lambda: datetime.now(tz=UTC))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(tz=UTC))


class NotificationDispatchRequest(BaseModel):
    app_id: str | None = Field(default=None, max_length=64)
    incident_id: str = Field(min_length=1, max_length=120)
    event_type: AlertEventType = AlertEventType.INCIDENT_CREATED
    severity: AlertSeverity = AlertSeverity.WARNING
    service_name: str | None = Field(default=None, max_length=80)
    environment: str | None = Field(default=None, max_length=48)
    title: str = Field(min_length=2, max_length=200)
    description: str = Field(min_length=2, max_length=2000)
    root_cause_summary: str | None = Field(default=None, max_length=1000)
    recommended_action: str | None = Field(default=None, max_length=1000)
    investigation_url: str | None = Field(default=None, max_length=500)
    anomaly_details: dict[str, Any] = Field(default_factory=dict)
    channel_ids: list[str] | None = None
    idempotency_key: str | None = Field(default=None, max_length=200)
    cooldown_seconds: int = Field(default=0, ge=0, le=86400)
    respect_maintenance: bool = True


class NotificationEventRecord(BaseModel):
    event_id: str
    organization_id: str
    app_id: str | None = None
    incident_id: str
    idempotency_key: str
    event_type: AlertEventType
    severity: AlertSeverity
    service_name: str | None = None
    environment: str | None = None
    title: str
    description: str
    root_cause_summary: str | None = None
    recommended_action: str | None = None
    investigation_url: str | None = None
    anomaly_details: dict[str, Any] = Field(default_factory=dict)
    status: NotificationEventStatus = NotificationEventStatus.PENDING
    group_key: str | None = None
    suppressed_reason: str | None = None
    detected_at: datetime = Field(default_factory=lambda: datetime.now(tz=UTC))
    created_at: datetime = Field(default_factory=lambda: datetime.now(tz=UTC))


class NotificationDeliveryRecord(BaseModel):
    delivery_id: str
    event_id: str
    channel_id: str
    organization_id: str
    channel_type: ChannelType
    status: DeliveryStatus = DeliveryStatus.PENDING
    attempt_count: int = 0
    max_attempts: int = 4
    latency_ms: float | None = None
    http_status: int | None = None
    error_message: str | None = None
    rendered_subject: str | None = None
    next_retry_at: datetime | None = None
    delivered_at: datetime | None = None
    created_at: datetime = Field(default_factory=lambda: datetime.now(tz=UTC))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(tz=UTC))


class ThresholdOperator(str, Enum):
    GT = "gt"
    GTE = "gte"
    LT = "lt"
    LTE = "lte"
    EQ = "eq"


class NotificationRuleCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    description: str = Field(default="", max_length=500)
    app_id: str | None = Field(default=None, max_length=64)
    environment: str | None = Field(default=None, max_length=48)
    service_name: str | None = Field(default=None, max_length=80)
    severity: AlertSeverity = AlertSeverity.WARNING
    metric_type: str = Field(min_length=1, max_length=80)
    threshold_operator: ThresholdOperator = ThresholdOperator.GT
    threshold_value: float
    evaluation_window_seconds: int = Field(default=60, ge=0, le=86400)
    channel_ids: list[str] = Field(default_factory=list)
    notification_frequency_seconds: int = Field(default=300, ge=0, le=86400)
    cooldown_seconds: int = Field(default=300, ge=0, le=86400)
    enabled: bool = True


class NotificationRuleUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    environment: str | None = Field(default=None, max_length=48)
    service_name: str | None = Field(default=None, max_length=80)
    severity: AlertSeverity | None = None
    metric_type: str | None = Field(default=None, min_length=1, max_length=80)
    threshold_operator: ThresholdOperator | None = None
    threshold_value: float | None = None
    evaluation_window_seconds: int | None = Field(default=None, ge=0, le=86400)
    channel_ids: list[str] | None = None
    notification_frequency_seconds: int | None = Field(default=None, ge=0, le=86400)
    cooldown_seconds: int | None = Field(default=None, ge=0, le=86400)
    enabled: bool | None = None


class NotificationRuleRecord(BaseModel):
    rule_id: str
    organization_id: str
    app_id: str | None = None
    name: str
    description: str = ""
    environment: str | None = None
    service_name: str | None = None
    severity: AlertSeverity
    metric_type: str
    threshold_operator: ThresholdOperator
    threshold_value: float
    evaluation_window_seconds: int = 60
    channel_ids: list[str] = Field(default_factory=list)
    notification_frequency_seconds: int = 300
    cooldown_seconds: int = 300
    enabled: bool = True
    created_at: datetime = Field(default_factory=lambda: datetime.now(tz=UTC))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(tz=UTC))


class RuleEvaluationRequest(BaseModel):
    app_id: str | None = Field(default=None, max_length=64)
    environment: str | None = Field(default=None, max_length=48)
    service_name: str | None = Field(default=None, max_length=80)
    incident_id: str | None = Field(default=None, max_length=120)
    metrics: dict[str, float] = Field(default_factory=dict)


class MaintenanceWindowCreateRequest(BaseModel):
    app_id: str | None = Field(default=None, max_length=64)
    service_name: str | None = Field(default=None, max_length=80)
    environment: str | None = Field(default=None, max_length=48)
    reason: str = Field(min_length=2, max_length=400)
    starts_at: datetime
    ends_at: datetime
    created_by: str = Field(default="workspace", min_length=1, max_length=120)


class MaintenanceWindowRecord(BaseModel):
    window_id: str
    organization_id: str
    app_id: str | None = None
    service_name: str | None = None
    environment: str | None = None
    reason: str
    starts_at: datetime
    ends_at: datetime
    created_by: str
    created_at: datetime = Field(default_factory=lambda: datetime.now(tz=UTC))


class NotificationMetricsSummary(BaseModel):
    total_alerts_generated: int = 0
    notifications_delivered: int = 0
    notifications_failed: int = 0
    notifications_retrying: int = 0
    failure_rate_percent: float = 0.0
    avg_delivery_latency_ms: float | None = None
    duplicate_alerts_suppressed: int = 0
    grouped_alerts_count: int = 0
    maintenance_suppressed_count: int = 0
    active_channels_count: int = 0
    active_rules_count: int = 0
    active_maintenance_windows_count: int = 0


class AlertWorkflowStatus(str, Enum):
    OPEN = "open"
    ACKNOWLEDGED = "acknowledged"
    INVESTIGATING = "investigating"
    RESOLVED = "resolved"


class EscalationStepInput(BaseModel):
    step_order: int = Field(ge=1, le=20)
    wait_minutes: int = Field(ge=0, le=10080)
    recipient_role: str = Field(min_length=2, max_length=120)
    channel_ids: list[str] = Field(default_factory=list)


class EscalationStepRecord(EscalationStepInput):
    step_id: str


class EscalationPolicyCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    description: str = Field(default="", max_length=500)
    app_id: str | None = Field(default=None, max_length=64)
    min_severity: AlertSeverity = AlertSeverity.HIGH
    enabled: bool = True
    steps: list[EscalationStepInput] = Field(min_length=1, max_length=10)


class EscalationPolicyUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    min_severity: AlertSeverity | None = None
    enabled: bool | None = None
    steps: list[EscalationStepInput] | None = None


class EscalationPolicyRecord(BaseModel):
    policy_id: str
    organization_id: str
    app_id: str | None = None
    name: str
    description: str = ""
    min_severity: AlertSeverity
    enabled: bool = True
    steps: list[EscalationStepRecord] = Field(default_factory=list)
    created_at: datetime = Field(default_factory=lambda: datetime.now(tz=UTC))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(tz=UTC))


class AlertActionRequest(BaseModel):
    status: AlertWorkflowStatus | None = None
    assigned_to: str | None = Field(default=None, max_length=120)
    actor: str = Field(default="workspace", min_length=1, max_length=120)
    comment: str = Field(default="", max_length=1000)


class AlertAcknowledgementRecord(BaseModel):
    ack_id: str
    event_id: str
    organization_id: str
    incident_id: str
    status: AlertWorkflowStatus
    assigned_to: str | None = None
    actor: str
    comment: str = ""
    acknowledged_at: datetime | None = None
    resolved_at: datetime | None = None
    created_at: datetime = Field(default_factory=lambda: datetime.now(tz=UTC))


class EscalationHistoryRecord(BaseModel):
    escalation_id: str
    policy_id: str
    event_id: str
    organization_id: str
    incident_id: str
    step_order: int
    recipient_role: str
    channel_ids: list[str] = Field(default_factory=list)
    delivery_event_id: str | None = None
    triggered_at: datetime = Field(default_factory=lambda: datetime.now(tz=UTC))


class NotificationPreferencesUpdateRequest(BaseModel):
    app_id: str | None = Field(default=None, max_length=64)
    severity_routing: dict[str, list[str]] | None = None
    digest_enabled: bool | None = None
    default_email_recipients: list[str] | None = None


class NotificationPreferencesRecord(BaseModel):
    preference_id: str
    organization_id: str
    app_id: str | None = None
    severity_routing: dict[str, list[str]] = Field(default_factory=dict)
    digest_enabled: bool = False
    default_email_recipients: list[str] = Field(default_factory=list)
    updated_at: datetime = Field(default_factory=lambda: datetime.now(tz=UTC))


