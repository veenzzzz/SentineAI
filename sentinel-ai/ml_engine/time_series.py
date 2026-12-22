"""Time-series trend anomaly detection and Holt linear exponential smoothing forecaster."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True, slots=True)
class ForecastPoint:
    """Single actual-versus-forecast comparison with residual anomaly flag."""

    index: int
    actual: float
    forecast: float
    lower_bound: float
    upper_bound: float
    residual: float
    is_anomaly: bool


def forecast_and_detect(
    values: list[float],
    alpha: float = 0.35,
    beta: float = 0.12,
    z_threshold: float = 2.6,
) -> list[ForecastPoint]:
    """Run one-step-ahead Holt linear smoothing and flag measurements outside bounds."""
    if len(values) < 2:
        return []

    level = float(values[0])
    trend = float(values[1] - values[0])
    residuals: list[float] = [0.0]
    forecasts: list[float] = [level]

    for actual in values[1:]:
        forecast = max(0.0, level + trend)
        residual = float(actual) - forecast
        forecasts.append(forecast)
        residuals.append(residual)

        prev_level = level
        level = alpha * float(actual) + (1.0 - alpha) * (level + trend)
        trend = beta * (level - prev_level) + (1.0 - beta) * trend

    # Robust scale estimate so single large spikes do not mask themselves
    abs_res = np.abs(np.array(residuals[1:], dtype=float))
    mad = float(np.median(abs_res))
    scale = max(12.0, 1.4826 * mad)

    points: list[ForecastPoint] = []
    for idx, actual in enumerate(values):
        fc = forecasts[idx]
        res = residuals[idx]
        band = z_threshold * scale
        points.append(
            ForecastPoint(
                index=idx,
                actual=round(float(actual), 2),
                forecast=round(float(fc), 2),
                lower_bound=round(max(0.0, float(fc - band)), 2),
                upper_bound=round(float(fc + band), 2),
                residual=round(float(res), 2),
                is_anomaly=bool(idx >= 2 and abs(res) > band),
            )
        )
    return points
