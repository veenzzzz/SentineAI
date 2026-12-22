import crypto from 'crypto';
import type { ParsedLogEntry } from './logParser.ts';
import { redactSecrets } from './logParser.ts';
import type { ApplicationRecord, ConnectionStatus } from './onboardingStore.ts';

export interface DiscoveredServiceRecord {
  serviceId: string;
  appId: string;
  organizationId: string;
  serviceName: string;
  version: string | null;
  environment: string | null;
  hostMetadata: Record<string, unknown>;
  dependencies: string[];
  manuallyCorrected: boolean;
  lastSeenAt: string;
}

export interface TelemetryUploadRecord {
  uploadId: string;
  appId: string;
  organizationId: string;
  filename: string;
  fileFormat: string;
  sizeBytes: number;
  recordsParsed: number;
  parseErrors: number;
  uploadedAt: string;
}

export interface IsolatedIncident {
  incidentId: string;
  appId: string;
  organizationId: string;
  severity: 'warning' | 'critical';
  title: string;
  reason: string;
  detectedAt: string;
}

export interface ApplicationHealthSummary {
  appId: string;
  organizationId: string;
  overallHealth: 'unknown' | 'healthy' | 'degraded' | 'critical';
  connectionStatus: ConnectionStatus;
  discoveredServicesCount: number;
  requestVolume: number | null;
  errorRatePercent: number | null;
  avgLatencyMs: number | null;
  cpuPercent: number | null;
  memoryPercent: number | null;
  activeIncidents: IsolatedIncident[];
  lastTelemetryAt: string | null;
  receivedRecordsCount: number;
  unavailableMetrics: string[];
}

interface TelemetryBucket {
  logs: Array<{ timestamp: string; level: string; service: string | null; message: string; isError: boolean; source: string }>;
  metrics: Array<{ timestamp: string; service: string | null; name: string; value: number; unit: string }>;
  traces: Array<{
    timestamp: string;
    traceId: string;
    spanId: string;
    parentSpanId: string | null;
    service: string;
    downstreamService: string | null;
    operation: string;
    durationMs: number;
    status: string;
  }>;
  events: Array<{ timestamp: string; service: string | null; type: string; message: string; version: string | null }>;
  uploads: TelemetryUploadRecord[];
  services: Map<string, DiscoveredServiceRecord>;
  totalReceived: number;
  lastTelemetryAt: string | null;
}

const MAX_BUCKET_ITEMS = 500;
const buckets = new Map<string, TelemetryBucket>();

function bucketKey(orgId: string, appId: string): string {
  return `${orgId}::${appId}`;
}

function getBucket(orgId: string, appId: string): TelemetryBucket {
  const k = bucketKey(orgId, appId);
  let b = buckets.get(k);
  if (!b) {
    b = {
      logs: [],
      metrics: [],
      traces: [],
      events: [],
      uploads: [],
      services: new Map(),
      totalReceived: 0,
      lastTelemetryAt: null,
    };
    buckets.set(k, b);
  }
  return b;
}

function touch(b: TelemetryBucket, count: number): string {
  const now = new Date().toISOString();
  b.totalReceived += count;
  b.lastTelemetryAt = now;
  return now;
}

