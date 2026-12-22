"""Tenant context resolution and isolation enforcement for multi-tenant routes (Phase 2)."""

from __future__ import annotations

import re

from fastapi import Header, HTTPException, Query, status

from onboarding.models import TenantContext

TENANT_ID_PATTERN = re.compile(r"^[a-zA-Z0-9_-]{3,64}$")


def validate_tenant_id(value: str, field_name: str = "organization_id") -> str:
    """Validate identifier format to reject malformed or injection-prone inputs."""
    cleaned = value.strip()
    if not TENANT_ID_PATTERN.match(cleaned):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid {field_name} format.",
        )
    return cleaned


def resolve_tenant_context(
    x_organization_id: str | None = Header(default=None, alias="X-Organization-ID"),
    organization_id: str | None = Query(default=None, max_length=64),
    x_actor: str | None = Header(default=None, alias="X-Actor"),
) -> TenantContext:
    """Resolve and cross-check tenant identity from header and query parameters.

    If both X-Organization-ID and organization_id query parameter are supplied
    with different values, reject with 403 to prevent tenant confusion attacks.
    """
    header_org = validate_tenant_id(x_organization_id, "X-Organization-ID") if x_organization_id else None
    query_org = validate_tenant_id(organization_id, "organization_id") if organization_id else None

    if header_org and query_org and header_org != query_org:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Conflicting organization identifiers between header and query.",
        )

    actor = (x_actor or "workspace").strip()[:80] or "workspace"
    if header_org:
        return TenantContext(organization_id=header_org, actor=actor, source="header")
    if query_org:
        return TenantContext(organization_id=query_org, actor=actor, source="query")
    return TenantContext(organization_id=None, actor=actor, source="none")


def verify_org_path_access(path_org_id: str, tenant: TenantContext) -> str:
    """Verify the requested organization path matches the caller's resolved tenant context."""
    clean_path_org = validate_tenant_id(path_org_id, "org_id")
    if tenant.organization_id and tenant.organization_id != clean_path_org:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied for the requested organization.",
        )
    return clean_path_org
