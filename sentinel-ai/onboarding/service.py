"""Application Registration Service with tenant-aware storage adapters (Phase 1)."""

from __future__ import annotations

import json
import re
import uuid
from datetime import UTC, datetime
from pathlib import Path

from onboarding.models import (
    ApplicationCreateRequest,
    ApplicationRecord,
    ApplicationUpdateRequest,
    ConnectionStatus,
    OnboardingAuditLog,
    OrganizationCreateRequest,
    OrganizationRecord,
    OrganizationSummary,
    OrganizationUpdateRequest,
)

MIGRATION_PATH = Path(__file__).parent / "migrations" / "001_onboarding_schema.sql"
MIGRATION_002_PATH = Path(__file__).parent / "migrations" / "002_organizations_phase2.sql"


class DuplicateOrganizationError(ValueError):
    """Raised when attempting to create or rename an organization to an existing slug."""


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.strip().lower()).strip("-")
    return slug or "organization"


def _generate_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


class ApplicationRegistrationService:
    """In-memory multi-tenant application registry ensuring zero fake telemetry on registration."""

    def __init__(self) -> None:
        self._organizations: dict[str, OrganizationRecord] = {}
        self._apps: dict[str, ApplicationRecord] = {}
        self._audit_logs: list[OnboardingAuditLog] = []

    def _get_or_create_org(self, org_name: str, org_id: str | None = None) -> OrganizationRecord:
        if org_id and org_id in self._organizations:
            return self._organizations[org_id]
        slug = _slugify(org_name)
        for existing in self._organizations.values():
            if existing.slug == slug:
                return existing
        resolved_id = org_id or _generate_id("org")
        org = OrganizationRecord(org_id=resolved_id, name=org_name.strip(), slug=slug)
        self._organizations[resolved_id] = org
        return org

    def register_application(self, payload: ApplicationCreateRequest, actor: str = "system") -> ApplicationRecord:
        org = self._get_or_create_org(payload.organization_name, payload.organization_id)
        now = datetime.now(tz=UTC)
        app = ApplicationRecord(
            app_id=_generate_id("app"),
            organization_id=org.org_id,
            organization_name=org.name,
            name=payload.name.strip(),
            description=payload.description.strip(),
            application_type=payload.application_type.strip(),
            language=payload.language.strip(),
            framework=payload.framework.strip(),
            environment=payload.environment,
            architecture=payload.architecture,
            connection_status=ConnectionStatus.NOT_CONFIGURED,
            last_telemetry_at=None,
            received_records_count=0,
            discovered_services_count=0,
            alert_thresholds=payload.alert_thresholds,
            created_at=now,
            updated_at=now,
        )
        self._apps[app.app_id] = app
        self._audit_logs.insert(
            0,
            OnboardingAuditLog(
                audit_id=_generate_id("aud"),
                organization_id=org.org_id,
                app_id=app.app_id,
                actor=actor,
                action="application.registered",
                detail=f"Registered application '{app.name}' ({app.environment.value}, {app.language}).",
            ),
        )
        return app

    def list_applications(self, organization_id: str | None = None) -> list[ApplicationRecord]:
        items = list(self._apps.values())
        if organization_id:
            items = [a for a in items if a.organization_id == organization_id]
        return sorted(items, key=lambda a: a.created_at, reverse=True)

    def get_application(
        self,
        app_id: str,
        organization_id: str | None = None,
    ) -> ApplicationRecord | None:
        app = self._apps.get(app_id)
        if not app:
            return None
        if organization_id and app.organization_id != organization_id:
            return None
        return app

    def update_application(
        self,
        app_id: str,
        payload: ApplicationUpdateRequest,
        organization_id: str | None = None,
        actor: str = "system",
    ) -> ApplicationRecord | None:
        existing = self.get_application(app_id, organization_id=organization_id)
        if not existing:
            return None
        updates = payload.model_dump(exclude_none=True)
        updates["updated_at"] = datetime.now(tz=UTC)
        updated = existing.model_copy(update=updates)
        self._apps[app_id] = updated
        self._audit_logs.insert(
            0,
            OnboardingAuditLog(
                audit_id=_generate_id("aud"),
                organization_id=updated.organization_id,
                app_id=updated.app_id,
                actor=actor,
                action="application.updated",
                detail=f"Updated fields: {', '.join(k for k in updates if k != 'updated_at') or 'none'}.",
            ),
        )
        return updated

    def delete_application(
        self,
        app_id: str,
        organization_id: str | None = None,
        actor: str = "system",
    ) -> bool:
        existing = self.get_application(app_id, organization_id=organization_id)
        if not existing:
            return False
        del self._apps[app_id]
        self._audit_logs.insert(
            0,
            OnboardingAuditLog(
                audit_id=_generate_id("aud"),
                organization_id=existing.organization_id,
                app_id=None,
                actor=actor,
                action="application.deleted",
                detail=f"Removed application '{existing.name}' ({app_id}).",
            ),
        )
        return True

    def create_organization(
        self,
        payload: OrganizationCreateRequest,
        actor: str = "workspace",
    ) -> OrganizationRecord:
        slug = _slugify(payload.name)
        for existing in self._organizations.values():
            if existing.slug == slug:
                raise DuplicateOrganizationError(f"Organization slug '{slug}' already exists.")
        now = datetime.now(tz=UTC)
        org = OrganizationRecord(
            org_id=_generate_id("org"),
            name=payload.name.strip(),
            slug=slug,
            description=payload.description.strip(),
            created_at=now,
            updated_at=now,
        )
        self._organizations[org.org_id] = org
        self._audit_logs.insert(
            0,
            OnboardingAuditLog(
                audit_id=_generate_id("aud"),
                organization_id=org.org_id,
                app_id=None,
                actor=actor,
                action="organization.created",
                detail=f"Created organization '{org.name}' ({org.slug}).",
            ),
        )
        return org

    def list_organizations(self, organization_id: str | None = None) -> list[OrganizationSummary]:
        orgs = list(self._organizations.values())
        if organization_id:
            orgs = [o for o in orgs if o.org_id == organization_id]
        counts: dict[str, int] = {}
        for app in self._apps.values():
            counts[app.organization_id] = counts.get(app.organization_id, 0) + 1
        summaries = [
            OrganizationSummary(**org.model_dump(), application_count=counts.get(org.org_id, 0))
            for org in orgs
        ]
        return sorted(summaries, key=lambda o: o.created_at, reverse=True)

    def get_organization(self, org_id: str) -> OrganizationSummary | None:
        org = self._organizations.get(org_id)
        if not org:
            return None
        app_count = sum(1 for a in self._apps.values() if a.organization_id == org_id)
        return OrganizationSummary(**org.model_dump(), application_count=app_count)

    def update_organization(
        self,
        org_id: str,
        payload: OrganizationUpdateRequest,
        actor: str = "workspace",
    ) -> OrganizationSummary | None:
        existing = self._organizations.get(org_id)
        if not existing:
            return None
        updates: dict[str, object] = {}
        if payload.name is not None:
            new_name = payload.name.strip()
            new_slug = _slugify(new_name)
            for other in self._organizations.values():
                if other.org_id != org_id and other.slug == new_slug:
                    raise DuplicateOrganizationError(f"Organization slug '{new_slug}' already exists.")
            updates["name"] = new_name
            updates["slug"] = new_slug
        if payload.description is not None:
            updates["description"] = payload.description.strip()
        updates["updated_at"] = datetime.now(tz=UTC)
        updated = existing.model_copy(update=updates)
        self._organizations[org_id] = updated

        # Keep denormalized organization_name in sync on member applications
        if "name" in updates:
            for app_id, app in list(self._apps.items()):
                if app.organization_id == org_id:
                    self._apps[app_id] = app.model_copy(update={"organization_name": updated.name})

        self._audit_logs.insert(
            0,
            OnboardingAuditLog(
                audit_id=_generate_id("aud"),
                organization_id=org_id,
                app_id=None,
                actor=actor,
                action="organization.updated",
                detail=f"Updated organization fields: {', '.join(k for k in updates if k != 'updated_at') or 'none'}.",
            ),
        )
        return self.get_organization(org_id)

    def delete_organization(self, org_id: str, actor: str = "workspace") -> bool:
        existing = self._organizations.get(org_id)
        if not existing:
            return False
        removed_apps = [aid for aid, app in self._apps.items() if app.organization_id == org_id]
        for aid in removed_apps:
            del self._apps[aid]
        del self._organizations[org_id]
        self._audit_logs = [log for log in self._audit_logs if log.organization_id != org_id]
        return True

    def list_audit_logs(
        self,
        organization_id: str | None = None,
        limit: int = 100,
    ) -> list[OnboardingAuditLog]:
        safe_limit = max(1, min(limit, 200))
        items = (
            [a for a in self._audit_logs if a.organization_id == organization_id]
            if organization_id
            else list(self._audit_logs)
        )
        return items[:safe_limit]


