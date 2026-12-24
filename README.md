# SentinelAI — Autonomous AI Incident Investigator

SentinelAI is a multi-tenant AIOps platform for detecting anomalies, tracing root causes across microservices, running evidence-backed multi-agent investigations, coordinating human-approved recovery, and managing intelligent incident alerting.

This repository contains both:

1. **Interactive Web Workbench (root)** — Express + Vite + React + TypeScript dashboard running on port `3000`, with a live preview API mirroring the backend modules.
2. **Exportable Python Platform (`sentinel-ai/`)** — Python 3.12 / FastAPI backend, ML engines, LangGraph multi-agent workflow, multi-tenant onboarding, alerting module, SQL migrations, Docker Compose observability stack, and `pytest` suites.

---

## Architecture Overview

```mermaid
flowchart LR
    UI["React Dashboard\n(Vite + Tailwind + React Flow)"]
    API["API Layer\nFastAPI (/api/v1) or Express Preview"]
    AUTH["Auth, RBAC & Tenant Guard\nBearer tokens (scrypt + HMAC) + Org Membership"]
    INGEST["Ingestion API\nX-API-Key hashed app credentials"]

    subgraph CORE["Core Engines"]
        ML["ML & RCA Engine\nIsolation Forest · XGBoost · Holt · Graph RCA"]
        AGENTS["Multi-Agent Investigator\n5-step workflow + human-approved recovery"]
        ONBOARD["Onboarding & Discovery\nOrgs · Apps · Log Parser · Health"]
        ALERT["Intelligent Alerting\nRules · Maintenance · Escalations · Dedupe"]
    end

    STORE["Persistence & Telemetry\nPostgreSQL migrations (001–006) · In-memory preview"]
    NOTIFY["Outbound Channels\nSMTP · Slack · Teams · HMAC Webhooks"]

    UI -->|"Authorization: Bearer"| API
    API --> AUTH
    API --> INGEST
    AUTH --> CORE
    INGEST --> ONBOARD
    INGEST --> ML
    ONBOARD --> STORE
    ML --> AGENTS
    ML --> ALERT
    AGENTS --> ALERT
    ALERT --> STORE
    ALERT --> NOTIFY
```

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

## Authentication, RBAC & Tenant Isolation

In the Python FastAPI backend (`sentinel-ai/`), dashboard users and machine ingestion clients use separate authentication mechanisms:

- **Dashboard user authentication (`/api/v1/auth/*`)**:
  - `POST /api/v1/auth/register` — registers a user with salted `scrypt` password hashing (never returns passwords or hashes) and blocks self-registration into an already-existing organization.
  - `POST /api/v1/auth/login` — verifies credentials in constant time and issues a signed, revocable server-side Bearer token.
  - `POST /api/v1/auth/logout` — revokes the current session token immediately server-side.
  - `GET /api/v1/auth/me` — returns the signed-in user profile and server-side organization memberships.
  - `POST / GET /api/v1/auth/organizations/{org_id}/members` — manages organization roles (`viewer`, `responder`, `admin`); adding/updating members requires the `admin` role in that specific organization.
- **Tenant & role enforcement (`backend/middleware/tenant.py`)**:
  - When `Authorization: Bearer <token>` is supplied, identity, `user_id`, and `role` come exclusively from the verified session. Claiming another organization via `X-Organization-ID` or query parameters returns `403`.
  - Destructive/admin organization actions (`PATCH` / `DELETE /api/v1/organizations/{org_id}`) verify the `admin` role against the target path organization.
  - **Fail-closed in staging/production**: `SENTINEL_REQUIRE_AUTH` defaults to `true` whenever `APP_ENV` is `staging` or `production`, rejecting unauthenticated requests with `401`. In local `development`/`test`, header/query scoping remains available unless `SENTINEL_REQUIRE_AUTH=true`.
- **Telemetry ingestion (`/api/v1/ingest/*`)**: Authenticated via hashed application API keys (`X-API-Key`).
- **Database schema**: `sentinel-ai/onboarding/migrations/006_user_auth_rbac.sql` defines `users`, `organization_memberships`, and `user_sessions`.
- **Preview workbench note**: The Express preview server (`server.ts`) uses in-memory stores for rapid UI exploration and is not wired to the Python auth service. Use the FastAPI backend with `SENTINEL_REQUIRE_AUTH=true` (and persistent PostgreSQL storage) for any publicly reachable deployment.

---

## Repository Structure

