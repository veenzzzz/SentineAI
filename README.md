# SentinelAI — Autonomous AI Incident Investigator

SentinelAI is a multi-tenant AIOps platform for detecting anomalies, tracing root causes across microservices, running evidence-backed multi-agent investigations, coordinating human-approved recovery, and managing intelligent incident alerting.

This repository contains both:

1. **Interactive Web Workbench (root)** — Express + Vite + React + TypeScript dashboard running on port `3000`, with a live preview API mirroring the backend modules.
2. **Exportable Python Platform (`sentinel-ai/`)** — Python 3.12 / FastAPI backend, ML engines, LangGraph multi-agent workflow, multi-tenant onboarding, alerting module, SQL migrations, Docker Compose observability stack, and `pytest` suites.

---

## Key Capabilities

- **Cluster Monitoring & Service Map**: Real-time health overview, 5 simulated microservices, interactive dependency graph (`@xyflow/react`), chaos scenarios, deployment correlation, and incident timeline reconstruction.
- **Signals, ML & Root Cause Analysis**: Isolation Forest anomaly detection, XGBoost failure classification, Holt time-series forecasting with anomaly bands, predictive warnings, and graph-based RCA ranking.
- **Multi-Agent Investigations & Recovery**: 5-step investigation workflow with read-only tool audit trails, human-approved allowlisted recovery actions, post-recovery verification checks, incident knowledge base, natural-language Q&A, and PDF postmortem export (`jspdf` / ReportLab).
- **Multi-Tenant Application Onboarding (Phases 1–10)**: Organization management, application registration, hashed API credentials with rotation and revocation, log upload/parsing (`.log`, `.txt`, `.json`, `.jsonl`), OpenTelemetry/Docker/REST integration guides, automatic service discovery, and isolated health monitoring.
- **Intelligent Alerting & Notification Management (Phases 1–6)**:
  - **Channels**: Email (SMTP), Slack (Block Kit), Microsoft Teams (Adaptive Card v1.4), and generic HTTPS webhooks with HMAC-SHA256 signing (`X-Sentinel-Signature`).
  - **Alert Rules & Suppression**: Configurable threshold rules (`gt`/`gte`/`lt`/`lte`/`eq`), cooldown-based grouping/deduplication, and scheduled maintenance windows with full audit logging.
  - **Escalations & Workflows**: Multi-level escalation ladders (stops on acknowledge/resolve), alert assignment, comments, status tracking, and severity-based routing preferences.
  - **Dashboard Pages**: **Alerts** section with **Alert history** (+ notification details drawer), **Notification settings**, **Alert rules**, **Maintenance**, and **Escalations** tabs.

---

## Repository Structure

```text
.
├── server.ts                  # Express server + Vite middleware (port 3000)
├── server/                    # Live preview stores (simulator, ML, agents, onboarding, alerting)
├── src/
│   ├── App.tsx                # Sidebar layout & navigation
│   ├── types.ts               # Shared TypeScript interfaces
│   └── components/            # Dashboard views including AlertingView & ApplicationsView
│       └── alerting/          # Alerting tab modules & API helper
├── sentinel-ai/               # Exportable Python 3.12 / FastAPI platform
│   ├── alerting/              # Providers, rules, escalations, service, 005_alerting_schema.sql
│   ├── onboarding/            # Tenant, credential, log parser, discovery, 001–004 SQL migrations
│   ├── agents/                # Investigation workflow, recovery & verification
│   ├── ml_engine/             # Anomaly detection, classification, forecasting & graph RCA
│   ├── backend/               # FastAPI factory, middleware & /api/v1 routes
│   ├── microservices/         # 5 simulated e-commerce services & fault injector
│   ├── telemetry/             # OTel collector & telemetry schemas
│   ├── tests/                 # Automated pytest suites
│   └── docs/                  # Architecture, onboarding, alerting & progress docs
└── .env.example               # Environment variable template (no real secrets)
```

---

## Quick Start — Web Workbench

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment variables

Copy `.env.example` to `.env` and fill in values as needed:

```bash
cp .env.example .env
```

### 3. Run the development server

```bash
npm run dev
```

Open `http://127.0.0.1:3000`. Use **Export ZIP** in the top header to download the standalone `sentinel-ai/` Python package.

### 4. Type-check and build

```bash
npm run lint
npm run build
```

---

## Quick Start — Python Backend (`sentinel-ai/`)