class PostgresApplicationStore:
    """PostgreSQL adapter applying 001_onboarding_schema.sql with parameterized psycopg queries."""

    def __init__(self, dsn: str) -> None:
        self._dsn = dsn

    def apply_migration(self) -> None:
        import psycopg

        with psycopg.connect(self._dsn) as conn, conn.cursor() as cur:
            cur.execute(MIGRATION_PATH.read_text(encoding="utf-8"))
            cur.execute(MIGRATION_002_PATH.read_text(encoding="utf-8"))
            conn.commit()

    def create_organization(self, org: OrganizationRecord) -> None:
        import psycopg

        with psycopg.connect(self._dsn) as conn, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO organizations (org_id, name, slug, description, created_at, updated_at)
                VALUES (%s, %s, %s, %s, %s, %s)
                """,
                (org.org_id, org.name, org.slug, org.description, org.created_at, org.updated_at),
            )
            conn.commit()

    def list_audit_logs(self, organization_id: str, limit: int = 100) -> list[OnboardingAuditLog]:
        import psycopg

        safe_limit = max(1, min(limit, 200))
        with psycopg.connect(self._dsn) as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT audit_id, organization_id, app_id, actor, action, detail, created_at
                FROM onboarding_audit_logs
                WHERE organization_id = %s
                ORDER BY created_at DESC
                LIMIT %s
                """,
                (organization_id, safe_limit),
            )
            rows = cur.fetchall()
        return [
            OnboardingAuditLog(
                audit_id=row[0],
                organization_id=row[1],
                app_id=row[2],
                actor=row[3],
                action=row[4],
                detail=row[5],
                created_at=row[6],
            )
            for row in rows
        ]

    def insert_application(self, app: ApplicationRecord) -> None:
        import psycopg

        with psycopg.connect(self._dsn) as conn, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO organizations (org_id, name, slug)
                VALUES (%s, %s, %s)
                ON CONFLICT (org_id) DO NOTHING
                """,
                (app.organization_id, app.organization_name, _slugify(app.organization_name)),
            )
            cur.execute(
                """
                INSERT INTO applications (
                    app_id, organization_id, organization_name, name, description,
                    application_type, language, framework, environment, architecture,
                    connection_status, alert_thresholds, created_at, updated_at
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s, %s)
                """,
                (
                    app.app_id,
                    app.organization_id,
                    app.organization_name,
                    app.name,
                    app.description,
                    app.application_type,
                    app.language,
                    app.framework,
                    app.environment.value,
                    app.architecture.value,
                    app.connection_status.value,
                    json.dumps(app.alert_thresholds.model_dump()),
                    app.created_at,
                    app.updated_at,
                ),
            )
            conn.commit()