function registerService(
  b: TelemetryBucket,
  orgId: string,
  appId: string,
  rawName: string | null | undefined,
  opts?: { version?: string | null; environment?: string | null; hostMetadata?: Record<string, unknown>; dependency?: string | null },
): void {
  if (!rawName || !rawName.trim()) return;
  const clean = rawName.trim().slice(0, 80);
  const dep = opts?.dependency?.trim().slice(0, 80) ?? null;
  const now = new Date().toISOString();
  let existing: DiscoveredServiceRecord | null = null;
  for (const s of b.services.values()) {
    if (s.serviceName.toLowerCase() === clean.toLowerCase()) {
      existing = s;
      break;
    }
  }
  if (!existing) {
    const rec: DiscoveredServiceRecord = {
      serviceId: `svc_${crypto.randomBytes(5).toString('hex')}`,
      appId,
      organizationId: orgId,
      serviceName: clean,
      version: opts?.version ?? null,
      environment: opts?.environment ?? null,
      hostMetadata: opts?.hostMetadata ?? {},
      dependencies: dep && dep.toLowerCase() !== clean.toLowerCase() ? [dep] : [],
      manuallyCorrected: false,
      lastSeenAt: now,
    };
    b.services.set(rec.serviceId, rec);
    return;
  }
  const deps = [...existing.dependencies];
  if (
    !existing.manuallyCorrected &&
    dep &&
    dep.toLowerCase() !== existing.serviceName.toLowerCase() &&
    !deps.includes(dep)
  ) {
    deps.push(dep);
  }
  b.services.set(existing.serviceId, {
    ...existing,
    version: opts?.version ?? existing.version,
    environment: opts?.environment ?? existing.environment,
    hostMetadata: { ...existing.hostMetadata, ...(opts?.hostMetadata ?? {}) },
    dependencies: deps,
    lastSeenAt: now,
  });
}

export function ingestParsedUpload(
  app: ApplicationRecord,
  upload: Omit<TelemetryUploadRecord, 'uploadId' | 'uploadedAt'>,
  entries: ParsedLogEntry[],
): { upload: TelemetryUploadRecord; servicesCount: number } {
  const b = getBucket(app.organizationId, app.appId);
  const uploadRec: TelemetryUploadRecord = {
    ...upload,
    uploadId: `upl_${crypto.randomBytes(5).toString('hex')}`,
    uploadedAt: new Date().toISOString(),
  };
  b.uploads.unshift(uploadRec);
  b.uploads = b.uploads.slice(0, 50);
  const now = touch(b, entries.length);
  for (const e of entries) {
    b.logs.unshift({
      timestamp: e.timestamp || now,
      level: e.level,
      service: e.serviceName,
      message: e.message,
      isError: e.isError,
      source: 'upload',
    });
    registerService(b, app.organizationId, app.appId, e.serviceName, { environment: app.environment });
  }
  b.logs = b.logs.slice(0, MAX_BUCKET_ITEMS);
  return { upload: uploadRec, servicesCount: b.services.size };
}

export function ingestLogs(
  app: ApplicationRecord,
  items: Array<{ service?: string; level?: string; message: string; timestamp?: string; version?: string; environment?: string; hostMetadata?: Record<string, unknown> }>,
): { count: number; servicesCount: number } {
  const b = getBucket(app.organizationId, app.appId);
  const now = touch(b, items.length);
  for (const item of items) {
    const clean = redactSecrets(String(item.message ?? '')).text.slice(0, 2000);
    const level = String(item.level ?? 'INFO').toUpperCase();
    b.logs.unshift({
      timestamp: item.timestamp || now,
      level,
      service: item.service ? String(item.service).trim().slice(0, 80) : null,
      message: clean,
      isError: ['ERROR', 'FATAL', 'CRITICAL'].includes(level),
      source: 'api',
    });
    registerService(b, app.organizationId, app.appId, item.service, {
      version: item.version ?? null,
      environment: item.environment ?? app.environment,
      hostMetadata: item.hostMetadata,
    });
  }
  b.logs = b.logs.slice(0, MAX_BUCKET_ITEMS);
  return { count: items.length, servicesCount: b.services.size };
}

export function ingestMetrics(
  app: ApplicationRecord,
  items: Array<{ service?: string; name: string; value: number; unit?: string; timestamp?: string; version?: string }>,
): { count: number; servicesCount: number } {
  const b = getBucket(app.organizationId, app.appId);
  const now = touch(b, items.length);
  for (const item of items) {
    b.metrics.unshift({
      timestamp: item.timestamp || now,
      service: item.service ? String(item.service).trim().slice(0, 80) : null,
      name: String(item.name).trim().toLowerCase(),
      value: Number(item.value),
      unit: String(item.unit ?? '').slice(0, 24),
    });
    registerService(b, app.organizationId, app.appId, item.service, {
      version: item.version ?? null,
      environment: app.environment,
    });
  }
  b.metrics = b.metrics.slice(0, MAX_BUCKET_ITEMS);
  return { count: items.length, servicesCount: b.services.size };
}