```text
.
├── .github/workflows/ci.yml   # GitHub Actions CI (ruff, pytest, typecheck, build)
├── LICENSE                    # MIT License
├── server.ts                  # Express server + Vite dev middleware (port 3000)
├── server/                    # Live preview stores (simulator, ML, agents, onboarding, alerting)
├── src/
│   ├── App.tsx                # Sidebar layout & navigation
│   ├── types.ts               # Shared TypeScript interfaces
│   └── components/            # Dashboard views including AlertingView & ApplicationsView
│       └── alerting/          # Alerting tab modules & API helper
├── sentinel-ai/               # Exportable Python 3.12 / FastAPI platform
│   ├── alerting/              # Providers, rules, escalations, service, 005_alerting_schema.sql
│   ├── onboarding/            # Tenant, credential, log parser, discovery, 001–004 & 006 SQL migrations
│   ├── agents/                # Investigation workflow, recovery & verification
│   ├── ml_engine/             # Anomaly detection, classification, forecasting & graph RCA
│   ├── backend/               # FastAPI factory, auth/RBAC middleware & /api/v1 routes
│   ├── microservices/         # 5 simulated e-commerce services & fault injector
│   ├── telemetry/             # OTel collector & telemetry schemas
│   ├── tests/                 # Automated pytest suites (including test_user_auth_rbac.py)
│   └── docs/                  # Architecture, onboarding, alerting & progress docs
└── .env.example               # Environment variable template (no real secrets)
```

---

## Installation & Quick Start

### Prerequisites

