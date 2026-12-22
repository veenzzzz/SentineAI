# SentinelAI – Autonomous AI Incident Investigator

Production-oriented AIOps platform combining machine learning, graph-based root cause analysis, distributed observability, and LangGraph multi-agent reasoning powered by the Gemini API.

> **Status: All 7 Phases Complete (Phase 7 — Integration Testing, Evaluation & Documentation)**
> Full stack, ML models, LangGraph workflow, human-approved recovery, AIOps analytics dashboard, end-to-end tests, and engineering docs are in place.

## Phase 1 Deliverables

- Modular repository layout (`backend/`, `ml_engine/`, `agents/`, `telemetry/`, `microservices/`, `frontend/`, `datasets/`, `experiments/`, `tests/`, `docker/`, `docs/`)
- Python 3.12 dependency specification managed via `uv` (`pyproject.toml`)
- FastAPI application factory (`backend/main.py`) with CORS, `X-Request-ID` tracing middleware, and structured validation error handling
- Pydantic Settings configuration (`backend/core/config.py`) with `SecretStr` handling and `.env.example`
- Structured JSON logging (`backend/core/logging.py`) with API key and Bearer token redaction
- Official `google-genai` integration (`backend/services/gemini_service.py`) with timeout bounds, exponential backoff retries, and honest error propagation
- Health, system metadata, and live Gemini probe routes (`backend/api/routes/health.py`)
- Multi-stage non-root `Dockerfile` and isolated `docker-compose.yml`
- Automated `pytest` test suite covering configuration, secret redaction, API routes, validation, and Gemini service behavior

## Windows PowerShell Quick Start (VS Code)

### 1. Verify prerequisites

```powershell
python --version
uv --version
docker --version
```

### 2. Navigate to the repository and sync dependencies

```powershell
cd sentinel-ai
uv sync --python 3.12
```

This creates `.venv`, installs runtime and dev dependencies, and generates `uv.lock`.

### 3. Configure local environment variables

```powershell
Copy-Item .env.example .env
notepad .env
```

Set `GEMINI_API_KEY` inside `.env` (never commit `.env` to Git).

### 4. Run automated Phase 1 tests and linting

```powershell
uv run pytest
uv run ruff check backend tests
```

### 5. Start the FastAPI server locally

```powershell
uv run uvicorn backend.main:app --reload --host 0.0.0.0 --port 8000
```

Verify endpoints in another PowerShell window:

```powershell
Invoke-RestMethod http://127.0.0.1:8000/api/v1/health
Invoke-RestMethod http://127.0.0.1:8000/api/v1/system/info
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8000/api/v1/health/gemini -ContentType "application/json" -Body '{"prompt":"Reply with exactly: SENTINEL_OK"}'
```

Interactive OpenAPI docs: `http://127.0.0.1:8000/docs`

### 6. Build and run with Docker Desktop

```powershell
docker compose up --build -d
docker compose ps
docker compose logs -f backend
```

Stop containers:

```powershell
docker compose down
```

## API Endpoints (Phase 1)

| Method | Path | Purpose |
| ------ | ---- | ------- |
| `GET` | `/` | Root service and phase metadata |
| `GET` | `/api/v1/health` | Liveness check, environment, uptime |
| `GET` | `/api/v1/system/info` | Sanitized runtime config (no secrets) |
| `POST` | `/api/v1/health/gemini` | Live Gemini API probe (`503` if unconfigured) |

## Phase 2 Deliverables

- 5 simulated e-commerce microservices (`auth-service:8001`, `product-service:8002`, `order-service:8003`, `payment-service:8004`, `notification-service:8005`) with shared Prometheus metrics, tracing headers, and controlled fault-injection endpoints
- Failure-injection harness (`microservices/fault_injector.py`) emitting labeled ground-truth incidents into `datasets/raw/labeled_incidents.jsonl`
- Async telemetry collector (`telemetry/collector.py`) and Pydantic schemas (`telemetry/schemas.py`)
- OpenTelemetry Collector, Prometheus, Loki, Tempo, and auto-provisioned Grafana configs under `docker/`
- Extended `docker-compose.yml` connecting all services on the isolated `sentinel-internal` network
- Automated tests in `tests/test_telemetry.py` and `tests/test_microservices.py`

### Phase 2 PowerShell Commands

```powershell
# Rebuild and start backend + 5 microservices + observability stack
docker compose up --build -d

# Inject a controlled failure and capture a labeled incident
uv run python -m microservices.fault_injector

# Run one-off or continuous telemetry collection against live containers
uv run python -m telemetry.collector
```

Local observability UIs when Docker Compose is running:
- Prometheus: `http://127.0.0.1:9090`
- Grafana: `http://127.0.0.1:3001` (set `GRAFANA_ADMIN_PASSWORD` in `.env`)
- Loki: `http://127.0.0.1:3100`
- Tempo: `http://127.0.0.1:3200`

## Phase 3 Deliverables

- Reproducible dataset generator & feature schema (`ml_engine/features.py`)
- Isolation Forest anomaly detector with scaling, ROC-AUC, FPR, and joblib persistence (`ml_engine/anomaly_detector.py`)
- XGBoost multi-class failure classifier (`healthy`, `database`, `network`, `application`, `infrastructure`) (`ml_engine/failure_classifier.py`)
- Holt linear exponential smoothing forecaster with MAD-based anomaly bands (`ml_engine/time_series.py`)
- Graph-based Root Cause Ranker with cascade discounting and Top-1/Top-3/MRR evaluation (`ml_engine/rca_ranker.py`)
- End-to-end training & evaluation pipeline (`ml_engine/train_and_eval.py`)
- Unit tests in `tests/test_ml_engine.py`

