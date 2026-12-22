"""XGBoost multi-class failure classifier categorizing database, network, application, and infrastructure faults."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.metrics import f1_score, precision_score, recall_score, roc_auc_score
from sklearn.model_selection import train_test_split
from xgboost import XGBClassifier

from ml_engine.features import FAILURE_CATEGORIES, FEATURE_COLUMNS


@dataclass(frozen=True, slots=True)
class ClassifierEvaluation:
    """Macro evaluation metrics and feature importances for failure classification."""

    precision_macro: float
    recall_macro: float
    f1_macro: float
    roc_auc_ovr: float
    feature_importances: dict[str, float]


class FailureClassifier:
    """Multi-class XGBoost model classifying telemetry snapshots into failure domains."""

    def __init__(self, random_state: int = 42) -> None:
        self.label_to_id = {label: idx for idx, label in enumerate(FAILURE_CATEGORIES)}
        self.id_to_label = {idx: label for label, idx in self.label_to_id.items()}
        self.model = XGBClassifier(
            n_estimators=160,
            max_depth=4,
            learning_rate=0.08,
            subsample=0.9,
            colsample_bytree=0.9,
            objective="multi:softprob",
            num_class=len(FAILURE_CATEGORIES),
            eval_metric="mlogloss",
            random_state=random_state,
        )
        self._is_fitted = False

    def fit_and_evaluate(self, df: pd.DataFrame, test_size: float = 0.25) -> ClassifierEvaluation:
        """Train on stratified split and report holdout macro metrics."""
        x = df[FEATURE_COLUMNS].to_numpy(dtype=float)
        y = np.array([self.label_to_id[str(c)] for c in df["category"]], dtype=int)

        x_train, x_test, y_train, y_test = train_test_split(
            x, y, test_size=test_size, random_state=42, stratify=y
        )

        self.model.fit(x_train, y_train)
        self._is_fitted = True

        y_pred = self.model.predict(x_test)
        y_proba = self.model.predict_proba(x_test)
        roc_auc = float(roc_auc_score(y_test, y_proba, multi_class="ovr", average="macro"))

        importances = {
            name: round(float(score), 4)
            for name, score in zip(FEATURE_COLUMNS, self.model.feature_importances_, strict=True)
        }

        return ClassifierEvaluation(
            precision_macro=round(float(precision_score(y_test, y_pred, average="macro", zero_division=0)), 4),
            recall_macro=round(float(recall_score(y_test, y_pred, average="macro", zero_division=0)), 4),
            f1_macro=round(float(f1_score(y_test, y_pred, average="macro", zero_division=0)), 4),
            roc_auc_ovr=round(roc_auc, 4),
            feature_importances=importances,
        )

    def predict_one(self, sample: dict[str, float]) -> dict[str, object]:
        """Classify a single service metric snapshot with class probabilities."""
        if not self._is_fitted:
            raise RuntimeError("FailureClassifier must be fitted before predicting.")
        row = np.array([[float(sample[col]) for col in FEATURE_COLUMNS]], dtype=float)
        probs = self.model.predict_proba(row)[0]
        top_idx = int(np.argmax(probs))
        return {
            "category": self.id_to_label[top_idx],
            "confidence": round(float(probs[top_idx]), 4),
            "probabilities": {
                self.id_to_label[i]: round(float(probs[i]), 4)
                for i in range(len(FAILURE_CATEGORIES))
            },
        }

    def save(self, path: Path) -> Path:
        """Persist trained XGBoost model artifact."""
        path.parent.mkdir(parents=True, exist_ok=True)
        joblib.dump(self.model, path)
        return path
