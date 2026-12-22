-- SentinelAI Intelligent Alerting & Notification Management Schema
-- Migration: 005_alerting_schema.sql
-- Reuses existing organizations(org_id) and applications(app_id) tables.

CREATE TABLE IF NOT EXISTS notification_channels (
    channel_id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
    app_id TEXT REFERENCES applications(app_id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    channel_type TEXT NOT NULL CHECK (channel_type IN ('email', 'slack', 'teams', 'webhook')),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    -- Non-secret routing/display config (e.g. recipients, smtp_host, smtp_port, from_address)
    config JSONB NOT NULL DEFAULT '{}'::jsonb,
    -- Encrypted/protected write-only credential blob (never returned in API responses)
    encrypted_secret TEXT,
    has_secret BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notif_channels_org ON notification_channels (organization_id, channel_type);

CREATE TABLE IF NOT EXISTS webhook_configurations (
    webhook_id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL REFERENCES notification_channels(channel_id) ON DELETE CASCADE,
    organization_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
    endpoint_url TEXT NOT NULL,
    event_types JSONB NOT NULL DEFAULT '[]'::jsonb,
    signing_secret_hash TEXT,
    timeout_seconds INTEGER NOT NULL DEFAULT 5 CHECK (timeout_seconds BETWEEN 1 AND 30),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notification_rules (
    rule_id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
    app_id TEXT REFERENCES applications(app_id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    environment TEXT,
    service_name TEXT,
    severity TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'high', 'critical')),
    metric_type TEXT NOT NULL,
    threshold_operator TEXT NOT NULL CHECK (threshold_operator IN ('gt', 'gte', 'lt', 'lte', 'eq')),
    threshold_value DOUBLE PRECISION NOT NULL,
    evaluation_window_seconds INTEGER NOT NULL DEFAULT 60 CHECK (evaluation_window_seconds >= 0),
    channel_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    notification_frequency_seconds INTEGER NOT NULL DEFAULT 300 CHECK (notification_frequency_seconds >= 0),
    cooldown_seconds INTEGER NOT NULL DEFAULT 300 CHECK (cooldown_seconds >= 0),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notif_rules_org_app ON notification_rules (organization_id, app_id, enabled);

CREATE TABLE IF NOT EXISTS notification_events (
    event_id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
    app_id TEXT REFERENCES applications(app_id) ON DELETE CASCADE,
    incident_id TEXT NOT NULL,
    idempotency_key TEXT NOT NULL UNIQUE,
    event_type TEXT NOT NULL,
    severity TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'high', 'critical')),
    service_name TEXT,
    environment TEXT,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    root_cause_summary TEXT,
    recommended_action TEXT,
    investigation_url TEXT,
    anomaly_details JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'partial', 'failed', 'suppressed', 'grouped')),
    group_key TEXT,
    suppressed_reason TEXT,
    detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notif_events_org_created ON notification_events (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notif_events_incident ON notification_events (organization_id, incident_id);

CREATE TABLE IF NOT EXISTS notification_deliveries (
    delivery_id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL REFERENCES notification_events(event_id) ON DELETE CASCADE,
    channel_id TEXT NOT NULL REFERENCES notification_channels(channel_id) ON DELETE CASCADE,
    organization_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
    channel_type TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'retrying', 'delivered', 'failed')),
    attempt_count INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 4,
    latency_ms DOUBLE PRECISION,
    http_status INTEGER,
    error_message TEXT,
    next_retry_at TIMESTAMPTZ,
    delivered_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notif_deliveries_event ON notification_deliveries (event_id);
CREATE INDEX IF NOT EXISTS idx_notif_deliveries_org_status ON notification_deliveries (organization_id, status);

CREATE TABLE IF NOT EXISTS escalation_policies (
    policy_id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
    app_id TEXT REFERENCES applications(app_id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    min_severity TEXT NOT NULL CHECK (min_severity IN ('info', 'warning', 'high', 'critical')),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS escalation_steps (
    step_id TEXT PRIMARY KEY,
    policy_id TEXT NOT NULL REFERENCES escalation_policies(policy_id) ON DELETE CASCADE,
    organization_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
    step_order INTEGER NOT NULL CHECK (step_order >= 1),
    wait_minutes INTEGER NOT NULL CHECK (wait_minutes >= 0),
    recipient_role TEXT NOT NULL,
    channel_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    UNIQUE (policy_id, step_order)
);

CREATE TABLE IF NOT EXISTS alert_acknowledgements (
    ack_id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL REFERENCES notification_events(event_id) ON DELETE CASCADE,
    organization_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
    incident_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('open', 'acknowledged', 'investigating', 'resolved')),
    assigned_to TEXT,
    actor TEXT NOT NULL,
    comment TEXT NOT NULL DEFAULT '',
    acknowledged_at TIMESTAMPTZ,
    resolved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_alert_acks_org_event ON alert_acknowledgements (organization_id, event_id);

CREATE TABLE IF NOT EXISTS maintenance_windows (
    window_id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
    app_id TEXT REFERENCES applications(app_id) ON DELETE CASCADE,
    service_name TEXT,
    environment TEXT,
    reason TEXT NOT NULL,
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ NOT NULL,
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (ends_at > starts_at)
);

CREATE INDEX IF NOT EXISTS idx_maint_windows_org_time ON maintenance_windows (organization_id, starts_at, ends_at);

CREATE TABLE IF NOT EXISTS notification_preferences (
    preference_id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
    app_id TEXT REFERENCES applications(app_id) ON DELETE CASCADE,
    severity_routing JSONB NOT NULL DEFAULT '{}'::jsonb,
    digest_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    default_email_recipients JSONB NOT NULL DEFAULT '[]'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
