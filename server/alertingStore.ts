import crypto from 'crypto';

export type AlertSeverity = 'info' | 'warning' | 'high' | 'critical';
export type ChannelType = 'email' | 'slack' | 'teams' | 'webhook';
export type AlertEventType =
  | 'critical_anomaly'
  | 'application_downtime'
  | 'high_error_rate'
  | 'latency_spike'
  | 'resource_spike'
  | 'database_failure'
  | 'dependency_failure'
  | 'incident_created'
  | 'incident_escalated'
  | 'incident_acknowledged'
  | 'incident_resolved'
  | 'test_notification';

export interface NotificationChannelRecord {
  channelId: string;
  organizationId: string;
  appId: string | null;
  name: string;
  channelType: ChannelType;
  enabled: boolean;
  config: Record<string, unknown>;
  hasSecret: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationEventRecord {
  eventId: string;
  organizationId: string;
  appId: string | null;
  incidentId: string;
  idempotencyKey: string;
  eventType: AlertEventType;
  severity: AlertSeverity;
  serviceName: string | null;
  environment: string | null;
  title: string;
  description: string;
  rootCauseSummary: string | null;
  recommendedAction: string | null;
  investigationUrl: string | null;
  anomalyDetails: Record<string, unknown>;
  status: 'pending' | 'delivered' | 'partial' | 'failed' | 'suppressed' | 'grouped';
  groupKey: string | null;
  suppressedReason: string | null;
  detectedAt: string;
  createdAt: string;
}

export interface NotificationDeliveryRecord {
  deliveryId: string;
  eventId: string;
  channelId: string;
  organizationId: string;
  channelType: ChannelType;
  status: 'pending' | 'retrying' | 'delivered' | 'failed';
  attemptCount: number;
  maxAttempts: number;
  latencyMs: number | null;
  httpStatus: number | null;
  errorMessage: string | null;
  renderedSubject: string | null;
  nextRetryAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ThresholdOperator = 'gt' | 'gte' | 'lt' | 'lte' | 'eq';

export interface NotificationRuleRecord {
  ruleId: string;
  organizationId: string;
  appId: string | null;
  name: string;
  description: string;
  environment: string | null;
  serviceName: string | null;
  severity: AlertSeverity;
  metricType: string;
  thresholdOperator: ThresholdOperator;
  thresholdValue: number;
  evaluationWindowSeconds: number;
  channelIds: string[];
  notificationFrequencySeconds: number;
  cooldownSeconds: number;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MaintenanceWindowRecord {
  windowId: string;
  organizationId: string;
  appId: string | null;
  serviceName: string | null;
  environment: string | null;
  reason: string;
  startsAt: string;
  endsAt: string;
  createdBy: string;
  createdAt: string;
}

export type AlertWorkflowStatus = 'open' | 'acknowledged' | 'investigating' | 'resolved';

export interface EscalationStepRecord {
  stepId: string;
  stepOrder: number;
  waitMinutes: number;
  recipientRole: string;
  channelIds: string[];
}

export interface EscalationPolicyRecord {
  policyId: string;
  organizationId: string;
  appId: string | null;
  name: string;
  description: string;
  minSeverity: AlertSeverity;
  enabled: boolean;
  steps: EscalationStepRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface AlertAcknowledgementRecord {
  ackId: string;
  eventId: string;
  organizationId: string;
  incidentId: string;
  status: AlertWorkflowStatus;
  assignedTo: string | null;
  actor: string;
  comment: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface EscalationHistoryRecord {
  escalationId: string;
  policyId: string;
  eventId: string;
  organizationId: string;
  incidentId: string;
  stepOrder: number;
  recipientRole: string;
  channelIds: string[];
  deliveryEventId: string | null;
  triggeredAt: string;
}

export interface NotificationPreferencesRecord {
  preferenceId: string;
  organizationId: string;
  appId: string | null;
  severityRouting: Record<string, string[]>;
  digestEnabled: boolean;
  defaultEmailRecipients: string[];
  updatedAt: string;
}

const SEVERITY_RANK: Record<string, number> = {
  info: 1,
  warning: 2,
  high: 3,
  critical: 4,
};

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const SLACK_ALLOWED_HOSTS = new Set(['hooks.slack.com', 'hooks.slack-gov.com']);
const TEAMS_ALLOWED_SUFFIXES = ['.webhook.office.com', '.office.com', '.logic.azure.com'];
const ALLOWED_EVENT_TYPES = new Set<string>([
  'critical_anomaly',
  'application_downtime',
  'high_error_rate',
  'latency_spike',
  'resource_spike',
  'database_failure',
  'dependency_failure',
  'incident_created',
  'incident_escalated',
  'incident_acknowledged',
  'incident_resolved',
  'test_notification',
]);

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function validateEmailRecipients(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error('At least one valid email recipient is required.');
  }
  const cleaned: string[] = [];
  for (const item of raw) {
    const addr = String(item ?? '').trim();
    if (!EMAIL_RE.test(addr) || addr.length > 254) {
      throw new Error(`Invalid email recipient address: '${addr.slice(0, 64)}'.`);
    }
    cleaned.push(addr);
  }
  return cleaned;
}

function isBlockedIpv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const parts = m.slice(1).map((n) => Number(n));
  if (parts.some((n) => n < 0 || n > 255)) return true;
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  );
}

function isBlockedIpv6(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (!clean.includes(':')) return false;
  return (
    clean === '::1' ||
    clean === '::' ||
    clean.startsWith('fc') ||
    clean.startsWith('fd') ||
    clean.startsWith('fe80') ||
    clean.startsWith('ff')
  );
}

export function validateWebhookUrl(
  rawUrl: string,
  provider: 'slack' | 'teams' | 'webhook' = 'webhook',
): { url: string; host: string } {
  const cleaned = rawUrl.trim();
  if (!cleaned || cleaned.length > 1024) {
    throw new Error('Webhook URL is required and must be 1024 characters or fewer.');
  }
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new Error('Webhook URL is not a valid URL.');
  }
  const allowHttp = process.env.SENTINEL_ALLOW_HTTP_WEBHOOKS === 'true';
  if (parsed.protocol !== 'https:' && !(allowHttp && parsed.protocol === 'http:')) {
    throw new Error('Webhook URL must use https://.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Webhook URL must not contain embedded credentials.');
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) throw new Error('Webhook URL must include a valid hostname.');
  if (
    host === 'localhost' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Webhook URL hostname is blocked by SSRF policy.');
  }
  if (isBlockedIpv4(host) || isBlockedIpv6(host)) {
    throw new Error('Webhook URL pointing to a private or loopback IP is blocked.');
  }
  const allowCustom = process.env.SENTINEL_ALLOW_CUSTOM_WEBHOOK_HOSTS === 'true';
  if (!allowCustom) {
    if (provider === 'slack' && !SLACK_ALLOWED_HOSTS.has(host)) {
      throw new Error('Slack webhook URL must target hooks.slack.com.');
    }
    if (provider === 'teams' && !TEAMS_ALLOWED_SUFFIXES.some((s) => host.endsWith(s))) {
      throw new Error('Microsoft Teams webhook URL must target an Office/Logic Apps webhook host.');
    }
  }
  return { url: cleaned, host };
}

export function signWebhookPayload(secret: string, timestamp: number, rawBody: string): string {
  const hmac = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest('hex');
  return `t=${timestamp},v1=${hmac}`;
}

export function verifyWebhookSignature(
  secret: string,
  rawBody: string,
  signatureHeader: string,
  maxAgeSeconds = 300,
): boolean {
  if (!secret || !signatureHeader) return false;
  const parts = new Map<string, string>();
  for (const item of signatureHeader.split(',')) {
    const idx = item.indexOf('=');
    if (idx > 0) parts.set(item.slice(0, idx).trim(), item.slice(idx + 1).trim());
  }
  const tsRaw = parts.get('t') ?? '';
  const sigHex = parts.get('v1') ?? '';
  if (!/^\d+$/.test(tsRaw) || !sigHex) return false;
  const ts = Number(tsRaw);
  const now = Math.floor(Date.now() / 1000);
  if (maxAgeSeconds > 0 && Math.abs(now - ts) > maxAgeSeconds) return false;
  const expected = signWebhookPayload(secret, ts, rawBody).split('v1=')[1];
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(sigHex, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const EPHEMERAL_SECRET_KEY = crypto.randomBytes(32);

function deriveSecretKeys(): { encKey: Buffer; macKey: Buffer } {
  const envKey = process.env.ALERT_SECRET_KEY?.trim();
  const master = envKey ? Buffer.from(envKey, 'utf8') : EPHEMERAL_SECRET_KEY;
  return {
    encKey: crypto.createHash('sha256').update(Buffer.concat([Buffer.from('enc:'), master])).digest(),
    macKey: crypto.createHash('sha256').update(Buffer.concat([Buffer.from('mac:'), master])).digest(),
  };
}

function buildKeystream(encKey: Buffer, nonce: Buffer, length: number): Buffer {
  const chunks: Buffer[] = [];
  let total = 0;
  let counter = 0;
  while (total < length) {
    const ctr = Buffer.alloc(4);
    ctr.writeUInt32BE(counter, 0);
    const block = crypto.createHash('sha256').update(encKey).update(nonce).update(ctr).digest();
    chunks.push(block);
    total += block.length;
    counter += 1;
  }
  return Buffer.concat(chunks).subarray(0, length);
}

function protectSecret(secret: string): string {
  const { encKey, macKey } = deriveSecretKeys();
  const nonce = crypto.randomBytes(16);
  const raw = Buffer.from(secret, 'utf8');
  const stream = buildKeystream(encKey, nonce, raw.length);
  const ct = Buffer.alloc(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    ct[i] = raw[i] ^ stream[i];
  }
  const macHex = crypto.createHmac('sha256', macKey).update(nonce).update(ct).digest('hex');
  return `enc_v2:${nonce.toString('base64')}:${ct.toString('base64')}:${macHex}`;
}

function unprotectSecret(stored?: string): string | null {
  if (!stored || !stored.startsWith('enc_v2:')) return null;
  const parts = stored.split(':');
  if (parts.length !== 4) return null;
  try {
    const nonce = Buffer.from(parts[1], 'base64');
    const ct = Buffer.from(parts[2], 'base64');
    const providedMac = Buffer.from(parts[3], 'utf8');
    const { encKey, macKey } = deriveSecretKeys();
    const expectedMac = Buffer.from(
      crypto.createHmac('sha256', macKey).update(nonce).update(ct).digest('hex'),
      'utf8',
    );
    if (providedMac.length !== expectedMac.length || !crypto.timingSafeEqual(expectedMac, providedMac)) {
      return null;
    }
    const stream = buildKeystream(encKey, nonce, ct.length);
    const raw = Buffer.alloc(ct.length);
    for (let i = 0; i < ct.length; i += 1) {
      raw[i] = ct[i] ^ stream[i];
    }
    return raw.toString('utf8');
  } catch {
    return null;
  }
}

const rateBuckets = new Map<string, number[]>();

export function checkAlertRateLimit(
  organizationId: string,
  bucket = 'dispatch',
  limitPerMinute = 120,
): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const cutoff = now - 60_000;
  const key = `${organizationId}::${bucket}`;
  const recent = (rateBuckets.get(key) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= limitPerMinute) {
    const oldest = recent[0];
    rateBuckets.set(key, recent);
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((oldest + 60_000 - now) / 1000)) };
  }
  recent.push(now);
  rateBuckets.set(key, recent);
  return { allowed: true, retryAfterSeconds: 0 };
}

