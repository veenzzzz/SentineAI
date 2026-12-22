# Security & Governance

SentinelAI applies defense-in-depth across credentials, LLM usage, automated actions, and container runtime isolation.

## 1. Secret Management & Redaction

- API credentials are loaded strictly from environment variables via Pydantic `SecretStr` (`backend/core/config.py`).
- `.env` is excluded in `.gitignore`; only secret-free `.env.example` is committed.
- Structured JSON logs (`backend/core/logging.py`) redact API keys and Bearer tokens before emission.
- `GET /api/v1/system/info` returns only boolean readiness flags (`gemini_configured`), never raw secrets.
- In the live React workbench, `GEMINI_API_KEY` stays strictly server-side behind Express proxy endpoints (`/api/v1/health/gemini`, `/api/v1/agents/investigate`).

## 2. Human-in-the-Loop Recovery Gate

- Automated recovery actions are restricted to an explicit `Literal` allowlist in `agents/recovery.py`:
  - `reset_db_connection_pool`
  - `flush_network_routes_and_reset_circuit`
  - `restart_service_deployment`
  - `scale_service_replicas`
  - `monitor_only`
- No arbitrary shell commands, SQL strings, or LLM-generated scripts are ever executed.
- Attempting to run any impactful action with `human_approved=False` raises `HumanApprovalRequiredError`.
- Approved or rejected decisions record `approved_by` and UTC `decision_timestamp`.

## 3. Grounded Multi-Agent Evidence & LLM Guardrails

- Agents access telemetry exclusively through restricted read-only tools (`agents/tools.py`) that emit immutable `ToolAuditEntry` records.
- `root_cause_node` validates every cited service against known services present in the telemetry snapshot and counts unsupported claims.
- When `GEMINI_API_KEY` is absent or upstream calls fail, the system surfaces explicit HTTP `503`/`4xx`/`5xx` errors rather than inventing telemetry or fake LLM answers.

## 4. Container & Network Isolation

- Multi-stage `Dockerfile` runs the FastAPI backend as the non-root `sentinel` user.
- `docker-compose.yml` isolates all application and observability containers on the `sentinel-internal` bridge network.
- No hardcoded passwords are stored; Grafana requires `GRAFANA_ADMIN_PASSWORD` from the local `.env` file.
