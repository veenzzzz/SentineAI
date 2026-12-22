export interface RoadmapPhase {
  phase: string;
  title: string;
  scope: string;
  status: 'Complete' | 'Active' | 'Pending';
  deliverables: string;
}

export const ROADMAP_PHASES: RoadmapPhase[] = [
  {
    phase: 'Phase 1',
    title: 'Backend Foundation & Gemini Integration',
    scope: 'Repository layout, uv & Python 3.12 config, FastAPI app, Pydantic Settings, JSON logging, Gemini SDK wrapper, Docker, pytest suite.',
    status: 'Complete',
    deliverables: 'Implemented & syntax-verified',
  },
  {
    phase: 'Phase 2',
    title: 'Microservices & Telemetry Pipeline',
    scope: 'Auth, Product, Order, Payment, Notification services with controlled failure injection plus OpenTelemetry, Prometheus, Loki, Tempo, Grafana.',
    status: 'Complete',
    deliverables: 'Implemented & interactive simulator live',
  },
  {
    phase: 'Phase 3',
    title: 'ML Intelligence Engine',
    scope: 'Isolation Forest anomaly detection, XGBoost failure classification, time-series forecasting, and graph-based root cause ranking.',
    status: 'Complete',
    deliverables: 'Implemented with live analysis & benchmark',
  },
  {
    phase: 'Phase 4',
    title: 'LangGraph Multi-Agent Workflow',
    scope: 'Coordinator, Log, Metrics, Dependency, and Root Cause Analysis agents sharing structured state with grounded evidence checks.',
    status: 'Complete',
    deliverables: 'Implemented with live runner & audit trail',
  },
  {
    phase: 'Phase 5',
    title: 'Recovery & Verification Loop',
    scope: 'Action recommendations, human-in-the-loop approval gates, simulated recovery execution, post-recovery telemetry verification.',
    status: 'Complete',
    deliverables: 'Implemented with 11-field incident reports',
  },
  {
    phase: 'Phase 6',
    title: 'Production AIOps Dashboard',
    scope: 'Full service topology, incident timeline, agent execution traces, analytics charts, and incident report exports.',
    status: 'Complete',
    deliverables: 'Implemented with live executive analytics',
  },
  {
    phase: 'Phase 7',
    title: 'Evaluation & Deployment',
    scope: 'Precision/Recall/F1, ROC-AUC, Top-1/Top-3/MRR benchmarks, agent reliability audits, baseline comparisons, documentation.',
    status: 'Complete',
    deliverables: 'Integration tests, eval runner & docs ready',
  },
];

export interface SetupStep {
  step: string;
  title: string;
  description: string;
  command: string;
  note?: string;
}

