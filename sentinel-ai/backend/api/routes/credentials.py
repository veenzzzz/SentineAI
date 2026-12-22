"""FastAPI routes for Application Credential issuance, rotation, revocation, and verification (Phase 3)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status

from backend.api.routes.applications import registry_service
from backend.middleware.auth import credential_service, require_ingestion_auth
from backend.middleware.tenant import resolve_tenant_context
from onboarding.credentials import (
    CredentialCreateRequest,
    CredentialIssuedResponse,
    CredentialMetadata,
    VerifiedCredential,
)
from onboarding.models import OnboardingAuditLog, TenantContext
from onboarding.service import _generate_id

router = APIRouter(tags=["Application Credentials"])


def _record_credential_audit(org_id: str, app_id: str, actor: str, action: str, detail: str) -> None:
    """Append a secret-free audit entry scoped to the owning organization."""
    registry_service._audit_logs.insert(
        0,
        OnboardingAuditLog(
            audit_id=_generate_id("aud"),
            organization_id=org_id,
            app_id=app_id,
            actor=actor,
            action=action,
            detail=detail,
        ),
    )


@router.post(
    "/applications/{app_id}/credentials",
    response_model=CredentialIssuedResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Issue a new application ingestion API key (plaintext shown once)",
)
async def create_credential(
    app_id: str,
    payload: CredentialCreateRequest | None = None,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> CredentialIssuedResponse:
    app = registry_service.get_application(app_id, organization_id=tenant.organization_id)
    if not app:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found.")
    label = payload.label if payload else "default"
    issued = credential_service.issue_credential(
        app_id=app.app_id,
        organization_id=app.organization_id,
        label=label,
    )
    _record_credential_audit(
        app.organization_id,
        app.app_id,
        tenant.actor,
        "credential.created",
        f"Issued ingestion credential '{issued.key_prefix}' (label: {issued.label}).",
    )
    return issued


@router.get(
    "/applications/{app_id}/credentials",
    response_model=list[CredentialMetadata],
    summary="List credential metadata (never exposes secrets or hashes)",
)
async def list_application_credentials(
    app_id: str,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> list[CredentialMetadata]:
    app = registry_service.get_application(app_id, organization_id=tenant.organization_id)
    if not app:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found.")
    return credential_service.list_credentials(app_id=app.app_id, organization_id=app.organization_id)


@router.post(
    "/applications/{app_id}/credentials/rotate",
    response_model=CredentialIssuedResponse,
    summary="Rotate application credentials (revokes active keys and returns one new key)",
)
async def rotate_application_credentials(
    app_id: str,
    payload: CredentialCreateRequest | None = None,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> CredentialIssuedResponse:
    app = registry_service.get_application(app_id, organization_id=tenant.organization_id)
    if not app:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found.")
    label = payload.label if payload else "rotated"
    issued, revoked_count = credential_service.rotate_credentials(
        app_id=app.app_id,
        organization_id=app.organization_id,
        label=label,
    )
    _record_credential_audit(
        app.organization_id,
        app.app_id,
        tenant.actor,
        "credential.rotated",
        f"Rotated credentials (revoked {revoked_count}); issued '{issued.key_prefix}'.",
    )
    return issued


@router.delete(
    "/applications/{app_id}/credentials/{credential_id}",
    response_model=CredentialMetadata,
    summary="Revoke a specific application credential",
)
async def revoke_application_credential(
    app_id: str,
    credential_id: str,
    tenant: TenantContext = Depends(resolve_tenant_context),
) -> CredentialMetadata:
    app = registry_service.get_application(app_id, organization_id=tenant.organization_id)
    if not app:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found.")
    revoked = credential_service.revoke_credential(
        credential_id=credential_id,
        app_id=app.app_id,
        organization_id=app.organization_id,
    )
    if not revoked:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Credential not found.")
    _record_credential_audit(
        app.organization_id,
        app.app_id,
        tenant.actor,
        "credential.revoked",
        f"Revoked credential '{revoked.key_prefix}' ({revoked.credential_id}).",
    )
    return revoked


@router.post(
    "/credentials/verify",
    response_model=VerifiedCredential,
    summary="Verify an ingestion API key without exposing secrets",
)
async def verify_credential_endpoint(
    auth: VerifiedCredential = Depends(require_ingestion_auth),
) -> VerifiedCredential:
    return auth
