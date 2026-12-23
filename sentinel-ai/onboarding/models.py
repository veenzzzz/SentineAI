"""Pydantic schemas and enums for multi-tenant Application Onboarding (Phase 1)."""

from __future__ import annotations

from datetime import UTC, datetime
from enum import Enum
from typing import Any

from pydantic import BaseModel, Field


class DeploymentEnvironment(str, Enum):
    DEVELOPMENT = "development"
    STAGING = "staging"
    PRODUCTION = "production"


class ApplicationArchitecture(str, Enum):
    MONOLITHIC = "monolithic"
    MICROSERVICES = "microservices"


class ConnectionStatus(str, Enum):
    NOT_CONFIGURED = "not_configured"
    AWAITING_TELEMETRY = "awaiting_telemetry"
    CONNECTED = "connected"
    RECEIVING_TELEMETRY = "receiving_telemetry"
    CONNECTION_ERROR = "connection_error"
    DISCONNECTED = "disconnected"


class OrganizationRecord(BaseModel):
    org_id: str
    name: str = Field(min_length=2, max_length=120)
    slug: str = Field(min_length=2, max_length=80)
    description: str = Field(default="", max_length=500)
    created_at: datetime = Field(default_factory=lambda: datetime.now(tz=UTC))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(tz=UTC))


class OrganizationCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    description: str = Field(default="", max_length=500)


class OrganizationUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=500)


class OrganizationSummary(OrganizationRecord):
    application_count: int = 0


class TenantContext(BaseModel):
    """Resolved tenant identity for the current request."""

    organization_id: str | None = None
    actor: str = "workspace"
    source: str = "none"
    user_id: str | None = None
    role: str | None = None
    authenticated: bool = False


class AlertThresholds(BaseModel):
    latency_ms: float = Field(default=500.0, gt=0)
    error_rate_percent: float = Field(default=5.0, ge=0, le=100)
    cpu_percent: float = Field(default=85.0, gt=0, le=100)
    memory_percent: float = Field(default=85.0, gt=0, le=100)


class ApplicationCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    description: str = Field(default="", max_length=500)
    organization_name: str = Field(min_length=2, max_length=120)
    organization_id: str | None = Field(default=None, max_length=64)
    application_type: str = Field(min_length=2, max_length=64)
    language: str = Field(min_length=1, max_length=48)
    framework: str = Field(default="none", max_length=64)
    environment: DeploymentEnvironment = DeploymentEnvironment.DEVELOPMENT
    architecture: ApplicationArchitecture = ApplicationArchitecture.MICROSERVICES
    alert_thresholds: AlertThresholds = Field(default_factory=AlertThresholds)


class ApplicationUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    environment: DeploymentEnvironment | None = None
    architecture: ApplicationArchitecture | None = None
    framework: str | None = Field(default=None, max_length=64)
    alert_thresholds: AlertThresholds | None = None


class ApplicationRecord(BaseModel):
    app_id: str
    organization_id: str
    organization_name: str
    name: str
    description: str
    application_type: str
    language: str
    framework: str
    environment: DeploymentEnvironment
    architecture: ApplicationArchitecture
    connection_status: ConnectionStatus = ConnectionStatus.NOT_CONFIGURED
    last_telemetry_at: datetime | None = None
    received_records_count: int = 0
    discovered_services_count: int = 0
    alert_thresholds: AlertThresholds = Field(default_factory=AlertThresholds)
    created_at: datetime = Field(default_factory=lambda: datetime.now(tz=UTC))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(tz=UTC))


class ApplicationCredentialRecord(BaseModel):
    """Stores strictly the SHA-256 key hash — plaintext secrets are never stored."""

    credential_id: str
    app_id: str
    organization_id: str
    key_prefix: str
    key_hash: str
    status: str = "active"
    created_at: datetime = Field(default_factory=lambda: datetime.now(tz=UTC))
    revoked_at: datetime | None = None


class DiscoveredServiceRecord(BaseModel):
    service_id: str
    app_id: str
    organization_id: str
    service_name: str
    version: str | None = None
    environment: str | None = None
    host_metadata: dict[str, Any] = Field(default_factory=dict)
    dependencies: list[str] = Field(default_factory=list)
    manually_corrected: bool = False
    last_seen_at: datetime = Field(default_factory=lambda: datetime.now(tz=UTC))


class TelemetryUploadRecord(BaseModel):
    upload_id: str
    app_id: str
    organization_id: str
    filename: str
    file_format: str
    size_bytes: int
    records_parsed: int
    parse_errors: int = 0
    uploaded_at: datetime = Field(default_factory=lambda: datetime.now(tz=UTC))


class OnboardingAuditLog(BaseModel):
    audit_id: str
    organization_id: str
    app_id: str | None = None
    actor: str
    action: str
    detail: str
    created_at: datetime = Field(default_factory=lambda: datetime.now(tz=UTC))
