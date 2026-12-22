import crypto from 'crypto';

export type DeploymentEnvironment = 'development' | 'staging' | 'production';
export type ApplicationArchitecture = 'monolithic' | 'microservices';
export type ConnectionStatus =
  | 'not_configured'
  | 'awaiting_telemetry'
  | 'connected'
  | 'receiving_telemetry'
  | 'connection_error'
  | 'disconnected';

export interface OrganizationRecord {
  orgId: string;
  name: string;
  slug: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationSummary extends OrganizationRecord {
  applicationCount: number;
}

export class DuplicateOrganizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DuplicateOrganizationError';
  }
}

export interface AlertThresholds {
  latencyMs: number;
  errorRatePercent: number;
  cpuPercent: number;
  memoryPercent: number;
}

export interface ApplicationRecord {
  appId: string;
  organizationId: string;
  organizationName: string;
  name: string;
  description: string;
  applicationType: string;
  language: string;
  framework: string;
  environment: DeploymentEnvironment;
  architecture: ApplicationArchitecture;
  connectionStatus: ConnectionStatus;
  lastTelemetryAt: string | null;
  receivedRecordsCount: number;
  discoveredServicesCount: number;
  alertThresholds: AlertThresholds;
  createdAt: string;
  updatedAt: string;
}

export interface OnboardingAuditLog {
  auditId: string;
  organizationId: string;
  appId: string | null;
  actor: string;
  action: string;
  detail: string;
  createdAt: string;
}

export interface RegisterApplicationInput {
  name: string;
  description?: string;
  organizationName: string;
  organizationId?: string;
  applicationType: string;
  language: string;
  framework?: string;
  environment?: DeploymentEnvironment;
  architecture?: ApplicationArchitecture;
  alertThresholds?: Partial<AlertThresholds>;
}

export interface UpdateApplicationInput {
  name?: string;
  description?: string;
  environment?: DeploymentEnvironment;
  architecture?: ApplicationArchitecture;
  framework?: string;
  alertThresholds?: Partial<AlertThresholds>;
}

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function slugify(name: string): string {
  const s = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || 'organization';
}

const organizations = new Map<string, OrganizationRecord>();
const applications = new Map<string, ApplicationRecord>();
const auditLogs: OnboardingAuditLog[] = [];

function getOrCreateOrg(name: string, orgId?: string): OrganizationRecord {
  if (orgId && organizations.has(orgId)) {
    return organizations.get(orgId)!;
  }
  const slug = slugify(name);
  for (const org of organizations.values()) {
    if (org.slug === slug) return org;
  }
  const id = orgId && /^[a-zA-Z0-9_-]{3,64}$/.test(orgId) ? orgId : makeId('org');
  const now = new Date().toISOString();
  const org: OrganizationRecord = {
    orgId: id,
    name: name.trim(),
    slug,
    description: '',
    createdAt: now,
    updatedAt: now,
  };
  organizations.set(id, org);
  return org;
}

export function registerApplication(input: RegisterApplicationInput, actor = 'workspace'): ApplicationRecord {
  const org = getOrCreateOrg(input.organizationName, input.organizationId);
  const now = new Date().toISOString();
  const app: ApplicationRecord = {
    appId: makeId('app'),
    organizationId: org.orgId,
    organizationName: org.name,
    name: input.name.trim(),
    description: (input.description ?? '').trim(),
    applicationType: input.applicationType.trim(),
    language: input.language.trim(),
    framework: (input.framework ?? 'none').trim() || 'none',
    environment: input.environment ?? 'development',
    architecture: input.architecture ?? 'microservices',
    connectionStatus: 'not_configured',
    lastTelemetryAt: null,
    receivedRecordsCount: 0,
    discoveredServicesCount: 0,
    alertThresholds: {
      latencyMs: input.alertThresholds?.latencyMs ?? 500,
      errorRatePercent: input.alertThresholds?.errorRatePercent ?? 5,
      cpuPercent: input.alertThresholds?.cpuPercent ?? 85,
      memoryPercent: input.alertThresholds?.memoryPercent ?? 85,
    },
    createdAt: now,
    updatedAt: now,
  };
  applications.set(app.appId, app);
  auditLogs.unshift({
    auditId: makeId('aud'),
    organizationId: org.orgId,
    appId: app.appId,
    actor,
    action: 'application.registered',
    detail: `Registered '${app.name}' (${app.environment}, ${app.language}).`,
    createdAt: now,
  });
  return app;
}

