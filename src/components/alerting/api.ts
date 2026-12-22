import type { AlertSeverity } from '../../types';

export const ALERT_ORG_STORAGE_KEY = 'sentinel_alerting_org_id';

export const ALERT_EVENT_TYPES = [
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
] as const;

export const SEVERITY_OPTIONS: AlertSeverity[] = ['info', 'warning', 'high', 'critical'];

export const OPERATOR_LABELS: Record<string, string> = {
  gt: '>',
  gte: '≥',
  lt: '<',
  lte: '≤',
  eq: '=',
};

export async function alertApi<T>(
  path: string,
  orgId: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('X-Organization-ID', orgId);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(path, { ...init, headers });
  if (res.status === 204) {
    return undefined as T;
  }
  const text = await res.text();
  let data: Record<string, unknown> | null = null;
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const message =
      (data && typeof data.message === 'string' && data.message) ||
      (data && typeof data.error === 'string' && data.error) ||
      `Request failed (${res.status})`;
    throw new Error(message);
  }
  return data as T;
}

export function formatAlertTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatRelativeDuration(startIso: string, endIso: string): string {
  const ms = Date.parse(endIso) - Date.parse(startIso);
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins}m`;
  const hrs = (mins / 60).toFixed(mins % 60 === 0 ? 0 : 1);
  return `${hrs}h`;
}

export function severityTextClass(severity: string): string {
  switch (severity.toLowerCase()) {
    case 'critical':
      return 'text-red-700 font-medium';
    case 'high':
      return 'text-amber-800 font-medium';
    case 'warning':
      return 'text-amber-700';
    default:
      return 'text-stone-600';
  }
}

export function statusTextClass(status: string): string {
  switch (status.toLowerCase()) {
    case 'delivered':
    case 'resolved':
      return 'text-emerald-700 font-medium';
    case 'failed':
      return 'text-red-700 font-medium';
    case 'partial':
    case 'retrying':
    case 'investigating':
      return 'text-amber-700 font-medium';
    case 'acknowledged':
      return 'text-[#2557a7] font-medium';
    case 'suppressed':
    case 'grouped':
      return 'text-stone-500';
    default:
      return 'text-stone-700';
  }
}

export function safeHttpHref(url: string | null | undefined): string | null {
  if (!url) return null;
  return /^https?:\/\//i.test(url.trim()) ? url.trim() : null;
}

export function toLocalDateTimeInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
