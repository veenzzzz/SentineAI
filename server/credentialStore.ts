import crypto from 'crypto';

export interface CredentialMetadata {
  credentialId: string;
  appId: string;
  organizationId: string;
  label: string;
  keyPrefix: string;
  status: 'active' | 'revoked';
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface CredentialIssuedResponse extends CredentialMetadata {
  apiKey: string;
  warning: string;
}

export interface VerifiedCredential {
  credentialId: string;
  appId: string;
  organizationId: string;
  keyPrefix: string;
  remainingRequests: number;
}

interface StoredCredential extends CredentialMetadata {
  keyHash: string;
}

const KEY_ENV_PREFIX = 'sai';
const DEFAULT_MAX_PER_MIN = 120;
const WINDOW_MS = 60_000;

function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
}

function constantTimeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function toMetadata(rec: StoredCredential): CredentialMetadata {
  return {
    credentialId: rec.credentialId,
    appId: rec.appId,
    organizationId: rec.organizationId,
    label: rec.label,
    keyPrefix: rec.keyPrefix,
    status: rec.status,
    createdAt: rec.createdAt,
    lastUsedAt: rec.lastUsedAt,
    revokedAt: rec.revokedAt,
  };
}

const credentials = new Map<string, StoredCredential>();
const rateBuckets = new Map<string, number[]>();

function checkRateLimit(credentialId: string, maxRequests = DEFAULT_MAX_PER_MIN): {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
} {
  const now = Date.now();
  const cutoff = now - WINDOW_MS;
  const bucket = (rateBuckets.get(credentialId) ?? []).filter((ts) => ts > cutoff);
  if (bucket.length >= maxRequests) {
    const oldest = bucket[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((WINDOW_MS - (now - oldest)) / 1000));
    rateBuckets.set(credentialId, bucket);
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }
  bucket.push(now);
  rateBuckets.set(credentialId, bucket);
  return { allowed: true, remaining: Math.max(0, maxRequests - bucket.length), retryAfterSeconds: 0 };
}

/**
 * Generates a CSPRNG key (`sai_<prefix>_<secret>`), stores ONLY its SHA-256 digest,
 * and returns the plaintext key exactly once. Never reads or overlaps with GEMINI_API_KEY.
 */
export function issueCredential(
  appId: string,
  organizationId: string,
  label = 'default',
): CredentialIssuedResponse {
  const shortId = crypto.randomBytes(4).toString('hex');
  const secretPart = crypto.randomBytes(32).toString('base64url');
  const keyPrefix = `${KEY_ENV_PREFIX}_${shortId}`;
  const rawKey = `${keyPrefix}_${secretPart}`;
  const rec: StoredCredential = {
    credentialId: `cred_${crypto.randomBytes(6).toString('hex')}`,
    appId,
    organizationId,
    label: label.trim().slice(0, 64) || 'default',
    keyPrefix,
    keyHash: hashApiKey(rawKey),
    status: 'active',
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
    revokedAt: null,
  };
  credentials.set(rec.credentialId, rec);
  return {
    ...toMetadata(rec),
    apiKey: rawKey,
    warning: 'Store this key securely now — it will not be shown again.',
  };
}

export function listCredentials(appId: string, organizationId?: string): CredentialMetadata[] {
  const items: CredentialMetadata[] = [];
  for (const rec of credentials.values()) {
    if (rec.appId !== appId) continue;
    if (organizationId && rec.organizationId !== organizationId) continue;
    items.push(toMetadata(rec));
  }
  return items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export function rotateCredentials(
  appId: string,
  organizationId: string,
  label = 'rotated',
): { credential: CredentialIssuedResponse; revokedCount: number } {
  const now = new Date().toISOString();
  let revokedCount = 0;
  for (const [id, rec] of credentials.entries()) {
    if (rec.appId === appId && rec.organizationId === organizationId && rec.status === 'active') {
      credentials.set(id, { ...rec, status: 'revoked', revokedAt: now });
      revokedCount += 1;
    }
  }
  return { credential: issueCredential(appId, organizationId, label), revokedCount };
}

export function revokeCredential(
  credentialId: string,
  appId: string,
  organizationId?: string,
): CredentialMetadata | null {
  const rec = credentials.get(credentialId);
  if (!rec || rec.appId !== appId) return null;
  if (organizationId && rec.organizationId !== organizationId) return null;
  const updated: StoredCredential =
    rec.status === 'revoked' ? rec : { ...rec, status: 'revoked', revokedAt: new Date().toISOString() };
  credentials.set(credentialId, updated);
  return toMetadata(updated);
}

export type VerifyResult =
  | { ok: true; credential: VerifiedCredential }
  | { ok: false; reason: 'missing' | 'invalid_format' | 'invalid' | 'revoked' | 'rate_limited'; retryAfterSeconds: number };

export function verifyApiKey(rawKey: string): VerifyResult {
  const cleaned = rawKey.trim();
  if (!cleaned) return { ok: false, reason: 'missing', retryAfterSeconds: 0 };
  if (!cleaned.startsWith(`${KEY_ENV_PREFIX}_`) || cleaned.length < 24) {
    return { ok: false, reason: 'invalid_format', retryAfterSeconds: 0 };
  }
  const candidateHash = hashApiKey(cleaned);
  let matched: StoredCredential | null = null;
  for (const rec of credentials.values()) {
    if (constantTimeHexEqual(rec.keyHash, candidateHash)) {
      matched = rec;
    }
  }
  if (!matched) return { ok: false, reason: 'invalid', retryAfterSeconds: 0 };
  if (matched.status !== 'active') return { ok: false, reason: 'revoked', retryAfterSeconds: 0 };

  const rate = checkRateLimit(matched.credentialId);
  if (!rate.allowed) {
    return { ok: false, reason: 'rate_limited', retryAfterSeconds: rate.retryAfterSeconds };
  }
  credentials.set(matched.credentialId, { ...matched, lastUsedAt: new Date().toISOString() });
  return {
    ok: true,
    credential: {
      credentialId: matched.credentialId,
      appId: matched.appId,
      organizationId: matched.organizationId,
      keyPrefix: matched.keyPrefix,
      remainingRequests: rate.remaining,
    },
  };
}

export function purgeCredentialsForApp(appId: string): number {
  let removed = 0;
  for (const [id, rec] of credentials.entries()) {
    if (rec.appId === appId) {
      credentials.delete(id);
      rateBuckets.delete(id);
      removed += 1;
    }
  }
  return removed;
}

export function purgeCredentialsForOrg(organizationId: string): number {
  let removed = 0;
  for (const [id, rec] of credentials.entries()) {
    if (rec.organizationId === organizationId) {
      credentials.delete(id);
      rateBuckets.delete(id);
      removed += 1;
    }
  }
  return removed;
}
