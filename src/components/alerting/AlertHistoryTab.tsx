import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Plus,
  RefreshCw,
  Search,
  Send,
  X,
} from 'lucide-react';
import type {
  AlertApplicationOption,
  AlertChannel,
  AlertEvent,
  AlertEventDetail,
  AlertEventType,
  AlertSeverity,
  AlertWorkflowStatus,
} from '../../types';
import {
  ALERT_EVENT_TYPES,
  SEVERITY_OPTIONS,
  alertApi,
  formatAlertTime,
  safeHttpHref,
  severityTextClass,
  statusTextClass,
} from './api';

interface AlertHistoryTabProps {
  orgId: string;
  apps: AlertApplicationOption[];
  channels: AlertChannel[];
  events: AlertEvent[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onStatusMessage: (msg: string) => void;
  onError: (msg: string) => void;
}

const STATUS_FILTERS: Array<{ value: string; label: string }> = [
  { value: '', label: 'All' },
  { value: 'delivered', label: 'Delivered' },
  { value: 'partial', label: 'Partial' },
  { value: 'failed', label: 'Failed' },
  { value: 'grouped', label: 'Grouped' },
  { value: 'suppressed', label: 'Suppressed' },
];

export function AlertHistoryTab({
  orgId,
  apps,
  channels,
  events,
  loading,
  onRefresh,
  onStatusMessage,
  onError,
}: AlertHistoryTabProps) {
  const [statusFilter, setStatusFilter] = useState('');
  const [severityFilter, setSeverityFilter] = useState('');
  const [appFilter, setAppFilter] = useState('');
  const [channelTypeFilter, setChannelTypeFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AlertEventDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Workflow action form state
  const [actor, setActor] = useState('oncall-engineer');
  const [assignee, setAssignee] = useState('');
  const [comment, setComment] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  // Manual dispatch drawer toggle
  const [showDispatch, setShowDispatch] = useState(false);
  const [dispatchBusy, setDispatchBusy] = useState(false);
  const [dispatchForm, setDispatchForm] = useState({
    incidentId: `inc_${Date.now().toString().slice(-6)}`,
    eventType: 'incident_created' as AlertEventType,
    severity: 'high' as AlertSeverity,
    appId: '',
    serviceName: '',
    environment: 'production',
    title: '',
    description: '',
    cooldownSeconds: '0',
    respectMaintenance: true,
    channelIds: [] as string[],
  });

  // Track which event IDs matched a channel type when the user filters by channel
  const [eventChannelTypes, setEventChannelTypes] = useState<Record<string, string[]>>({});

  const loadDetail = useCallback(
    async (eventId: string) => {
      setDetailLoading(true);
      try {
        const res = await alertApi<AlertEventDetail>(
          `/api/v1/alerts/events/${encodeURIComponent(eventId)}`,
          orgId,
        );
        setDetail(res);
        setAssignee(res.assignedTo ?? '');
        setEventChannelTypes((prev) => ({
          ...prev,
          [eventId]: res.deliveries.map((d) => d.channelType),
        }));
      } catch (err) {
        onError((err as Error).message);
      } finally {
        setDetailLoading(false);
      }
    },
    [orgId, onError],
  );

  useEffect(() => {
    if (!selectedEventId) {
      setDetail(null);
      return;
    }
    if (!events.some((e) => e.eventId === selectedEventId)) {
      setSelectedEventId(null);
      setDetail(null);
      return;
    }
    void loadDetail(selectedEventId);
  }, [selectedEventId, orgId, loadDetail, events]);

  // Lazily resolve delivery channel types only if the user chooses a channel filter
  useEffect(() => {
    if (!channelTypeFilter || events.length === 0) return;
    let cancelled = false;
    const missing = events.filter((e) => !(e.eventId in eventChannelTypes)).slice(0, 40);
    if (missing.length === 0) return;
    void (async () => {
      const additions: Record<string, string[]> = {};
      await Promise.all(
        missing.map(async (ev) => {
          try {
            const d = await alertApi<AlertEventDetail>(
              `/api/v1/alerts/events/${encodeURIComponent(ev.eventId)}`,
              orgId,
            );
            additions[ev.eventId] = d.deliveries.map((del) => del.channelType);
          } catch {
            additions[ev.eventId] = [];
          }
        }),
      );
      if (!cancelled && Object.keys(additions).length > 0) {
        setEventChannelTypes((prev) => ({ ...prev, ...additions }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [channelTypeFilter, events, eventChannelTypes, orgId]);

  const appNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of apps) map.set(a.appId, a.name);
    return map;
  }, [apps]);

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const fromMs = dateFrom ? Date.parse(`${dateFrom}T00:00:00`) : null;
    const toMs = dateTo ? Date.parse(`${dateTo}T23:59:59.999`) : null;

    return events.filter((ev) => {
      if (statusFilter && ev.status !== statusFilter) return false;
      if (severityFilter && ev.severity !== severityFilter) return false;
      if (appFilter && ev.appId !== appFilter) return false;
      if (channelTypeFilter) {
        const types = eventChannelTypes[ev.eventId];
        if (!types || !types.includes(channelTypeFilter)) return false;
      }
      const ts = Date.parse(ev.createdAt);
      if (fromMs !== null && Number.isFinite(fromMs) && ts < fromMs) return false;
      if (toMs !== null && Number.isFinite(toMs) && ts > toMs) return false;
      if (q) {
        const hay = `${ev.incidentId} ${ev.title} ${ev.serviceName ?? ''} ${ev.environment ?? ''} ${ev.eventType} ${ev.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [events, statusFilter, severityFilter, appFilter, channelTypeFilter, eventChannelTypes, dateFrom, dateTo, searchQuery]);

  const submitAction = async (nextStatus?: AlertWorkflowStatus) => {
    if (!detail) return;
    setActionBusy(true);
    try {
      await alertApi(`/api/v1/alerts/events/${encodeURIComponent(detail.event.eventId)}/actions`, orgId, {
        method: 'POST',
        body: JSON.stringify({
          status: nextStatus ?? detail.workflowStatus,
          assignedTo: assignee.trim() || undefined,
          actor: actor.trim() || 'workspace',
          comment: comment.trim(),
        }),
      });
      setComment('');
      onStatusMessage(
        nextStatus
          ? `Alert marked as ${nextStatus}.`
          : 'Alert assignment and note saved.',
      );
      await loadDetail(detail.event.eventId);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setActionBusy(false);
    }
  };

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dispatchForm.incidentId.trim() || dispatchForm.title.trim().length < 2 || dispatchForm.description.trim().length < 2) {
      onError('Incident ID, title, and description are required to send an alert.');
      return;
    }
    setDispatchBusy(true);
    try {
      const res = await alertApi<{ event: AlertEvent; deduplicated: boolean }>(
        '/api/v1/alerts/dispatch',
        orgId,
        {
          method: 'POST',
          body: JSON.stringify({
            incidentId: dispatchForm.incidentId.trim(),
            eventType: dispatchForm.eventType,
            severity: dispatchForm.severity,
            appId: dispatchForm.appId || null,
            serviceName: dispatchForm.serviceName.trim() || null,
            environment: dispatchForm.environment.trim() || null,
            title: dispatchForm.title.trim(),
            description: dispatchForm.description.trim(),
            cooldownSeconds: Number(dispatchForm.cooldownSeconds) || 0,
            respectMaintenance: dispatchForm.respectMaintenance,
            channelIds: dispatchForm.channelIds.length > 0 ? dispatchForm.channelIds : undefined,
          }),
        },
      );
      onStatusMessage(
        res.deduplicated
          ? `Alert deduplicated/grouped (${res.event.status}).`
          : `Alert event ${res.event.eventId} recorded (${res.event.status}).`,
      );
      setDispatchForm((prev) => ({
        ...prev,
        incidentId: `inc_${Date.now().toString().slice(-6)}`,
        title: '',
        description: '',
      }));
      setShowDispatch(false);
      await onRefresh();
      setSelectedEventId(res.event.eventId);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setDispatchBusy(false);
    }
  };

  const toggleDispatchChannel = (id: string) => {
    setDispatchForm((prev) => ({
      ...prev,
      channelIds: prev.channelIds.includes(id)
        ? prev.channelIds.filter((c) => c !== id)
        : [...prev.channelIds, id],
    }));
  };

  const detailHref = safeHttpHref(detail?.event.investigationUrl);

  return (
    <div className="space-y-6">
      {/* Toolbar & Filters */}
      <div className="card-paper rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Filter alerts by delivery status">
            {STATUS_FILTERS.map((opt) => {
              const active = statusFilter === opt.value;
              return (
                <button
                  key={opt.value || 'all'}
                  type="button"
                  onClick={() => setStatusFilter(opt.value)}
                  className={`px-2.5 py-1 text-[12.5px] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-stone-900 text-white font-medium'
                      : 'text-stone-600 hover:text-stone-900 hover:bg-stone-100'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowDispatch((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12.5px] font-medium text-stone-700 bg-white hover:bg-stone-50 border border-[#d4cfc4] rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Dispatch alert
            </button>
            <button
              type="button"
              onClick={() => void onRefresh()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12.5px] text-stone-700 bg-white hover:bg-stone-50 border border-[#d4cfc4] rounded-md disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-3 border-t border-[#e5e2da]">
          <div className="relative lg:col-span-1">
            <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title, ID, service…"
              className="w-full pl-8 pr-2.5 py-1.5 text-[12.5px] bg-[#faf9f6] border border-[#d4cfc4] rounded-md focus:outline-none focus:border-stone-700"
            />
          </div>
          <select
            value={appFilter}
            onChange={(e) => setAppFilter(e.target.value)}
            aria-label="Filter by application"
            className="px-2.5 py-1.5 text-[12.5px] bg-[#faf9f6] border border-[#d4cfc4] rounded-md focus:outline-none focus:border-stone-700"
          >
            <option value="">All applications</option>
            {apps.map((a) => (
              <option key={a.appId} value={a.appId}>
                {a.name}
              </option>
            ))}
          </select>
          <select
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            aria-label="Filter by severity"
            className="px-2.5 py-1.5 text-[12.5px] bg-[#faf9f6] border border-[#d4cfc4] rounded-md focus:outline-none focus:border-stone-700"
          >
            <option value="">All severities</option>
            {SEVERITY_OPTIONS.map((sev) => (
              <option key={sev} value={sev}>
                {sev.charAt(0).toUpperCase() + sev.slice(1)}
              </option>
            ))}
          </select>
          <select
            value={channelTypeFilter}
            onChange={(e) => setChannelTypeFilter(e.target.value)}
            aria-label="Filter by notification channel"
            className="px-2.5 py-1.5 text-[12.5px] bg-[#faf9f6] border border-[#d4cfc4] rounded-md focus:outline-none focus:border-stone-700"
          >
            <option value="">All channels</option>
            <option value="email">Email</option>
            <option value="slack">Slack</option>
            <option value="teams">Microsoft Teams</option>
            <option value="webhook">Webhook</option>
          </select>
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              aria-label="From date"
              className="w-full px-2 py-1.5 text-[12px] bg-[#faf9f6] border border-[#d4cfc4] rounded-md tabular-nums focus:outline-none focus:border-stone-700"
            />
            <span className="text-stone-400 text-[12px]">–</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              aria-label="To date"
              className="w-full px-2 py-1.5 text-[12px] bg-[#faf9f6] border border-[#d4cfc4] rounded-md tabular-nums focus:outline-none focus:border-stone-700"
            />
          </div>
        </div>
      </div>

      {/* Dispatch Panel */}
      {showDispatch && (
        <form onSubmit={(e) => void handleDispatch(e)} className="card-paper rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-[14px] font-semibold text-stone-900">Dispatch incident notification</h3>
              <p className="text-[12.5px] text-stone-500">
                Runs the full alert pipeline including maintenance checks, cooldown grouping, and channel delivery.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowDispatch(false)}
              className="p-1 text-stone-500 hover:text-stone-900 cursor-pointer"
              aria-label="Close dispatch form"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="block text-[12px] text-stone-600 space-y-1">
              <span>Incident ID</span>
              <input
                required
                value={dispatchForm.incidentId}
                onChange={(e) => setDispatchForm({ ...dispatchForm, incidentId: e.target.value })}
                className="w-full px-2.5 py-1.5 text-[13px] font-mono bg-white border border-[#d4cfc4] rounded-md"
              />
            </label>
            <label className="block text-[12px] text-stone-600 space-y-1">
              <span>Event type</span>
              <select
                value={dispatchForm.eventType}
                onChange={(e) => setDispatchForm({ ...dispatchForm, eventType: e.target.value as AlertEventType })}
                className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md"
              >
                {ALERT_EVENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-[12px] text-stone-600 space-y-1">
              <span>Severity</span>
              <select
                value={dispatchForm.severity}
                onChange={(e) => setDispatchForm({ ...dispatchForm, severity: e.target.value as AlertSeverity })}
                className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md"
              >
                {SEVERITY_OPTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-[12px] text-stone-600 space-y-1">
              <span>Application (optional)</span>
              <select
                value={dispatchForm.appId}
                onChange={(e) => setDispatchForm({ ...dispatchForm, appId: e.target.value })}
                className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md"
              >
                <option value="">Organization-wide</option>
                {apps.map((a) => (
                  <option key={a.appId} value={a.appId}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block text-[12px] text-stone-600 space-y-1 sm:col-span-2">
              <span>Title</span>
              <input
                required
                value={dispatchForm.title}
                onChange={(e) => setDispatchForm({ ...dispatchForm, title: e.target.value })}
                placeholder="Elevated 5xx error rate on checkout-api"
                className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md"
              />
            </label>
            <label className="block text-[12px] text-stone-600 space-y-1">
              <span>Service (optional)</span>
              <input
                value={dispatchForm.serviceName}
                onChange={(e) => setDispatchForm({ ...dispatchForm, serviceName: e.target.value })}
                placeholder="payment-service"
                className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md"
              />
            </label>
          </div>
          <label className="block text-[12px] text-stone-600 space-y-1">
            <span>Description</span>
            <textarea
              required
              rows={2}
              value={dispatchForm.description}
              onChange={(e) => setDispatchForm({ ...dispatchForm, description: e.target.value })}
              placeholder="Describe the incident or anomaly signal observed."
              className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md"
            />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-4 text-[12.5px] text-stone-600">
              <label className="inline-flex items-center gap-1.5">
                <span>Environment</span>
                <input
                  value={dispatchForm.environment}
                  onChange={(e) => setDispatchForm({ ...dispatchForm, environment: e.target.value })}
                  className="w-28 px-2 py-1 text-[12.5px] bg-white border border-[#d4cfc4] rounded-md"
                />
              </label>
              <label className="inline-flex items-center gap-1.5">
                <span>Cooldown (s)</span>
                <input
                  type="number"
                  min={0}
                  max={86400}
                  value={dispatchForm.cooldownSeconds}
                  onChange={(e) => setDispatchForm({ ...dispatchForm, cooldownSeconds: e.target.value })}
                  className="w-20 px-2 py-1 text-[12.5px] tabular-nums bg-white border border-[#d4cfc4] rounded-md"
                />
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={dispatchForm.respectMaintenance}
                  onChange={(e) => setDispatchForm({ ...dispatchForm, respectMaintenance: e.target.checked })}
                />
                <span>Respect maintenance windows</span>
              </label>
            </div>
            <button
              type="submit"
              disabled={dispatchBusy}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12.5px] font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-md disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              {dispatchBusy ? 'Dispatching…' : 'Send alert'}
            </button>
          </div>
          {channels.length > 0 && (
            <div className="pt-2 border-t border-[#e5e2da]">
              <p className="text-[12px] text-stone-500 mb-1.5">Target specific channels (leave empty for all enabled):</p>
              <div className="flex flex-wrap gap-3 text-[12.5px] text-stone-700">
                {channels.map((c) => (
                  <label key={c.channelId} className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={dispatchForm.channelIds.includes(c.channelId)}
                      onChange={() => toggleDispatchChannel(c.channelId)}
                    />
                    <span>
                      {c.name} ({c.channelType})
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </form>
      )}

      {/* Main Split: History Table + Details Panel */}
      <div className={`grid gap-6 ${selectedEventId ? 'lg:grid-cols-12' : 'grid-cols-1'}`}>
        <div className={`${selectedEventId ? 'lg:col-span-7' : ''} card-paper rounded-lg overflow-hidden`}>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#e5e2da] bg-[#faf9f6] text-[11.5px] font-medium text-stone-500">
                  <th className="py-2.5 px-4">Severity</th>
                  <th className="py-2.5 px-3">Alert</th>
                  <th className="py-2.5 px-3 hidden sm:table-cell">Scope</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-4 text-right">Detected</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ece9e1] text-[13px]">
                {loading && events.length === 0 ? (
                  Array.from({ length: 4 }).map((_, i) => (
                    <tr key={i}>
                      <td className="py-3 px-4"><div className="h-3.5 w-14 bg-stone-200/70 rounded animate-pulse" /></td>
                      <td className="py-3 px-3"><div className="h-3.5 w-48 bg-stone-200/70 rounded animate-pulse" /></td>
                      <td className="py-3 px-3 hidden sm:table-cell"><div className="h-3.5 w-24 bg-stone-200/70 rounded animate-pulse" /></td>
                      <td className="py-3 px-3"><div className="h-3.5 w-16 bg-stone-200/70 rounded animate-pulse" /></td>
                      <td className="py-3 px-4 text-right"><div className="h-3.5 w-24 ml-auto bg-stone-200/70 rounded animate-pulse" /></td>
                    </tr>
                  ))
                ) : filteredEvents.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-12 px-6 text-center text-stone-500">
                      <p className="text-[13.5px] text-stone-700 font-medium mb-1">
                        {events.length === 0 ? 'No alerts recorded yet' : 'No alerts match the current filters'}
                      </p>
                      <p className="text-[12.5px] mb-4">
                        {events.length === 0
                          ? 'Real incident alerts from ingested telemetry and evaluated rules appear here.'
                          : 'Try clearing one or more filter fields above.'}
                      </p>
                      {events.length === 0 && (
                        <button
                          type="button"
                          onClick={() => setShowDispatch(true)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12.5px] font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-md cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Dispatch first alert
                        </button>
                      )}
                    </td>
                  </tr>
                ) : (
                  filteredEvents.map((ev) => {
                    const selected = ev.eventId === selectedEventId;
                    const scope = [
                      ev.appId ? appNameMap.get(ev.appId) || ev.appId : null,
                      ev.serviceName,
                      ev.environment,
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'org-wide';
                    return (
                      <tr
                        key={ev.eventId}
                        onClick={() => setSelectedEventId(ev.eventId)}
                        className={`cursor-pointer transition-colors ${
                          selected ? 'bg-[#f1eee7]' : 'hover:bg-[#faf9f6]'
                        }`}
                      >
                        <td className={`py-2.5 px-4 whitespace-nowrap capitalize ${severityTextClass(ev.severity)}`}>
                          {ev.severity}
                        </td>
                        <td className="py-2.5 px-3 max-w-[300px]">
                          <p className="text-stone-900 font-medium truncate">{ev.title}</p>
                          <p className="text-[11.5px] text-stone-500 font-mono truncate">
                            {ev.incidentId} · {ev.eventType.replace(/_/g, ' ')}
                          </p>
                        </td>
                        <td className="py-2.5 px-3 hidden sm:table-cell text-[12.5px] text-stone-600 truncate max-w-[180px]">
                          {scope}
                        </td>
                        <td className={`py-2.5 px-3 whitespace-nowrap capitalize ${statusTextClass(ev.status)}`}>
                          {ev.status}
                        </td>
                        <td className="py-2.5 px-4 text-right text-[12px] text-stone-500 tabular-nums whitespace-nowrap">
                          {formatAlertTime(ev.detectedAt)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Notification Details Drawer / Panel */}
        {selectedEventId && (
          <div className="lg:col-span-5 card-paper rounded-lg p-5 space-y-5 h-fit">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[12px] text-stone-500 font-mono mb-1">
                  {selectedEventId}
                </p>
                <h3 className="text-[16px] font-semibold text-stone-900 leading-snug">
                  {detail?.event.title ?? 'Loading alert…'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEventId(null)}
                className="p-1 text-stone-500 hover:text-stone-900 shrink-0 cursor-pointer"
                aria-label="Close notification details"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {detailLoading && !detail ? (
              <div className="space-y-3 py-4">
                <div className="h-3.5 w-3/4 bg-stone-200/70 rounded animate-pulse" />
                <div className="h-3.5 w-full bg-stone-200/70 rounded animate-pulse" />
                <div className="h-3.5 w-1/2 bg-stone-200/70 rounded animate-pulse" />
              </div>
            ) : detail ? (
              <>
                <div className="space-y-2 text-[13px] text-stone-700">
                  <p>{detail.event.description}</p>
                  <p className="text-[12px] text-stone-500 tabular-nums">
                    <span className={`capitalize ${severityTextClass(detail.event.severity)}`}>
                      {detail.event.severity}
                    </span>
                    {' · '}
                    <span className={`capitalize ${statusTextClass(detail.event.status)}`}>
                      {detail.event.status}
                    </span>
                    {' · '}
                    Workflow:{' '}
                    <span className={`capitalize ${statusTextClass(detail.workflowStatus)}`}>
                      {detail.workflowStatus}
                    </span>
                  </p>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2 pt-3 border-t border-[#e5e2da] text-[12px]">
                    <div>
                      <dt className="text-stone-500">Incident ID</dt>
                      <dd className="font-mono text-stone-800 break-all">{detail.event.incidentId}</dd>
                    </div>
                    <div>
                      <dt className="text-stone-500">Service / Env</dt>
                      <dd className="text-stone-800">
                        {detail.event.serviceName || '—'} · {detail.event.environment || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-stone-500">Acknowledged</dt>
                      <dd className="text-stone-800 tabular-nums">{formatAlertTime(detail.acknowledgedAt)}</dd>
                    </div>
                    <div>
                      <dt className="text-stone-500">Resolved</dt>
                      <dd className="text-stone-800 tabular-nums">{formatAlertTime(detail.resolvedAt)}</dd>
                    </div>
                    {detail.event.suppressedReason && (
                      <div className="col-span-2">
                        <dt className="text-stone-500">Suppression / grouping reason</dt>
                        <dd className="text-stone-800">{detail.event.suppressedReason}</dd>
                      </div>
                    )}
                    {detail.event.rootCauseSummary && (
                      <div className="col-span-2">
                        <dt className="text-stone-500">Root cause summary</dt>
                        <dd className="text-stone-800">{detail.event.rootCauseSummary}</dd>
                      </div>
                    )}
                    {detail.event.recommendedAction && (
                      <div className="col-span-2">
                        <dt className="text-stone-500">Recommended action</dt>
                        <dd className="text-stone-800">{detail.event.recommendedAction}</dd>
                      </div>
                    )}
                  </dl>
                  {detailHref && (
                    <a
                      href={detailHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[12.5px] text-[#2557a7] hover:underline pt-1"
                    >
                      Open incident investigation
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>

                {/* Delivery Attempts */}
                <div className="pt-4 border-t border-[#e5e2da] space-y-2">
                  <h4 className="text-[12.5px] font-semibold text-stone-900">
                    Delivery attempts ({detail.deliveries.length})
                  </h4>
                  {detail.deliveries.length === 0 ? (
                    <p className="text-[12.5px] text-stone-500">
                      No delivery attempts were sent for this event.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#ece9e1] text-[12px]">
                      {detail.deliveries.map((d) => (
                        <div key={d.deliveryId} className="py-2 space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-stone-800 capitalize">
                              {d.channelType}{' '}
                              <span className={`font-normal ${statusTextClass(d.status)}`}>· {d.status}</span>
                            </span>
                            <span className="text-stone-500 tabular-nums">
                              {d.attemptCount}/{d.maxAttempts} tries
                              {d.latencyMs !== null ? ` · ${d.latencyMs}ms` : ''}
                              {d.httpStatus !== null ? ` · HTTP ${d.httpStatus}` : ''}
                            </span>
                          </div>
                          {d.renderedSubject && (
                            <p className="text-stone-600 truncate">{d.renderedSubject}</p>
                          )}
                          {d.errorMessage && (
                            <p className="text-red-700 break-words">{d.errorMessage}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Workflow Actions */}
                <div className="pt-4 border-t border-[#e5e2da] space-y-3">
                  <h4 className="text-[12.5px] font-semibold text-stone-900">Acknowledge & respond</h4>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-[11.5px] text-stone-500 space-y-1">
                      <span>Actor</span>
                      <input
                        value={actor}
                        onChange={(e) => setActor(e.target.value)}
                        className="w-full px-2 py-1 text-[12.5px] text-stone-900 bg-[#faf9f6] border border-[#d4cfc4] rounded-md"
                      />
                    </label>
                    <label className="text-[11.5px] text-stone-500 space-y-1">
                      <span>Assignee</span>
                      <input
                        value={assignee}
                        onChange={(e) => setAssignee(e.target.value)}
                        placeholder="team-member@org.com"
                        className="w-full px-2 py-1 text-[12.5px] text-stone-900 bg-[#faf9f6] border border-[#d4cfc4] rounded-md"
                      />
                    </label>
                  </div>
                  <textarea
                    rows={2}
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder="Add investigation note or handoff comment…"
                    className="w-full px-2.5 py-1.5 text-[12.5px] bg-[#faf9f6] border border-[#d4cfc4] rounded-md"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void submitAction('acknowledged')}
                      className="px-2.5 py-1.5 text-[12px] font-medium text-[#2557a7] bg-white hover:bg-stone-50 border border-[#d4cfc4] rounded-md disabled:opacity-60 cursor-pointer whitespace-nowrap"
                    >
                      Acknowledge
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void submitAction('investigating')}
                      className="px-2.5 py-1.5 text-[12px] font-medium text-amber-800 bg-white hover:bg-stone-50 border border-[#d4cfc4] rounded-md disabled:opacity-60 cursor-pointer whitespace-nowrap"
                    >
                      Investigating
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void submitAction('resolved')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[12px] font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-md disabled:opacity-60 cursor-pointer whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Resolve
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void submitAction(undefined)}
                      className="px-2.5 py-1.5 text-[12px] text-stone-700 hover:text-stone-900 underline-offset-2 hover:underline disabled:opacity-60 cursor-pointer whitespace-nowrap"
                    >
                      Save note
                    </button>
                  </div>
                </div>

                {/* Action Audit Log */}
                {detail.actions.length > 0 && (
                  <div className="pt-4 border-t border-[#e5e2da] space-y-2">
                    <h4 className="text-[12.5px] font-semibold text-stone-900">Action history</h4>
                    <div className="divide-y divide-[#ece9e1] text-[12px]">
                      {detail.actions.map((a) => (
                        <div key={a.ackId} className="py-1.5 space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-stone-800">
                              <strong>{a.actor}</strong> ·{' '}
                              <span className={`capitalize ${statusTextClass(a.status)}`}>{a.status}</span>
                              {a.assignedTo ? ` → ${a.assignedTo}` : ''}
                            </span>
                            <span className="text-stone-500 tabular-nums">{formatAlertTime(a.createdAt)}</span>
                          </div>
                          {a.comment && <p className="text-stone-600">{a.comment}</p>}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Escalation History for Event */}
                {detail.escalations.length > 0 && (
                  <div className="pt-4 border-t border-[#e5e2da] space-y-2">
                    <h4 className="text-[12.5px] font-semibold text-stone-900">Escalations triggered</h4>
                    <div className="divide-y divide-[#ece9e1] text-[12px]">
                      {detail.escalations.map((esc) => (
                        <div key={esc.escalationId} className="py-1.5 flex items-center justify-between gap-2">
                          <span className="text-stone-800">
                            Level {esc.stepOrder} → {esc.recipientRole}
                          </span>
                          <span className="text-stone-500 tabular-nums">{formatAlertTime(esc.triggeredAt)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Anomaly Details JSON */}
                {Object.keys(detail.event.anomalyDetails ?? {}).length > 0 && (
                  <div className="pt-4 border-t border-[#e5e2da] space-y-1.5">
                    <h4 className="text-[12.5px] font-semibold text-stone-900">Anomaly details</h4>
                    <pre className="p-2.5 text-[11.5px] font-mono text-stone-700 bg-[#faf9f6] border border-[#e5e2da] rounded-md overflow-x-auto">
                      {JSON.stringify(detail.event.anomalyDetails, null, 2)}
                    </pre>
                  </div>
                )}
              </>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
