-- SentinelAI Application Credentials Metadata & Lookup Indexes
-- Migration: 003_credentials_phase3.sql

ALTER TABLE application_credentials
    ADD COLUMN IF NOT EXISTS label TEXT NOT NULL DEFAULT 'default';

ALTER TABLE application_credentials
    ADD COLUMN IF NOT EXISTS last_used_at TIMESTAMPTZ;

ALTER TABLE application_credentials
    ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_credentials_key_hash
    ON application_credentials (key_hash);

CREATE INDEX IF NOT EXISTS idx_credentials_org_app
    ON application_credentials (organization_id, app_id);