- **Web Workbench**: Node.js `22+` and `npm`
- **Python Backend**: Python `3.12` and [`uv`](https://docs.astral.sh/uv/)
- **Optional Stack**: Docker Desktop / Docker Compose

### Web Workbench (root)

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables
cp .env.example .env

# 3. Start development server on http://127.0.0.1:3000
npm run dev
```

#### Production Build & Startup

`package.json` compiles both the Vite frontend (`dist/`) and the Node.js Express server bundle (`dist-server/server.mjs`) via `esbuild` so production startup runs cleanly on Node.js without needing `tsx` or experimental TypeScript stripping:

```bash
npm run typecheck   # TypeScript type-checking (tsc --noEmit)
npm run build       # Builds dist/ and dist-server/server.mjs
npm start           # Runs: node dist-server/server.mjs
```

> Note: `npm run lint` currently aliases `tsc --noEmit` (type checking), not a separate ESLint ruleset.

### Python Backend (`sentinel-ai/`)

```bash
cd sentinel-ai
uv sync --python 3.12 --group dev
cp .env.example .env

# Lint & run automated tests
uv run ruff check backend tests alerting onboarding
uv run pytest -v

# Start FastAPI server (OpenAPI docs at /docs)
uv run uvicorn backend.main:app --reload --host 0.0.0.0 --port 8000

# Optional: full microservices + observability stack via Docker Compose
docker compose up --build -d
```

For Windows PowerShell instructions, see [`sentinel-ai/README.md`](sentinel-ai/README.md).

---

## Troubleshooting

| Issue | Likely Cause | Fix |
| ----- | ------------ | --- |
| `node server.ts` fails in production | Older Node or missing TypeScript stripping | Run `npm run build` first, then `npm start` (runs `node dist-server/server.mjs`). |
| Port `3000` or `8000` already in use | Another process is bound to the port | Stop the existing process or pass `--port 8001` to `uvicorn`. |
| `401 Unauthorized` on Python API routes | `APP_ENV=staging`/`production` or `SENTINEL_REQUIRE_AUTH=true` without a Bearer token | Register/sign in via `POST /api/v1/auth/login` and send `Authorization: Bearer <token>`. |
| `403 Forbidden` on `/api/v1/organizations` or `/api/v1/alerts` | Caller does not belong to the requested organization or lacks `admin` role | Pass an organization ID the user belongs to, or have an org admin grant membership via `POST /api/v1/auth/organizations/{org_id}/members`. |
| Investigations run without live Gemini responses | `GEMINI_API_KEY` is unset | Add `GEMINI_API_KEY` to `.env` (server-side only) and restart the server. |
| Emails / Slack / Teams webhooks aren't actually delivered | Safe capture mode is enabled by default | Set `SENTINEL_ENABLE_LIVE_SMTP=true` (with SMTP settings) or `SENTINEL_ENABLE_LIVE_WEBHOOKS=true` to enable real outbound delivery. |
| Local `http://` webhook rejected | HTTPS-only SSRF protection | Set `SENTINEL_ALLOW_HTTP_WEBHOOKS=true` strictly for local testing. |

---

## Environment Variables

| Variable | Required | Purpose |
| -------- | -------- | ------- |
| `GEMINI_API_KEY` | Optional | Enables live Gemini reasoning for investigations and Q&A probes (server-side only). |
| `APP_URL` | Optional | Base public URL where the web app is hosted. |
| `AUTH_TOKEN_SECRET` | **Required in prod** | HMAC signing key for Python backend dashboard session tokens. Uses a per-process random fallback if unset. |
| `SENTINEL_REQUIRE_AUTH` | Optional (`false` dev / `true` prod) | Forces Bearer token authentication on tenant and alerting routes. |
| `AUTH_TOKEN_TTL_SECONDS` | Optional (`28800`) | Session token lifetime in seconds (default 8 hours). |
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
| Auth & RBAC (Python) | `POST /api/v1/auth/register`, `POST /api/v1/auth/login`, `POST /api/v1/auth/logout`, `GET /api/v1/auth/me`, `GET/POST /api/v1/auth/organizations/{org_id}/members` |
| Analytics & Ops | `GET /api/v1/analytics/summary`, `GET /api/v1/cluster/status`, `GET /api/v1/advanced/detection` |
| Onboarding | `GET/POST /api/v1/organizations`, `GET/POST /api/v1/applications`, `POST /api/v1/applications/:appId/credentials`, `POST /api/v1/applications/:appId/logs/upload` |
| Ingestion | `POST /api/v1/ingest/otel`, `/logs`, `/metrics`, `/traces`, `/events` |
| Alerting | `GET/POST /api/v1/alerts/channels`, `POST /api/v1/alerts/dispatch`, `GET /api/v1/alerts/events`, `GET/POST /api/v1/alerts/rules`, `POST /api/v1/alerts/rules/evaluate`, `GET/POST /api/v1/alerts/maintenance`, `GET/POST /api/v1/alerts/escalations/policies`, `POST /api/v1/alerts/events/:eventId/actions`, `GET/PUT /api/v1/alerts/preferences`, `GET /api/v1/alerts/webhooks/spec` |

---

## Testing, CI & Deployment Status

- **Automated CI**: [`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on every push and pull request:
  - `python-backend`: `uv run ruff check backend tests alerting onboarding` and `uv run pytest -v` on Python 3.12.
  - `web-workbench`: `npm run typecheck`, `npm run build`, and `node --check dist-server/server.mjs` on Node 22.
- **Verification transparency**: Run the commands above (or view the GitHub Actions run status) before treating any suite as passing in your target environment. README descriptions reflect implemented code, not independent cloud test runs.
- **Deployment status**: This repository is public source code with Docker Compose, a production Dockerfile (`sentinel-ai/Dockerfile`), and a Render Blueprint (`render.yaml` for a persistent Node.js workbench plus separate Python FastAPI service) — **no permanent public live demo URL is currently claimed**. Once deployed, add the live URL to the GitHub repository **About** section.

---

## Screenshots

Dashboard screenshots have not been committed yet. Capture real screenshots of the running dashboard and add them under `docs/screenshots/` (for example: `overview.png`, `service-map.png`, `investigations.png`, and `alerting.png`), then embed them here.

---

## GitHub Repository Presentation Checklist

- Rename the GitHub repository from `SentineAI` to `SentinelAI` for naming consistency.
- Add repository topics in GitHub **About**: `agentic-ai`, `machine-learning`, `fastapi`, `langgraph`, `aiops`, `observability`.
- Add the live deployment URL to the **About** panel once deployed publicly.
- Push `.github/workflows/ci.yml` and confirm both CI jobs pass on GitHub Actions.
- Close/resolve any historical GitHub Secret Scanning alerts from earlier dummy test keys after verifying the current branch is clean.

---

## Security Highlights

- Dashboard user auth enforces salted `scrypt` password hashing, signed revocable Bearer tokens, RBAC (`viewer` / `responder` / `admin`), and server-side tenant membership verification (fail-closed in `staging`/`production`).
- All private API keys, SMTP credentials, webhook URLs, and signing secrets stay server-side and are write-only in notification responses.
- Outbound webhook URLs enforce HTTPS-only by default, block loopback/private/link-local addresses, reject embedded credentials, and disable redirects.
- Generic webhooks sign raw JSON bodies with HMAC-SHA256 (`X-Sentinel-Signature: t=<ts>,v1=<hex>`) for constant-time verification.
- Alerting routes isolate idempotency keys per tenant and apply per-organization rate limits on dispatch and test routes.

---

## License

Released under the [MIT License](LICENSE).

---

## Documentation

- [`sentinel-ai/README.md`](sentinel-ai/README.md) — Python backend phases & PowerShell setup
- [`sentinel-ai/docs/onboarding.md`](sentinel-ai/docs/onboarding.md) — Application onboarding & ingestion guide
- [`sentinel-ai/docs/alerting.md`](sentinel-ai/docs/alerting.md) — Alerting architecture, webhook signing & security guide
- [`sentinel-ai/docs/PROGRESS.md`](sentinel-ai/docs/PROGRESS.md) — Full phase-by-phase implementation status
