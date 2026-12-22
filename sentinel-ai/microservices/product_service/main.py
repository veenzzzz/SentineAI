"""Simulated Product Catalog & Inventory microservice."""

from __future__ import annotations

from microservices.shared.base import build_base_service, simulate_fault_behavior

app, state = build_base_service("product-service", base_cpu=21.0, base_memory=41.0)

_CATALOG = {
    "SKU-101": {"name": "Mechanical Keyboard", "price": 129.0, "stock": 42},
    "SKU-204": {"name": "USB-C Dock", "price": 89.0, "stock": 19},
}


@app.get("/products/{sku}")
async def get_product(sku: str) -> dict[str, object]:
    """Return product metadata and inventory status."""
    await simulate_fault_behavior(state, base_latency_ms=24.0, base_db_ms=11.0)
    product = _CATALOG.get(sku, _CATALOG["SKU-101"])
    return {"sku": sku, **product, "available": True}
