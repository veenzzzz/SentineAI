"""Compiled LangGraph StateGraph orchestrating the Phase 4 multi-agent investigation."""

from __future__ import annotations

import asyncio
import uuid

from langgraph.graph import END, StateGraph

from agents.nodes import (
    coordinator_node,
    dependency_analysis_node,
    log_analysis_node,
    metrics_analysis_node,
    root_cause_node,
)
from agents.state import InvestigationState


def build_investigation_graph():
    """Compile the sequential multi-agent LangGraph investigation workflow."""
    graph = StateGraph(InvestigationState)

    graph.add_node("coordinator", coordinator_node)
    graph.add_node("log_analysis", log_analysis_node)
    graph.add_node("metrics_analysis", metrics_analysis_node)
    graph.add_node("dependency_analysis", dependency_analysis_node)
    graph.add_node("root_cause", root_cause_node)

    graph.set_entry_point("coordinator")
    graph.add_edge("coordinator", "log_analysis")
    graph.add_edge("log_analysis", "metrics_analysis")
    graph.add_edge("metrics_analysis", "dependency_analysis")
    graph.add_edge("dependency_analysis", "root_cause")
    graph.add_edge("root_cause", END)

    return graph.compile()


async def run_investigation(
    initial_state: InvestigationState,
    timeout_seconds: float = 30.0,
) -> InvestigationState:
    """Execute the LangGraph workflow with a hard execution timeout."""
    workflow = build_investigation_graph()
    payload: InvestigationState = {
        "incident_id": initial_state.get("incident_id") or f"INV-{uuid.uuid4().hex[:8].upper()}",
        **initial_state,
    }
    return await asyncio.wait_for(
        asyncio.to_thread(workflow.invoke, payload),
        timeout=timeout_seconds,
    )
