"""Simulated Order Orchestrator microservice calling Auth, Product, Payment, and Notification."""

from __future__ import annotations

import os
import uuid

import httpx
from fastapi import HTTPException, Request

from microservices.shared.base import build_base_service, simulate_fault_behavior

AUTH_URL = os.getenv("AUTH_SERVICE_URL", "http://auth-service:8001")
PRODUCT_URL = os.getenv("PRODUCT_SERVICE_URL", "http://product-service:8002")
PAYMENT_URL = os.getenv("PAYMENT_SERVICE_URL", "http://payment-service:8004")
NOTIFICATION_URL = os.getenv("NOTIFICATION_SERVICE_URL", "http://notification-service:8005")

app, state = build_base_service("order-service", base_cpu=31.0, base_memory=48.0)


@app.post("/orders/checkout")
async def checkout_order(request: Request, payload: dict[str, object] | None = None) -> dict[str, object]:
    """Orchestrate a full e-commerce checkout across all downstream microservices."""
    trace_id = request.headers.get("X-Trace-ID") or uuid.uuid4().hex
    headers = {"X-Trace-ID": trace_id}
    await simulate_fault_behavior(state, base_latency_ms=22.0, base_db_ms=8.0)

    sku = str((payload or {}).get("sku", "SKU-101"))
    amount = float((payload or {}).get("amount", 129.0))  # type: ignore[arg-type]

    async with httpx.AsyncClient(timeout=4.0) as client:
        try:
            auth_res = await client.post(f"{AUTH_URL}/auth/verify", json={"token": "checkout-tok"}, headers=headers)
            auth_res.raise_for_status()

            prod_res = await client.get(f"{PRODUCT_URL}/products/{sku}", headers=headers)
            prod_res.raise_for_status()

            pay_res = await client.post(f"{PAYMENT_URL}/payments/charge", json={"amount": amount}, headers=headers)
            pay_res.raise_for_status()

            notify_res = await client.post(
                f"{NOTIFICATION_URL}/notifications/send",
                json={"channel": "email", "order_amount": amount},
                headers=headers,
            )
            notify_res.raise_for_status()
        except httpx.HTTPStatusError as exc:
            raise HTTPException(
                status_code=502,
                detail=f"Downstream dependency error ({exc.response.status_code}) at {exc.request.url.path}",
            ) from exc
        except httpx.RequestError as exc:
            raise HTTPException(
                status_code=503,
                detail=f"Downstream dependency unreachable: {exc.request.url.host}",
            ) from exc

    return {
        "order_id": f"ord_{uuid.uuid4().hex[:10]}",
        "trace_id": trace_id,
        "status": "completed",
        "sku": sku,
        "amount": amount,
    }
