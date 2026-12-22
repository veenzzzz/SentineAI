"""Shared typed state and structured evidence schemas for LangGraph investigation agents."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal, TypedDict

from pydantic import BaseModel, Field


class ToolAuditEntry(BaseModel):
    """Immutable audit entry for every tool invocation executed by an agent."""

    agent: str
    tool_name: str
    arguments: dict[str, Any]
    status: Literal["success", "error"]
    duration_ms: float = Field(ge=0.0)
    summary: str
    timestamp: datetime


class RootCauseConclusion(BaseModel):
    """Evidence-backed root cause hypothesis produced by the Root Cause Analysis Agent."""

    service: str
    category: str
    confidence: float = Field(ge=0.0, le=1.0)
    rank: int = Field(ge=1)
    supporting_evidence: list[str]
    uncertainty_note: str


class InvestigationState(TypedDict, total=False):
    """Shared state flowing through the LangGraph multi-agent workflow."""

    incident_id: str
    status: str
    metrics_snapshot: list[dict[str, Any]]
    log_records: list[dict[str, Any]]
    dependency_edges: list[dict[str, Any]]
    ml_predictions: list[dict[str, Any]]
    log_findings: dict[str, Any]
    metrics_findings: dict[str, Any]
    dependency_findings: dict[str, Any]
    conclusions: list[dict[str, Any]]
    tool_audit: list[dict[str, Any]]
    evidence_coverage: float
    unsupported_claims: int
    reasoning_mode: str
    error: str | None
