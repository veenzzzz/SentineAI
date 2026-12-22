# SentinelAI — Progress & Advanced Feature Status

## Base Roadmap (Phases 1–7)

| Phase | Scope | Status |
| ----- | ----- | ------ |
| Phase 1 | Repository, FastAPI backend, Pydantic Settings, Gemini wrapper, Docker, pytest | Complete |
| Phase 2 | 5 simulated microservices, fault injection, OTel/Prometheus/Loki/Tempo/Grafana | Complete |
| Phase 3 | Isolation Forest, XGBoost classifier, Holt time-series, Graph RCA ranking | Complete |
| Phase 4 | LangGraph 5-agent investigation workflow with read-only tool audit trail | Complete |
| Phase 5 | Human-approved allowlisted recovery, verification checks, 11-field IncidentReport | Complete |
| Phase 6 | React + TypeScript + Recharts AIOps dashboard & live analytics | Complete |
| Phase 7 | End-to-end lifecycle tests, combined eval runner, engineering documentation | Complete |

## Advanced Feature Enhancements (1–14)

| # | Feature | Implementation Status & Location |
| - | ------- | -------------------------------- |
| 1 | Advanced Anomaly Detection | Complete — `ml_engine/advanced_detection.py`, `server/advancedEngines.ts` (`GET /api/v1/advanced/detection`) |
| 2 | Advanced Root Cause Analysis | Complete — `ml_engine/rca_ranker.py`, `server/mlRuntime.ts`, `TopologyView.tsx` |
| 3 | Advanced Multi-Agent Investigation | Complete — `agents/`, `server/agentRunner.ts`, cross-validated evidence & audit log |
| 4 | Predictive Incident Prevention | Complete — `predict_resource_exhaustion()` + live `kind: "prediction"` warnings distinct from confirmed incidents |
| 5 | Live Service Dependency Map | Complete — Interactive React Flow (`@xyflow/react`) topology in `src/components/TopologyView.tsx` |
| 6 | Incident Timeline Reconstruction | Complete — `reconstructTimeline()` + interactive timeline in `src/components/OperationsView.tsx` |
| 7 | Chaos Engineering Simulator | Complete — 7 predefined isolated scenarios (`POST /api/v1/advanced/chaos/run`) in `src/components/OperationsView.tsx` |
| 8 | Deployment Impact Analysis | Complete — `deployments/tracker.py`, `server/advancedEngines.ts` with explicit non-causal disclaimer |
| 9 | Self-Learning Incident Knowledge Base | Complete — `knowledge_base/store.py` (`PostgresKnowledgeStore`, `QdrantKnowledgeStore`, `InMemoryKnowledgeStore`) + live synced KB in `src/components/KnowledgeAndChatView.tsx` |
| 10 | Human-Approved Automated Recovery | Complete — `agents/recovery.py`, `server/recoveryManager.ts`, `src/components/RecoveryView.tsx` |
| 11 | Natural Language Incident Investigation | Complete — `POST /api/v1/investigate/ask` (grounded Gemini or deterministic) in `src/components/KnowledgeAndChatView.tsx` |
| 12 | Automated PDF Postmortem Reports | Complete — `reports/pdf_generator.py` (ReportLab) + client-side `jspdf` export in `src/components/EvaluationReportsView.tsx` |
| 13 | Advanced Evaluation Dashboard | Complete — `GET /api/v1/advanced/evaluation` + `src/components/EvaluationReportsView.tsx` |
| 14 | Dashboard Enhancements | Complete — Added Topology, Chaos/Timeline/Deployments, Knowledge & NL Query, Evaluation & PDF Reports tabs, and inter-agent cross-validation panel |

## FastAPI Unified Routes

- `backend/api/routes/advanced.py` is mounted in `backend/main.py` exposing `/api/v1/advanced/detection`, `/api/v1/advanced/knowledge`, `/api/v1/advanced/deployments`, `/api/v1/advanced/deployments/correlate`, and `/api/v1/advanced/postmortem/sections` in Swagger docs (`/docs`).
- Verified by `tests/test_advanced_api.py` (41 total pytest test cases before onboarding).

## Application Onboarding & Integration System

| Phase | Scope | Status |
| ----- | ----- | ------ |
| Phase 1 | Application registration, Pydantic models, PostgreSQL migration (`001_onboarding_schema.sql`), FastAPI `/api/v1/applications` routes, preview store, tests | Complete |
| Phase 2 | Organization management & tenant authorization middleware | Complete |
| Phase 3 | Application credentials (SHA-256 hashing, rotation, revocation, rate limiting) | Complete |
| Phase 4 | Log file upload & parsing (`.log`, `.txt`, `.json`, `.jsonl`, preview, validation) | Complete |
| Phase 5 | OpenTelemetry ingestion endpoint & collector setup | Complete |
| Phase 6 | Authenticated REST API ingestion (`/api/v1/ingest/*`) & Docker integration guides | Complete |
| Phase 7 | Automatic service discovery & manual dependency corrections | Complete |
| Phase 8 | Application-specific health monitoring & isolated SentinelAI processing | Complete |
| Phase 9 | Frontend onboarding & management dashboard (Applications section) | Complete |
| Phase 10 | Integration testing, security validation & setup documentation | Complete |

