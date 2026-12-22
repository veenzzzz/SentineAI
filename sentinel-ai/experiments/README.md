# experiments/

Reproducible evaluation scripts and benchmark outputs for **SentinelAI**.

## Commands (run locally on Windows PowerShell)

```powershell
# Phase 3: Train Isolation Forest & XGBoost models and evaluate Graph RCA vs baseline
uv run python -m ml_engine.train_and_eval

# Phase 7: Run full evaluation suite (ML + Graph RCA + multi-agent reliability + recovery safety)
uv run python -m experiments.run_full_evaluation
```

## Output Artifacts

- `experiments/phase3_evaluation.json` — Isolation Forest metrics, XGBoost classification report, and Graph RCA Top-1/Top-3/MRR comparison against log-count baseline.
- `experiments/phase7_full_evaluation.json` — Combined ML/RCA benchmark plus deterministic agent reliability and recovery approval-gate safety audits.

No pre-baked benchmark numbers are committed; run the scripts locally to generate reproducible metrics from your environment.
