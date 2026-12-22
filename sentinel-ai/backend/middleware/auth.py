"""Reusable API-key authentication dependency for telemetry ingestion routes (Phase 3)."""

from __future__ import annotations

from fastapi import Header, HTTPException, Response, status

from onboarding.credentials import CredentialService, VerifiedCredential

credential_service = CredentialService()


def _extract_raw_key(x_api_key: str | None, authorization: str | None) -> str:
    if x_api_key and x_api_key.strip():
        return x_api_key.strip()
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    return ""


def require_ingestion_auth(
    response: Response,
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
    authorization: str | None = Header(default=None, alias="Authorization"),
    x_application_id: str | None = Header(default=None, alias="X-Application-ID"),
) -> VerifiedCredential:
    """Authenticate an incoming telemetry request using its SHA-256 hashed ingestion key.

    Strictly separate from GEMINI_API_KEY. Never logs or echoes raw keys.
    """
    raw_key = _extract_raw_key(x_api_key, authorization)
    verified, reason, retry_after = credential_service.verify_api_key(raw_key)

    if reason == "rate_limited":
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Rate limit exceeded for this application credential.",
            headers={"Retry-After": str(retry_after), "X-RateLimit-Remaining": "0"},
        )
    if reason == "revoked":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="This application credential has been revoked.",
        )
    if not verified:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Valid application ingestion API key required.",
        )

    if x_application_id and x_application_id.strip() != verified.app_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Provided X-Application-ID does not match this credential.",
        )

    response.headers["X-RateLimit-Remaining"] = str(verified.remaining_requests)
    return verified
