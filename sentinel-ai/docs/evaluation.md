# Evaluation Methodology

SentinelAI evaluates each subsystem independently and end-to-end against ground-truth labeled incidents. No fabricated scores are checked into documentation; run the commands below locally to produce reproducible JSON reports.

## 1. Anomaly Detection (`ml_engine/anomaly_detector.py`)

- **Model**: `IsolationForest` with standardized feature scaling.
- **Metrics**: Precision, Recall, F1-score, ROC-AUC, and False Positive Rate (FPR).
- **Artifacts**: `ml_engine/artifacts/isolation_forest.joblib`.

## 2. Failure Classification (`ml_engine/failure_classifier.py`)

- **Model**: XGBoost multi-class classifier over 5 categories: `healthy`, `database`, `network`, `application`, `infrastructure`.
- **Metrics**: Train/test accuracy, macro F1, and per-class precision/recall/F1.
- **Artifacts**: `ml_engine/artifacts/xgboost_classifier.joblib`.

## 3. Root Cause Ranking (`ml_engine/rca_ranker.py`)

- **Method**: Directed dependency-graph scorer discounting cascading errors on upstream orchestrators (e.g., `order-service`).
- **Baseline Comparison**: Naive log-error count ranking.
- **Metrics**:
  - **Top-1 Accuracy**: fraction of incidents where the true root cause ranks #1.
  - **Top-3 Accuracy**: fraction where the true root cause appears in the top 3.
  - **Mean Reciprocal Rank (MRR)**: average of `1 / rank` across incidents.

## 4. Multi-Agent Reliability (`experiments/run_full_evaluation.py`)

- **Completion Rate**: fraction of investigations completing cleanly across all 5 agent nodes.
- **Evidence Coverage**: fraction of required signals (logs, metrics, dependencies, ML RCA) present.
- **Tool Success Rate**: fraction of audited read-only tool calls succeeding.
- **Unsupported Claim Rate**: citations referencing services absent from telemetry snapshots (target: `0.0`).

## 5. Recovery & Verification Safety

- **Unapproved Block Rate**: fraction of unapproved recovery executions rejected with `HumanApprovalRequiredError` (target: `1.0`).
- **Resolved Verification Rate**: fraction of healthy post-recovery snapshots correctly marked `resolved`.
- **Unresolved Catch Rate**: fraction of degraded post-recovery snapshots correctly flagged `unresolved`.

## Reproducing Locally (Windows PowerShell)

```powershell
# Sync all ML, LangGraph, and test dependencies
uv sync --python 3.12

# Run complete unit + end-to-end integration tests
uv run pytest -v

# Run full Phase 7 evaluation suite (ML + RCA + agents + recovery safety)
uv run python -m experiments.run_full_evaluation
```

Output reports are written to `experiments/phase3_evaluation.json` and `experiments/phase7_full_evaluation.json`.
