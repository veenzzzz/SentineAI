# SentinelAI — Application Onboarding & Integration Guide

This guide explains how external developers and organizations connect their own applications to SentinelAI with strict multi-tenant isolation.

## Security Architecture

- **Tenant Isolation**: Every application belongs to an organization (`org_*`). Requests passing conflicting tenant identifiers across `X-Organization-ID`, query parameters, or JSON bodies are rejected with `403`. Malformed IDs return `422`.
- **Hashed Ingestion Credentials**: Application API keys (`sai_<prefix>_<secret>`) are generated with a CSPRNG, shown **once** on creation or rotation, and stored strictly as SHA-256 hashes. Verification uses constant-time comparison and a sliding-window per-credential rate limiter (`429 Too Many Requests`).
- **Key Separation**: Application ingestion keys are completely separate from `GEMINI_API_KEY`.
- **Log Upload Safety**: Only `.log`, `.txt`, `.json`, and `.jsonl` files up to **5 MB** are accepted. Filenames are sanitized, uploaded content is never executed, and common token/password/API-key patterns are redacted automatically before preview or storage.
- **No Fabricated Telemetry**: Newly registered applications start as `not_configured` with zero services and `Unavailable` metrics until real telemetry arrives.

## Four Integration Methods

1. **OpenTelemetry (Primary)**: `GET /api/v1/applications/{app_id}/integrations/otel?language=python|node|java|dotnet|generic` returns install commands, environment variables, `otel-collector-config.yaml`, and instrumentation snippets forwarding to `POST /api/v1/ingest/otel`.
2. **Docker Compose Overlay**: `GET /api/v1/applications/{app_id}/integrations/docker` generates a non-destructive `docker-compose.sentinel.yml` overlay running the OpenTelemetry Collector alongside your existing containers.
3. **Log File Upload**: Preview with `POST /api/v1/applications/{app_id}/logs/preview`, ingest with `POST /api/v1/applications/{app_id}/logs/upload`, and review past uploads via `GET /api/v1/applications/{app_id}/logs/uploads`.
4. **REST API Ingestion** (authenticated with `X-API-Key` or `Authorization: Bearer`):
   - `POST /api/v1/ingest/logs`
   - `POST /api/v1/ingest/metrics`
   - `POST /api/v1/ingest/traces`
   - `POST /api/v1/ingest/events`

## Automatic Service Discovery & Health Monitoring

- `GET /api/v1/applications/{app_id}/services` returns only services and dependency edges observed in incoming telemetry.
- `PATCH /api/v1/applications/{app_id}/services/{service_id}` lets operators manually rename services or adjust versions and dependencies.
- `GET /api/v1/applications/{app_id}/health` computes real health (`unknown`, `healthy`, `degraded`, `critical`) and triggers isolated threshold incidents while reporting missing metrics as `null` / `Unavailable`.

## Running Tests Locally (Windows PowerShell)

```powershell
cd sentinel-ai
uv run pytest tests/test_onboarding_phase1.py tests/test_onboarding_phase2.py tests/test_onboarding_phase3.py tests/test_onboarding_e2e.py -v
```