export const WINDOWS_SETUP_STEPS: SetupStep[] = [
  {
    step: '01',
    title: 'Verify local tooling',
    description: 'Confirm Python 3.12, uv, and Docker Desktop are available in your VS Code PowerShell terminal.',
    command: `python --version\nuv --version\ndocker --version`,
    note: 'If uv is not installed yet, install it with: powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"',
  },
  {
    step: '02',
    title: 'Extract and enter sentinel-ai',
    description: 'Unzip the downloaded repository archive into your workspace folder and inspect the directory layout.',
    command: `Expand-Archive -Path .\\sentinel-ai.zip -DestinationPath . -Force\ncd .\\sentinel-ai\nGet-ChildItem`,
  },
  {
    step: '03',
    title: 'Sync Python 3.12 environment with uv',
    description: 'Create .venv, install FastAPI, Pydantic Settings, Uvicorn, google-genai, pytest, and ruff, and generate uv.lock.',
    command: `uv sync --python 3.12`,
    note: 'Commit the generated uv.lock file to Git so builds stay reproducible.',
  },
  {
    step: '04',
    title: 'Create local environment file',
    description: 'Copy the secret-free template to .env and add your real Gemini API key locally.',
    command: `Copy-Item .env.example .env\nnotepad .env`,
    note: '.env is listed in .gitignore so credentials stay strictly on your machine.',
  },
  {
    step: '05',
    title: 'Run automated tests and linter',
    description: 'Execute the full Phase 1 pytest suite and Ruff static analysis before starting the server.',
    command: `uv run pytest\nuv run ruff check backend tests`,
  },
  {
    step: '06',
    title: 'Start FastAPI with auto-reload',
    description: 'Launch Uvicorn locally on port 8000 and open Swagger docs at http://127.0.0.1:8000/docs.',
    command: `uv run uvicorn backend.main:app --reload --host 0.0.0.0 --port 8000`,
  },
  {
    step: '07',
    title: 'Smoke-test endpoints from PowerShell',
    description: 'Verify liveness, sanitized runtime metadata, and the Gemini connectivity probe in a second terminal.',
    command: `Invoke-RestMethod http://127.0.0.1:8000/api/v1/health\nInvoke-RestMethod http://127.0.0.1:8000/api/v1/system/info\nInvoke-RestMethod -Method Post -Uri http://127.0.0.1:8000/api/v1/health/gemini -ContentType "application/json" -Body '{"prompt":"Reply with exactly: SENTINEL_OK"}'`,
  },
  {
    step: '08',
    title: 'Build and launch full Phase 2 Compose stack',
    description: 'Run the backend, 5 simulated microservices, OpenTelemetry Collector, Prometheus, Loki, Tempo, and Grafana inside sentinel-internal.',
    command: `docker compose up --build -d\ndocker compose ps\ndocker compose logs -f order-service`,
    note: 'To tear down cleanly: docker compose down. Set GRAFANA_ADMIN_PASSWORD in .env before starting Grafana.',
  },
  {
    step: '09',
    title: 'Generate labeled incidents & collect telemetry',
    description: 'Run the controlled fault injector and telemetry collector against the live Docker microservices.',
    command: `uv run python -m microservices.fault_injector\nuv run python -m telemetry.collector`,
    note: 'Labeled ground-truth incidents are written to datasets/raw/labeled_incidents.jsonl for Phase 3 ML training.',
  },
  {
    step: '10',
    title: 'Train ML models and export evaluation metrics',
    description: 'Sync scikit-learn, xgboost, and networkx, then train Isolation Forest and XGBoost artifacts.',
    command: `uv sync --python 3.12\nuv run python -m ml_engine.train_and_eval`,
    note: 'Saves model artifacts to ml_engine/artifacts/ and writes metrics to experiments/phase3_evaluation.json.',
  },
  {
    step: '11',
    title: 'Run Phase 7 end-to-end tests & full evaluation',
    description: 'Execute the complete pytest suite (including lifecycle integration tests) and generate the combined ML, RCA, agent reliability, and recovery safety report.',
    command: `uv run pytest -v\nuv run python -m experiments.run_full_evaluation`,
    note: 'Writes reproducible output to experiments/phase7_full_evaluation.json. See docs/evaluation.md for metric definitions.',
  },
];

export interface PytestCaseSpec {
  file: string;
  name: string;
  focus: string;
  networkRequired: boolean;
}

