"""Simulated Payment Processing microservice."""

from __future__ import annotations

import uuid

from microservices.shared.base import build_base_service, simulate_fault_behavior

app, state = build_base_service("payment-service", base_cpu=28.0, base_memory=46.0)


@app.post("/payments/charge")
async def charge_payment(payload: dict[str, object] | None = None) -> dict[str, object]:
    """Simulate charging an order against the payment gateway and database ledger."""
    await simulate_fault_behavior(state, base_latency_ms=52.0, base_db_ms=19.0)
    amount = (payload or {}).get("amount", 129.0)
    return {
        "payment_id": f"pay_{uuid.uuid4().hex[:10]}",
        "amount": amount,
        "status": "authorized",
    }
