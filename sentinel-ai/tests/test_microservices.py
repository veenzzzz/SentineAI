"""Unit tests for Phase 2 microservice fault injection and labeled incident creation."""

from __future__ import annotations

import pytest
from fastapi import HTTPException

from microservices.fault_injector import build_labeled_incident
from microservices.shared.base import FaultRequest, ServiceFaultState, simulate_fault_behavior


def test_build_labeled_incident_records_ground_truth_and_impact() -> None:
    incident = build_labeled_incident("payment-service", "db_failure")
    assert incident.incident_id.startswith("INC-")
    assert incident.severity == "critical"
    assert incident.ground_truth_root_cause == "payment-service:db_failure"
    assert "payment-service" in incident.affected_services
    assert "order-service" in incident.affected_services
    assert incident.status == "active"


def test_fault_state_transitions_and_clear() -> None:
    state = ServiceFaultState(service_name="product-service")
    assert state.current_fault() is None

    state.apply_fault(FaultRequest(failure_type="cpu_spike", intensity=1.2))
    snap = state.metrics_snapshot()
    assert snap["status"] == "degraded"
    assert snap["active_fault"] == "cpu_spike"
    assert float(snap["cpu_percent"]) >= 86.0  # type: ignore[arg-type]

    state.clear_fault()
    assert state.current_fault() is None
    assert state.metrics_snapshot()["status"] == "healthy"


@pytest.mark.asyncio
async def test_simulate_fault_raises_http_500_on_http_500_mode() -> None:
    state = ServiceFaultState(service_name="auth-service")
    state.apply_fault(FaultRequest(failure_type="http_500"))

    with pytest.raises(HTTPException) as exc_info:
        await simulate_fault_behavior(state)
    assert exc_info.value.status_code == 500