export function listApplications(organizationId?: string): ApplicationRecord[] {
  const items = [...applications.values()];
  const filtered = organizationId ? items.filter((a) => a.organizationId === organizationId) : items;
  return filtered.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export function getApplication(appId: string, organizationId?: string): ApplicationRecord | null {
  const app = applications.get(appId);
  if (!app) return null;
  if (organizationId && app.organizationId !== organizationId) return null;
  return app;
}

export function updateApplication(
  appId: string,
  patch: UpdateApplicationInput,
  organizationId?: string,
  actor = 'workspace',
): ApplicationRecord | null {
  const existing = getApplication(appId, organizationId);
  if (!existing) return null;

  const updated: ApplicationRecord = {
    ...existing,
    name: patch.name !== undefined ? patch.name.trim() : existing.name,
    description: patch.description !== undefined ? patch.description.trim() : existing.description,
    environment: patch.environment ?? existing.environment,
    architecture: patch.architecture ?? existing.architecture,
    framework: patch.framework !== undefined ? patch.framework.trim() : existing.framework,
    alertThresholds: {
      ...existing.alertThresholds,
      ...(patch.alertThresholds ?? {}),
    },
    updatedAt: new Date().toISOString(),
  };
  applications.set(appId, updated);
  auditLogs.unshift({
    auditId: makeId('aud'),
    organizationId: updated.organizationId,
    appId: updated.appId,
    actor,
    action: 'application.updated',
    detail: `Updated metadata or settings for '${updated.name}'.`,
    createdAt: updated.updatedAt,
  });
  return updated;
}

export function deleteApplication(appId: string, organizationId?: string, actor = 'workspace'): boolean {
  const existing = getApplication(appId, organizationId);
  if (!existing) return false;
  applications.delete(appId);
  auditLogs.unshift({
    auditId: makeId('aud'),
    organizationId: existing.organizationId,
    appId: null,
    actor,
    action: 'application.deleted',
    detail: `Removed '${existing.name}' (${appId}).`,
    createdAt: new Date().toISOString(),
  });
  return true;
}

export function syncApplicationTelemetryState(
  appId: string,
  countDelta: number,
  discoveredServicesCount: number,
): ApplicationRecord | null {
  const existing = applications.get(appId);
  if (!existing) return null;
  const now = new Date().toISOString();
  const updated: ApplicationRecord = {
    ...existing,
    connectionStatus: countDelta > 0 || existing.receivedRecordsCount > 0 ? 'receiving_telemetry' : existing.connectionStatus,
    lastTelemetryAt: countDelta > 0 ? now : existing.lastTelemetryAt,
    receivedRecordsCount: existing.receivedRecordsCount + Math.max(0, countDelta),
    discoveredServicesCount,
    updatedAt: now,
  };
  applications.set(appId, updated);
  return updated;
}

export function recordOnboardingAudit(
  organizationId: string,
  appId: string | null,
  actor: string,
  action: string,
  detail: string,
): void {
  auditLogs.unshift({
    auditId: makeId('aud'),
    organizationId,
    appId,
    actor,
    action,
    detail,
    createdAt: new Date().toISOString(),
  });
}

export function createOrganization(
  input: { name: string; description?: string },
  actor = 'workspace',
): OrganizationRecord {
  const slug = slugify(input.name);
  for (const existing of organizations.values()) {
    if (existing.slug === slug) {
      throw new DuplicateOrganizationError(`Organization slug '${slug}' already exists.`);
    }
  }
  const now = new Date().toISOString();
  const org: OrganizationRecord = {
    orgId: makeId('org'),
    name: input.name.trim(),
    slug,
    description: (input.description ?? '').trim(),
    createdAt: now,
    updatedAt: now,
  };
  organizations.set(org.orgId, org);
  auditLogs.unshift({
    auditId: makeId('aud'),
    organizationId: org.orgId,
    appId: null,
    actor,
    action: 'organization.created',
    detail: `Created organization '${org.name}' (${org.slug}).`,
    createdAt: now,
  });
  return org;
}

export function listOrganizations(organizationId?: string): OrganizationSummary[] {
  const counts = new Map<string, number>();
  for (const app of applications.values()) {
    counts.set(app.organizationId, (counts.get(app.organizationId) ?? 0) + 1);
  }
  const items = [...organizations.values()];
  const filtered = organizationId ? items.filter((o) => o.orgId === organizationId) : items;
  return filtered
    .map((org) => ({ ...org, applicationCount: counts.get(org.orgId) ?? 0 }))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export function getOrganization(orgId: string): OrganizationSummary | null {
  const org = organizations.get(orgId);
  if (!org) return null;
  let applicationCount = 0;
  for (const app of applications.values()) {
    if (app.organizationId === orgId) applicationCount += 1;
  }
  return { ...org, applicationCount };
}

export function updateOrganization(
  orgId: string,
  patch: { name?: string; description?: string },
  actor = 'workspace',
): OrganizationSummary | null {
  const existing = organizations.get(orgId);
  if (!existing) return null;

  let nextName = existing.name;
  let nextSlug = existing.slug;
  if (patch.name !== undefined) {
    nextName = patch.name.trim();
    nextSlug = slugify(nextName);
    for (const other of organizations.values()) {
      if (other.orgId !== orgId && other.slug === nextSlug) {
        throw new DuplicateOrganizationError(`Organization slug '${nextSlug}' already exists.`);
      }
    }
  }
  const now = new Date().toISOString();
  const updated: OrganizationRecord = {
    ...existing,
    name: nextName,
    slug: nextSlug,
    description: patch.description !== undefined ? patch.description.trim() : existing.description,
    updatedAt: now,
  };
  organizations.set(orgId, updated);

  if (nextName !== existing.name) {
    for (const [appId, app] of applications.entries()) {
      if (app.organizationId === orgId) {
        applications.set(appId, { ...app, organizationName: nextName, updatedAt: now });
      }
    }
  }

  auditLogs.unshift({
    auditId: makeId('aud'),
    organizationId: orgId,
    appId: null,
    actor,
    action: 'organization.updated',
    detail: `Updated organization '${updated.name}'.`,
    createdAt: now,
  });
  return getOrganization(orgId);
}

export function deleteOrganization(orgId: string): boolean {
  if (!organizations.has(orgId)) return false;
  for (const [appId, app] of applications.entries()) {
    if (app.organizationId === orgId) {
      applications.delete(appId);
    }
  }
  organizations.delete(orgId);
  for (let i = auditLogs.length - 1; i >= 0; i -= 1) {
    if (auditLogs[i].organizationId === orgId) {
      auditLogs.splice(i, 1);
    }
  }
  return true;
}

export function listOnboardingAuditLogs(organizationId?: string, limit = 100): OnboardingAuditLog[] {
  const safeLimit = Math.max(1, Math.min(limit, 200));
  const items = organizationId
    ? auditLogs.filter((l) => l.organizationId === organizationId)
    : [...auditLogs];
  return items.slice(0, safeLimit);
}