export function ingestTraces(
  app: ApplicationRecord,
  items: Array<{
    traceId?: string;
    trace_id?: string;
    spanId?: string;
    span_id?: string;
    parentSpanId?: string;
    parent_span_id?: string;
    service: string;
    downstreamService?: string;
    downstream_service?: string;
    operation?: string;
    durationMs?: number;
    duration_ms?: number;
    status?: string;
    timestamp?: string;
    version?: string;
  }>,
): { count: number; servicesCount: number } {
  const b = getBucket(app.organizationId, app.appId);
  const now = touch(b, items.length);
  const spanSvc = new Map<string, string>();
  for (const sp of items) {
    const sid = sp.spanId ?? sp.span_id ?? crypto.randomBytes(6).toString('hex');
    spanSvc.set(sid, sp.service);
  }
  for (const sp of items) {
    const down = sp.downstreamService ?? sp.downstream_service ?? null;
    const parentId = sp.parentSpanId ?? sp.parent_span_id ?? null;
    const dur = Number(sp.durationMs ?? sp.duration_ms ?? 0);
    b.traces.unshift({
      timestamp: sp.timestamp || now,
      traceId: sp.traceId ?? sp.trace_id ?? crypto.randomBytes(8).toString('hex'),
      spanId: sp.spanId ?? sp.span_id ?? crypto.randomBytes(6).toString('hex'),
      parentSpanId: parentId,
      service: String(sp.service).trim().slice(0, 80),
      downstreamService: down,
      operation: String(sp.operation ?? 'request').slice(0, 120),
      durationMs: Math.max(0, dur),
      status: String(sp.status ?? 'ok').toLowerCase(),
    });
    registerService(b, app.organizationId, app.appId, sp.service, {
      version: sp.version ?? null,
      environment: app.environment,
      dependency: down,
    });
    if (down) registerService(b, app.organizationId, app.appId, down, { environment: app.environment });
    const parentSvc = parentId ? spanSvc.get(parentId) : undefined;
    if (parentSvc && parentSvc !== sp.service) {
      registerService(b, app.organizationId, app.appId, parentSvc, { dependency: sp.service });
    }
  }
  b.traces = b.traces.slice(0, MAX_BUCKET_ITEMS);
  return { count: items.length, servicesCount: b.services.size };
}

export function ingestEvents(
  app: ApplicationRecord,
  items: Array<{ service?: string; type?: string; message: string; version?: string; timestamp?: string }>,
): { count: number; servicesCount: number } {
  const b = getBucket(app.organizationId, app.appId);
  const now = touch(b, items.length);
  for (const item of items) {
    const clean = redactSecrets(String(item.message ?? '')).text.slice(0, 1000);
    b.events.unshift({
      timestamp: item.timestamp || now,
      service: item.service ? String(item.service).trim().slice(0, 80) : null,
      type: String(item.type ?? 'event').slice(0, 48),
      message: clean,
      version: item.version ? String(item.version).slice(0, 48) : null,
    });
    registerService(b, app.organizationId, app.appId, item.service, {
      version: item.version ?? null,
      environment: app.environment,
    });
  }
  b.events = b.events.slice(0, MAX_BUCKET_ITEMS);
  return { count: items.length, servicesCount: b.services.size };
}

function attrMap(attrs?: Array<{ key?: string; value?: Record<string, unknown> }>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of attrs ?? []) {
    if (!a.key || !a.value) continue;
    const v = a.value.stringValue ?? a.value.intValue ?? a.value.doubleValue ?? a.value.boolValue;
    if (v !== undefined && v !== null) out[a.key] = String(v);
  }
  return out;
}