function safeInvestigationUrl(url: string | null): string | null {
  return url && /^https?:\/\//i.test(url) ? url : null;
}

export function buildEmailContent(event: NotificationEventRecord): { subject: string; text: string; html: string } {
  const sev = event.severity.toUpperCase();
  const prefix =
    event.eventType === 'incident_acknowledged'
      ? 'ACKNOWLEDGED'
      : event.eventType === 'incident_resolved'
        ? 'RESOLVED'
        : event.eventType === 'test_notification'
          ? 'TEST'
          : sev;
  const subject = `[SentinelAI ${prefix}] ${event.title}`.replace(/[\r\n]+/g, ' ').trim();
  const svc = event.serviceName || 'application';
  const color = sev === 'CRITICAL' ? '#b91c1c' : sev === 'HIGH' || sev === 'WARNING' ? '#b45309' : '#2557a7';
  const validUrl = safeInvestigationUrl(event.investigationUrl);
  const safeUrl = validUrl
    ? `<p><a href="${escapeHtml(validUrl)}" style="color:#2557a7;">Open incident investigation</a></p>`
    : '';
  const extraHtml = [
    event.rootCauseSummary ? `<p><strong>Root cause:</strong> ${escapeHtml(event.rootCauseSummary)}</p>` : '',
    event.recommendedAction ? `<p><strong>Recommended action:</strong> ${escapeHtml(event.recommendedAction)}</p>` : '',
    safeUrl,
  ].join('');

  const html = `<div style="font-family:system-ui,sans-serif;color:#1c1917;max-width:600px;"><div style="border-left:4px solid ${color};padding:12px 16px;background:#faf9f6;"><p style="margin:0 0 6px;font-size:12px;color:${color};font-weight:600;">${escapeHtml(sev)} · ${escapeHtml(event.incidentId)}</p><h2 style="margin:0 0 8px;font-size:18px;">${escapeHtml(event.title)}</h2><p style="margin:0 0 8px;font-size:14px;">${escapeHtml(event.description)}</p><p style="margin:0;font-size:12px;color:#57534e;">Service: ${escapeHtml(svc)} · Detected: ${escapeHtml(event.detectedAt)}</p>${extraHtml}</div></div>`;
  const text = `Incident ID: ${event.incidentId}\nSeverity: ${sev}\nService: ${svc}\nDetected: ${event.detectedAt}\n\n${event.description}${validUrl ? `\nInvestigate: ${validUrl}` : ''}`;
  return { subject, text, html };
}

