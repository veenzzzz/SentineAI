-- SentinelAI Telemetry Ingestion, Discovery & Isolated Incidents
-- Migration: 004_telemetry_discovery_phase4_8.sql

CREATE TABLE IF NOT EXISTS ingested_logs (
    log_id TEXT PRIMARY KEY,
    app_id TEXT NOT NULL REFERENCES applications(app_id) ON DELETE CASCADE,
    organization_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
    service_name TEXT,
    level TEXT NOT NULL,
    message TEXT NOT NULL,
    is_error BOOLEAN NOT NULL DEFAULT FALSE,
    source TEXT NOT NULL DEFAULT 'api',
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ingested_logs_app_time
    ON ingested_logs (organization_id, app_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS ingested_metrics (
    metric_id TEXT PRIMARY KEY,
    app_id TEXT NOT NULL REFERENCES applications(app_id) ON DELETE CASCADE,
    organization_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
    service_name TEXT,
    metric_name TEXT NOT NULL,
    metric_value DOUBLE PRECISION NOT NULL,
    unit TEXT NOT NULL DEFAULT '',
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ingested_metrics_app_name
    ON ingested_metrics (organization_id, app_id, metric_name, recorded_at DESC);

CREATE TABLE IF NOT EXISTS ingested_traces (
    span_record_id TEXT PRIMARY KEY,
    app_id TEXT NOT NULL REFERENCES applications(app_id) ON DELETE CASCADE,
    organization_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
    trace_id TEXT NOT NULL,
    span_id TEXT NOT NULL,
    parent_span_id TEXT,
    service_name TEXT NOT NULL,
    downstream_service TEXT,
    operation TEXT NOT NULL,
    duration_ms DOUBLE PRECISION NOT NULL,
    status TEXT NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ingested_traces_app_trace
    ON ingested_traces (organization_id, app_id, trace_id);

CREATE TABLE IF NOT EXISTS ingested_events (
    event_id TEXT PRIMARY KEY,
    app_id TEXT NOT NULL REFERENCES applications(app_id) ON DELETE CASCADE,
    organization_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
    service_name TEXT,
    event_type TEXT NOT NULL,
    message TEXT NOT NULL,
    version TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
