import React, { useMemo, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type {
  AlertApplicationOption,
  AlertMaintenanceWindow,
} from '../../types';
import {
  alertApi,
  formatAlertTime,
  formatRelativeDuration,
  toLocalDateTimeInput,
} from './api';

interface MaintenanceTabProps {
  orgId: string;
  apps: AlertApplicationOption[];
  windows: AlertMaintenanceWindow[];
  onRefresh: () => Promise<void>;
  onStatusMessage: (msg: string) => void;
  onError: (msg: string) => void;
}

export function MaintenanceTab({
  orgId,
  apps,
  windows,
  onRefresh,
  onStatusMessage,
  onError,
}: MaintenanceTabProps) {
  const [showForm, setShowForm] = useState(false);
  const [activeOnly, setActiveOnly] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const now = new Date();
  const oneHourLater = new Date(now.getTime() + 60 * 60 * 1000);

  const [reason, setReason] = useState('');
  const [appId, setAppId] = useState('');
  const [environment, setEnvironment] = useState('');
  const [serviceName, setServiceName] = useState('');
  const [startsAt, setStartsAt] = useState(toLocalDateTimeInput(now));
  const [endsAt, setEndsAt] = useState(toLocalDateTimeInput(oneHourLater));

  const appNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of apps) map.set(a.appId, a.name);
    return map;
  }, [apps]);

  const nowMs = Date.now();
  const getStateLabel = (w: AlertMaintenanceWindow): { label: string; cls: string } => {
    const startMs = Date.parse(w.startsAt);
    const endMs = Date.parse(w.endsAt);
    if (startMs <= nowMs && nowMs < endMs) return { label: 'Active', cls: 'text-amber-800 font-medium' };
    if (nowMs < startMs) return { label: 'Scheduled', cls: 'text-[#2557a7]' };
    return { label: 'Ended', cls: 'text-stone-500' };
  };

  const visibleWindows = useMemo(() => {
    if (!activeOnly) return windows;
    return windows.filter((w) => {
      const s = Date.parse(w.startsAt);
      const e = Date.parse(w.endsAt);
      return s <= nowMs && nowMs < e;
    });
  }, [windows, activeOnly, nowMs]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 2) {
      onError('Provide a reason for the maintenance window.');
      return;
    }
    const startIso = new Date(startsAt).toISOString();
    const endIso = new Date(endsAt).toISOString();
    if (Date.parse(endIso) <= Date.parse(startIso)) {
      onError('End time must be after start time.');
      return;
    }
    setSaving(true);
    try {
      await alertApi('/api/v1/alerts/maintenance', orgId, {
        method: 'POST',
        body: JSON.stringify({
          reason: reason.trim(),
          appId: appId || null,
          environment: environment.trim() || null,
          serviceName: serviceName.trim() || null,
          startsAt: startIso,
          endsAt: endIso,
        }),
      });
      setReason('');
      setAppId('');
      setEnvironment('');
      setServiceName('');
      setShowForm(false);
      onStatusMessage('Maintenance window scheduled. Suppressed alerts remain recorded for auditing.');
      await onRefresh();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (windowId: string) => {
    try {
      await alertApi(`/api/v1/alerts/maintenance/${encodeURIComponent(windowId)}`, orgId, {
        method: 'DELETE',
      });
      setConfirmDeleteId(null);
      onStatusMessage('Maintenance window removed.');
      await onRefresh();
    } catch (err) {
      onError((err as Error).message);
    }
  };

  return (
    <section className="card-paper rounded-lg overflow-hidden">
      <div className="p-4 sm:p-5 border-b border-[#e5e2da] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold text-stone-900">Maintenance windows</h2>
          <p className="text-[12.5px] text-stone-500">
            Temporarily silence matching notifications while keeping every suppressed alert logged in Alert history.
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <label className="inline-flex items-center gap-1.5 text-[12.5px] text-stone-700 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={activeOnly}
              onChange={(e) => setActiveOnly(e.target.checked)}
            />
            <span>Active only</span>
          </label>
          <button
            type="button"
            onClick={() => setShowForm(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12.5px] font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Schedule window
          </button>
        </div>
      </div>

      {showForm && (
        <form onSubmit={(e) => void handleCreate(e)} className="p-5 bg-[#faf9f6] border-b border-[#e5e2da] space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-[13.5px] font-semibold text-stone-900">Schedule maintenance suppression</h3>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="p-1 text-stone-500 hover:text-stone-900 cursor-pointer"
              aria-label="Close maintenance form"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <label className="block text-[12px] text-stone-600 space-y-1">
            <span>Reason / change ticket</span>
            <input
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Database minor version upgrade (CHG-402)"
              className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md"
            />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="text-[12px] text-stone-600 space-y-1">
              <span>Application (optional)</span>
              <select
                value={appId}
                onChange={(e) => setAppId(e.target.value)}
                className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md"
              >
                <option value="">All applications</option>
                {apps.map((a) => (
                  <option key={a.appId} value={a.appId}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-[12px] text-stone-600 space-y-1">
              <span>Service (optional)</span>
              <input
                value={serviceName}
                onChange={(e) => setServiceName(e.target.value)}
                placeholder="Any service"
                className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md"
              />
            </label>
            <label className="text-[12px] text-stone-600 space-y-1">
              <span>Environment (optional)</span>
              <input
                value={environment}
                onChange={(e) => setEnvironment(e.target.value)}
                placeholder="Any environment"
                className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md"
              />
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-[12px] text-stone-600 space-y-1">
              <span>Starts at</span>
              <input
                type="datetime-local"
                required
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
                className="w-full px-2.5 py-1.5 text-[13px] tabular-nums bg-white border border-[#d4cfc4] rounded-md"
              />
            </label>
            <label className="text-[12px] text-stone-600 space-y-1">
              <span>Ends at (auto-restores after)</span>
              <input
                type="datetime-local"
                required
                value={endsAt}
                onChange={(e) => setEndsAt(e.target.value)}
                className="w-full px-2.5 py-1.5 text-[13px] tabular-nums bg-white border border-[#d4cfc4] rounded-md"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-3 py-1.5 text-[12.5px] text-stone-700 hover:text-stone-900 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-3.5 py-1.5 text-[12.5px] font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-md disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Scheduling…' : 'Schedule window'}
            </button>
          </div>
        </form>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-[#e5e2da] bg-[#faf9f6] text-[11.5px] font-medium text-stone-500">
              <th className="py-2.5 px-4">Reason</th>
              <th className="py-2.5 px-3">Scope</th>
              <th className="py-2.5 px-3">Window</th>
              <th className="py-2.5 px-3">State</th>
              <th className="py-2.5 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#ece9e1] text-[13px]">
            {visibleWindows.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-10 px-6 text-center text-stone-500">
                  {activeOnly ? 'No active maintenance windows right now.' : 'No maintenance windows scheduled.'}
                </td>
              </tr>
            ) : (
              visibleWindows.map((w) => {
                const st = getStateLabel(w);
                const scope = [
                  w.appId ? appNameMap.get(w.appId) || w.appId : null,
                  w.serviceName,
                  w.environment,
                ]
                  .filter(Boolean)
                  .join(' · ') || 'all applications';
                return (
                  <tr key={w.windowId} className="hover:bg-[#faf9f6]">
                    <td className="py-2.5 px-4">
                      <p className="font-medium text-stone-900">{w.reason}</p>
                      <p className="text-[11.5px] text-stone-500">Created by {w.createdBy}</p>
                    </td>
                    <td className="py-2.5 px-3 text-[12.5px] text-stone-600">{scope}</td>
                    <td className="py-2.5 px-3 text-[12px] text-stone-600 tabular-nums whitespace-nowrap">
                      {formatAlertTime(w.startsAt)} – {formatAlertTime(w.endsAt)} ({formatRelativeDuration(w.startsAt, w.endsAt)})
                    </td>
                    <td className={`py-2.5 px-3 whitespace-nowrap ${st.cls}`}>{st.label}</td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      {confirmDeleteId === w.windowId ? (
                        <span className="inline-flex items-center gap-1.5 text-[12.5px]">
                          <button
                            type="button"
                            onClick={() => void handleDelete(w.windowId)}
                            className="text-red-700 font-medium hover:underline cursor-pointer"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="text-stone-500 hover:text-stone-800 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(w.windowId)}
                          className="text-stone-400 hover:text-red-700 cursor-pointer"
                          aria-label={`Delete maintenance window ${w.reason}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