export function buildSlackPayload(event: NotificationEventRecord) {
  const sev = event.severity.toUpperCase();
  const blocks: Array<Record<string, unknown>> = [
    { type: 'header', text: { type: 'plain_text', text: `[${sev}] ${event.title}`.slice(0, 150) } },
    { type: 'section', text: { type: 'mrkdwn', text: event.description.slice(0, 2500) } },
    {
      type: 'section',
      fields: [
        { type: 'mrkdwn', text: `*Incident:*\n\`${event.incidentId}\`` },
        { type: 'mrkdwn', text: `*Service:*\n${event.serviceName || 'application'}` },
        { type: 'mrkdwn', text: `*Event:*\n${event.eventType}` },
        { type: 'mrkdwn', text: `*Detected:*\n${event.detectedAt}` },
      ],
    },
  ];
  const validUrl = safeInvestigationUrl(event.investigationUrl);
  if (validUrl) {
    blocks.push({
      type: 'actions',
      elements: [{ type: 'button', text: { type: 'plain_text', text: 'Investigate in SentinelAI' }, url: validUrl }],
    });
  }
  return { text: `[SentinelAI ${sev}] ${event.title}`, blocks };
}

export function buildTeamsPayload(event: NotificationEventRecord) {
  const sev = event.severity.toUpperCase();
  const color = sev === 'CRITICAL' ? 'Attention' : sev === 'HIGH' || sev === 'WARNING' ? 'Warning' : 'Accent';
  const card: Record<string, unknown> = {
    $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
    type: 'AdaptiveCard',
    version: '1.4',
    body: [
      { type: 'TextBlock', text: `[SentinelAI ${sev}] ${event.title}`, weight: 'Bolder', size: 'Medium', color, wrap: true },
      { type: 'TextBlock', text: event.description, wrap: true },
      {
        type: 'FactSet',
        facts: [
          { title: 'Incident ID', value: event.incidentId },
          { title: 'Severity', value: sev },
          { title: 'Service', value: event.serviceName || 'application' },
          { title: 'Event', value: event.eventType },
          { title: 'Detected', value: event.detectedAt },
        ],
      },
    ],
  };
  const validUrl = safeInvestigationUrl(event.investigationUrl);
  if (validUrl) {
    card.actions = [{ type: 'Action.OpenUrl', title: 'Investigate Incident', url: validUrl }];
  }
  return {
    type: 'message',
    attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', contentUrl: null, content: card }],
  };
}

export function buildWebhookPayload(event: NotificationEventRecord) {
  return {
    event_id: event.eventId,
    event_type: event.eventType,
    organization_id: event.organizationId,
    app_id: event.appId,
    incident_id: event.incidentId,
    severity: event.severity,
    service_name: event.serviceName,
    environment: event.environment,
    title: event.title,
    description: event.description,
    root_cause_summary: event.rootCauseSummary,
    recommended_action: event.recommendedAction,
    investigation_url: safeInvestigationUrl(event.investigationUrl),
    anomaly_details: event.anomalyDetails,
    detected_at: event.detectedAt,
  };
}

export function getWebhookSpec() {
  return {
    signatureHeader: 'X-Sentinel-Signature',
    signatureFormat: 't=<unix_timestamp>,v1=<hmac_sha256_hex>',
    signedPayload: '<unix_timestamp>.<raw_json_body>',
    timestampHeader: 'X-Sentinel-Timestamp',
    eventHeader: 'X-Sentinel-Event',
    recommendedReplayWindowSeconds: 300,
    supportedEventTypes: [...ALLOWED_EVENT_TYPES],
    slackFormat: 'Block Kit',
    teamsFormat: 'Adaptive Card v1.4 (Workflows webhook)',
  };
}

const channels = new Map<string, NotificationChannelRecord>();
const channelSecrets = new Map<string, string>();
const events = new Map<string, NotificationEventRecord>();
const deliveries = new Map<string, NotificationDeliveryRecord>();
const idempotencyIndex = new Map<string, string>();
const dupSuppressedByOrg = new Map<string, number>();

function sanitizeChannelInputs(
  channelType: ChannelType,
  rawConfig: Record<string, unknown>,
  rawSecret?: string | null,
  existingPlainSecret?: string | null,
): { config: Record<string, unknown>; secretToStore: string | null } {
  const config: Record<string, unknown> = { ...rawConfig };
  let secretToStore = rawSecret && rawSecret.trim() ? rawSecret.trim() : null;

  if (channelType === 'email') {
    if ('recipients' in config || !existingPlainSecret) {
      config.recipients = validateEmailRecipients(config.recipients);
    }
    delete config.smtp_password;
    delete config.smtpPassword;
    delete config.password;
    return { config, secretToStore };
  }

  if (channelType === 'slack' || channelType === 'teams') {
    const candidate = String(
      secretToStore || config.webhook_url || config.webhookUrl || config.endpoint_url || config.endpointUrl || '',
    ).trim();
    delete config.webhook_url;
    delete config.webhookUrl;
    delete config.endpoint_url;
    delete config.endpointUrl;
    if (candidate) {
      const validated = validateWebhookUrl(candidate, channelType);
      config.endpointHost = validated.host;
      secretToStore = validated.url;
    } else if (!existingPlainSecret) {
      throw new Error(`${channelType === 'slack' ? 'Slack' : 'Microsoft Teams'} webhook URL is required.`);
    }
    return { config, secretToStore };
  }

  // Generic webhook
  const endpointCandidate = String(
    config.endpoint_url || config.endpointUrl || config.webhook_url || config.webhookUrl || '',
  ).trim();
  const signingCandidate = String(secretToStore || config.signing_secret || config.signingSecret || '').trim();
  delete config.endpoint_url;
  delete config.endpointUrl;
  delete config.webhook_url;
  delete config.webhookUrl;
  delete config.signing_secret;
  delete config.signingSecret;

  if ('timeoutSeconds' in config || 'timeout_seconds' in config) {
    const t = Number(config.timeoutSeconds ?? config.timeout_seconds ?? 5);
    config.timeoutSeconds = Math.max(1, Math.min(30, Number.isFinite(t) ? Math.round(t) : 5));
    delete config.timeout_seconds;
  }

  const rawEventTypes = config.eventTypes ?? config.event_types;
  if (rawEventTypes !== undefined) {
    if (!Array.isArray(rawEventTypes)) {
      throw new Error('eventTypes must be an array of alert event type strings.');
    }
    const cleaned = rawEventTypes.map((e) => String(e).trim()).filter(Boolean);
    const bad = cleaned.filter((e) => !ALLOWED_EVENT_TYPES.has(e));
    if (bad.length > 0) {
      throw new Error(`Unsupported webhook event types: ${bad.slice(0, 5).join(', ')}.`);
    }
    config.eventTypes = cleaned;
    delete config.event_types;
  }

  let prevUrl = '';
  let prevSigning = '';
  if (existingPlainSecret && existingPlainSecret.startsWith('{')) {
    try {
      const parsed = JSON.parse(existingPlainSecret) as { endpointUrl?: string; signingSecret?: string };
      prevUrl = parsed.endpointUrl ?? '';
      prevSigning = parsed.signingSecret ?? '';
    } catch {
      prevUrl = '';
    }
  } else if (existingPlainSecret) {
    prevUrl = existingPlainSecret;
  }

  let finalUrl = endpointCandidate || prevUrl;
  const finalSigning = signingCandidate || prevSigning;
  if (!finalUrl) throw new Error('Webhook endpointUrl is required.');
  if (endpointCandidate || !existingPlainSecret) {
    const validated = validateWebhookUrl(finalUrl, 'webhook');
    config.endpointHost = validated.host;
    finalUrl = validated.url;
  }
  if (endpointCandidate || signingCandidate || !existingPlainSecret) {
    secretToStore = JSON.stringify({ endpointUrl: finalUrl, signingSecret: finalSigning });
  } else {
    secretToStore = null;
  }
  if (finalSigning) config.signingEnabled = true;
  return { config, secretToStore };
}