export function ingestOtlp(app: ApplicationRecord, payload: Record<string, unknown>) {
  const logsIn: Array<{ service?: string; level?: string; message: string; version?: string; environment?: string }> = [];
  const metricsIn: Array<{ service?: string; name: string; value: number; unit?: string; version?: string }> = [];
  const spansIn: Array<{ traceId?: string; spanId?: string; parentSpanId?: string; service: string; downstreamService?: string; operation?: string; durationMs?: number; status?: string; version?: string }> = [];

  for (const rl of (payload.resourceLogs as Array<Record<string, unknown>> | undefined) ?? []) {
    const attrs = attrMap(((rl.resource as Record<string, unknown>)?.attributes as Array<{ key?: string; value?: Record<string, unknown> }>) ?? []);
    for (const sl of (rl.scopeLogs as Array<Record<string, unknown>> | undefined) ?? []) {
      for (const lr of (sl.logRecords as Array<Record<string, unknown>> | undefined) ?? []) {
        const body = lr.body as Record<string, unknown> | undefined;
        const msg = body?.stringValue ?? (typeof lr.body === 'string' ? lr.body : '');
        if (msg) {
          logsIn.push({
            service: attrs['service.name'],
            level: String(lr.severityText ?? 'INFO'),
            message: String(msg),
            version: attrs['service.version'],
            environment: attrs['deployment.environment'],
          });
        }
      }
    }
  }

  for (const rm of (payload.resourceMetrics as Array<Record<string, unknown>> | undefined) ?? []) {
    const attrs = attrMap(((rm.resource as Record<string, unknown>)?.attributes as Array<{ key?: string; value?: Record<string, unknown> }>) ?? []);
    for (const sm of (rm.scopeMetrics as Array<Record<string, unknown>> | undefined) ?? []) {
      for (const m of (sm.metrics as Array<Record<string, unknown>> | undefined) ?? []) {
        const name = String(m.name ?? '');
        const gaugePts = ((m.gauge as Record<string, unknown>)?.dataPoints as Array<Record<string, unknown>> | undefined) ?? [];
        const sumPts = ((m.sum as Record<string, unknown>)?.dataPoints as Array<Record<string, unknown>> | undefined) ?? [];
        for (const pt of [...gaugePts, ...sumPts]) {
          const val = pt.asDouble ?? pt.asInt;
          if (name && val !== undefined) {
            metricsIn.push({
              service: attrs['service.name'],
              name,
              value: Number(val),
              unit: String(m.unit ?? ''),
              version: attrs['service.version'],
            });
          }
        }
      }
    }
  }

  for (const rs of (payload.resourceSpans as Array<Record<string, unknown>> | undefined) ?? []) {
    const attrs = attrMap(((rs.resource as Record<string, unknown>)?.attributes as Array<{ key?: string; value?: Record<string, unknown> }>) ?? []);
    const svc = attrs['service.name'] || 'unknown-service';
    for (const ss of (rs.scopeSpans as Array<Record<string, unknown>> | undefined) ?? []) {
      for (const sp of (ss.spans as Array<Record<string, unknown>> | undefined) ?? []) {
        const spAttrs = attrMap((sp.attributes as Array<{ key?: string; value?: Record<string, unknown> }>) ?? []);
        const startNs = Number(sp.startTimeUnixNano ?? 0);
        const endNs = Number(sp.endTimeUnixNano ?? startNs);
        const stCode = (sp.status as Record<string, unknown> | undefined)?.code;
        spansIn.push({
          traceId: String(sp.traceId ?? crypto.randomBytes(8).toString('hex')),
          spanId: String(sp.spanId ?? crypto.randomBytes(6).toString('hex')),
          parentSpanId: sp.parentSpanId ? String(sp.parentSpanId) : undefined,
          service: svc,
          downstreamService: spAttrs['peer.service'] || spAttrs['downstream.service'],
          operation: String(sp.name ?? 'request'),
          durationMs: Math.max(0, (endNs - startNs) / 1_000_000),
          status: stCode === 2 || stCode === 'STATUS_CODE_ERROR' ? 'error' : 'ok',
          version: attrs['service.version'],
        });
      }
    }
  }

  const logRes = logsIn.length ? ingestLogs(app, logsIn) : { count: 0, servicesCount: 0 };
  const metricRes = metricsIn.length ? ingestMetrics(app, metricsIn) : { count: 0, servicesCount: 0 };
  const spanRes = spansIn.length ? ingestTraces(app, spansIn) : { count: 0, servicesCount: 0 };
  const servicesCount = getBucket(app.organizationId, app.appId).services.size;
  return {
    logs: logRes.count,
    metrics: metricRes.count,
    spans: spanRes.count,
    total: logRes.count + metricRes.count + spanRes.count,
    servicesCount,
  };
}

