"""Simulated Notification Dispatch microservice."""

from __future__ import annotations

import uuid

from microservices.shared.base import build_base_service, simulate_fault_behavior

app, state = build_base_service("notification-service", base_cpu=14.0, base_memory=29.0)


@app.post("/notifications/send")
async def send_notification(payload: dict[str, object] | None = None) -> dict[str, object]:
    """Simulate sending an order confirmation notification."""
    await simulate_fault_behavior(state, base_latency_ms=19.0, base_db_ms=4.0)
    return {
        "notification_id": f"ntf_{uuid.uuid4().hex[:10]}",
        "channel": (payload or {}).get("channel", "email"),
        "status": "queued",
    }