export function createAlertChannel(
  organizationId: string,
  input: {
    name: string;
    channelType?: ChannelType;
    appId?: string | null;
    enabled?: boolean;
    config?: Record<string, unknown>;
    secret?: string | null;
  },
): NotificationChannelRecord {
  const channelType: ChannelType = input.channelType ?? 'email';
  const { config, secretToStore } = sanitizeChannelInputs(channelType, input.config ?? {}, input.secret, null);
  const now = new Date().toISOString();
  const channelId = `chn_${crypto.randomBytes(6).toString('hex')}`;
  const hasSecret = Boolean(secretToStore);
  if (hasSecret && secretToStore) {
    channelSecrets.set(channelId, protectSecret(secretToStore));
  }
  const rec: NotificationChannelRecord = {
    channelId,
    organizationId,
    appId: input.appId ?? null,
    name: input.name.trim(),
    channelType,
    enabled: input.enabled ?? true,
    config,
    hasSecret,
    createdAt: now,
    updatedAt: now,
  };
  channels.set(channelId, rec);
  return rec;
}

export function listAlertChannels(organizationId: string, appId?: string): NotificationChannelRecord[] {
  return [...channels.values()]
    .filter((c) => c.organizationId === organizationId && (!appId || c.appId === null || c.appId === appId))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export function updateAlertChannel(
  channelId: string,
  organizationId: string,
  patch: { name?: string; enabled?: boolean; config?: Record<string, unknown>; secret?: string },
): NotificationChannelRecord | null {
  const existing = channels.get(channelId);
  if (!existing || existing.organizationId !== organizationId) return null;
  let config = existing.config;
  let hasSecret = existing.hasSecret;
  if (patch.config || (patch.secret && patch.secret.trim())) {
    const existingPlain = unprotectSecret(channelSecrets.get(channelId));
    const merged = { ...existing.config, ...(patch.config ?? {}) };
    const sanitized = sanitizeChannelInputs(existing.channelType, merged, patch.secret, existingPlain);
    config = sanitized.config;
    if (sanitized.secretToStore) {
      channelSecrets.set(channelId, protectSecret(sanitized.secretToStore));
      hasSecret = true;
    }
  }
  const updated: NotificationChannelRecord = {
    ...existing,
    name: patch.name !== undefined ? patch.name.trim() : existing.name,
    enabled: patch.enabled !== undefined ? patch.enabled : existing.enabled,
    config,
    hasSecret,
    updatedAt: new Date().toISOString(),
  };
  channels.set(channelId, updated);
  return updated;
}

export function deleteAlertChannel(channelId: string, organizationId: string): boolean {
  const existing = channels.get(channelId);
  if (!existing || existing.organizationId !== organizationId) return false;
  channels.delete(channelId);
  channelSecrets.delete(channelId);
  return true;
}

export function dispatchAlertEvent(
  organizationId: string,
  input: {
    appId?: string | null;
    incidentId: string;
    eventType?: AlertEventType;
    severity?: AlertSeverity;
    serviceName?: string | null;
    environment?: string | null;
    title: string;
    description: string;
    rootCauseSummary?: string | null;
    recommendedAction?: string | null;
    investigationUrl?: string | null;
    anomalyDetails?: Record<string, unknown>;
    channelIds?: string[];
    idempotencyKey?: string;
    cooldownSeconds?: number;
    respectMaintenance?: boolean;
  },
): { event: NotificationEventRecord; deliveries: NotificationDeliveryRecord[]; deduplicated: boolean } {
  const eventType = input.eventType ?? 'incident_created';
  const severity = input.severity ?? 'warning';
  const cooldownSeconds = Math.max(0, Number(input.cooldownSeconds ?? 0));
  const respectMaintenance = input.respectMaintenance !== false;
  const idemKey =
    input.idempotencyKey?.trim() ||
    `${input.appId ?? 'global'}:${input.incidentId}:${eventType}`;
  const scopedIdemKey = `${organizationId}::${idemKey}`;
  const existingId = idempotencyIndex.get(scopedIdemKey);
  if (existingId && events.has(existingId)) {
    const ev = events.get(existingId)!;
    if (ev.organizationId === organizationId) {
      dupSuppressedByOrg.set(organizationId, (dupSuppressedByOrg.get(organizationId) ?? 0) + 1);
      const evDeliv = [...deliveries.values()].filter(
        (d) => d.eventId === ev.eventId && d.organizationId === organizationId,
      );
      return { event: ev, deliveries: evDeliv, deduplicated: true };
    }
  }

  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const eventId = `nev_${crypto.randomBytes(6).toString('hex')}`;
  const groupKey = `${organizationId}:${input.appId ?? 'global'}:${input.serviceName ?? 'all'}:${eventType}`;
  const event: NotificationEventRecord = {
    eventId,
    organizationId,
    appId: input.appId ?? null,
    incidentId: input.incidentId,
    idempotencyKey: idemKey,
    eventType,
    severity,
    serviceName: input.serviceName ?? null,
    environment: input.environment ?? null,
    title: input.title,
    description: input.description,
    rootCauseSummary: input.rootCauseSummary ?? null,
    recommendedAction: input.recommendedAction ?? null,
    investigationUrl: input.investigationUrl ?? null,
    anomalyDetails: input.anomalyDetails ?? {},
    status: 'pending',
    groupKey,
    suppressedReason: null,
    detectedAt: now,
    createdAt: now,
  };

  if (respectMaintenance && eventType !== 'test_notification') {
    const activeWin = findActiveMaintenanceWindow(
      organizationId,
      input.appId ?? null,
      input.environment ?? null,
      input.serviceName ?? null,
      nowMs,
    );
    if (activeWin) {
      const suppressed: NotificationEventRecord = {
        ...event,
        status: 'suppressed',
        suppressedReason: `Maintenance window '${activeWin.windowId}': ${activeWin.reason}`,
      };
      events.set(eventId, suppressed);
      idempotencyIndex.set(scopedIdemKey, eventId);
      return { event: suppressed, deliveries: [], deduplicated: false };
    }
  }

  if (cooldownSeconds > 0 && eventType !== 'test_notification') {
    const lastSent = lastSentByGroup.get(groupKey);
    if (lastSent !== undefined && nowMs - lastSent < cooldownSeconds * 1000) {
      const grouped: NotificationEventRecord = {
        ...event,
        status: 'grouped',
        suppressedReason: `Grouped within ${cooldownSeconds}s cooldown window.`,
      };
      events.set(eventId, grouped);
      idempotencyIndex.set(scopedIdemKey, eventId);
      return { event: grouped, deliveries: [], deduplicated: true };
    }
  }

  events.set(eventId, event);
  idempotencyIndex.set(scopedIdemKey, eventId);

  const targets = listAlertChannels(organizationId, input.appId ?? undefined).filter(
    (c) => c.enabled && (!input.channelIds || input.channelIds.includes(c.channelId)),
  );

  const outDeliveries: NotificationDeliveryRecord[] = [];
  let okCount = 0;

  for (const ch of targets) {
    const started = performance.now();
    let ok = true;
    let skipped = false;
    let subject: string | null = null;
    let errMsg: string | null = null;
    const rawSecret = unprotectSecret(channelSecrets.get(ch.channelId));

    try {
      if (ch.channelType === 'email') {
        validateEmailRecipients(ch.config.recipients);
        subject = buildEmailContent(event).subject;
      } else if (ch.channelType === 'slack') {
        validateWebhookUrl(rawSecret || '', 'slack');
        subject = `[Slack] ${buildSlackPayload(event).text}`;
      } else if (ch.channelType === 'teams') {
        validateWebhookUrl(rawSecret || '', 'teams');
        buildTeamsPayload(event);
        subject = `[Teams] ${event.title}`;
      } else {
        const sub = ch.config.eventTypes as string[] | undefined;
        if (Array.isArray(sub) && sub.length > 0 && event.eventType !== 'test_notification' && !sub.includes(event.eventType)) {
          skipped = true;
        } else {
          let endpointUrl = rawSecret || '';
          let signingSecret = '';
          if (rawSecret && rawSecret.startsWith('{')) {
            const parsed = JSON.parse(rawSecret) as { endpointUrl?: string; signingSecret?: string };
            endpointUrl = parsed.endpointUrl ?? '';
            signingSecret = parsed.signingSecret ?? '';
          }
          validateWebhookUrl(endpointUrl, 'webhook');
          const rawBody = JSON.stringify(buildWebhookPayload(event));
          if (signingSecret) {
            signWebhookPayload(signingSecret, Math.floor(Date.now() / 1000), rawBody);
          }
          subject = `[Webhook] ${event.title}`;
        }
      }
    } catch (err) {
      ok = false;
      errMsg = (err as Error).message;
    }

    if (skipped) continue;
    const latencyMs = Number((performance.now() - started).toFixed(2));
    if (ok) okCount += 1;
    const deliv: NotificationDeliveryRecord = {
      deliveryId: `ndl_${crypto.randomBytes(6).toString('hex')}`,
      eventId,
      channelId: ch.channelId,
      organizationId,
      channelType: ch.channelType,
      status: ok ? 'delivered' : 'retrying',
      attemptCount: 1,
      maxAttempts: 4,
      latencyMs,
      httpStatus: ok ? 200 : null,
      errorMessage: errMsg,
      renderedSubject: subject,
      nextRetryAt: ok ? null : new Date(Date.now() + 30_000).toISOString(),
      deliveredAt: ok ? new Date().toISOString() : null,
      createdAt: now,
      updatedAt: new Date().toISOString(),
    };
    deliveries.set(deliv.deliveryId, deliv);
    outDeliveries.push(deliv);
  }

  if (outDeliveries.length > 0) {
    const finalStatus =
      okCount === outDeliveries.length ? 'delivered' : okCount > 0 ? 'partial' : 'failed';
    events.set(eventId, { ...event, status: finalStatus });
    if (okCount > 0) {
      lastSentByGroup.set(groupKey, nowMs);
    }
  }

  return { event: events.get(eventId)!, deliveries: outDeliveries, deduplicated: false };
}

const alertRules = new Map<string, NotificationRuleRecord>();
const maintenanceWindows = new Map<string, MaintenanceWindowRecord>();
const lastSentByGroup = new Map<string, number>();

function evaluateThreshold(op: ThresholdOperator, actual: number, threshold: number): boolean {
  if (op === 'gt') return actual > threshold;
  if (op === 'gte') return actual >= threshold;
  if (op === 'lt') return actual < threshold;
  if (op === 'lte') return actual <= threshold;
  if (op === 'eq') return actual === threshold;
  return false;
}

export function createAlertRule(
  organizationId: string,
  input: {
    name: string;
    description?: string;
    appId?: string | null;
    environment?: string | null;
    serviceName?: string | null;
    severity?: AlertSeverity;
    metricType: string;
    thresholdOperator?: ThresholdOperator;
    thresholdValue: number;
    evaluationWindowSeconds?: number;
    channelIds?: string[];
    notificationFrequencySeconds?: number;
    cooldownSeconds?: number;
    enabled?: boolean;
  },
): NotificationRuleRecord {
  const now = new Date().toISOString();
  const rule: NotificationRuleRecord = {
    ruleId: `rul_${crypto.randomBytes(6).toString('hex')}`,
    organizationId,
    appId: input.appId ?? null,
    name: input.name.trim(),
    description: (input.description ?? '').trim(),
    environment: input.environment?.trim() || null,
    serviceName: input.serviceName?.trim() || null,
    severity: input.severity ?? 'warning',
    metricType: input.metricType.trim(),
    thresholdOperator: input.thresholdOperator ?? 'gt',
    thresholdValue: Number(input.thresholdValue),
    evaluationWindowSeconds: Math.max(0, Math.min(86400, Number(input.evaluationWindowSeconds ?? 60))),
    channelIds: [...new Set((input.channelIds ?? []).map((c) => String(c).trim()).filter(Boolean))],
    notificationFrequencySeconds: Math.max(0, Math.min(86400, Number(input.notificationFrequencySeconds ?? 300))),
    cooldownSeconds: Math.max(0, Math.min(86400, Number(input.cooldownSeconds ?? 300))),
    enabled: input.enabled !== false,
    createdAt: now,
    updatedAt: now,
  };
  alertRules.set(rule.ruleId, rule);
  return rule;
}

export function listAlertRules(organizationId: string, appId?: string): NotificationRuleRecord[] {
  return [...alertRules.values()]
    .filter((r) => r.organizationId === organizationId && (!appId || r.appId === null || r.appId === appId))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export function updateAlertRule(
  ruleId: string,
  organizationId: string,
  patch: Partial<NotificationRuleRecord>,
): NotificationRuleRecord | null {
  const existing = alertRules.get(ruleId);
  if (!existing || existing.organizationId !== organizationId) return null;
  const updated: NotificationRuleRecord = {
    ...existing,
    name: patch.name !== undefined ? patch.name.trim() : existing.name,
    description: patch.description !== undefined ? patch.description.trim() : existing.description,
    environment: patch.environment !== undefined ? patch.environment : existing.environment,
    serviceName: patch.serviceName !== undefined ? patch.serviceName : existing.serviceName,
    severity: patch.severity !== undefined ? patch.severity : existing.severity,
    metricType: patch.metricType !== undefined ? patch.metricType.trim() : existing.metricType,
    thresholdOperator: patch.thresholdOperator !== undefined ? patch.thresholdOperator : existing.thresholdOperator,
    thresholdValue: patch.thresholdValue !== undefined ? Number(patch.thresholdValue) : existing.thresholdValue,
    evaluationWindowSeconds:
      patch.evaluationWindowSeconds !== undefined ? Math.max(0, Number(patch.evaluationWindowSeconds)) : existing.evaluationWindowSeconds,
    channelIds: patch.channelIds !== undefined ? [...new Set(patch.channelIds)] : existing.channelIds,
    notificationFrequencySeconds:
      patch.notificationFrequencySeconds !== undefined
        ? Math.max(0, Number(patch.notificationFrequencySeconds))
        : existing.notificationFrequencySeconds,
    cooldownSeconds: patch.cooldownSeconds !== undefined ? Math.max(0, Number(patch.cooldownSeconds)) : existing.cooldownSeconds,
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : existing.enabled,
    updatedAt: new Date().toISOString(),
  };
  alertRules.set(ruleId, updated);
  return updated;
}

export function deleteAlertRule(ruleId: string, organizationId: string): boolean {
  const existing = alertRules.get(ruleId);
  if (!existing || existing.organizationId !== organizationId) return false;
  alertRules.delete(ruleId);
  return true;
}

export function evaluateAndDispatchRules(
  organizationId: string,
  input: {
    appId?: string | null;
    environment?: string | null;
    serviceName?: string | null;
    incidentId?: string | null;
    metrics: Record<string, number>;
  },
) {
  const rules = listAlertRules(organizationId, input.appId ?? undefined).filter((r) => r.enabled);
  const results: Array<Record<string, unknown>> = [];
  for (const rule of rules) {
    if (rule.environment && (!input.environment || rule.environment.toLowerCase() !== input.environment.toLowerCase())) continue;
    if (rule.serviceName && (!input.serviceName || rule.serviceName.toLowerCase() !== input.serviceName.toLowerCase())) continue;
    if (!(rule.metricType in input.metrics)) continue;
    const actual = Number(input.metrics[rule.metricType]);
    if (!Number.isFinite(actual)) continue;
    if (!evaluateThreshold(rule.thresholdOperator, actual, rule.thresholdValue)) continue;
    const incidentId = input.incidentId?.trim() || `rule_${rule.ruleId}_${Math.floor(Date.now() / 1000)}`;
    const mLower = rule.metricType.toLowerCase();
    const eventType: AlertEventType = mLower.includes('error')
      ? 'high_error_rate'
      : mLower.includes('latency')
        ? 'latency_spike'
        : mLower.includes('cpu') || mLower.includes('memory') || mLower.includes('disk')
          ? 'resource_spike'
          : 'critical_anomaly';
    const dispatched = dispatchAlertEvent(organizationId, {
      appId: input.appId ?? null,
      incidentId,
      eventType,
      severity: rule.severity,
      serviceName: input.serviceName ?? null,
      environment: input.environment ?? null,
      title: `Rule triggered: ${rule.name}`,
      description: `${rule.metricType} measured ${actual} (${rule.thresholdOperator} ${rule.thresholdValue}).`,
      anomalyDetails: {
        ruleId: rule.ruleId,
        metricType: rule.metricType,
        actualValue: actual,
        thresholdOperator: rule.thresholdOperator,
        thresholdValue: rule.thresholdValue,
        evaluationWindowSeconds: rule.evaluationWindowSeconds,
      },
      channelIds: rule.channelIds.length > 0 ? rule.channelIds : undefined,
      cooldownSeconds: rule.cooldownSeconds,
    });
    results.push({ ruleId: rule.ruleId, ruleName: rule.name, actualValue: actual, ...dispatched });
  }
  return results;
}

export function createMaintenanceWindow(
  organizationId: string,
  input: {
    appId?: string | null;
    serviceName?: string | null;
    environment?: string | null;
    reason: string;
    startsAt: string;
    endsAt: string;
    createdBy?: string;
  },
): MaintenanceWindowRecord {
  const startMs = Date.parse(input.startsAt);
  const endMs = Date.parse(input.endsAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    throw new Error('startsAt and endsAt must be valid ISO timestamps.');
  }
  if (endMs <= startMs) {
    throw new Error('Maintenance window endsAt must be after startsAt.');
  }
  const win: MaintenanceWindowRecord = {
    windowId: `mnt_${crypto.randomBytes(6).toString('hex')}`,
    organizationId,
    appId: input.appId ?? null,
    serviceName: input.serviceName?.trim() || null,
    environment: input.environment?.trim() || null,
    reason: input.reason.trim(),
    startsAt: new Date(startMs).toISOString(),
    endsAt: new Date(endMs).toISOString(),
    createdBy: input.createdBy?.trim() || 'workspace',
    createdAt: new Date().toISOString(),
  };
  maintenanceWindows.set(win.windowId, win);
  return win;
}

export function listMaintenanceWindows(organizationId: string, appId?: string, activeOnly = false): MaintenanceWindowRecord[] {
  const nowMs = Date.now();
  return [...maintenanceWindows.values()]
    .filter((w) => {
      if (w.organizationId !== organizationId) return false;
      if (appId && w.appId !== null && w.appId !== appId) return false;
      if (activeOnly && !(Date.parse(w.startsAt) <= nowMs && nowMs < Date.parse(w.endsAt))) return false;
      return true;
    })
    .sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt));
}

