"""Application Credentials, SHA-256 hashing, rotation, revocation, and rate limiting (Phase 3).

Security invariants:
- Plaintext API keys are generated with a CSPRNG (`secrets.token_urlsafe`) and returned ONLY
  at creation or rotation time.
- Only the SHA-256 hex digest (`key_hash`) and a short non-secret prefix (`key_prefix`) are stored.
- Verification uses constant-time comparison (`hmac.compare_digest`) over equal-length digests.
- Ingestion credentials are strictly isolated from `GEMINI_API_KEY`.
"""

from __future__ import annotations

import hashlib
import hmac
import secrets
import time
import uuid
from collections import deque
from datetime import UTC, datetime
from pathlib import Path

from pydantic import BaseModel, Field

MIGRATION_003_PATH = Path(__file__).parent / "migrations" / "003_credentials_phase3.sql"

KEY_ENV_PREFIX = "sai"


def hash_api_key(raw_key: str) -> str:
    """Return the SHA-256 hex digest of an ingestion API key."""
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()


def generate_api_key() -> tuple[str, str, str]:
    """Generate a CSPRNG API key and return (raw_key, key_prefix, key_hash)."""
    short_id = secrets.token_hex(4)
    secret_part = secrets.token_urlsafe(32)
    key_prefix = f"{KEY_ENV_PREFIX}_{short_id}"
    raw_key = f"{key_prefix}_{secret_part}"
    return raw_key, key_prefix, hash_api_key(raw_key)


class CredentialCreateRequest(BaseModel):
    label: str = Field(default="default", min_length=1, max_length=64)


class CredentialMetadata(BaseModel):
    """Public credential view — strictly omits raw secret and SHA-256 key_hash."""

    credential_id: str
    app_id: str
    organization_id: str
    label: str
    key_prefix: str
    status: str
    created_at: datetime
    last_used_at: datetime | None = None
    revoked_at: datetime | None = None


class CredentialIssuedResponse(CredentialMetadata):
    """Returned ONCE when issuing or rotating a key."""

    api_key: str
    warning: str = "Store this key securely now — it will not be shown again."


class VerifiedCredential(BaseModel):
    credential_id: str
    app_id: str
    organization_id: str
    key_prefix: str
    remaining_requests: int


class _StoredCredential(BaseModel):
    credential_id: str
    app_id: str
    organization_id: str
    label: str
    key_prefix: str
    key_hash: str
    status: str = "active"
    created_at: datetime
    last_used_at: datetime | None = None
    revoked_at: datetime | None = None

    def to_metadata(self) -> CredentialMetadata:
        return CredentialMetadata(
            credential_id=self.credential_id,
            app_id=self.app_id,
            organization_id=self.organization_id,
            label=self.label,
            key_prefix=self.key_prefix,
            status=self.status,
            created_at=self.created_at,
            last_used_at=self.last_used_at,
            revoked_at=self.revoked_at,
        )


class SlidingWindowRateLimiter:
    """In-memory per-credential sliding-window rate limiter."""

    def __init__(self, max_requests: int = 120, window_seconds: int = 60) -> None:
        self._max_requests = max_requests
        self._window_seconds = window_seconds
        self._buckets: dict[str, deque[float]] = {}

    def check(self, key: str) -> tuple[bool, int, int]:
        """Return (allowed, remaining, retry_after_seconds)."""
        now = time.monotonic()
        cutoff = now - self._window_seconds
        bucket = self._buckets.setdefault(key, deque())
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()
        if len(bucket) >= self._max_requests:
            retry_after = max(1, int(self._window_seconds - (now - bucket[0])) + 1)
            return False, 0, retry_after
        bucket.append(now)
        return True, max(0, self._max_requests - len(bucket)), 0

    def reset(self, key: str | None = None) -> None:
        if key is None:
            self._buckets.clear()
        else:
            self._buckets.pop(key, None)


