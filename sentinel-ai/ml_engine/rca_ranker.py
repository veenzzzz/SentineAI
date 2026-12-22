"""Graph-based root cause ranking correlating service dependencies, metrics, and log evidence."""

from __future__ import annotations

from dataclasses import dataclass

import networkx as nx


@dataclass(frozen=True, slots=True)
class RootCauseCandidate:
    """Ranked root cause hypothesis with structured evidence."""

    service: str
    score: float
    anomaly_score: float
    log_error_count: int
    downstream_impact_count: int
    evidence: list[str]


def build_dependency_graph(edges: list[tuple[str, str]]) -> nx.DiGraph:
    """Build directed dependency graph where edge (A, B) means A depends on B."""
    graph: nx.DiGraph = nx.DiGraph()
    graph.add_edges_from(edges)
    return graph


def rank_root_causes(
    graph: nx.DiGraph,
    anomaly_scores: dict[str, float],
    log_error_counts: dict[str, int],
) -> list[RootCauseCandidate]:
    """Rank services by combining direct anomaly evidence with upstream/downstream graph structure.

    Because an orchestrator (e.g. order-service) inherits errors from a failing dependency
    (e.g. payment-service), leaf-most anomalous services with failing upstream callers receive
    higher root cause scores than pure aggregators.
    """
    candidates: list[RootCauseCandidate] = []

    for node in graph.nodes:
        if node in {"gateway", "postgres-db"}:
            continue

        direct_anomaly = max(0.0, float(anomaly_scores.get(node, 0.0)))
        log_errors = max(0, int(log_error_counts.get(node, 0)))

        # Callers that depend on `node`
        callers = list(graph.predecessors(node))
        # Dependencies that `node` calls
        dependencies = list(graph.successors(node))

        anomalous_callers = sum(1 for c in callers if float(anomaly_scores.get(c, 0.0)) > 0.35)
        anomalous_deps = sum(
            1
            for d in dependencies
            if d != "postgres-db" and float(anomaly_scores.get(d, 0.0)) > 0.45
        )

        # Penalize orchestrators whose dependencies are themselves anomalous
        cascade_discount = 0.45 * anomalous_deps if anomalous_deps > 0 else 0.0
        # Reward services whose callers also degraded
        caller_boost = 0.25 * anomalous_callers
        log_boost = min(0.45, 0.09 * log_errors)

        score = max(0.0, direct_anomaly + caller_boost + log_boost - cascade_discount)

        evidence: list[str] = []
        if direct_anomaly > 0.35:
            evidence.append(f"Metric anomaly score {direct_anomaly:.2f}")
        if log_errors > 0:
            evidence.append(f"{log_errors} correlated error log entries")
        if anomalous_callers > 0:
            evidence.append(f"{anomalous_callers} upstream caller(s) degraded")
        if anomalous_deps > 0:
            evidence.append(f"Discounted due to {anomalous_deps} anomalous downstream dependency")

        candidates.append(
            RootCauseCandidate(
                service=str(node),
                score=round(score, 4),
                anomaly_score=round(direct_anomaly, 4),
                log_error_count=log_errors,
                downstream_impact_count=anomalous_callers,
                evidence=evidence or ["Within nominal operating range"],
            )
        )

    candidates.sort(key=lambda item: item.score, reverse=True)
    return candidates


def evaluate_rca_ranking(
    predictions_and_truth: list[tuple[list[str], str]],
) -> dict[str, float]:
    """Compute Top-1 accuracy, Top-3 accuracy, and Mean Reciprocal Rank (MRR)."""
    if not predictions_and_truth:
        return {"top1_accuracy": 0.0, "top3_accuracy": 0.0, "mrr": 0.0}

    top1 = 0
    top3 = 0
    reciprocal_sum = 0.0

    for ranked_services, truth in predictions_and_truth:
        if truth in ranked_services:
            rank = ranked_services.index(truth) + 1
            if rank == 1:
                top1 += 1
            if rank <= 3:
                top3 += 1
            reciprocal_sum += 1.0 / rank

    n = float(len(predictions_and_truth))
    return {
        "top1_accuracy": round(top1 / n, 4),
        "top3_accuracy": round(top3 / n, 4),
        "mrr": round(reciprocal_sum / n, 4),
    }