export function deleteMaintenanceWindow(windowId: string, organizationId: string): boolean {
  const existing = maintenanceWindows.get(windowId);
  if (!existing || existing.organizationId !== organizationId) return false;
  maintenanceWindows.delete(windowId);
  return true;
}

function findActiveMaintenanceWindow(
  organizationId: string,
  appId: string | null,
  environment: string | null,
  serviceName: string | null,
  nowMs: number,
): MaintenanceWindowRecord | null {
  for (const win of maintenanceWindows.values()) {
    if (win.organizationId !== organizationId) continue;
    if (!(Date.parse(win.startsAt) <= nowMs && nowMs < Date.parse(win.endsAt))) continue;
    if (win.appId && win.appId !== appId) continue;
    if (win.environment && (!environment || win.environment.toLowerCase() !== environment.toLowerCase())) continue;
    if (win.serviceName && (!serviceName || win.serviceName.toLowerCase() !== serviceName.toLowerCase())) continue;
    return win;
  }
  return null;
}

export function testAlertChannel(channelId: string, organizationId: string) {
  const ch = channels.get(channelId);
  if (!ch || ch.organizationId !== organizationId) return null;
  return dispatchAlertEvent(organizationId, {
    appId: ch.appId,
    incidentId: `test_${crypto.randomBytes(4).toString('hex')}`,
    eventType: 'test_notification',
    severity: 'info',
    title: `Test notification for ${ch.name}`,
    description: 'This confirms your SentinelAI notification channel is configured.',
    channelIds: [ch.channelId],
    idempotencyKey: `test:${ch.channelId}:${crypto.randomBytes(4).toString('hex')}`,
    respectMaintenance: false,
  });
}

