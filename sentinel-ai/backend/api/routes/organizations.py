"""FastAPI routes for multi-tenant Organization Management & Audit Logs (Phase 2)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status

from backend.api.routes.applications import registry_service
from backend.middleware.auth import credential_service
from backend.middleware.tenant import (
    resolve_tenant_context,
    user_auth_service,
    verify_org_path_access,
)
from backend.services.user_auth import UserRole
from onboarding.models import (
    ApplicationRecord,
    OnboardingAuditLog,
    OrganizationCreateRequest,
    OrganizationRecord,
    OrganizationSummary,
    OrganizationUpdateRequest,
    TenantContext,
)
from onboarding.service import DuplicateOrganizationError

router = APIRouter(prefix="/organizations", tags=["Organizations & Tenants"])


@router.post(
    "",
    response_model=OrganizationRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new tenant organization",
)
async def create_organization(
    payload: OrganizationCreateRequest,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> OrganizationRecord:
    try:
        created = registry_service.create_organization(payload, actor=tenant.actor)
    except DuplicateOrganizationError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    if tenant.authenticated and tenant.user_id:
        user_auth_service.grant_membership(created.org_id, tenant.user_id, UserRole.ADMIN)
    return created


@router.get(
    "",
    response_model=list[OrganizationSummary],
    summary="List organizations visible to the current tenant context",
)
async def list_organizations(
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> list[OrganizationSummary]:
    return registry_service.list_organizations(organization_id=tenant.organization_id)


@router.get(
    "/{org_id}",
    response_model=OrganizationSummary,
    summary="Retrieve organization details and application count",
)
async def get_organization(
    org_id: str,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> OrganizationSummary:
    verified_org = verify_org_path_access(org_id, tenant)
    org = registry_service.get_organization(verified_org)
    if not org:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organization not found.")
    return org


@router.patch(
    "/{org_id}",
    response_model=OrganizationSummary,
    summary="Update organization name or description",
)
async def update_organization(
    org_id: str,
    payload: OrganizationUpdateRequest,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> OrganizationSummary:
    verified_org = verify_org_path_access(org_id, tenant, min_role=UserRole.ADMIN)
    try:
        updated = registry_service.update_organization(verified_org, payload, actor=tenant.actor)
    except DuplicateOrganizationError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    if not updated:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organization not found.")
    return updated


@router.delete(
    "/{org_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete an organization and cascade-remove its registered applications",
)
async def delete_organization(
    org_id: str,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> None:
    verified_org = verify_org_path_access(org_id, tenant, min_role=UserRole.ADMIN)
    deleted = registry_service.delete_organization(verified_org, actor=tenant.actor)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organization not found.")
    from backend.api.routes.ingestion import telemetry_store

    credential_service.purge_for_org(verified_org)
    telemetry_store.purge_for_org(verified_org)


@router.get(
    "/{org_id}/applications",
    response_model=list[ApplicationRecord],
    summary="List applications belonging strictly to the specified organization",
)
async def list_organization_applications(
    org_id: str,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> list[ApplicationRecord]:
    verified_org = verify_org_path_access(org_id, tenant)
    if not registry_service.get_organization(verified_org):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organization not found.")
    return registry_service.list_applications(organization_id=verified_org)


@router.get(
    "/{org_id}/audit-logs",
    response_model=list[OnboardingAuditLog],
    summary="List onboarding audit logs strictly scoped to the specified organization",
)
async def list_organization_audit_logs(
    org_id: str,
    limit: int = Query(default=100, ge=1, le=200),
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> list[OnboardingAuditLog]:
    verified_org = verify_org_path_access(org_id, tenant)
    if not registry_service.get_organization(verified_org):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organization not found.")
    return registry_service.list_audit_logs(organization_id=verified_org, limit=limit)
