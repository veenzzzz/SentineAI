"""FastAPI routes exposing SentinelAI advanced detection, deployments, knowledge base, and postmortems."""

from __future__ import annotations

from dataclasses import asdict
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Query
from pydantic import BaseModel, Field

from deployments.tracker import DeploymentEvent, correlate_deployments_with_incidents
from knowledge_base.store import IncidentKnowledgeRecord, InMemoryKnowledgeStore
from ml_engine.advanced_detection import (
    compute_adaptive_threshold,
    detect_log_anomalies,
    predict_resource_exhaustion,
)
from reports.pdf_generator import build_postmortem_sections

router = APIRouter(prefix="/advanced", tags=["Advanced AIOps"])

_knowledge_store = InMemoryKnowledgeStore()
_deployments: list[DeploymentEvent] = []


class DetectionRequest(BaseModel):
    service: str = Field(min_length=1, max_length=64)
    metric: str = Field(default="latency_ms", max_length=64)
    history: list[float] = Field(default_factory=list, max_length=500)
    current_value: float
    prediction_threshold: float = 85.0
    logs: list[dict[str, Any]] = Field(default_factory=list, max_length=200)


class DeploymentCorrelationRequest(BaseModel):
    incidents: list[dict[str, Any]] = Field(default_factory=list, max_length=100)
    window_minutes: float = Field(default=60.0, ge=1.0, le=1440.0)


@router.post("/detection", summary="Evaluate adaptive thresholds, log anomalies, and predictive warnings")
async def evaluate_detection(payload: DetectionRequest) -> dict[str, Any]:
    adaptive = compute_adaptive_threshold(
        service=payload.service,
        metric=payload.metric,
        history=payload.history,
        current_value=payload.current_value,
    )
    log_anomalies = detect_log_anomalies(payload.logs)
    warning = predict_resource_exhaustion(
        service=payload.service,
        metric=payload.metric,
        history=[*payload.history, payload.current_value],
        threshold=payload.prediction_threshold,
    )
    return {
        "adaptive_threshold": asdict(adaptive),
        "log_anomalies": [asdict(item) for item in log_anomalies],
        "prediction": asdict(warning) if warning is not None else None,
    }


@router.get("/knowledge", summary="List or search resolved incident knowledge base records")
async def query_knowledge(q: str = Query(default="", max_length=200)) -> dict[str, Any]:
    entries = [rec.model_dump(mode="json") for rec in _knowledge_store.list_all()]
    matches = _knowledge_store.search_similar(q) if q.strip() else []
    serialized_matches = [
        {
            "record": item["record"].model_dump(mode="json"),
            "similarity_score": item["similarity_score"],
            "shared_terms": item["shared_terms"],
            "note": item["note"],
        }
        for item in matches
    ]
    return {"entries": entries, "matches": serialized_matches}


@router.post("/knowledge", summary="Store a verified incident resolution in the knowledge base")
async def add_knowledge(record: IncidentKnowledgeRecord) -> dict[str, Any]:
    _knowledge_store.add(record)
    return {"stored": record.model_dump(mode="json"), "total": len(_knowledge_store.list_all())}


@router.get("/deployments", summary="List recorded service deployments")
async def list_deployments() -> dict[str, Any]:
    return {"deployments": [d.model_dump(mode="json") for d in _deployments]}


@router.post("/deployments", summary="Record a deployment event")
async def record_deployment(event: DeploymentEvent) -> dict[str, Any]:
    _deployments.insert(0, event)
    return {"deployment": event.model_dump(mode="json"), "total": len(_deployments)}


@router.post("/deployments/correlate", summary="Correlate recorded deployments with incidents (non-causal)")
async def correlate_deployments(payload: DeploymentCorrelationRequest) -> dict[str, Any]:
    normalized_incidents: list[dict[str, Any]] = []
    for inc in payload.incidents:
        copy = dict(inc)
        raw_ts = copy.get("start_time")
        if isinstance(raw_ts, str):
            try:
                copy["start_time"] = datetime.fromisoformat(raw_ts.replace("Z", "+00:00"))
            except ValueError:
                continue
        normalized_incidents.append(copy)

    correlations = correlate_deployments_with_incidents(
        _deployments,
        normalized_incidents,
        window_minutes=payload.window_minutes,
    )
    return {"correlations": correlations}


@router.post("/postmortem/sections", summary="Build grounded 10-section postmortem payload")
async def postmortem_sections(report: dict[str, Any]) -> dict[str, Any]:
    sections = build_postmortem_sections(report)
    return {"sections": [{"heading": h, "body": b} for h, b in sections]}