```bash
cd sentinel-ai
uv sync --python 3.12
cp .env.example .env

# Run automated tests
uv run pytest -v

# Start FastAPI server (OpenAPI docs at /docs)
uv run uvicorn backend.main:app --reload --host 0.0.0.0 --port 8000

# Optional: full microservices + observability stack via Docker Compose
docker compose up --build -d
```

For Windows PowerShell instructions, see `sentinel-ai/README.md`.

---

## Environment Variables

| Variable | Required | Purpose |
| -------- | -------- | ------- |
| `GEMINI_API_KEY` | Optional | Enables live Gemini reasoning for investigations and Q&A probes (server-side only). |
| `APP_URL` | Optional | Base public URL where the web app is hosted. |
| `ALERT_SECRET_KEY` | Recommended in prod | Server-side master key for authenticated wrapping of notification channel secrets. Uses a per-process random fallback if unset. |
| `SENTINEL_ENABLE_LIVE_SMTP` | Optional (`false`) | Set to `true` to send live SMTP emails (defaults to safe capture mode). |
| `SMTP_HOST`, `SMTP_USERNAME`, `SMTP_PASSWORD` | Optional | SMTP relay settings when live email delivery is enabled. |
| `SENTINEL_ENABLE_LIVE_WEBHOOKS` | Optional (`false`) | Set to `true` to send live Slack/Teams/Webhook HTTP POST requests. |
| `SENTINEL_ALLOW_HTTP_WEBHOOKS` | Optional (`false`) | Permits `http://` webhook URLs for local testing only. |
| `SENTINEL_ALLOW_CUSTOM_WEBHOOK_HOSTS` | Optional (`false`) | Relaxes Slack/Teams host allowlists when explicitly needed. |

---

## Key API Endpoints

| Area | Example Endpoints |
| ---- | ----------------- |
| Health & Meta | `GET /api/v1/health`, `GET /api/v1/system/info`, `POST /api/v1/health/gemini` |
| Analytics & Ops | `GET /api/v1/analytics/summary`, `GET /api/v1/cluster/status`, `GET /api/v1/advanced/detection` |
| Onboarding | `GET/POST /api/v1/organizations`, `GET/POST /api/v1/applications`, `POST /api/v1/applications/:appId/credentials`, `POST /api/v1/applications/:appId/logs/upload` |
| Ingestion | `POST /api/v1/ingest/otel`, `/logs`, `/metrics`, `/traces`, `/events` |
| Alerting | `GET/POST /api/v1/alerts/channels`, `POST /api/v1/alerts/dispatch`, `GET /api/v1/alerts/events`, `GET/POST /api/v1/alerts/rules`, `POST /api/v1/alerts/rules/evaluate`, `GET/POST /api/v1/alerts/maintenance`, `GET/POST /api/v1/alerts/escalations/policies`, `POST /api/v1/alerts/events/:eventId/actions`, `GET/PUT /api/v1/alerts/preferences`, `GET /api/v1/alerts/webhooks/spec` |

> **Preview note**: In the Express workbench, organizations, applications, credentials, telemetry, and alerts are kept in server memory and reset on server restart. Use the PostgreSQL migrations under `sentinel-ai/onboarding/migrations/` and `sentinel-ai/alerting/migrations/` for persistent deployments.

---

## Security Highlights

- All private API keys, SMTP credentials, webhook URLs, and signing secrets stay server-side and are write-only in notification responses.
- Outbound webhook URLs enforce HTTPS-only by default, block loopback/private/link-local addresses, reject embedded credentials, and disable redirects.
- Generic webhooks sign raw JSON bodies with HMAC-SHA256 (`X-Sentinel-Signature: t=<ts>,v1=<hex>`) for constant-time verification.
- Alerting routes require `X-Organization-ID`, isolate idempotency keys per tenant, and apply per-organization rate limits on dispatch and test routes.

---

## Documentation

- [`sentinel-ai/README.md`](sentinel-ai/README.md) — Python backend phases & PowerShell setup
- [`sentinel-ai/docs/onboarding.md`](sentinel-ai/docs/onboarding.md) — Application onboarding & ingestion guide
- [`sentinel-ai/docs/alerting.md`](sentinel-ai/docs/alerting.md) — Alerting architecture, webhook signing & security guide
- [`sentinel-ai/docs/PROGRESS.md`](sentinel-ai/docs/PROGRESS.md) — Full phase-by-phase implementation status