### Onboarding Phase 1 Files Added/Modified
- `onboarding/__init__.py`, `onboarding/models.py`, `onboarding/service.py`
- `onboarding/migrations/001_onboarding_schema.sql`
- `backend/api/routes/applications.py` (mounted in `backend/main.py`)
- `tests/test_onboarding_phase1.py` (44 total pytest test cases after Phase 1)
- Preview mirror: `server/onboardingStore.ts`, `server.ts`

### Onboarding Phase 2 Files Added/Modified
- `onboarding/models.py`, `onboarding/service.py` (organization CRUD, duplicate slug checks, cascade delete, audit log clamping, parameterized Postgres queries)
- `onboarding/migrations/002_organizations_phase2.sql` (adds `description`, `updated_at`, and audit log tenant index)
- `backend/middleware/__init__.py`, `backend/middleware/tenant.py` (`resolve_tenant_context`, `verify_org_path_access`, `validate_tenant_id`)
- `backend/api/routes/organizations.py` (mounted in `backend/main.py`), updated `backend/api/routes/applications.py`
- `tests/test_onboarding_phase2.py` (50 total pytest test cases after Phase 2)
- Preview mirror: `server/tenantMiddleware.ts`, `server/onboardingStore.ts`, `server.ts`

### Onboarding Phase 3 Files Added/Modified
- `onboarding/credentials.py` (CSPRNG `sai_*` keys, SHA-256 hash-only storage, constant-time `hmac.compare_digest` verification, rotation, revocation, sliding-window rate limiter, parameterized Postgres adapter)
- `onboarding/migrations/003_credentials_phase3.sql` (credential labels, usage timestamps, hash lookup indexes)
- `backend/middleware/auth.py` (`require_ingestion_auth`, `X-API-Key` / `Authorization: Bearer`, `X-Application-ID` binding, `429` headers)
- `backend/api/routes/credentials.py` (mounted in `backend/main.py`), cascade purge in `applications.py` and `organizations.py`
- `tests/test_onboarding_phase3.py` (57 total pytest test cases after Phase 3)
- Preview mirror: `server/credentialStore.ts`, `server/authMiddleware.ts`, `server.ts`

### Onboarding Phases 4–10 Files Added/Modified
- `onboarding/log_parser.py`, `onboarding/integrations.py`, `onboarding/telemetry.py`
- `onboarding/migrations/004_telemetry_discovery_phase4_8.sql`
- `backend/api/routes/ingestion.py` (mounted in `backend/main.py`)
- `tests/test_onboarding_e2e.py` (**65** total pytest test cases across the suite)
- `docs/onboarding.md`
- Preview mirror: `server/logParser.ts`, `server/integrationGuides.ts`, `server/telemetryStore.ts`, `server.ts`
- Frontend dashboard: `src/components/ApplicationsView.tsx`, updated `src/App.tsx` and `src/types.ts`

## Intelligent Alerting & Notification Management

| Phase | Scope | Status |
| ----- | ----- | ------ |
| Phase 1 | Alerting schema (`005_alerting_schema.sql`), `NotificationService`, delivery tracker, idempotency, real incident hook, `EmailProvider` | Complete |
| Phase 2 | Slack, Microsoft Teams & generic webhook integrations (SSRF checks & HMAC signatures) | Complete |
| Phase 3 | Configurable alert rules, deduplication, grouping, cooldown & maintenance windows | Complete |
| Phase 4 | Escalation policies, acknowledgement, assignment, comments & resolution workflows | Complete |
| Phase 5 | Frontend alerting & notification pages (Settings, Rules, Escalations, History, Details) | Complete |
| Phase 6 | Security hardening, mocked-provider test suite, docs & end-to-end verification | Complete |

### Alerting Phase 1 Files Added/Modified
- `alerting/__init__.py`, `alerting/models.py`, `alerting/providers.py`, `alerting/service.py`
- `alerting/migrations/005_alerting_schema.sql` (defines all 10 alerting tables)
- `backend/api/routes/alerting.py` (mounted in `backend/main.py`)
- Updated `backend/api/routes/ingestion.py` (non-blocking real-incident notification dispatch)
- `tests/test_alerting_phase1.py` (71 total pytest test cases after Phase 1)
- Preview mirror: `server/alertingStore.ts`, `server.ts`

