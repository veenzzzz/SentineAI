"""Dashboard user authentication, scrypt password hashing, RBAC, and tenant memberships.

Security notes:
- Passwords are stored exclusively as salted scrypt hashes (`scrypt$n$r$p$<salt_hex>$<hash_hex>`).
- Session tokens are signed with HMAC-SHA256 using `AUTH_TOKEN_SECRET` (or a per-process CSPRNG
  fallback when unset) AND tracked server-side by SHA-256 hash for immediate revocation on logout.
- Tenant membership lookups are strictly enforced server-side so callers cannot claim another
  organization via headers or query parameters.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from enum import Enum

from pydantic import BaseModel, Field

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_EPHEMERAL_AUTH_SECRET = secrets.token_bytes(32)
_SCRYPT_N = 16384
_SCRYPT_R = 8
_SCRYPT_P = 1


class UserRole(str, Enum):
    VIEWER = "viewer"
    RESPONDER = "responder"
    ADMIN = "admin"


ROLE_RANK: dict[UserRole, int] = {
    UserRole.VIEWER: 1,
    UserRole.RESPONDER: 2,
    UserRole.ADMIN: 3,
}


class UserPublic(BaseModel):
    user_id: str
    email: str
    display_name: str
    is_active: bool = True
    created_at: datetime


class OrganizationMembership(BaseModel):
    membership_id: str
    organization_id: str
    user_id: str
    role: UserRole
    created_at: datetime


class AuthSessionResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_at: datetime
    user: UserPublic
    memberships: list[OrganizationMembership]


class RegisterRequest(BaseModel):
    email: str = Field(min_length=5, max_length=254)
    display_name: str = Field(min_length=2, max_length=120)
    password: str = Field(min_length=8, max_length=128)
    organization_id: str | None = Field(default=None, max_length=64)


class LoginRequest(BaseModel):
    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=1, max_length=128)


class GrantMembershipRequest(BaseModel):
    email: str = Field(min_length=5, max_length=254)
    role: UserRole = UserRole.RESPONDER


class _StoredUser:
    def __init__(self, user: UserPublic, password_hash: str) -> None:
        self.user = user
        self.password_hash = password_hash


class _StoredSession:
    def __init__(self, session_id: str, user_id: str, token_hash: str, expires_at: datetime) -> None:
        self.session_id = session_id
        self.user_id = user_id
        self.token_hash = token_hash
        self.expires_at = expires_at
        self.revoked = False


def _signing_key() -> bytes:
    configured = os.getenv("AUTH_TOKEN_SECRET", "").strip()
    return configured.encode("utf-8") if configured else _EPHEMERAL_AUTH_SECRET


def hash_password(password: str) -> str:
    """Hash a plaintext password using salted scrypt."""
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=_SCRYPT_N,
        r=_SCRYPT_R,
        p=_SCRYPT_P,
    )
    return f"scrypt${_SCRYPT_N}${_SCRYPT_R}${_SCRYPT_P}${salt.hex()}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Constant-time verification of a password against a stored scrypt hash."""
    parts = stored_hash.split("$")
    if len(parts) != 6 or parts[0] != "scrypt":
        return False
    try:
        n, r, p = int(parts[1]), int(parts[2]), int(parts[3])
        salt = bytes.fromhex(parts[4])
        expected = bytes.fromhex(parts[5])
    except ValueError:
        return False
    actual = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=n, r=r, p=p)
    return hmac.compare_digest(actual, expected)


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _sign_payload(payload: dict[str, object]) -> str:
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    b64 = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    sig = hmac.new(_signing_key(), b64.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{b64}.{sig}"


def _verify_signed_token(token: str) -> dict[str, object] | None:
    if "." not in token:
        return None
    b64, sig = token.rsplit(".", 1)
    expected_sig = hmac.new(_signing_key(), b64.encode("ascii"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected_sig, sig):
        return None
    try:
        padded = b64 + "=" * (-len(b64) % 4)
        data = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8"))
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def auth_enforcement_enabled() -> bool:
    """Fail closed in staging/production unless explicitly overridden for local testing."""
    explicit = os.getenv("SENTINEL_REQUIRE_AUTH", "").strip().lower()
    if explicit in {"true", "1", "yes"}:
        return True
    if explicit in {"false", "0", "no"}:
        return False
    app_env = os.getenv("APP_ENV", "development").strip().lower()
    return app_env in {"production", "staging"}


class DuplicateEmailError(ValueError):
    """Raised when registering an email that already exists."""


class UserAuthService:
    """In-memory user, session, and org-membership store (SQL schema in 006_user_auth_rbac.sql)."""

    def __init__(self, ttl_seconds: int = 3600 * 8) -> None:
        self._ttl_seconds = max(300, min(ttl_seconds, 86400 * 7))
        self._users_by_id: dict[str, _StoredUser] = {}
        self._user_id_by_email: dict[str, str] = {}
        self._memberships: dict[tuple[str, str], OrganizationMembership] = {}
        self._sessions_by_hash: dict[str, _StoredSession] = {}

    @staticmethod
    def _normalize_email(email: str) -> str:
        cleaned = email.strip().lower()
        if not EMAIL_RE.match(cleaned) or len(cleaned) > 254:
            raise ValueError("A valid email address is required.")
        return cleaned

    def register_user(
        self,
        email: str,
        display_name: str,
        password: str,
        *,
        initial_org_id: str | None = None,
    ) -> AuthSessionResponse:
        norm_email = self._normalize_email(email)
        if norm_email in self._user_id_by_email:
            raise DuplicateEmailError("An account with this email already exists.")
        if len(password) < 8:
            raise ValueError("Password must be at least 8 characters.")

        now = datetime.now(tz=UTC)
        user_id = f"usr_{uuid.uuid4().hex[:12]}"
        user = UserPublic(
            user_id=user_id,
            email=norm_email,
            display_name=display_name.strip(),
            created_at=now,
        )
        self._users_by_id[user_id] = _StoredUser(user=user, password_hash=hash_password(password))
        self._user_id_by_email[norm_email] = user_id

        # Only grant admin on a freshly unclaimed organization_id (prevents joining another user's org).
        if initial_org_id and initial_org_id.strip():
            org_id = initial_org_id.strip()
            existing_members = [m for (oid, _uid), m in self._memberships.items() if oid == org_id]
            if not existing_members:
                self.grant_membership(org_id, user_id, UserRole.ADMIN)

        return self._issue_session(user)

    def authenticate(self, email: str, password: str) -> AuthSessionResponse | None:
        norm_email = email.strip().lower()
        user_id = self._user_id_by_email.get(norm_email)
        if not user_id:
            return None
        record = self._users_by_id.get(user_id)
        if not record or not record.user.is_active:
            return None
        if not verify_password(password, record.password_hash):
            return None
        return self._issue_session(record.user)

    def _issue_session(self, user: UserPublic) -> AuthSessionResponse:
        now = datetime.now(tz=UTC)
        expires_at = now + timedelta(seconds=self._ttl_seconds)
        session_id = f"ses_{uuid.uuid4().hex[:12]}"
        nonce = secrets.token_urlsafe(12)
        token = _sign_payload(
            {
                "sub": user.user_id,
                "sid": session_id,
                "exp": int(expires_at.timestamp()),
                "jti": nonce,
            }
        )
        token_hash = _hash_token(token)
        self._sessions_by_hash[token_hash] = _StoredSession(
            session_id=session_id,
            user_id=user.user_id,
            token_hash=token_hash,
            expires_at=expires_at,
        )
        return AuthSessionResponse(
            access_token=token,
            expires_at=expires_at,
            user=user,
            memberships=self.list_user_memberships(user.user_id),
        )

    def verify_bearer_token(self, token: str) -> UserPublic | None:
        cleaned = token.strip()
        if not cleaned:
            return None
        payload = _verify_signed_token(cleaned)
        if not payload:
            return None
        token_hash = _hash_token(cleaned)
        sess = self._sessions_by_hash.get(token_hash)
        if not sess or sess.revoked:
            return None
        if datetime.now(tz=UTC) >= sess.expires_at:
            return None
        user_id = str(payload.get("sub") or "")
        if sess.user_id != user_id:
            return None
        stored = self._users_by_id.get(user_id)
        if not stored or not stored.user.is_active:
            return None
        return stored.user

    def revoke_token(self, token: str) -> bool:
        token_hash = _hash_token(token.strip())
        sess = self._sessions_by_hash.get(token_hash)
        if not sess:
            return False
        sess.revoked = True
        return True

    def get_user_by_email(self, email: str) -> UserPublic | None:
        user_id = self._user_id_by_email.get(email.strip().lower())
        if not user_id:
            return None
        stored = self._users_by_id.get(user_id)
        return stored.user if stored else None

    def grant_membership(
        self,
        organization_id: str,
        user_id: str,
        role: UserRole,
    ) -> OrganizationMembership:
        key = (organization_id, user_id)
        existing = self._memberships.get(key)
        if existing:
            updated = existing.model_copy(update={"role": role})
            self._memberships[key] = updated
            return updated
        rec = OrganizationMembership(
            membership_id=f"mem_{uuid.uuid4().hex[:12]}",
            organization_id=organization_id,
            user_id=user_id,
            role=role,
            created_at=datetime.now(tz=UTC),
        )
        self._memberships[key] = rec
        return rec

    def get_membership(self, organization_id: str, user_id: str) -> OrganizationMembership | None:
        return self._memberships.get((organization_id, user_id))

    def list_user_memberships(self, user_id: str) -> list[OrganizationMembership]:
        return sorted(
            (m for m in self._memberships.values() if m.user_id == user_id),
            key=lambda m: m.created_at,
        )

    def list_org_members(self, organization_id: str) -> list[dict[str, object]]:
        items: list[dict[str, object]] = []
        for (oid, uid), mem in self._memberships.items():
            if oid != organization_id:
                continue
            stored = self._users_by_id.get(uid)
            if not stored:
                continue
            items.append(
                {
                    "membership_id": mem.membership_id,
                    "user_id": uid,
                    "email": stored.user.email,
                    "display_name": stored.user.display_name,
                    "role": mem.role.value,
                    "created_at": mem.created_at.isoformat(),
                }
            )
        return sorted(items, key=lambda r: str(r["email"]))

    def has_org_members(self, organization_id: str) -> bool:
        return any(oid == organization_id for oid, _uid in self._memberships)
