import type { NextFunction, Request, Response } from 'express';
import { verifyApiKey, type VerifiedCredential } from './credentialStore.ts';

export interface AuthenticatedIngestionRequest extends Request {
  ingestionAuth?: VerifiedCredential;
}

function extractRawKey(req: Request): string {
  const headerKey = req.header('X-API-Key');
  if (headerKey && headerKey.trim()) return headerKey.trim();
  const auth = req.header('Authorization');
  if (auth && auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return '';
}

/**
 * Authenticates incoming telemetry ingestion requests via SHA-256 hashed `sai_*` API keys.
 * Strictly separate from GEMINI_API_KEY and never logs raw secrets.
 */
export function requireIngestionAuth(
  req: AuthenticatedIngestionRequest,
  res: Response,
  next: NextFunction,
): void {
  const rawKey = extractRawKey(req);
  const result = verifyApiKey(rawKey);
  if (!result.ok) {
    if (result.reason === 'rate_limited') {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      res.setHeader('X-RateLimit-Remaining', '0');
      res.status(429).json({
        error: 'rate_limited',
        message: 'Rate limit exceeded for this application credential.',
      });
      return;
    }
    const message =
      result.reason === 'revoked'
        ? 'This application credential has been revoked.'
        : 'Valid application ingestion API key required.';
    res.status(401).json({ error: result.reason, message });
    return;
  }

  const headerAppId = req.header('X-Application-ID');
  if (headerAppId && headerAppId.trim() !== result.credential.appId) {
    res.status(403).json({
      error: 'application_mismatch',
      message: 'Provided X-Application-ID does not match this credential.',
    });
    return;
  }

  res.setHeader('X-RateLimit-Remaining', String(result.credential.remainingRequests));
  req.ingestionAuth = result.credential;
  next();
}