export function listAlertEvents(
  organizationId: string,
  appId?: string,
  statusFilter?: string,
  limit = 100,
): NotificationEventRecord[] {
  const safeLimit = Math.max(1, Math.min(limit, 200));
  const statusNorm = statusFilter?.trim().toLowerCase();
  return [...events.values()]
    .filter((e) => {
      if (e.organizationId !== organizationId) return false;
      if (appId && e.appId !== appId) return false;
      if (statusNorm && e.status !== statusNorm) return false;
      return true;
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, safeLimit);
}

const escalationPolicies = new Map<string, EscalationPolicyRecord>();
const actionsByEvent = new Map<string, AlertAcknowledgementRecord[]>();
const escalationHistory: EscalationHistoryRecord[] = [];
const sentEscalationKeys = new Set<string>();
const preferencesStore = new Map<string, NotificationPreferencesRecord>();

function normalizeSteps(
  rawSteps: Array<{ stepOrder?: number; step_order?: number; waitMinutes?: number; wait_minutes?: number; recipientRole?: string; recipient_role?: string; channelIds?: string[]; channel_ids?: string[] }>,
): EscalationStepRecord[] {
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
    throw new Error('Escalation policy must contain at least one step.');
  }
  const seen = new Set<number>();
  const sorted = [...rawSteps].sort(
    (a, b) => Number(a.stepOrder ?? a.step_order ?? 0) - Number(b.stepOrder ?? b.step_order ?? 0),
  );
  return sorted.map((s) => {
    const order = Number(s.stepOrder ?? s.step_order ?? 0);
    const wait = Number(s.waitMinutes ?? s.wait_minutes ?? 0);
    const role = String(s.recipientRole ?? s.recipient_role ?? '').trim();
    if (!Number.isInteger(order) || order < 1 || order > 20) throw new Error('stepOrder must be between 1 and 20.');
    if (seen.has(order)) throw new Error(`Duplicate escalation stepOrder: ${order}.`);
    if (!Number.isFinite(wait) || wait < 0 || wait > 10080) throw new Error('waitMinutes must be between 0 and 10080.');
    if (role.length < 2) throw new Error('recipientRole must be at least 2 characters.');
    seen.add(order);
    const chIds = Array.isArray(s.channelIds ?? s.channel_ids)
      ? [...new Set((s.channelIds ?? s.channel_ids ?? []).map((c) => String(c).trim()).filter(Boolean))]
      : [];
    return {
      stepId: `stp_${crypto.randomBytes(5).toString('hex')}`,
      stepOrder: order,
      waitMinutes: Math.round(wait),
      recipientRole: role,
      channelIds: chIds,
    };
  });
}