class CredentialService:
    """Manages SHA-256 hashed ingestion credentials, rotation, revocation, and verification."""

    def __init__(self, max_requests_per_minute: int = 120) -> None:
        self._records: dict[str, _StoredCredential] = {}
        self.rate_limiter = SlidingWindowRateLimiter(max_requests=max_requests_per_minute, window_seconds=60)

    def issue_credential(
        self,
        app_id: str,
        organization_id: str,
        label: str = "default",
    ) -> CredentialIssuedResponse:
        raw_key, key_prefix, key_hash = generate_api_key()
        record = _StoredCredential(
            credential_id=f"cred_{uuid.uuid4().hex[:12]}",
            app_id=app_id,
            organization_id=organization_id,
            label=label.strip() or "default",
            key_prefix=key_prefix,
            key_hash=key_hash,
            status="active",
            created_at=datetime.now(tz=UTC),
        )
        self._records[record.credential_id] = record
        return CredentialIssuedResponse(**record.to_metadata().model_dump(), api_key=raw_key)

    def list_credentials(
        self,
        app_id: str,
        organization_id: str | None = None,
    ) -> list[CredentialMetadata]:
        items = [
            rec.to_metadata()
            for rec in self._records.values()
            if rec.app_id == app_id and (organization_id is None or rec.organization_id == organization_id)
        ]
        return sorted(items, key=lambda c: c.created_at, reverse=True)

    def rotate_credentials(
        self,
        app_id: str,
        organization_id: str,
        label: str = "rotated",
    ) -> tuple[CredentialIssuedResponse, int]:
        """Revoke all active credentials for an application and issue one fresh key."""
        now = datetime.now(tz=UTC)
        revoked_count = 0
        for cred_id, rec in list(self._records.items()):
            if rec.app_id == app_id and rec.organization_id == organization_id and rec.status == "active":
                self._records[cred_id] = rec.model_copy(update={"status": "revoked", "revoked_at": now})
                revoked_count += 1
        issued = self.issue_credential(app_id=app_id, organization_id=organization_id, label=label)
        return issued, revoked_count

    def revoke_credential(
        self,
        credential_id: str,
        app_id: str,
        organization_id: str | None = None,
    ) -> CredentialMetadata | None:
        rec = self._records.get(credential_id)
        if not rec or rec.app_id != app_id:
            return None
        if organization_id and rec.organization_id != organization_id:
            return None
        if rec.status != "revoked":
            rec = rec.model_copy(update={"status": "revoked", "revoked_at": datetime.now(tz=UTC)})
            self._records[credential_id] = rec
        return rec.to_metadata()

    def verify_api_key(self, raw_key: str) -> tuple[VerifiedCredential | None, str, int]:
        """Validate raw_key in constant time.

        Returns (VerifiedCredential | None, status_code_reason, retry_after_seconds).
        Possible reasons: 'ok', 'missing', 'invalid_format', 'revoked', 'invalid', 'rate_limited'.
        """
        cleaned = raw_key.strip()
        if not cleaned:
            return None, "missing", 0
        if not cleaned.startswith(f"{KEY_ENV_PREFIX}_") or len(cleaned) < 24:
            return None, "invalid_format", 0

        candidate_hash = hash_api_key(cleaned)
        matched: _StoredCredential | None = None
        for rec in self._records.values():
            if hmac.compare_digest(rec.key_hash, candidate_hash):
                matched = rec
        if not matched:
            return None, "invalid", 0
        if matched.status != "active":
            return None, "revoked", 0

        allowed, remaining, retry_after = self.rate_limiter.check(matched.credential_id)
        if not allowed:
            return None, "rate_limited", retry_after

        self._records[matched.credential_id] = matched.model_copy(
            update={"last_used_at": datetime.now(tz=UTC)}
        )
        return (
            VerifiedCredential(
                credential_id=matched.credential_id,
                app_id=matched.app_id,
                organization_id=matched.organization_id,
                key_prefix=matched.key_prefix,
                remaining_requests=remaining,
            ),
            "ok",
            0,
        )

    def purge_for_app(self, app_id: str) -> int:
        to_delete = [cid for cid, rec in self._records.items() if rec.app_id == app_id]
        for cid in to_delete:
            del self._records[cid]
            self.rate_limiter.reset(cid)
        return len(to_delete)

    def purge_for_org(self, organization_id: str) -> int:
        to_delete = [cid for cid, rec in self._records.items() if rec.organization_id == organization_id]
        for cid in to_delete:
            del self._records[cid]
            self.rate_limiter.reset(cid)
        return len(to_delete)


class PostgresCredentialStore:
    """PostgreSQL adapter for hashed application credentials using parameterized psycopg SQL."""

    def __init__(self, dsn: str) -> None:
        self._dsn = dsn

    def apply_migration(self) -> None:
        import psycopg

        with psycopg.connect(self._dsn) as conn, conn.cursor() as cur:
            cur.execute(MIGRATION_003_PATH.read_text(encoding="utf-8"))
            conn.commit()

    def insert_hashed_credential(
        self,
        credential_id: str,
        app_id: str,
        organization_id: str,
        label: str,
        key_prefix: str,
        key_hash: str,
    ) -> None:
        import psycopg

        with psycopg.connect(self._dsn) as conn, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO application_credentials (
                    credential_id, app_id, organization_id, label, key_prefix, key_hash, status
                ) VALUES (%s, %s, %s, %s, %s, %s, 'active')
                """,
                (credential_id, app_id, organization_id, label, key_prefix, key_hash),
            )
            conn.commit()

    def revoke_credential(self, credential_id: str, app_id: str, organization_id: str) -> None:
        import psycopg

        with psycopg.connect(self._dsn) as conn, conn.cursor() as cur:
            cur.execute(
                """
                UPDATE application_credentials
                SET status = 'revoked', revoked_at = NOW()
                WHERE credential_id = %s AND app_id = %s AND organization_id = %s
                """,
                (credential_id, app_id, organization_id),
            )
            conn.commit()
