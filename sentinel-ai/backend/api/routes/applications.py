"""FastAPI routes for Application Registration & Onboarding (Phases 1–2)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status

from backend.middleware.auth import credential_service
from backend.middleware.tenant import resolve_tenant_context, validate_tenant_id
from onboarding.models import (
    ApplicationCreateRequest,
    ApplicationRecord,
    ApplicationUpdateRequest,
    TenantContext,
)
from onboarding.service import ApplicationRegistrationService

router = APIRouter(prefix="/applications", tags=["Application Onboarding"])

registry_service = ApplicationRegistrationService()


@router.post(
    "",
    response_model=ApplicationRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Register a new application for SentinelAI monitoring",
)
async def register_application(
    payload: ApplicationCreateRequest,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> ApplicationRecord:
    body_org = validate_tenant_id(payload.organization_id, "organization_id") if payload.organization_id else None
    if tenant.organization_id and body_org and tenant.organization_id != body_org:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Conflicting organization_id between request context and body.",
        )
    effective_org = tenant.organization_id or body_org
    resolved_payload = (
        payload.model_copy(update={"organization_id": effective_org}) if effective_org else payload
    )
    return registry_service.register_application(resolved_payload, actor=tenant.actor)


@router.get(
    "",
    response_model=list[ApplicationRecord],
    summary="List registered applications scoped to the resolved tenant",
)
async def list_applications(
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> list[ApplicationRecord]:
    return registry_service.list_applications(organization_id=tenant.organization_id)


@router.get(
    "/{app_id}",
    response_model=ApplicationRecord,
    summary="Retrieve a single registered application",
)
async def get_application(
    app_id: str,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> ApplicationRecord:
    app = registry_service.get_application(app_id, organization_id=tenant.organization_id)
    if not app:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found.")
    return app


@router.patch(
    "/{app_id}",
    response_model=ApplicationRecord,
    summary="Update application metadata, environment, or alert thresholds",
)
async def update_application(
    app_id: str,
    payload: ApplicationUpdateRequest,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> ApplicationRecord:
    updated = registry_service.update_application(
        app_id,
        payload,
        organization_id=tenant.organization_id,
        actor=tenant.actor,
    )
    if not updated:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found.")
    return updated


@router.delete(
    "/{app_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a registered application",
)
async def delete_application(
    app_id: str,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> None:
    deleted = registry_service.delete_application(
        app_id,
        organization_id=tenant.organization_id,
        actor=tenant.actor,
    )
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found.")
    from backend.api.routes.ingestion import telemetry_store

    credential_service.purge_for_app(app_id)
    telemetry_store.purge_for_app(app_id)