export function createEscalationPolicy(
  organizationId: string,
  input: {
    name: string;
    description?: string;
    appId?: string | null;
    minSeverity?: AlertSeverity;
    enabled?: boolean;
    steps: Array<{ stepOrder?: number; step_order?: number; waitMinutes?: number; wait_minutes?: number; recipientRole?: string; recipient_role?: string; channelIds?: string[]; channel_ids?: string[] }>;
  },
): EscalationPolicyRecord {
  const steps = normalizeSteps(input.steps);
  const now = new Date().toISOString();
  const policy: EscalationPolicyRecord = {
    policyId: `esc_${crypto.randomBytes(6).toString('hex')}`,
    organizationId,
    appId: input.appId ?? null,
    name: input.name.trim(),
    description: (input.description ?? '').trim(),
    minSeverity: input.minSeverity ?? 'high',
    enabled: input.enabled !== false,
    steps,
    createdAt: now,
    updatedAt: now,
  };
  escalationPolicies.set(policy.policyId, policy);
  return policy;
}

export function listEscalationPolicies(organizationId: string, appId?: string): EscalationPolicyRecord[] {
  return [...escalationPolicies.values()]
    .filter((p) => p.organizationId === organizationId && (!appId || p.appId === null || p.appId === appId))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export function updateEscalationPolicy(
  policyId: string,
  organizationId: string,
  patch: {
    name?: string;
    description?: string;
    minSeverity?: AlertSeverity;
    enabled?: boolean;
    steps?: Array<{ stepOrder?: number; step_order?: number; waitMinutes?: number; wait_minutes?: number; recipientRole?: string; recipient_role?: string; channelIds?: string[]; channel_ids?: string[] }>;
  },
): EscalationPolicyRecord | null {
  const existing = escalationPolicies.get(policyId);
  if (!existing || existing.organizationId !== organizationId) return null;
  const updated: EscalationPolicyRecord = {
    ...existing,
    name: patch.name !== undefined ? patch.name.trim() : existing.name,
    description: patch.description !== undefined ? patch.description.trim() : existing.description,
    minSeverity: patch.minSeverity ?? existing.minSeverity,
    enabled: patch.enabled !== undefined ? patch.enabled : existing.enabled,
    steps: patch.steps ? normalizeSteps(patch.steps) : existing.steps,
    updatedAt: new Date().toISOString(),
  };
  escalationPolicies.set(policyId, updated);
  return updated;
}

export function deleteEscalationPolicy(policyId: string, organizationId: string): boolean {
  const existing = escalationPolicies.get(policyId);
  if (!existing || existing.organizationId !== organizationId) return false;
  escalationPolicies.delete(policyId);
  return true;
}

export function getAlertWorkflowState(eventId: string, organizationId: string) {
  const list = (actionsByEvent.get(eventId) ?? []).filter((a) => a.organizationId === organizationId);
  if (list.length === 0) {
    return { workflowStatus: 'open' as AlertWorkflowStatus, assignedTo: null as string | null, acknowledgedAt: null as string | null, resolvedAt: null as string | null };
  }
  const latest = list[0];
  return {
    workflowStatus: latest.status,
    assignedTo: latest.assignedTo,
    acknowledgedAt: latest.acknowledgedAt,
    resolvedAt: latest.resolvedAt,
  };
}

export function recordAlertAction(
  eventId: string,
  organizationId: string,
  input: { status?: AlertWorkflowStatus; assignedTo?: string | null; actor?: string; comment?: string },
): AlertAcknowledgementRecord | null {
  const ev = events.get(eventId);
  if (!ev || ev.organizationId !== organizationId) return null;
  const list = actionsByEvent.get(eventId) ?? [];
  const prevStatus: AlertWorkflowStatus = list[0]?.status ?? 'open';
  const prevAssignee = list[0]?.assignedTo ?? null;
  const prevAck = list.find((a) => a.acknowledgedAt !== null)?.acknowledgedAt ?? null;
  const prevRes = list.find((a) => a.resolvedAt !== null)?.resolvedAt ?? null;

  const newStatus: AlertWorkflowStatus = input.status ?? prevStatus;
  const newAssignee = input.assignedTo !== undefined ? (input.assignedTo?.trim() || null) : prevAssignee;
  const now = new Date().toISOString();
  let ackAt = prevAck;
  let resAt = prevRes;
  if ((newStatus === 'acknowledged' || newStatus === 'investigating') && !ackAt) ackAt = now;
  if (newStatus === 'resolved') {
    if (!ackAt) ackAt = now;
    resAt = now;
  }

  const rec: AlertAcknowledgementRecord = {
    ackId: `ack_${crypto.randomBytes(6).toString('hex')}`,
    eventId,
    organizationId,
    incidentId: ev.incidentId,
    status: newStatus,
    assignedTo: newAssignee,
    actor: input.actor?.trim() || 'workspace',
    comment: (input.comment ?? '').trim(),
    acknowledgedAt: ackAt,
    resolvedAt: resAt,
    createdAt: now,
  };
  list.unshift(rec);
  actionsByEvent.set(eventId, list);
  return rec;
}

export function listAlertActions(eventId: string, organizationId: string): AlertAcknowledgementRecord[] | null {
  const ev = events.get(eventId);
  if (!ev || ev.organizationId !== organizationId) return null;
  return (actionsByEvent.get(eventId) ?? []).filter((a) => a.organizationId === organizationId);
}

export function runEscalationTick(organizationId: string, asOfIso?: string): EscalationHistoryRecord[] {
  const nowMs = asOfIso ? Date.parse(asOfIso) : Date.now();
  if (!Number.isFinite(nowMs)) throw new Error('Invalid asOf ISO timestamp.');
  const nowIso = new Date(nowMs).toISOString();
  const policies = listEscalationPolicies(organizationId).filter((p) => p.enabled);
  if (policies.length === 0) return [];
  const orgEvents = [...events.values()].filter((e) => e.organizationId === organizationId);
  const triggered: EscalationHistoryRecord[] = [];

  for (const ev of orgEvents) {
    if (['test_notification', 'incident_escalated', 'incident_acknowledged', 'incident_resolved'].includes(ev.eventType)) continue;
    if (ev.status === 'suppressed' || ev.status === 'grouped') continue;
    const wf = getAlertWorkflowState(ev.eventId, organizationId);
    if (wf.workflowStatus === 'acknowledged' || wf.workflowStatus === 'investigating' || wf.workflowStatus === 'resolved') continue;
    const elapsedMin = (nowMs - Date.parse(ev.detectedAt)) / 60_000;
    const evRank = SEVERITY_RANK[ev.severity] ?? 0;

    for (const policy of policies) {
      if (policy.appId && policy.appId !== ev.appId) continue;
      if (evRank < (SEVERITY_RANK[policy.minSeverity] ?? 99)) continue;
      for (const step of policy.steps) {
        const key = `${policy.policyId}:${ev.eventId}:${step.stepOrder}`;
        if (sentEscalationKeys.has(key)) continue;
        if (elapsedMin < step.waitMinutes) continue;
        sentEscalationKeys.add(key);
        const dispatched = dispatchAlertEvent(organizationId, {
          appId: ev.appId,
          incidentId: ev.incidentId,
          eventType: 'incident_escalated',
          severity: ev.severity,
          serviceName: ev.serviceName,
          environment: ev.environment,
          title: `Escalated (Level ${step.stepOrder} -> ${step.recipientRole}): ${ev.title}`,
          description: `Alert ${ev.eventId} remained unacknowledged beyond ${step.waitMinutes} min under policy '${policy.name}'.`,
          rootCauseSummary: ev.rootCauseSummary,
          recommendedAction: ev.recommendedAction,
          investigationUrl: ev.investigationUrl,
          channelIds: step.channelIds.length > 0 ? step.channelIds : undefined,
          idempotencyKey: `esc:${policy.policyId}:${ev.eventId}:step:${step.stepOrder}`,
        });
        const hist: EscalationHistoryRecord = {
          escalationId: `ehs_${crypto.randomBytes(6).toString('hex')}`,
          policyId: policy.policyId,
          eventId: ev.eventId,
          organizationId,
          incidentId: ev.incidentId,
          stepOrder: step.stepOrder,
          recipientRole: step.recipientRole,
          channelIds: [...step.channelIds],
          deliveryEventId: dispatched.event.eventId,
          triggeredAt: nowIso,
        };
        escalationHistory.unshift(hist);
        triggered.push(hist);
      }
    }
  }
  return triggered;
}

export function listEscalationHistory(organizationId: string, eventId?: string): EscalationHistoryRecord[] {
  return escalationHistory.filter(
    (h) => h.organizationId === organizationId && (!eventId || h.eventId === eventId),
  );
}

export function getNotificationPreferences(organizationId: string, appId?: string | null): NotificationPreferencesRecord {
  const key = `${organizationId}::${appId ?? 'org'}`;
  if (!preferencesStore.has(key)) {
    preferencesStore.set(key, {
      preferenceId: `prf_${crypto.randomBytes(5).toString('hex')}`,
      organizationId,
      appId: appId ?? null,
      severityRouting: {},
      digestEnabled: false,
      defaultEmailRecipients: [],
      updatedAt: new Date().toISOString(),
    });
  }
  return preferencesStore.get(key)!;
}

export function updateNotificationPreferences(
  organizationId: string,
  input: {
    appId?: string | null;
    severityRouting?: Record<string, string[]>;
    digestEnabled?: boolean;
    defaultEmailRecipients?: string[];
  },
): NotificationPreferencesRecord {
  const existing = getNotificationPreferences(organizationId, input.appId ?? null);
  const routing = input.severityRouting
    ? Object.fromEntries(
        Object.entries(input.severityRouting)
          .filter(([k]) => k.toLowerCase() in SEVERITY_RANK)
          .map(([k, v]) => [k.toLowerCase(), [...new Set(Array.isArray(v) ? v.map(String) : [])]]),
      )
    : existing.severityRouting;
  const recipients =
    input.defaultEmailRecipients !== undefined
      ? input.defaultEmailRecipients.length > 0
        ? validateEmailRecipients(input.defaultEmailRecipients)
        : []
      : existing.defaultEmailRecipients;
  const updated: NotificationPreferencesRecord = {
    ...existing,
    severityRouting: routing,
    digestEnabled: input.digestEnabled !== undefined ? Boolean(input.digestEnabled) : existing.digestEnabled,
    defaultEmailRecipients: recipients,
    updatedAt: new Date().toISOString(),
  };
  preferencesStore.set(`${organizationId}::${input.appId ?? 'org'}`, updated);
  return updated;
}

export function getAlertEventDetail(eventId: string, organizationId: string) {
  const ev = events.get(eventId);
  if (!ev || ev.organizationId !== organizationId) return null;
  const evDeliv = [...deliveries.values()].filter(
    (d) => d.eventId === eventId && d.organizationId === organizationId,
  );
  const wf = getAlertWorkflowState(eventId, organizationId);
  return {
    event: ev,
    deliveries: evDeliv,
    ...wf,
    actions: (actionsByEvent.get(eventId) ?? []).filter((a) => a.organizationId === organizationId),
    escalations: listEscalationHistory(organizationId, eventId),
  };
}

export function getAlertMetrics(organizationId: string) {
  const orgEvents = [...events.values()].filter((e) => e.organizationId === organizationId);
  const orgDeliv = [...deliveries.values()].filter((d) => d.organizationId === organizationId);
  const delivered = orgDeliv.filter((d) => d.status === 'delivered').length;
  const failed = orgDeliv.filter((d) => d.status === 'failed').length;
  const retrying = orgDeliv.filter((d) => d.status === 'retrying').length;
  const lats = orgDeliv.map((d) => d.latencyMs).filter((v): v is number => v !== null);
  const failRate = orgDeliv.length > 0 ? Number((((failed + retrying) / orgDeliv.length) * 100).toFixed(2)) : 0;
  const avgLat = lats.length > 0 ? Number((lats.reduce((s, v) => s + v, 0) / lats.length).toFixed(2)) : null;
  return {
    totalAlertsGenerated: orgEvents.length,
    notificationsDelivered: delivered,
    notificationsFailed: failed,
    notificationsRetrying: retrying,
    failureRatePercent: failRate,
    avgDeliveryLatencyMs: avgLat,
    duplicateAlertsSuppressed: dupSuppressedByOrg.get(organizationId) ?? 0,
    groupedAlertsCount: orgEvents.filter((e) => e.status === 'grouped').length,
    maintenanceSuppressedCount: orgEvents.filter((e) => e.status === 'suppressed').length,
    activeChannelsCount: [...channels.values()].filter((c) => c.organizationId === organizationId && c.enabled).length,
    activeRulesCount: [...alertRules.values()].filter((r) => r.organizationId === organizationId && r.enabled).length,
    activeMaintenanceWindowsCount: listMaintenanceWindows(organizationId, undefined, true).length,
  };
}
