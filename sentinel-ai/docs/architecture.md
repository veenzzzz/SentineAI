# Architecture & Incident Workflow

SentinelAI combines deterministic machine learning, dependency-graph root cause analysis, distributed observability, and structured multi-agent orchestration to investigate and verify microservice incidents.

## End-to-End 10-Stage Workflow

1. **Telemetry Collection** — Collects structured logs, CPU/memory, API/DB latency, HTTP error rates, and distributed trace spans (`telemetry/collector.py`, OpenTelemetry Collector).
2. **Anomaly Detection** — Scores service telemetry using Isolation Forest (`ml_engine/anomaly_detector.py`) and Holt linear exponential smoothing residuals (`ml_engine/time_series.py`).
3. **Incident Creation** — Fault injection harness (`microservices/fault_injector.py`) and detector emit structured, labeled incident records.
4. **Multi-Agent Investigation** — Compiled LangGraph `StateGraph` (`agents/workflow.py`) executes 5 sequential nodes sharing typed `InvestigationState`:
   - `coordinator`: initializes state and audit log.
   - `log_analysis`: inspects error logs via restricted read-only tool.
   - `metrics_analysis`: correlates CPU, memory, latency, and error signals with ML predictions.
   - `dependency_analysis`: maps upstream callers and downstream dependencies around anomalous nodes.
   - `root_cause`: ranks candidates and enforces zero unsupported service claims.
5. **Root Cause Ranking** — Dependency-graph ranker (`ml_engine/rca_ranker.py`) discounts cascading errors on upstream orchestrators so downstream root causes rank first.
6. **Recovery Recommendation** — Maps failure category to an allowlisted corrective action with explicit risk level and rollback plan (`agents/recovery.py`).
7. **Human Approval Gate** — Blocks impactful recovery execution with `HumanApprovalRequiredError` until explicit operator sign-off.
8. **Recovery Execution** — Runs simulated remediation and logs approver identity and decision timestamp.
9. **Verification** — Compares pre- and post-recovery snapshots against fixed thresholds (`api_latency_ms <= 220`, `db_latency_ms <= 80`, `error_rate_percent <= 5`, `cpu_percent <= 75`, `memory_percent <= 75`) (`agents/verification.py`).
10. **Incident Report** — Assembles the 11-field `IncidentReport` schema capturing evidence, root cause, confidence, uncertainty, recovery action, and verification verdict.

## Simulated E-Commerce Microservices Graph

```text
gateway
  └── order-service (8003)
        ├── auth-service (8001)         ──▶ postgres-db
        ├── product-service (8002)      ──▶ postgres-db
        ├── payment-service (8004)      ──▶ postgres-db
        └── notification-service (8005)
```

## Observability Stack

- **OpenTelemetry Collector**: receives OTLP traces/metrics/logs from microservices.
- **Prometheus (9090)**: scrapes service metrics endpoints.
- **Loki (3100)**: aggregates structured JSON logs.
- **Tempo (3200)**: stores distributed trace waterfalls.
- **Grafana (3001)**: auto-provisioned dashboards connecting Prometheus, Loki, and Tempo.

## Key Modules

| Layer | Path | Responsibility |
| ----- | ---- | -------------- |
| FastAPI Core | `backend/` | App factory, Pydantic Settings, JSON logging, Gemini wrapper, health routes |
| Microservices | `microservices/` | 5 simulated services + controlled fault injection |
| Telemetry | `telemetry/` | Schemas and async collector |
| ML Engine | `ml_engine/` | Features, Isolation Forest, XGBoost, Holt forecasting, Graph RCA |
| Agentic AI | `agents/` | Typed state, read-only tools, LangGraph workflow, recovery & verification |
| Tests | `tests/` | Unit & end-to-end integration tests |
| Experiments | `experiments/` | Reproducible ML, RCA, agent, and recovery evaluation scripts |
