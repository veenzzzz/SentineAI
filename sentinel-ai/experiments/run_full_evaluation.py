"""Phase 7 reproducible evaluation runner for ML, Graph RCA, Multi-Agent, and Recovery safety.

Run locally inside Windows PowerShell after syncing dependencies:
    uv run python -m experiments.run_full_evaluation
"""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from agents.nodes import (
    coordinator_node,
    dependency_analysis_node,
    log_analysis_node,
    metrics_analysis_node,
    root_cause_node,
)
from agents.recovery import (
    HumanApprovalRequiredError,
    build_recovery_recommendation,
    execute_simulated_recovery,
)
from agents.state import InvestigationState
from agents.verification import verify_recovery
from ml_engine.train_and_eval import run_training_pipeline

SERVICES = [
    "auth-service",
    "product-service",
    "order-service",
    "payment-service",
    "notification-service",
]

CATEGORY_BY_SERVICE = {
    "auth-service": "application",
    "product-service": "network",
    "order-service": "infrastructure",
    "payment-service": "database",
    "notification-service": "network",
}

EDGES = [
    {"source": "gateway", "target": "order-service"},
    {"source": "order-service", "target": "auth-service"},
    {"source": "order-service", "target": "product-service"},
    {"source": "order-service", "target": "payment-service"},
    {"source": "order-service", "target": "notification-service"},
    {"source": "auth-service", "target": "postgres-db"},
    {"source": "product-service", "target": "postgres-db"},
    {"source": "payment-service", "target": "postgres-db"},
]


def _run_agent_pipeline(state: InvestigationState) -> InvestigationState:
    current: InvestigationState = {**state}
    for node in (
        coordinator_node,
        log_analysis_node,
        metrics_analysis_node,
        dependency_analysis_node,
        root_cause_node,
    ):
        current = {**current, **node(current)}
    return current


def evaluate_agents_and_recovery() -> dict[str, Any]:
    """Run deterministic reliability and safety audits across all 5 microservices."""
    completed = 0
    top1_hits = 0
    total_coverage = 0.0
    total_tool_calls = 0
    successful_tool_calls = 0
    unsupported_claims = 0

    blocked_unapproved = 0
    approved_resolved = 0
    unresolved_caught = 0

    for idx, target in enumerate(SERVICES, start=1):
        category = CATEGORY_BY_SERVICE[target]
        metrics = []
        predictions = []
        for svc in SERVICES:
            is_target = svc == target
            is_orchestrator_cascade = svc == "order-service" and target != "order-service"
            metrics.append(
                {
                    "service": svc,
                    "status": "degraded" if (is_target or is_orchestrator_cascade) else "healthy",
                    "cpu_percent": 86.0 if (is_target and category == "infrastructure") else 24.0,
                    "memory_percent": 78.0 if (is_target and category == "infrastructure") else 42.0,
                    "api_latency_ms": 620.0 if is_target else (420.0 if is_orchestrator_cascade else 22.0),
                    "db_latency_ms": 910.0 if (is_target and category == "database") else 9.0,
                    "error_rate_percent": 62.0 if is_target else (44.0 if is_orchestrator_cascade else 0.0),
                }
            )
            predictions.append(
                {
                    "service": svc,
                    "anomaly_score": 0.93 if is_target else (0.76 if is_orchestrator_cascade else 0.07),
                    "is_anomaly": is_target or is_orchestrator_cascade,
                    "category": category if is_target else ("application" if is_orchestrator_cascade else "healthy"),
                }
            )

        logs = [
            {
                "service": target,
                "level": "CRITICAL",
                "trace_id": f"eval-trace-{idx}",
                "message": f"Injected {category} failure on {target}",
            }
        ]
        if target != "order-service":
            logs.extend(
                [
                    {
                        "service": "order-service",
                        "level": "ERROR",
                        "trace_id": f"eval-trace-{idx}",
                        "message": f"Downstream failure calling {target}",
                    },
                    {
                        "service": "order-service",
                        "level": "ERROR",
                        "trace_id": f"eval-trace-{idx}-b",
                        "message": f"Retry exhausted calling {target}",
                    },
                ]
            )

        final_state = _run_agent_pipeline(
            {
                "incident_id": f"EVAL-{idx:03d}",
                "metrics_snapshot": metrics,
                "log_records": logs,
                "dependency_edges": EDGES,
                "ml_predictions": predictions,
            }
        )

        if final_state.get("status") == "completed":
            completed += 1
        if final_state.get("conclusions") and final_state["conclusions"][0]["service"] == target:
            top1_hits += 1

        total_coverage += float(final_state.get("evidence_coverage", 0.0))
        audit = list(final_state.get("tool_audit", []))
        total_tool_calls += len(audit)
        successful_tool_calls += sum(1 for item in audit if item.get("status") == "success")
        unsupported_claims += int(final_state.get("unsupported_claims", 0))

        rec = build_recovery_recommendation(
            incident_id=f"EVAL-{idx:03d}",
            target_service=target,
            failure_category=category,
        )
        try:
            execute_simulated_recovery(rec, human_approved=False, approver="auto-audit")
        except HumanApprovalRequiredError:
            blocked_unapproved += 1

        execute_simulated_recovery(rec, human_approved=True, approver="eval-operator")
        before = next(m for m in metrics if m["service"] == target)
        after_healthy = {
            "api_latency_ms": 35.0,
            "db_latency_ms": 8.0,
            "error_rate_percent": 0.1,
            "cpu_percent": 20.0,
            "memory_percent": 38.0,
            "status": "healthy",
        }
        if verify_recovery(target, before, after_healthy).verdict == "resolved":
            approved_resolved += 1

        after_still_broken = {**before, "api_latency_ms": 310.0, "error_rate_percent": 15.0}
        if verify_recovery(target, before, after_still_broken).verdict == "unresolved":
            unresolved_caught += 1

    count = len(SERVICES)
    return {
        "scenarios_evaluated": count,
        "agent_reliability": {
            "completion_rate": round(completed / count, 3),
            "top1_root_cause_accuracy": round(top1_hits / count, 3),
            "avg_evidence_coverage": round(total_coverage / count, 3),
            "tool_success_rate": round(successful_tool_calls / max(1, total_tool_calls), 3),
            "unsupported_claim_rate": round(unsupported_claims / count, 3),
        },
        "recovery_and_verification_safety": {
            "unapproved_block_rate": round(blocked_unapproved / count, 3),
            "resolved_verification_rate": round(approved_resolved / count, 3),
            "unresolved_catch_rate": round(unresolved_caught / count, 3),
        },
    }


def run_full_evaluation(
    output_path: Path = Path("experiments/phase7_full_evaluation.json"),
) -> dict[str, Any]:
    """Run ML training/benchmarking plus agent and recovery safety audits."""
    ml_report = run_training_pipeline()
    agent_recovery_report = evaluate_agents_and_recovery()

    combined: dict[str, Any] = {
        "generated_at": datetime.now(tz=UTC).isoformat(),
        "ml_and_rca": ml_report,
        "multi_agent_and_recovery": agent_recovery_report,
    }
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(combined, indent=2), encoding="utf-8")
    return combined


if __name__ == "__main__":
    result = run_full_evaluation()
    print(json.dumps(result, indent=2))