### Phase 3 PowerShell Commands

```powershell
# Re-sync ML dependencies (scikit-learn, xgboost, numpy, pandas, networkx)
uv sync --python 3.12

# Train models, save joblib artifacts, and write experiments/phase3_evaluation.json
uv run python -m ml_engine.train_and_eval
```

## Phase 4 Deliverables

- Shared typed `InvestigationState`, `ToolAuditEntry`, and `RootCauseConclusion` schemas (`agents/state.py`)
- Restricted read-only observability tools with immutable audit logging (`agents/tools.py`)
- 5 specialized agent nodes (`coordinator`, `log_analysis`, `metrics_analysis`, `dependency_analysis`, `root_cause`) enforcing zero unsupported service claims (`agents/nodes.py`)
- Compiled LangGraph `StateGraph` orchestration with hard execution timeouts (`agents/workflow.py`)
- Unit test verifying end-to-end grounded execution and audit trail (`tests/test_agents.py`)

## Phase 5 Deliverables

- Allowlisted Recovery Agent actions (`reset_db_connection_pool`, `flush_network_routes_and_reset_circuit`, `restart_service_deployment`, `scale_service_replicas`) enforcing human-in-the-loop approval (`agents/recovery.py`)
- Post-recovery Verification Agent checking API latency, DB latency, error rate, CPU, and memory thresholds (`agents/verification.py`)
- Complete 11-field structured `IncidentReport` model
- Automated unit tests in `tests/test_recovery_verification.py`

## Phase 6 Deliverables

- Production React + TypeScript + Tailwind CSS + Recharts AIOps dashboard (`frontend/` roadmap + live workbench views)
- Executive analytics endpoint (`GET /api/v1/analytics/summary`) aggregating cluster telemetry, labeled incidents, ML evaluations, multi-agent audit metrics, and verified recoveries
- Dedicated `AnalyticsView` with 6 executive KPIs (system health, active incidents, total incidents, critical incidents, average response time, anomaly count), error/CPU trend area chart, incident frequency by service bar chart, and reliability matrices
- Updated `OverviewView` surfacing the live 6-KPI executive strip and roadmap status (`6 / 7 complete & active`)

## Phase 7 Deliverables

- End-to-end integration tests (`tests/test_integration_e2e.py`) verifying the full lifecycle: telemetry → ML RCA → multi-agent investigation → human-approved recovery → post-recovery verification → 11-field `IncidentReport`
- Combined evaluation runner (`experiments/run_full_evaluation.py`) producing `experiments/phase7_full_evaluation.json` with ML/RCA benchmarks, agent reliability audits, and recovery safety checks
- Complete engineering documentation under `docs/` (`architecture.md`, `security.md`, `evaluation.md`, `deployment.md`)

### Phase 7 PowerShell Commands

```powershell
# Run full unit + end-to-end integration test suite
uv run pytest -v

# Run combined ML, Graph RCA, agent reliability, and recovery safety evaluation
uv run python -m experiments.run_full_evaluation
```

## Development Roadmap

- **Phase 1 (Complete):** Repository setup, FastAPI backend, Pydantic Settings, Gemini integration, Docker, tests
- **Phase 2 (Complete):** Simulated e-commerce microservices, failure injection, OpenTelemetry + Prometheus + Loki + Tempo + Grafana
- **Phase 3 (Complete):** Isolation Forest anomaly detection, XGBoost classifier, time-series analysis, graph-based RCA
- **Phase 4 (Complete):** LangGraph multi-agent investigation workflow
- **Phase 5 (Complete):** Recovery recommendations, human-in-the-loop approval, post-recovery verification & incident reports
- **Phase 6 (Complete):** Full React + TypeScript + Recharts AIOps dashboard & live analytics
- **Phase 7 (Complete):** Integration testing, benchmark evaluation runner (Precision/Recall/F1, Top-1/Top-3/MRR), documentation

## Additional Modules (Complete)

- **Multi-Tenant Application Onboarding & Integration (Phases 1–10):** Organizations, application registry, SHA-256 hashed API credentials (`sai_*`), log parsing & upload, OpenTelemetry/Docker/REST guides, automatic service discovery, and isolated health monitoring (`onboarding/`, `backend/api/routes/applications.py`, `organizations.py`, `credentials.py`, `ingestion.py`). See [`docs/onboarding.md`](docs/onboarding.md).
- **Intelligent Alerting & Notification Management (Phases 1–6):** Email, Slack (Block Kit), Microsoft Teams (Adaptive Card v1.4), and HMAC-signed generic webhooks with SSRF checks, configurable threshold rules, cooldown grouping, maintenance windows, multi-level escalation policies, acknowledgement/assignment/resolution workflows, and severity routing preferences (`alerting/`, `backend/api/routes/alerting.py`, `alerting/migrations/005_alerting_schema.sql`). See [`docs/alerting.md`](docs/alerting.md).

Full implementation tracking is in [`docs/PROGRESS.md`](docs/PROGRESS.md).

