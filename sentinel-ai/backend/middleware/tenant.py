"""Tenant context resolution, Bearer-token authentication, RBAC, and isolation enforcement."""

from __future__ import annotations

import re

from fastapi import Depends, Header, HTTPException, Query, status

from backend.services.user_auth import (
    ROLE_RANK,
    UserAuthService,
    UserPublic,
    UserRole,
    auth_enforcement_enabled,
)
from onboarding.models import TenantContext

TENANT_ID_PATTERN = re.compile(r"^[a-zA-Z0-9_-]{3,64}$")
user_auth_service = UserAuthService()


def validate_tenant_id(value: str, field_name: str = "organization_id") -> str:
    """Validate identifier format to reject malformed or injection-prone inputs."""
    cleaned = value.strip()
    if not TENANT_ID_PATTERN.match(cleaned):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid {field_name} format.",
        )
    return cleaned


def _extract_bearer_token(authorization: str | None) -> str:
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    return ""


def require_authenticated_user(
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> UserPublic:
    """Authenticate a dashboard user via signed, revocable server-side Bearer token."""
    raw_token = _extract_bearer_token(authorization)
    if not raw_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authorization Bearer token is required.",
        )
    user = user_auth_service.verify_bearer_token(raw_token)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid, expired, or revoked session token.",
        )
    return user


def resolve_tenant_context(
    x_organization_id: str | None = Header(default=None, alias="X-Organization-ID"),
    organization_id: str | None = Query(default=None, max_length=64),
    x_actor: str | None = Header(default=None, alias="X-Actor"),
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> TenantContext:
    """Resolve and verify tenant identity.

    - When an `Authorization: Bearer <token>` header is present, the token is verified
      server-side, the caller's organization membership is enforced (403 on unauthorized org),
      and identity/role come strictly from the verified session (never spoofable headers).
    - In `staging`/`production` (or when `SENTINEL_REQUIRE_AUTH=true`), requests without a
      valid Bearer token are rejected with 401.
    - In local `development`/`test` without `SENTINEL_REQUIRE_AUTH=true`, header/query tenant
      resolution remains available for automated tests and local exploration.
    """
    header_org = validate_tenant_id(x_organization_id, "X-Organization-ID") if x_organization_id else None
    query_org = validate_tenant_id(organization_id, "organization_id") if organization_id else None

    if header_org and query_org and header_org != query_org:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Conflicting organization identifiers between header and query.",
        )

    requested_org = header_org or query_org
    raw_token = _extract_bearer_token(authorization)

    if raw_token:
        user = user_auth_service.verify_bearer_token(raw_token)
        if not user:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid, expired, or revoked session token.",
            )
        if requested_org:
            membership = user_auth_service.get_membership(requested_org, user.user_id)
            if not membership:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="User does not belong to the requested organization.",
                )
            return TenantContext(
                organization_id=requested_org,
                actor=user.email,
                source="bearer_token",
                user_id=user.user_id,
                role=membership.role.value,
                authenticated=True,
            )
        # If no org specified, default to the user's first organization membership (if any)
        memberships = user_auth_service.list_user_memberships(user.user_id)
        if memberships:
            first = memberships[0]
            return TenantContext(
                organization_id=first.organization_id,
                actor=user.email,
                source="bearer_token",
                user_id=user.user_id,
                role=first.role.value,
                authenticated=True,
            )
        return TenantContext(
            organization_id=None,
            actor=user.email,
            source="bearer_token",
            user_id=user.user_id,
            role=None,
            authenticated=True,
        )

    # No Bearer token supplied — fail closed in staging/production or when required
    if auth_enforcement_enabled():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Sign in and pass Authorization: Bearer <token>.",
        )

    actor = (x_actor or "workspace").strip()[:80] or "workspace"
    if header_org:
        return TenantContext(organization_id=header_org, actor=actor, source="header")
    if query_org:
        return TenantContext(organization_id=query_org, actor=actor, source="query")
    return TenantContext(organization_id=None, actor=actor, source="none")


def require_org_role(min_role: UserRole):
    """FastAPI dependency enforcing minimum RBAC role within the resolved organization."""

    def _checker(tenant: TenantContext = Depends(resolve_tenant_context)) -> TenantContext:
        if not tenant.organization_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Organization context is required.",
            )
        if tenant.authenticated or auth_enforcement_enabled():
            try:
                actual_role = UserRole(tenant.role or "")
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Insufficient organization role.",
                ) from exc
            if ROLE_RANK[actual_role] < ROLE_RANK[min_role]:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=f"Requires '{min_role.value}' role or higher.",
                )
        return tenant

    return _checker


def verify_org_path_access(
    path_org_id: str,
    tenant: TenantContext,
    *,
    min_role: UserRole | None = None,
) -> str:
    """Verify the requested organization path matches the caller's resolved tenant context."""
    clean_path_org = validate_tenant_id(path_org_id, "org_id")
    if tenant.authenticated and tenant.user_id:
        membership = user_auth_service.get_membership(clean_path_org, tenant.user_id)
        if not membership:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied for the requested organization.",
            )
        if min_role and ROLE_RANK[membership.role] < ROLE_RANK[min_role]:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Requires '{min_role.value}' role or higher in the requested organization.",
            )
        return clean_path_org
    if tenant.organization_id and tenant.organization_id != clean_path_org:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied for the requested organization.",
        )
    return clean_path_org