export const PYTEST_CATALOG: PytestCaseSpec[] = [
  {
    file: 'tests/test_config.py',
    name: 'test_default_settings_do_not_require_api_key',
    focus: 'Ensures backend boots cleanly when GEMINI_API_KEY is unset.',
    networkRequired: false,
  },
  {
    file: 'tests/test_config.py',
    name: 'test_whitespace_api_key_is_normalized_to_none',
    focus: 'Prevents blank whitespace keys from passing configuration checks.',
    networkRequired: false,
  },
  {
    file: 'tests/test_config.py',
    name: 'test_secret_api_key_is_masked_in_repr',
    focus: 'Verifies SecretStr prevents accidental credential leakage in repr output.',
    networkRequired: false,
  },
  {
    file: 'tests/test_config.py',
    name: 'test_cors_origins_parsing',
    focus: 'Parses comma-separated CORS origins and trims trailing delimiters.',
    networkRequired: false,
  },
  {
    file: 'tests/test_config.py',
    name: 'test_invalid_port_raises_validation_error',
    focus: 'Rejects out-of-range TCP ports via Pydantic validation.',
    networkRequired: false,
  },
  {
    file: 'tests/test_config.py',
    name: 'test_secret_redaction_masks_tokens',
    focus: 'Redacts API keys and Bearer tokens inside structured JSON logs.',
    networkRequired: false,
  },
  {
    file: 'tests/test_health.py',
    name: 'test_root_endpoint_returns_phase_metadata',
    focus: 'Checks GET / returns service name, phase-1 marker, and health link.',
    networkRequired: false,
  },
  {
    file: 'tests/test_health.py',
    name: 'test_health_endpoint_returns_ok_and_request_id',
    focus: 'Confirms GET /api/v1/health echoes X-Request-ID and positive uptime.',
    networkRequired: false,
  },
  {
    file: 'tests/test_health.py',
    name: 'test_system_info_never_exposes_api_key',
    focus: 'Ensures secret key fields are absent from GET /api/v1/system/info.',
    networkRequired: false,
  },
  {
    file: 'tests/test_health.py',
    name: 'test_gemini_probe_returns_503_when_unconfigured',
    focus: 'Confirms honest 503 response instead of fake output when unconfigured.',
    networkRequired: false,
  },
  {
    file: 'tests/test_health.py',
    name: 'test_gemini_probe_rejects_empty_prompt',
    focus: 'Verifies 422 structured validation payload on empty prompt input.',
    networkRequired: false,
  },
  {
    file: 'tests/test_gemini_service.py',
    name: 'test_probe_raises_when_unconfigured',
    focus: 'Raises GeminiNotConfiguredError when invoking probe without a key.',
    networkRequired: false,
  },
  {
    file: 'tests/test_gemini_service.py',
    name: 'test_probe_returns_structured_result_on_success',
    focus: 'Mocks google-genai client to verify trimmed text and latency capture.',
    networkRequired: false,
  },
  {
    file: 'tests/test_gemini_service.py',
    name: 'test_probe_propagates_timeout_error',
    focus: 'Verifies asyncio timeout enforcement stops stalled Gemini calls.',
    networkRequired: false,
  },
  {
    file: 'tests/test_telemetry.py',
    name: 'test_default_topology_contains_core_dependencies',
    focus: 'Validates the directed service call graph edges across all 5 microservices and DB.',
    networkRequired: false,
  },
  {
    file: 'tests/test_telemetry.py',
    name: 'test_persist_snapshots_writes_valid_jsonl',
    focus: 'Confirms MetricSnapshot records persist cleanly as structured JSONL datasets.',
    networkRequired: false,
  },
  {
    file: 'tests/test_microservices.py',
    name: 'test_build_labeled_incident_records_ground_truth_and_impact',
    focus: 'Ensures labeled incidents capture root cause labels, severity, and cascading services.',
    networkRequired: false,
  },
  {
    file: 'tests/test_microservices.py',
    name: 'test_fault_state_transitions_and_clear',
    focus: 'Verifies CPU spike degradation and clean restoration after clearing faults.',
    networkRequired: false,
  },
  {
    file: 'tests/test_microservices.py',
    name: 'test_simulate_fault_raises_http_500_on_http_500_mode',
    focus: 'Confirms injected http_500 faults raise real HTTPException(500) responses.',
    networkRequired: false,
  },
  {
    file: 'tests/test_ml_engine.py',
    name: 'test_time_series_flags_sharp_latency_spike',
    focus: 'Verifies Holt smoothing residual detector flags sudden latency outliers.',
    networkRequired: false,
  },
  {
    file: 'tests/test_ml_engine.py',
    name: 'test_graph_rca_ranks_downstream_payment_above_order_orchestrator',
    focus: 'Confirms cascade discounting prioritizes root cause over noisy orchestrators.',
    networkRequired: false,
  },
  {
    file: 'tests/test_ml_engine.py',
    name: 'test_evaluate_rca_ranking_computes_top1_top3_mrr',
    focus: 'Validates Top-1, Top-3 accuracy, and Mean Reciprocal Rank math.',
    networkRequired: false,
  },
  {
    file: 'tests/test_agents.py',
    name: 'test_agent_nodes_produce_grounded_conclusions_and_audit_trail',
    focus: 'Runs all 5 agents end-to-end verifying evidence coverage, audit entries, and zero unsupported claims.',
    networkRequired: false,
  },
  {
    file: 'tests/test_recovery_verification.py',
    name: 'test_recovery_action_blocked_without_human_approval',
    focus: 'Enforces HumanApprovalRequiredError when approval is false.',
    networkRequired: false,
  },
  {
    file: 'tests/test_recovery_verification.py',
    name: 'test_recovery_action_executes_when_approved',
    focus: 'Records approver identity and decision timestamp upon sign-off.',
    networkRequired: false,
  },
  {
    file: 'tests/test_recovery_verification.py',
    name: 'test_verification_agent_distinguishes_resolved_and_unresolved',
    focus: 'Checks post-recovery delta thresholds return accurate resolution verdicts.',
    networkRequired: false,
  },
  {
    file: 'tests/test_recovery_verification.py',
    name: 'test_generate_incident_report_contains_all_required_fields',
    focus: 'Validates complete 11-field IncidentReport model serialization.',
    networkRequired: false,
  },
  {
    file: 'tests/test_integration_e2e.py',
    name: 'test_full_incident_lifecycle_resolves_and_generates_report',
    focus: 'Exercises telemetry → agents → approval gate → execution → verification → IncidentReport end-to-end.',
    networkRequired: false,
  },
  {
    file: 'tests/test_integration_e2e.py',
    name: 'test_unresolved_recovery_is_flagged_by_verification_agent',
    focus: 'Confirms lingering latency and error rates trigger an unresolved verdict.',
    networkRequired: false,
  },
  {
    file: 'tests/test_integration_e2e.py',
    name: 'test_compiled_langgraph_workflow_end_to_end',
    focus: 'Runs the compiled LangGraph StateGraph workflow asynchronously.',
    networkRequired: false,
  },
];
