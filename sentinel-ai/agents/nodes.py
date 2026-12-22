"""LangGraph node functions for SentinelAI's 5 Phase 4 investigation agents."""

from __future__ import annotations

from typing import Any

from agents.state import InvestigationState, RootCauseConclusion
from agents.tools import (
    inspect_dependency_graph,
    query_error_logs,
    query_service_metrics,
    run_ml_rca_ranker,
)


def coordinator_node(state: InvestigationState) -> InvestigationState:
    """Initialize shared state counters and audit log."""
    return {
        **state,
        "status": "investigating",
        "tool_audit": list(state.get("tool_audit", [])),
        "error": None,
    }


def log_analysis_node(state: InvestigationState) -> InvestigationState:
    """Examine application logs and extract grounded error patterns."""
    findings, audit = query_error_logs(state.get("log_records", []))
    return {
        "log_findings": findings,
        "tool_audit": [*state.get("tool_audit", []), audit],
    }


def metrics_analysis_node(state: InvestigationState) -> InvestigationState:
    """Inspect service metrics and correlate with ML anomaly predictions."""
    findings, audit = query_service_metrics(
        state.get("metrics_snapshot", []),
        state.get("ml_predictions", []),
    )
    return {
        "metrics_findings": findings,
        "tool_audit": [*state.get("tool_audit", []), audit],
    }


def dependency_analysis_node(state: InvestigationState) -> InvestigationState:
    """Map upstream callers and downstream dependencies around anomalous nodes."""
    anomalous = {
        str(item["service"])
        for item in state.get("metrics_findings", {}).get("anomalous_services", [])
    }
    findings, audit = inspect_dependency_graph(state.get("dependency_edges", []), anomalous)
    return {
        "dependency_findings": findings,
        "tool_audit": [*state.get("tool_audit", []), audit],
    }


def root_cause_node(state: InvestigationState) -> InvestigationState:
    """Combine tool evidence and ML RCA ranking into validated conclusions."""
    log_counts: dict[str, int] = state.get("log_findings", {}).get("counts_by_service", {})
    ranked, audit = run_ml_rca_ranker(
        state.get("dependency_edges", []),
        state.get("ml_predictions", []),
        log_counts,
    )

    known_services = {
        str(s.get("service", s.get("name"))) for s in state.get("metrics_snapshot", [])
    }
    pred_map = {str(p.get("service")): p for p in state.get("ml_predictions", [])}

    conclusions: list[dict[str, Any]] = []
    unsupported_claims = 0

    for rank_idx, candidate in enumerate(ranked[:3], start=1):
        svc = candidate["service"]
        if known_services and svc not in known_services:
            unsupported_claims += 1
            continue

        pred = pred_map.get(svc, {})
        score = float(candidate["score"])
        confidence = round(min(0.96, max(0.05, score / 1.35)), 3)
        uncertainty = (
            "Elevated confidence: multiple signals corroborate."
            if confidence >= 0.7
            else "Moderate/low confidence: collect more telemetry traces to narrow further."
        )
        conclusion = RootCauseConclusion(
            service=svc,
            category=str(pred.get("category", "healthy")),
            confidence=confidence,
            rank=rank_idx,
            supporting_evidence=list(candidate.get("evidence", [])),
            uncertainty_note=uncertainty,
        )
        conclusions.append(conclusion.model_dump(mode="json"))

    evidence_signals = sum(
        [
            bool(state.get("log_findings")),
            bool(state.get("metrics_findings")),
            bool(state.get("dependency_findings")),
            bool(ranked),
        ]
    )
    coverage = round(evidence_signals / 4.0, 2)

    return {
        "conclusions": conclusions,
        "tool_audit": [*state.get("tool_audit", []), audit],
        "evidence_coverage": coverage,
        "unsupported_claims": unsupported_claims,
        "reasoning_mode": "deterministic",
        "status": "completed",
    }