export function listUploads(orgId: string, appId: string): TelemetryUploadRecord[] {
  return [...getBucket(orgId, appId).uploads];
}

export function listDiscoveredServices(orgId: string, appId: string) {
  const b = getBucket(orgId, appId);
  const services = [...b.services.values()].sort((a, z) => a.serviceName.localeCompare(z.serviceName));
  const edges = services.flatMap((s) => s.dependencies.map((target) => ({ source: s.serviceName, target })));
  return { services, edges };
}

export function updateDiscoveredService(
  orgId: string,
  appId: string,
  serviceId: string,
  patch: { serviceName?: string; version?: string; environment?: string; dependencies?: string[] },
): DiscoveredServiceRecord | null {
  const b = getBucket(orgId, appId);
  const existing = b.services.get(serviceId);
  if (!existing) return null;
  const updated: DiscoveredServiceRecord = {
    ...existing,
    serviceName: patch.serviceName?.trim() ? patch.serviceName.trim().slice(0, 80) : existing.serviceName,
    version: patch.version !== undefined ? patch.version.trim() || null : existing.version,
    environment: patch.environment !== undefined ? patch.environment.trim() || null : existing.environment,
    dependencies: Array.isArray(patch.dependencies)
      ? [...new Set(patch.dependencies.map((d) => String(d).trim()).filter(Boolean))]
      : existing.dependencies,
    manuallyCorrected: true,
  };
  b.services.set(serviceId, updated);
  return updated;
}

export function getRecentTelemetry(orgId: string, appId: string, limit = 50) {
  const b = getBucket(orgId, appId);
  const safe = Math.max(1, Math.min(limit, 200));
  return {
    logs: b.logs.slice(0, safe),
    metrics: b.metrics.slice(0, safe),
    traces: b.traces.slice(0, safe),
    events: b.events.slice(0, safe),
  };
}