### Alerting Phase 2 Files Added/Modified
- `alerting/providers.py` (`validate_webhook_url` SSRF & host allowlist protection, no-redirect HTTP helper, `sign_webhook_payload`/`verify_webhook_signature`, `SlackProvider` Block Kit, `TeamsProvider` Adaptive Card v1.4, `WebhookProvider` event filtering)
- `alerting/service.py` (registers all 4 providers, write-only URL/signing secret masking, skips unsubscribed webhook events)
- `backend/api/routes/alerting.py` (`GET /api/v1/alerts/webhooks/spec`)
- `tests/test_alerting_phase2.py` (78 total pytest test cases after Phase 2)
- Preview mirror: `server/alertingStore.ts`, `server.ts`

### Alerting Phase 3 Files Added/Modified
- `alerting/rules.py` (`NotificationRuleService`, `MaintenanceWindowService`, `AlertDeduplicationService`, `evaluate_threshold`)
- `alerting/models.py` (rule, evaluation, maintenance window schemas, extended metrics summary)
- `alerting/service.py` (maintenance suppression & cooldown grouping audit trail, `evaluate_and_dispatch`, event status filter)
- `backend/api/routes/alerting.py` (`/rules`, `/rules/{rule_id}`, `/rules/evaluate`, `/maintenance`, `/maintenance/{window_id}`)
- `tests/test_alerting_phase3.py` (85 total pytest test cases after Phase 3)
- Preview mirror: `server/alertingStore.ts`, `server.ts`

### Alerting Phase 4 Files Added/Modified
- `alerting/escalations.py` (`EscalationService`, `PreferencesService`, multi-level deduped triggers, ack/investigating/resolved workflow)
- `alerting/models.py` (escalation policy/step/history, alert action/acknowledgement, and preferences schemas)
- `alerting/service.py` (`run_escalation_tick`, enriched `get_event_detail` with workflow state, actions, and escalation history)
- `backend/api/routes/alerting.py` (`/escalations/policies`, `/escalations/run`, `/escalations/history`, `/events/{event_id}/actions`, `/preferences`)
- `tests/test_alerting_phase4.py` (**92** total pytest test cases across the suite)
- Preview mirror: `server/alertingStore.ts`, `server.ts`

### Alerting Phase 5 Files Added/Modified
- `src/components/AlertingView.tsx` (organization scope switcher, live summary metrics strip, tabbed navigation)
- `src/components/alerting/api.ts` (typed `/api/v1/alerts/*` client, safe URL/date/status helpers)
- `src/components/alerting/AlertHistoryTab.tsx` (filters, dispatch form, notification details panel, delivery attempts, ack/investigating/resolve workflow, action & escalation history)
- `src/components/alerting/NotificationSettingsTab.tsx` (Email/Slack/Teams/Webhook channel CRUD with write-only secret fields, test notification action, severity routing preferences, webhook signature spec)
- `src/components/alerting/AlertRulesTab.tsx` (configurable threshold rule CRUD and interactive metric evaluator)
- `src/components/alerting/MaintenanceTab.tsx` (scheduled maintenance suppression windows with scope filters and active/ended state)
- `src/components/alerting/EscalationsTab.tsx` (multi-step escalation policy CRUD, escalation runner, deduplicated escalation history)
- Updated `src/App.tsx` and `src/types.ts` (added `Alerts` section under `Respond` and alerting TypeScript types)

### Alerting Phase 6 Files Added/Modified
- Hardened `alerting/service.py` and `server/alertingStore.ts` (nonce-based Encrypt-then-MAC `enc_v2` secret wrapping with CSPRNG fallback, tenant-namespaced idempotency keys, sliding-window rate limiter helper)
- Hardened `alerting/providers.py` (CRLF header stripping, SMTP host validation, safe URI checks on plain-text emails)
- Updated `server.ts` (per-org `429` rate limiting on alert dispatch and channel test routes)
- Fixed `ProviderDeliveryResult` keyword argument in `tests/test_alerting_phase1.py`
- Added `tests/test_alerting_e2e.py` (mocked multi-channel lifecycle, HMAC, SSRF, tamper rejection, cross-tenant idempotency isolation)
- Added `docs/alerting.md`



## Running Locally on Windows PowerShell

```powershell
cd sentinel-ai
uv sync --python 3.12
# Optional advanced extras (Qdrant client, psycopg, ReportLab)
uv sync --python 3.12 --extra advanced

# Run all unit + integration + advanced feature tests
uv run pytest -v

# Run full evaluation benchmark
uv run python -m experiments.run_full_evaluation

# Optional: start PostgreSQL & Qdrant via Compose profile
docker compose --profile advanced up -d
```
