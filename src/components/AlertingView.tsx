import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import type {
  AlertApplicationOption,
  AlertChannel,
  AlertEscalationHistoryItem,
  AlertEscalationPolicy,
  AlertEvent,
  AlertMaintenanceWindow,
  AlertMetrics,
  AlertOrganizationOption,
  AlertPreferences,
  AlertRule,
  AlertWebhookSpec,
} from '../types';
import { AlertHistoryTab } from './alerting/AlertHistoryTab';
import { AlertRulesTab } from './alerting/AlertRulesTab';
import { EscalationsTab } from './alerting/EscalationsTab';
import { MaintenanceTab } from './alerting/MaintenanceTab';
import { NotificationSettingsTab } from './alerting/NotificationSettingsTab';
import { ALERT_ORG_STORAGE_KEY, alertApi } from './alerting/api';

type AlertTab = 'history' | 'settings' | 'rules' | 'maintenance' | 'escalations';

const TABS: Array<{ id: AlertTab; label: string }> = [
  { id: 'history', label: 'Alert history' },
  { id: 'settings', label: 'Notification settings' },
  { id: 'rules', label: 'Alert rules' },
  { id: 'maintenance', label: 'Maintenance' },
  { id: 'escalations', label: 'Escalations' },
];

export function AlertingView() {
  const [activeTab, setActiveTab] = useState<AlertTab>('history');
  const [organizations, setOrganizations] = useState<AlertOrganizationOption[]>([]);
  const [orgId, setOrgId] = useState<string>(() => {
    try {
      return localStorage.getItem(ALERT_ORG_STORAGE_KEY) || 'org_default';
    } catch {
      return 'org_default';
    }
  });
  const [customOrgDraft, setCustomOrgDraft] = useState(orgId);

  const [apps, setApps] = useState<AlertApplicationOption[]>([]);
  const [channels, setChannels] = useState<AlertChannel[]>([]);
  const [events, setEvents] = useState<AlertEvent[]>([]);
  const [metrics, setMetrics] = useState<AlertMetrics | null>(null);
  const [rules, setRules] = useState<AlertRule[]>([]);
  const [windows, setWindows] = useState<AlertMaintenanceWindow[]>([]);
  const [policies, setPolicies] = useState<AlertEscalationPolicy[]>([]);
  const [escHistory, setEscHistory] = useState<AlertEscalationHistoryItem[]>([]);
  const [preferences, setPreferences] = useState<AlertPreferences | null>(null);
  const [webhookSpec, setWebhookSpec] = useState<AlertWebhookSpec | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const persistOrgId = useCallback((nextId: string) => {
    const clean = nextId.trim() || 'org_default';
    setOrgId(clean);
    setCustomOrgDraft(clean);
    try {
      localStorage.setItem(ALERT_ORG_STORAGE_KEY, clean);
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  // Load existing organizations once so users can select an onboarded org seamlessly
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/v1/organizations');
        if (!res.ok) return;
        const data = (await res.json()) as { organizations?: AlertOrganizationOption[] };
        if (cancelled || !Array.isArray(data.organizations)) return;
        setOrganizations(data.organizations);
        if (
          data.organizations.length > 0 &&
          orgId === 'org_default' &&
          !data.organizations.some((o) => o.organizationId === 'org_default')
        ) {
          persistOrgId(data.organizations[0].organizationId);
        }
      } catch {
        // Fallback to manual org ID
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load public webhook signing specification once
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/v1/alerts/webhooks/spec');
        if (!res.ok) return;
        const data = (await res.json()) as AlertWebhookSpec;
        if (!cancelled) setWebhookSpec(data);
      } catch {
        // Non-critical spec panel
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [
        appsRes,
        channelsRes,
        eventsRes,
        metricsRes,
        rulesRes,
        windowsRes,
        policiesRes,
        escHistRes,
        prefsRes,
      ] = await Promise.all([
        alertApi<{ applications: AlertApplicationOption[] }>('/api/v1/applications', orgId).catch(() => ({
          applications: [] as AlertApplicationOption[],
        })),
        alertApi<{ channels: AlertChannel[] }>('/api/v1/alerts/channels', orgId),
        alertApi<{ events: AlertEvent[] }>('/api/v1/alerts/events?limit=150', orgId),
        alertApi<AlertMetrics>('/api/v1/alerts/metrics', orgId),
        alertApi<{ rules: AlertRule[] }>('/api/v1/alerts/rules', orgId),
        alertApi<{ windows: AlertMaintenanceWindow[] }>('/api/v1/alerts/maintenance', orgId),
        alertApi<{ policies: AlertEscalationPolicy[] }>('/api/v1/alerts/escalations/policies', orgId),
        alertApi<{ history: AlertEscalationHistoryItem[] }>('/api/v1/alerts/escalations/history', orgId),
        alertApi<AlertPreferences>('/api/v1/alerts/preferences', orgId),
      ]);
      setApps(appsRes.applications ?? []);
      setChannels(channelsRes.channels ?? []);
      setEvents(eventsRes.events ?? []);
      setMetrics(metricsRes);
      setRules(rulesRes.rules ?? []);
      setWindows(windowsRes.windows ?? []);
      setPolicies(policiesRes.policies ?? []);
      setEscHistory(escHistRes.history ?? []);
      setPreferences(prefsRes);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const showNotice = useCallback((msg: string) => {
    setError(null);
    setNotice(msg);
  }, []);

  const showError = useCallback((msg: string) => {
    setNotice(null);
    setError(msg);
  }, []);

  return (
    <div className="space-y-6">
      {/* Header & Organization Scope */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[28px] sm:text-[32px] leading-tight text-stone-900">
            Alerting & notifications
          </h1>
          <p className="text-[14px] text-stone-600 max-w-2xl">
            Manage delivery channels, configurable threshold rules, maintenance suppression, escalation ladders, and incident alert history.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {organizations.length > 0 ? (
            <select
              value={organizations.some((o) => o.organizationId === orgId) ? orgId : '__custom__'}
              onChange={(e) => {
                if (e.target.value !== '__custom__') persistOrgId(e.target.value);
              }}
              aria-label="Select organization"
              className="px-2.5 py-1.5 text-[12.5px] bg-white border border-[#d4cfc4] rounded-md"
            >
              {organizations.map((o) => (
                <option key={o.organizationId} value={o.organizationId}>
                  {o.name} ({o.organizationId})
                </option>
              ))}
              {!organizations.some((o) => o.organizationId === orgId) && (
                <option value="__custom__">{orgId}</option>
              )}
            </select>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                persistOrgId(customOrgDraft);
              }}
              className="flex items-center gap-1.5"
            >
              <label className="text-[12px] text-stone-500 whitespace-nowrap" htmlFor="alert-org-input">
                Org
              </label>
              <input
                id="alert-org-input"
                value={customOrgDraft}
                onChange={(e) => setCustomOrgDraft(e.target.value)}
                className="w-36 px-2.5 py-1.5 text-[12.5px] font-mono bg-white border border-[#d4cfc4] rounded-md"
              />
              <button
                type="submit"
                className="px-2.5 py-1.5 text-[12px] text-stone-700 bg-white hover:bg-stone-50 border border-[#d4cfc4] rounded-md cursor-pointer whitespace-nowrap"
              >
                Switch
              </button>
            </form>
          )}
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12.5px] text-stone-700 bg-white hover:bg-stone-50 border border-[#d4cfc4] rounded-md disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Inline Feedback Banners */}
      {error && (
        <div
          role="alert"
          className="px-4 py-2.5 bg-red-50 border border-red-200 rounded-md flex items-center justify-between gap-3 text-[13px] text-red-800"
        >
          <span>{error}</span>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => void loadAll()}
              className="text-[12.5px] font-medium underline cursor-pointer"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => setError(null)}
              aria-label="Dismiss error"
              className="text-red-700 hover:text-red-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
      {notice && (
        <div className="px-4 py-2.5 bg-[#faf9f6] border border-[#d4cfc4] rounded-md flex items-center justify-between gap-3 text-[13px] text-stone-800">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss notice"
            className="text-stone-500 hover:text-stone-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Flat Single-Elevation Metrics Strip */}
      <div className="card-paper rounded-lg grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-[#e5e2da]">
        {[
          { label: 'Total alerts', value: metrics ? String(metrics.totalAlertsGenerated) : '—' },
          { label: 'Delivered', value: metrics ? String(metrics.notificationsDelivered) : '—' },
          {
            label: 'Failure rate',
            value: metrics ? `${metrics.failureRatePercent}%` : '—',
          },
          {
            label: 'Avg latency',
            value:
              metrics && metrics.avgDeliveryLatencyMs !== null
                ? `${metrics.avgDeliveryLatencyMs} ms`
                : '—',
          },
          {
            label: 'Grouped / deduped',
            value: metrics
              ? `${metrics.groupedAlertsCount + metrics.duplicateAlertsSuppressed}`
              : '—',
          },
          {
            label: 'Active rules / channels',
            value: metrics
              ? `${metrics.activeRulesCount} / ${metrics.activeChannelsCount}`
              : '—',
          },
        ].map((item) => (
          <div key={item.label} className="px-4 py-3.5">
            <p className="text-[11.5px] text-stone-500">{item.label}</p>
            <p className="text-[20px] font-medium text-stone-900 tabular-nums mt-0.5">{item.value}</p>
          </div>
        ))}
      </div>

      {/* Sub-navigation Tabs */}
      <div className="border-b border-[#e5e2da] overflow-x-auto">
        <div className="flex items-center gap-6 min-w-max" role="tablist" aria-label="Alerting sections">
          {TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`pb-2.5 text-[13.5px] border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'border-stone-900 text-stone-900 font-medium'
                    : 'border-transparent text-stone-500 hover:text-stone-900'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Tab Content */}
      {activeTab === 'history' && (
        <AlertHistoryTab
          orgId={orgId}
          apps={apps}
          channels={channels}
          events={events}
          loading={loading}
          onRefresh={loadAll}
          onStatusMessage={showNotice}
          onError={showError}
        />
      )}
      {activeTab === 'settings' && (
        <NotificationSettingsTab
          orgId={orgId}
          apps={apps}
          channels={channels}
          preferences={preferences}
          webhookSpec={webhookSpec}
          onRefresh={loadAll}
          onStatusMessage={showNotice}
          onError={showError}
        />
      )}
      {activeTab === 'rules' && (
        <AlertRulesTab
          orgId={orgId}
          apps={apps}
          channels={channels}
          rules={rules}
          onRefresh={loadAll}
          onStatusMessage={showNotice}
          onError={showError}
        />
      )}
      {activeTab === 'maintenance' && (
        <MaintenanceTab
          orgId={orgId}
          apps={apps}
          windows={windows}
          onRefresh={loadAll}
          onStatusMessage={showNotice}
          onError={showError}
        />
      )}
      {activeTab === 'escalations' && (
        <EscalationsTab
          orgId={orgId}
          apps={apps}
          channels={channels}
          policies={policies}
          history={escHistory}
          onRefresh={loadAll}
          onStatusMessage={showNotice}
          onError={showError}
        />
      )}
    </div>
  );
}
