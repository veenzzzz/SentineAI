import type { NextFunction, Request, Response } from 'express';

export interface TenantContext {
  organizationId: string | null;
  actor: string;
  source: 'header' | 'query' | 'none';
}

export interface TenantRequest extends Request {
  tenant?: TenantContext;
}

const TENANT_ID_RE = /^[a-zA-Z0-9_-]{3,64}$/;

export function isValidTenantId(value: string): boolean {
  return TENANT_ID_RE.test(value.trim());
}

/**
 * Resolves tenant context from X-Organization-ID header and organizationId query param.
 * Rejects malformed IDs (422) and conflicting tenant IDs across header/query (403).
 */
export function resolveTenantMiddleware(req: TenantRequest, res: Response, next: NextFunction): void {
  const rawHeader = req.header('X-Organization-ID');
  const rawQuery =
    typeof req.query.organizationId === 'string'
      ? req.query.organizationId
      : typeof req.query.organization_id === 'string'
        ? req.query.organization_id
        : undefined;

  let headerOrg: string | null = null;
  let queryOrg: string | null = null;

  if (rawHeader !== undefined && rawHeader.trim() !== '') {
    if (!isValidTenantId(rawHeader)) {
      res.status(422).json({ error: 'validation_error', message: 'Invalid X-Organization-ID format.' });
      return;
    }
    headerOrg = rawHeader.trim();
  }

  if (rawQuery !== undefined && rawQuery.trim() !== '') {
    if (!isValidTenantId(rawQuery)) {
      res.status(422).json({ error: 'validation_error', message: 'Invalid organizationId format.' });
      return;
    }
    queryOrg = rawQuery.trim();
  }

  if (headerOrg && queryOrg && headerOrg !== queryOrg) {
    res.status(403).json({
      error: 'tenant_conflict',
      message: 'Conflicting organization identifiers between header and query.',
    });
    return;
  }

  const rawActor = req.header('X-Actor');
  const actor = rawActor && rawActor.trim() ? rawActor.trim().slice(0, 80) : 'workspace';

  req.tenant = {
    organizationId: headerOrg ?? queryOrg ?? null,
    actor,
    source: headerOrg ? 'header' : queryOrg ? 'query' : 'none',
  };
  next();
}

/**
 * Verifies the organization ID in the route path matches the caller's resolved tenant context.
 */
export function verifyOrgPathAccess(req: TenantRequest, res: Response, pathOrgId: string): string | null {
  const cleaned = pathOrgId.trim();
  if (!isValidTenantId(cleaned)) {
    res.status(422).json({ error: 'validation_error', message: 'Invalid orgId format.' });
    return null;
  }
  const resolvedOrg = req.tenant?.organizationId ?? null;
  if (resolvedOrg && resolvedOrg !== cleaned) {
    res.status(403).json({
      error: 'forbidden',
      message: 'Access denied for the requested organization.',
    });
    return null;
  }
  return cleaned;
}
