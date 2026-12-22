-- SentinelAI Application Onboarding & Multi-Tenant Schema
-- Migration: 001_onboarding_schema.sql

CREATE TABLE IF NOT EXISTS organizations (
    org_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS applications (
    app_id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
    organization_name TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    application_type TEXT NOT NULL,
    language TEXT NOT NULL,
    framework TEXT NOT NULL DEFAULT 'none',
    environment TEXT NOT NULL CHECK (environment IN ('development', 'staging', 'production')),
    architecture TEXT NOT NULL CHECK (architecture IN ('monolithic', 'microservices')),
    connection_status TEXT NOT NULL DEFAULT 'not_configured'
        CHECK (connection_status IN (
            'not_configured',
            'awaiting_telemetry',
            'connected',
            'receiving_telemetry',
            'connection_error',
            'disconnected'
        )),
    last_telemetry_at TIMESTAMPTZ,
    received_records_count INTEGER NOT NULL DEFAULT 0,
    discovered_services_count INTEGER NOT NULL DEFAULT 0,
    alert_thresholds JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_applications_org_id ON applications(organization_id);

CREATE TABLE IF NOT EXISTS application_credentials (
    credential_id TEXT PRIMARY KEY,
    app_id TEXT NOT NULL REFERENCES applications(app_id) ON DELETE CASCADE,
    organization_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
    key_prefix TEXT NOT NULL,
    key_hash TEXT NOT NULL, -- SHA-256 hex digest only; never store plaintext keys
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_credentials_app_id ON application_credentials(app_id);

CREATE TABLE IF NOT EXISTS discovered_services (
    service_id TEXT PRIMARY KEY,
    app_id TEXT NOT NULL REFERENCES applications(app_id) ON DELETE CASCADE,
    organization_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
    service_name TEXT NOT NULL,
    version TEXT,
    environment TEXT,
    host_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    dependencies JSONB NOT NULL DEFAULT '[]'::jsonb,
    manually_corrected BOOLEAN NOT NULL DEFAULT FALSE,
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (app_id, service_name)
);

CREATE TABLE IF NOT EXISTS telemetry_uploads (
    upload_id TEXT PRIMARY KEY,
    app_id TEXT NOT NULL REFERENCES applications(app_id) ON DELETE CASCADE,
    organization_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    file_format TEXT NOT NULL CHECK (file_format IN ('log', 'txt', 'json', 'jsonl')),
    size_bytes INTEGER NOT NULL,
    records_parsed INTEGER NOT NULL DEFAULT 0,
    parse_errors INTEGER NOT NULL DEFAULT 0,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS onboarding_audit_logs (
    audit_id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
    app_id TEXT REFERENCES applications(app_id) ON DELETE SET NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    detail TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
