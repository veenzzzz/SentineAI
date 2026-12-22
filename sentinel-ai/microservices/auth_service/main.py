"""Simulated Authentication microservice."""

from __future__ import annotations

from microservices.shared.base import build_base_service, simulate_fault_behavior

app, state = build_base_service("auth-service", base_cpu=18.0, base_memory=32.0)


@app.post("/auth/verify")
async def verify_token(payload: dict[str, str] | None = None) -> dict[str, object]:
    """Validate an incoming checkout session token."""
    await simulate_fault_behavior(state, base_latency_ms=16.0, base_db_ms=7.0)
    token = (payload or {}).get("token", "demo-token")
    return {"authenticated": True, "user_id": "usr_1042", "token_prefix": token[:6]}
