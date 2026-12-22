"""End-to-end training, artifact persistence, and evaluation script for Phase 3 ML models."""

from __future__ import annotations

import json
from dataclasses import asdict
from pathlib import Path

from ml_engine.anomaly_detector import AnomalyDetector
from ml_engine.failure_classifier import FailureClassifier
from ml_engine.features import generate_labeled_dataset
from ml_engine.rca_ranker import build_dependency_graph, evaluate_rca_ranking, rank_root_causes


def run_training_pipeline(
    artifacts_dir: Path = Path("ml_engine/artifacts"),
    report_path: Path = Path("experiments/phase3_evaluation.json"),
) -> dict[str, object]:
    """Train Isolation Forest & XGBoost models, evaluate RCA vs baseline, and save artifacts."""
    df = generate_labeled_dataset(samples_per_class=240, seed=42)

    detector = AnomalyDetector(contamination=0.04, random_state=42)
    detector.fit(df)
    anomaly_metrics = detector.evaluate(df)
    detector.save(artifacts_dir / "isolation_forest.joblib")

    classifier = FailureClassifier(random_state=42)
    classifier_metrics = classifier.fit_and_evaluate(df, test_size=0.25)
    classifier.save(artifacts_dir / "xgboost_classifier.joblib")

    graph = build_dependency_graph(
        [
            ("gateway", "order-service"),
            ("order-service", "auth-service"),
            ("order-service", "product-service"),
            ("order-service", "payment-service"),
            ("order-service", "notification-service"),
            ("auth-service", "postgres-db"),
            ("product-service", "postgres-db"),
            ("payment-service", "postgres-db"),
        ]
    )

    services = [
        "auth-service",
        "product-service",
        "order-service",
        "payment-service",
        "notification-service",
    ]
    graph_eval_pairs: list[tuple[list[str], str]] = []
    baseline_eval_pairs: list[tuple[list[str], str]] = []

    for target in services:
        anomaly_scores = {svc: 0.08 for svc in services}
        log_errors = {svc: 0 for svc in services}
        anomaly_scores[target] = 0.92
        log_errors[target] = 5
        if target != "order-service":
            anomaly_scores["order-service"] = 0.78
            log_errors["order-service"] = 6  # Cascading orchestrator emits more logs

        ranked = rank_root_causes(graph, anomaly_scores, log_errors)
        graph_eval_pairs.append(([item.service for item in ranked], target))

        baseline_order = sorted(services, key=lambda s: log_errors[s], reverse=True)
        baseline_eval_pairs.append((baseline_order, target))

    report: dict[str, object] = {
        "dataset_rows": int(len(df)),
        "anomaly_detection": asdict(anomaly_metrics),
        "failure_classification": asdict(classifier_metrics),
        "root_cause_analysis": {
            "graph_ranker": evaluate_rca_ranking(graph_eval_pairs),
            "baseline_log_count": evaluate_rca_ranking(baseline_eval_pairs),
        },
        "artifacts": [
            str(artifacts_dir / "isolation_forest.joblib"),
            str(artifacts_dir / "xgboost_classifier.joblib"),
        ],
    }

    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report


if __name__ == "__main__":
    summary = run_training_pipeline()
    print(json.dumps(summary, indent=2))
