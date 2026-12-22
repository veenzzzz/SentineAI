-- SentinelAI Multi-Tenant Organizations & Audit Indexing
-- Migration: 002_organizations_phase2.sql

ALTER TABLE organizations
    ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';

ALTER TABLE organizations
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_audit_logs_org_created
    ON onboarding_audit_logs (organization_id, created_at DESC);
