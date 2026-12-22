"""Isolation Forest anomaly detection module with artifact persistence and evaluation."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest
from sklearn.metrics import f1_score, precision_score, recall_score, roc_auc_score
from sklearn.preprocessing import StandardScaler

from ml_engine.features import FEATURE_COLUMNS


@dataclass(frozen=True, slots=True)
class AnomalyEvaluation:
    """Validation metrics for anomaly detection."""

    precision: float
    recall: float
    f1: float
    roc_auc: float
    false_positive_rate: float


class AnomalyDetector:
    """Unsupervised Isolation Forest trained on healthy microservice telemetry."""

    def __init__(self, contamination: float = 0.04, random_state: int = 42) -> None:
        self.scaler = StandardScaler()
        self.model = IsolationForest(
            n_estimators=200,
            contamination=contamination,
            random_state=random_state,
        )
        self._is_fitted = False

    def fit(self, df: pd.DataFrame) -> None:
        """Fit scaler and Isolation Forest strictly on nominal (healthy) samples."""
        healthy = df[df["is_anomaly"] == 0] if "is_anomaly" in df.columns else df
        x_scaled = self.scaler.fit_transform(healthy[FEATURE_COLUMNS].to_numpy(dtype=float))
        self.model.fit(x_scaled)
        self._is_fitted = True

    def score_samples(self, df: pd.DataFrame) -> np.ndarray:
        """Return anomaly scores scaled so higher values mean more anomalous."""
        if not self._is_fitted:
            raise RuntimeError("AnomalyDetector must be fitted before scoring.")
        x_scaled = self.scaler.transform(df[FEATURE_COLUMNS].to_numpy(dtype=float))
        return -self.model.decision_function(x_scaled)

    def predict(self, df: pd.DataFrame) -> np.ndarray:
        """Return binary predictions (1 = anomaly, 0 = normal)."""
        if not self._is_fitted:
            raise RuntimeError("AnomalyDetector must be fitted before predicting.")
        x_scaled = self.scaler.transform(df[FEATURE_COLUMNS].to_numpy(dtype=float))
        raw = self.model.predict(x_scaled)
        return (raw == -1).astype(int)

    def evaluate(self, df: pd.DataFrame) -> AnomalyEvaluation:
        """Compute precision, recall, F1, ROC-AUC, and false-positive rate."""
        y_true = df["is_anomaly"].to_numpy(dtype=int)
        y_pred = self.predict(df)
        scores = self.score_samples(df)

        negatives = int(np.sum(y_true == 0))
        false_positives = int(np.sum((y_pred == 1) & (y_true == 0)))
        fpr = float(false_positives / negatives) if negatives > 0 else 0.0

        return AnomalyEvaluation(
            precision=round(float(precision_score(y_true, y_pred, zero_division=0)), 4),
            recall=round(float(recall_score(y_true, y_pred, zero_division=0)), 4),
            f1=round(float(f1_score(y_true, y_pred, zero_division=0)), 4),
            roc_auc=round(float(roc_auc_score(y_true, scores)), 4),
            false_positive_rate=round(fpr, 4),
        )

    def save(self, path: Path) -> Path:
        """Persist fitted scaler and Isolation Forest artifact via joblib."""
        path.parent.mkdir(parents=True, exist_ok=True)
        joblib.dump({"scaler": self.scaler, "model": self.model}, path)
        return path

    @classmethod
    def load(cls, path: Path) -> AnomalyDetector:
        """Load a previously saved AnomalyDetector artifact."""
        payload = joblib.load(path)
        instance = cls()
        instance.scaler = payload["scaler"]
        instance.model = payload["model"]
        instance._is_fitted = True
        return instance