export function computeApplicationHealth(app: ApplicationRecord): ApplicationHealthSummary {
  const b = getBucket(app.organizationId, app.appId);
  if (b.totalReceived === 0) {
    return {
      appId: app.appId,
      organizationId: app.organizationId,
      overallHealth: 'unknown',
      connectionStatus: app.connectionStatus,
      discoveredServicesCount: 0,
      requestVolume: null,
      errorRatePercent: null,
      avgLatencyMs: null,
      cpuPercent: null,
      memoryPercent: null,
      activeIncidents: [],
      lastTelemetryAt: null,
      receivedRecordsCount: 0,
      unavailableMetrics: ['requestVolume', 'errorRatePercent', 'avgLatencyMs', 'cpuPercent', 'memoryPercent'],
    };
  }

  const latVals = [
    ...b.metrics.filter((m) => ['latency_ms', 'http_latency_ms', 'response_time_ms'].includes(m.name)).map((m) => m.value),
    ...b.traces.map((t) => t.durationMs),
  ];
  const cpuMetric = b.metrics.find((m) => ['cpu_percent', 'cpu', 'system.cpu.utilization'].includes(m.name));
  const memMetric = b.metrics.find((m) => ['memory_percent', 'memory', 'system.memory.utilization'].includes(m.name));

  const requestVolume = b.traces.length + b.logs.length > 0 ? b.traces.length + b.logs.length : null;
  const errSources = b.logs.length + b.traces.length;
  const errCount = b.logs.filter((l) => l.isError).length + b.traces.filter((t) => t.status === 'error').length;
  const errorRatePercent = errSources > 0 ? Number(((errCount / errSources) * 100).toFixed(2)) : null;
  const avgLatencyMs = latVals.length > 0 ? Number((latVals.reduce((s, v) => s + v, 0) / latVals.length).toFixed(2)) : null;
  const cpuPercent = cpuMetric ? Number(cpuMetric.value.toFixed(2)) : null;
  const memoryPercent = memMetric ? Number(memMetric.value.toFixed(2)) : null;

  const unavailableMetrics: string[] = [];
  if (requestVolume === null) unavailableMetrics.push('requestVolume');
  if (errorRatePercent === null) unavailableMetrics.push('errorRatePercent');
  if (avgLatencyMs === null) unavailableMetrics.push('avgLatencyMs');
  if (cpuPercent === null) unavailableMetrics.push('cpuPercent');
  if (memoryPercent === null) unavailableMetrics.push('memoryPercent');

  const activeIncidents: IsolatedIncident[] = [];
  const th = app.alertThresholds;
  const now = new Date().toISOString();
  if (errorRatePercent !== null && errorRatePercent > th.errorRatePercent) {
    activeIncidents.push({
      incidentId: `inc_${app.appId.slice(-6)}_err`,
      appId: app.appId,
      organizationId: app.organizationId,
      severity: errorRatePercent > th.errorRatePercent * 2 ? 'critical' : 'warning',
      title: 'Elevated error rate',
      reason: `Error rate ${errorRatePercent}% exceeds threshold ${th.errorRatePercent}%.`,
      detectedAt: now,
    });
  }
  if (avgLatencyMs !== null && avgLatencyMs > th.latencyMs) {
    activeIncidents.push({
      incidentId: `inc_${app.appId.slice(-6)}_lat`,
      appId: app.appId,
      organizationId: app.organizationId,
      severity: 'warning',
      title: 'High response latency',
      reason: `Average latency ${avgLatencyMs} ms exceeds threshold ${th.latencyMs} ms.`,
      detectedAt: now,
    });
  }
  if (cpuPercent !== null && cpuPercent > th.cpuPercent) {
    activeIncidents.push({
      incidentId: `inc_${app.appId.slice(-6)}_cpu`,
      appId: app.appId,
      organizationId: app.organizationId,
      severity: 'warning',
      title: 'High CPU utilization',
      reason: `CPU ${cpuPercent}% exceeds threshold ${th.cpuPercent}%.`,
      detectedAt: now,
    });
  }
  if (memoryPercent !== null && memoryPercent > th.memoryPercent) {
    activeIncidents.push({
      incidentId: `inc_${app.appId.slice(-6)}_mem`,
      appId: app.appId,
      organizationId: app.organizationId,
      severity: 'warning',
      title: 'High memory utilization',
      reason: `Memory ${memoryPercent}% exceeds threshold ${th.memoryPercent}%.`,
      detectedAt: now,
    });
  }

  const overallHealth = activeIncidents.some((i) => i.severity === 'critical')
    ? 'critical'
    : activeIncidents.length > 0
      ? 'degraded'
      : 'healthy';

  return {
    appId: app.appId,
    organizationId: app.organizationId,
    overallHealth,
    connectionStatus: 'receiving_telemetry',
    discoveredServicesCount: b.services.size,
    requestVolume,
    errorRatePercent,
    avgLatencyMs,
    cpuPercent,
    memoryPercent,
    activeIncidents,
    lastTelemetryAt: b.lastTelemetryAt,
    receivedRecordsCount: b.totalReceived,
    unavailableMetrics,
  };
}

export function purgeTelemetryForApp(appId: string): void {
  for (const key of buckets.keys()) {
    if (key.endsWith(`::${appId}`)) buckets.delete(key);
  }
}

export function purgeTelemetryForOrg(orgId: string): void {
  for (const key of buckets.keys()) {
    if (key.startsWith(`${orgId}::`)) buckets.delete(key);
  }
}
