"""Unit tests for Phase 3 ML modules (dataset, time-series, and graph RCA ranker)."""

from __future__ import annotations

from ml_engine.rca_ranker import build_dependency_graph, evaluate_rca_ranking, rank_root_causes
from ml_engine.time_series import forecast_and_detect


def test_time_series_flags_sharp_latency_spike() -> None:
    series = [110.0, 114.0, 112.0, 116.0, 115.0, 118.0, 740.0, 120.0]
    points = forecast_and_detect(series)
    assert len(points) == len(series)
    assert points[6].is_anomaly is True
    assert points[1].is_anomaly is False


def test_graph_rca_ranks_downstream_payment_above_order_orchestrator() -> None:
    graph = build_dependency_graph(
        [
            ("gateway", "order-service"),
            ("order-service", "auth-service"),
            ("order-service", "product-service"),
            ("order-service", "payment-service"),
            ("order-service", "notification-service"),
            ("payment-service", "postgres-db"),
        ]
    )
    anomaly_scores = {
        "order-service": 0.78,
        "auth-service": 0.08,
        "product-service": 0.09,
        "payment-service": 0.94,
        "notification-service": 0.05,
    }
    log_errors = {
        "order-service": 6,
        "auth-service": 0,
        "product-service": 0,
        "payment-service": 5,
        "notification-service": 0,
    }
    ranked = rank_root_causes(graph, anomaly_scores, log_errors)
    assert ranked[0].service == "payment-service"
    assert ranked[1].service == "order-service"


def test_evaluate_rca_ranking_computes_top1_top3_mrr() -> None:
    metrics = evaluate_rca_ranking(
        [
            (["payment-service", "order-service", "auth-service"], "payment-service"),
            (["order-service", "product-service", "auth-service"], "product-service"),
        ]
    )
    assert metrics["top1_accuracy"] == 0.5
    assert metrics["top3_accuracy"] == 1.0
    assert metrics["mrr"] == 0.75
