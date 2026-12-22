"""Restricted read-only observability tools for SentinelAI investigation agents.

All tools operate strictly on supplied telemetry records and never execute shell commands.
"""

from __future__ import annotations

import time
from datetime import UTC, datetime
from typing import Any

from agents.state import ToolAuditEntry
from ml_engine.rca_ranker import build_dependency_graph, rank_root_causes


def _audit(
    agent: str,
    tool_name: str,
    arguments: dict[str, Any],
    summary: str,
    started: float,
    status: str = "success",
) -> dict[str, Any]:
    elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
    return ToolAuditEntry(
        agent=agent,
        tool_name=tool_name,
        arguments=arguments,
        status=status,  # type: ignore[arg-type]
        duration_ms=elapsed_ms,
        summary=summary,
        timestamp=datetime.now(tz=UTC),
    ).model_dump(mode="json")


def query_error_logs(
    logs: list[dict[str, Any]],
    agent_name: str = "log_analysis_agent",
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Aggregate ERROR/CRITICAL log counts and extract grounded sample patterns."""
    started = time.perf_counter()
    error_logs = [log for log in logs if log.get("level") in {"ERROR", "CRITICAL"}]
    counts: dict[str, int] = {}
    samples: list[dict[str, Any]] = []

    for log in error_logs:
        svc = str(log.get("service", "unknown"))
        counts[svc] = counts.get(svc, 0) + 1
        if len(samples) < 8:
            samples.append(
                {
                    "service": svc,
                    "level": log.get("level"),
                    "trace_id": log.get("trace_id"),
                    "message": log.get("message"),
                }
            )

    findings = {
        "total_logs_inspected": len(logs),
        "error_log_count": len(error_logs),
        "counts_by_service": counts,
        "sample_patterns": samples,
    }
    audit = _audit(
        agent=agent_name,
        tool_name="query_error_logs",
        arguments={"records_in": len(logs)},
        summary=f"Inspected {len(logs)} logs; found {len(error_logs)} error/critical records across {len(counts)} service(s).",
        started=started,
    )
    return findings, audit


def query_service_metrics(
    metrics: list[dict[str, Any]],
    ml_predictions: list[dict[str, Any]],
    agent_name: str = "metrics_analysis_agent",
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Identify anomalous services and top metric drivers strictly from snapshots."""
    started = time.perf_counter()
    pred_map = {str(p.get("service")): p for p in ml_predictions}
    anomalous: list[dict[str, Any]] = []

    for svc in metrics:
        name = str(svc.get("service", svc.get("name", "unknown")))
        pred = pred_map.get(name, {})
        if pred.get("is_anomaly") or svc.get("status") in {"degraded", "down"}:
            anomalous.append(
                {
                    "service": name,
                    "status": svc.get("status"),
                    "cpu_percent": svc.get("cpu_percent"),
                    "memory_percent": svc.get("memory_percent"),
                    "api_latency_ms": svc.get("api_latency_ms"),
                    "db_latency_ms": svc.get("db_latency_ms"),
                    "error_rate_percent": svc.get("error_rate_percent"),
                    "anomaly_score": pred.get("anomaly_score", 0.0),
                    "predicted_category": pred.get("category", "healthy"),
                }
            )

    findings = {
        "services_inspected": len(metrics),
        "anomalous_services": anomalous,
    }
    audit = _audit(
        agent=agent_name,
        tool_name="query_service_metrics",
        arguments={"services_in": len(metrics)},
        summary=f"Evaluated {len(metrics)} services; flagged {len(anomalous)} anomalous.",
        started=started,
    )
    return findings, audit


def inspect_dependency_graph(
    edges: list[dict[str, Any]],
    anomalous_names: set[str],
    agent_name: str = "dependency_analysis_agent",
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Map upstream callers and downstream dependencies around anomalous services."""
    started = time.perf_counter()
    affected_edges = [
        edge
        for edge in edges
        if edge.get("source") in anomalous_names or edge.get("target") in anomalous_names
    ]
    callers_impacted = sorted(
        {str(e.get("source")) for e in affected_edges if e.get("target") in anomalous_names}
    )
    findings = {
        "total_edges": len(edges),
        "affected_edges": affected_edges,
        "upstream_callers_impacted": callers_impacted,
    }
    audit = _audit(
        agent=agent_name,
        tool_name="inspect_dependency_graph",
        arguments={"anomalous_count": len(anomalous_names)},
        summary=f"Traced {len(affected_edges)} impacted edge(s); {len(callers_impacted)} caller(s) affected.",
        started=started,
    )
    return findings, audit


def run_ml_rca_ranker(
    edges: list[dict[str, Any]],
    ml_predictions: list[dict[str, Any]],
    log_counts: dict[str, int],
    agent_name: str = "root_cause_agent",
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Invoke the Phase 3 graph-based RCA ranker to produce grounded candidates."""
    started = time.perf_counter()
    tuples = [(str(e["source"]), str(e["target"])) for e in edges]
    graph = build_dependency_graph(tuples)
    anomaly_map = {str(p["service"]): float(p.get("anomaly_score", 0.0)) for p in ml_predictions}
    ranked = rank_root_causes(graph, anomaly_map, log_counts)

    output = [
        {
            "service": item.service,
            "score": item.score,
            "anomaly_score": item.anomaly_score,
            "log_error_count": item.log_error_count,
            "evidence": item.evidence,
        }
        for item in ranked
    ]
    top_service = output[0]["service"] if output else "none"
    audit = _audit(
        agent=agent_name,
        tool_name="run_ml_rca_ranker",
        arguments={"nodes": len(graph.nodes), "edges": len(tuples)},
        summary=f"Ranked {len(output)} root cause candidate(s); top hypothesis: {top_service}.",
        started=started,
    )
    return output, audit
