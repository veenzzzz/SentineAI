import React, { useState } from 'react';
import { Play, Plus, Trash2, X } from 'lucide-react';
import type {
  AlertApplicationOption,
  AlertChannel,
  AlertEscalationHistoryItem,
  AlertEscalationPolicy,
  AlertEscalationStep,
  AlertSeverity,
} from '../../types';
import {
  SEVERITY_OPTIONS,
  alertApi,
  formatAlertTime,
  severityTextClass,
} from './api';

interface EscalationsTabProps {
  orgId: string;
  apps: AlertApplicationOption[];
  channels: AlertChannel[];
  policies: AlertEscalationPolicy[];
  history: AlertEscalationHistoryItem[];
  onRefresh: () => Promise<void>;
  onStatusMessage: (msg: string) => void;
  onError: (msg: string) => void;
}

const DEFAULT_STEPS: AlertEscalationStep[] = [
  { stepOrder: 1, waitMinutes: 0, recipientRole: 'application owner', channelIds: [] },
  { stepOrder: 2, waitMinutes: 15, recipientRole: 'technical team', channelIds: [] },
  { stepOrder: 3, waitMinutes: 30, recipientRole: 'administrator', channelIds: [] },
];

export function EscalationsTab({
  orgId,
  apps,
  channels,
  policies,
  history,
  onRefresh,
  onStatusMessage,
  onError,
}: EscalationsTabProps) {
  const [showForm, setShowForm] = useState(false);
  const [editingPolicy, setEditingPolicy] = useState<AlertEscalationPolicy | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [appId, setAppId] = useState('');
  const [minSeverity, setMinSeverity] = useState<AlertSeverity>('high');
  const [steps, setSteps] = useState<AlertEscalationStep[]>(DEFAULT_STEPS);

  const resetForm = () => {
    setEditingPolicy(null);
    setName('');
    setDescription('');
    setAppId('');
    setMinSeverity('high');
    setSteps(DEFAULT_STEPS.map((s) => ({ ...s, channelIds: [] })));
  };

  const openEdit = (policy: AlertEscalationPolicy) => {
    setEditingPolicy(policy);
    setName(policy.name);
    setDescription(policy.description);
    setAppId(policy.appId ?? '');
    setMinSeverity(policy.minSeverity);
    setSteps(policy.steps.map((s) => ({ ...s, channelIds: [...s.channelIds] })));
    setShowForm(true);
  };

  const addStep = () => {
    const maxOrder = steps.reduce((m, s) => Math.max(m, s.stepOrder), 0);
    setSteps((prev) => [
      ...prev,
      { stepOrder: maxOrder + 1, waitMinutes: 30, recipientRole: '', channelIds: [] },
    ]);
  };

  const removeStep = (index: number) => {
    if (steps.length <= 1) return;
    setSteps((prev) => prev.filter((_, i) => i !== index));
  };

  const updateStep = (index: number, patch: Partial<AlertEscalationStep>) => {
    setSteps((prev) => prev.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  };

  const toggleStepChannel = (index: number, channelId: string) => {
    setSteps((prev) =>
      prev.map((s, i) => {
        if (i !== index) return s;
        return {
          ...s,
          channelIds: s.channelIds.includes(channelId)
            ? s.channelIds.filter((c) => c !== channelId)
            : [...s.channelIds, channelId],
        };
      }),
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      onError('Policy name must be at least 2 characters.');
      return;
    }
    if (steps.some((s) => s.recipientRole.trim().length < 2)) {
      onError('Every escalation step requires a recipient role.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        description: description.trim(),
        appId: appId || null,
        minSeverity,
        steps: steps.map((s) => ({
          stepOrder: Number(s.stepOrder),
          waitMinutes: Number(s.waitMinutes),
          recipientRole: s.recipientRole.trim(),
          channelIds: s.channelIds,
        })),
      };
      if (editingPolicy) {
        await alertApi(`/api/v1/alerts/escalations/policies/${encodeURIComponent(editingPolicy.policyId)}`, orgId, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        onStatusMessage(`Updated escalation policy "${payload.name}".`);
      } else {
        await alertApi('/api/v1/alerts/escalations/policies', orgId, {
          method: 'POST',
          body: JSON.stringify({ ...payload, enabled: true }),
        });
        onStatusMessage(`Created escalation policy "${payload.name}".`);
      }
      resetForm();
      setShowForm(false);
      await onRefresh();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (policy: AlertEscalationPolicy) => {
    try {
      await alertApi(`/api/v1/alerts/escalations/policies/${encodeURIComponent(policy.policyId)}`, orgId, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !policy.enabled }),
      });
      onStatusMessage(`Policy "${policy.name}" ${policy.enabled ? 'disabled' : 'enabled'}.`);
      await onRefresh();
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const handleDelete = async (policyId: string) => {
    try {
      await alertApi(`/api/v1/alerts/escalations/policies/${encodeURIComponent(policyId)}`, orgId, {
        method: 'DELETE',
      });
      setConfirmDeleteId(null);
      onStatusMessage('Escalation policy deleted.');
      await onRefresh();
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const handleRunTick = async () => {
    setRunning(true);
    try {
      const res = await alertApi<{ triggeredCount: number }>(
        '/api/v1/alerts/escalations/run',
        orgId,
        { method: 'POST', body: JSON.stringify({}) },
      );
      onStatusMessage(
        res.triggeredCount === 0
          ? 'Escalation check complete — no unacknowledged alerts were due for escalation.'
          : `Escalation check triggered ${res.triggeredCount} escalation notification(s).`,
      );
      await onRefresh();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Policies Table & Form */}
      <section className="card-paper rounded-lg overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-[#e5e2da] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-stone-900">Escalation policies</h2>
            <p className="text-[12.5px] text-stone-500">
              Automatically escalate unacknowledged alerts through ordered recipient levels; stops on acknowledge or resolve.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={running}
              onClick={() => void handleRunTick()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12.5px] text-stone-700 bg-white hover:bg-stone-50 border border-[#d4cfc4] rounded-md disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              {running ? 'Checking…' : 'Run escalation check'}
            </button>
            <button
              type="button"
              onClick={() => {
                resetForm();
                setShowForm(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12.5px] font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              New policy
            </button>
          </div>
        </div>

        {showForm && (
          <form onSubmit={(e) => void handleSave(e)} className="p-5 bg-[#faf9f6] border-b border-[#e5e2da] space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-[13.5px] font-semibold text-stone-900">
                {editingPolicy ? `Edit ${editingPolicy.name}` : 'Create escalation policy'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowForm(false);
                  resetForm();
                }}
                className="p-1 text-stone-500 hover:text-stone-900 cursor-pointer"
                aria-label="Close policy form"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="text-[12px] text-stone-600 space-y-1">
                <span>Policy name</span>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Production critical ladder"
                  className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md"
                />
              </label>
              <label className="text-[12px] text-stone-600 space-y-1">
                <span>Minimum severity</span>
                <select
                  value={minSeverity}
                  onChange={(e) => setMinSeverity(e.target.value as AlertSeverity)}
                  className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md"
                >
                  {SEVERITY_OPTIONS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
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
            </div>

            <label className="block text-[12px] text-stone-600 space-y-1">
              <span>Description (optional)</span>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Escalates unacknowledged high/critical alerts from owner to leadership."
                className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md"
              />
            </label>

            <div className="space-y-3 pt-2 border-t border-[#e5e2da]">
              <div className="flex items-center justify-between">
                <p className="text-[12.5px] font-medium text-stone-800">Escalation levels</p>
                <button
                  type="button"
                  onClick={addStep}
                  className="text-[12px] text-[#2557a7] hover:underline cursor-pointer"
                >
                  + Add level
                </button>
              </div>
              <div className="divide-y divide-[#e5e2da]">
                {steps.map((step, idx) => (
                  <div key={idx} className="py-3 space-y-2">
                    <div className="grid grid-cols-12 gap-2 items-end">
                      <label className="col-span-2 text-[11.5px] text-stone-500 space-y-1">
                        <span>Level</span>
                        <input
                          type="number"
                          min={1}
                          max={20}
                          required
                          value={step.stepOrder}
                          onChange={(e) => updateStep(idx, { stepOrder: Number(e.target.value) })}
                          className="w-full px-2 py-1.5 text-[13px] tabular-nums bg-white border border-[#d4cfc4] rounded-md"
                        />
                      </label>
                      <label className="col-span-3 text-[11.5px] text-stone-500 space-y-1">
                        <span>Wait (min)</span>
                        <input
                          type="number"
                          min={0}
                          max={10080}
                          required
                          value={step.waitMinutes}
                          onChange={(e) => updateStep(idx, { waitMinutes: Number(e.target.value) })}
                          className="w-full px-2 py-1.5 text-[13px] tabular-nums bg-white border border-[#d4cfc4] rounded-md"
                        />
                      </label>
                      <label className="col-span-6 text-[11.5px] text-stone-500 space-y-1">
                        <span>Recipient role / team</span>
                        <input
                          required
                          value={step.recipientRole}
                          onChange={(e) => updateStep(idx, { recipientRole: e.target.value })}
                          placeholder="e.g. technical team"
                          className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md"
                        />
                      </label>
                      <div className="col-span-1 flex justify-end pb-1.5">
                        <button
                          type="button"
                          disabled={steps.length <= 1}
                          onClick={() => removeStep(idx)}
                          className="text-stone-400 hover:text-red-700 disabled:opacity-30 cursor-pointer"
                          aria-label="Remove level"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    {channels.length > 0 && (
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-stone-600 pl-1">
                        {channels.map((ch) => (
                          <label key={ch.channelId} className="inline-flex items-center gap-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={step.channelIds.includes(ch.channelId)}
                              onChange={() => toggleStepChannel(idx, ch.channelId)}
                            />
                            <span>{ch.name}</span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowForm(false);
                  resetForm();
                }}
                className="px-3 py-1.5 text-[12.5px] text-stone-700 hover:text-stone-900 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-3.5 py-1.5 text-[12.5px] font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-md disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'Saving…' : editingPolicy ? 'Save changes' : 'Create policy'}
              </button>
            </div>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#e5e2da] bg-[#faf9f6] text-[11.5px] font-medium text-stone-500">
                <th className="py-2.5 px-4">Policy</th>
                <th className="py-2.5 px-3">Min severity</th>
                <th className="py-2.5 px-3">Steps</th>
                <th className="py-2.5 px-3">State</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ece9e1] text-[13px]">
              {policies.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 px-6 text-center text-stone-500">
                    No escalation policies created yet.
                  </td>
                </tr>
              ) : (
                policies.map((p) => (
                  <tr key={p.policyId} className="hover:bg-[#faf9f6]">
                    <td className="py-2.5 px-4">
                      <p className="font-medium text-stone-900">{p.name}</p>
                      {p.description && <p className="text-[11.5px] text-stone-500">{p.description}</p>}
                    </td>
                    <td className={`py-2.5 px-3 capitalize whitespace-nowrap ${severityTextClass(p.minSeverity)}`}>
                      {p.minSeverity}+
                    </td>
                    <td className="py-2.5 px-3 text-[12px] text-stone-600 tabular-nums">
                      {p.steps.map((s) => `L${s.stepOrder} (${s.waitMinutes}m → ${s.recipientRole})`).join(' · ')}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => void handleToggle(p)}
                        className={`text-[12.5px] hover:underline cursor-pointer ${
                          p.enabled ? 'text-emerald-700 font-medium' : 'text-stone-500'
                        }`}
                      >
                        {p.enabled ? 'Enabled' : 'Disabled'}
                      </button>
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2.5 text-[12.5px]">
                        <button
                          type="button"
                          onClick={() => openEdit(p)}
                          className="text-stone-700 hover:text-stone-900 hover:underline cursor-pointer"
                        >
                          Edit
                        </button>
                        {confirmDeleteId === p.policyId ? (
                          <span className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleDelete(p.policyId)}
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
                            onClick={() => setConfirmDeleteId(p.policyId)}
                            className="text-stone-400 hover:text-red-700 cursor-pointer"
                            aria-label={`Delete ${p.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Escalation History */}
      <section className="card-paper rounded-lg overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-[#e5e2da]">
          <h3 className="text-[14px] font-semibold text-stone-900">Escalation history</h3>
          <p className="text-[12.5px] text-stone-500">
            Audit trail of every triggered escalation notification (deduplicated per policy, alert, and level).
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#e5e2da] bg-[#faf9f6] text-[11.5px] font-medium text-stone-500">
                <th className="py-2.5 px-4">Level</th>
                <th className="py-2.5 px-3">Recipient</th>
                <th className="py-2.5 px-3">Alert / Incident</th>
                <th className="py-2.5 px-4 text-right">Triggered</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ece9e1] text-[12.5px]">
              {history.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 px-6 text-center text-stone-500">
                    No escalations have triggered for this organization yet.
                  </td>
                </tr>
              ) : (
                history.map((h) => (
                  <tr key={h.escalationId} className="hover:bg-[#faf9f6]">
                    <td className="py-2.5 px-4 font-medium text-stone-900 tabular-nums">Level {h.stepOrder}</td>
                    <td className="py-2.5 px-3 text-stone-800">{h.recipientRole}</td>
                    <td className="py-2.5 px-3 font-mono text-[12px] text-stone-600">
                      {h.eventId} · {h.incidentId}
                    </td>
                    <td className="py-2.5 px-4 text-right text-stone-500 tabular-nums whitespace-nowrap">
                      {formatAlertTime(h.triggeredAt)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
