"""FastAPI routes for dashboard user authentication, sessions, and organization RBAC."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Header, HTTPException, status

from backend.api.routes.applications import registry_service
from backend.middleware.tenant import (
    _extract_bearer_token,
    require_authenticated_user,
    user_auth_service,
    validate_tenant_id,
)
from backend.services.user_auth import (
    AuthSessionResponse,
    DuplicateEmailError,
    GrantMembershipRequest,
    LoginRequest,
    OrganizationMembership,
    RegisterRequest,
    UserPublic,
    UserRole,
)
from onboarding.models import OrganizationCreateRequest
from onboarding.service import DuplicateOrganizationError

router = APIRouter(prefix="/auth", tags=["Authentication & RBAC"])


@router.post("/register", response_model=AuthSessionResponse, status_code=status.HTTP_201_CREATED)
async def register_user(payload: RegisterRequest) -> AuthSessionResponse:
    """Register a dashboard user with salted scrypt password hashing.

    If `organization_id` is omitted, creates a personal starter organization and assigns `admin`.
    """
    org_id = payload.organization_id.strip() if payload.organization_id else None
    if org_id:
        org_id = validate_tenant_id(org_id, "organization_id")
        if user_auth_service.has_org_members(org_id) or registry_service.get_organization(org_id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Organization already exists; ask an organization admin to add your account.",
            )
    else:
        safe_name = f"{payload.display_name.strip()}'s Org"[:120]
        try:
            created_org = registry_service.create_organization(
                OrganizationCreateRequest(name=safe_name, description="Created during user registration."),
                actor=payload.email.strip().lower(),
            )
            org_id = created_org.org_id
        except DuplicateOrganizationError:
            org_id = None

    try:
        return user_auth_service.register_user(
            payload.email,
            payload.display_name,
            payload.password,
            initial_org_id=org_id,
        )
    except DuplicateEmailError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.post("/login", response_model=AuthSessionResponse)
async def login_user(payload: LoginRequest) -> AuthSessionResponse:
    """Verify email/password and issue a signed, revocable server-side Bearer token."""
    session = user_auth_service.authenticate(payload.email, payload.password)
    if not session:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )
    return session


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout_user(
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> None:
    """Revoke the caller's current Bearer session token server-side."""
    token = _extract_bearer_token(authorization)
    if token:
        user_auth_service.revoke_token(token)


@router.get("/me")
async def get_current_user(
    user: UserPublic = Depends(require_authenticated_user),
) -> dict[str, object]:
    """Return the authenticated user's profile and server-side organization memberships."""
    return {
        "user": user.model_dump(),
        "memberships": [m.model_dump() for m in user_auth_service.list_user_memberships(user.user_id)],
    }


@router.post("/organizations/{org_id}/members", response_model=OrganizationMembership, status_code=status.HTTP_201_CREATED)
async def grant_org_member(
    org_id: str,
    payload: GrantMembershipRequest,
    user: UserPublic = Depends(require_authenticated_user),
) -> OrganizationMembership:
    """Grant or update a user's role within an organization (requires organization admin)."""
    clean_org = validate_tenant_id(org_id, "org_id")
    caller_membership = user_auth_service.get_membership(clean_org, user.user_id)
    if not caller_membership or caller_membership.role != UserRole.ADMIN:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Organization admin role is required to manage members.",
        )
    target = user_auth_service.get_user_by_email(payload.email)
    if not target:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No registered user found for that email address.",
        )
    return user_auth_service.grant_membership(clean_org, target.user_id, payload.role)


@router.get("/organizations/{org_id}/members")
async def list_org_members(
    org_id: str,
    user: UserPublic = Depends(require_authenticated_user),
) -> list[dict[str, object]]:
    """List members and roles of an organization (requires membership in that organization)."""
    clean_org = validate_tenant_id(org_id, "org_id")
    if not user_auth_service.get_membership(clean_org, user.user_id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied for the requested organization.",
        )
    return user_auth_service.list_org_members(clean_org)
