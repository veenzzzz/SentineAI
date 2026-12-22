import React, { useMemo, useState } from 'react';
import { Play, Plus, Trash2, X } from 'lucide-react';
import type {
  AlertApplicationOption,
  AlertChannel,
  AlertRule,
  AlertSeverity,
  AlertThresholdOperator,
} from '../../types';
import {
  OPERATOR_LABELS,
  SEVERITY_OPTIONS,
  alertApi,
  severityTextClass,
} from './api';

interface AlertRulesTabProps {
  orgId: string;
  apps: AlertApplicationOption[];
  channels: AlertChannel[];
  rules: AlertRule[];
  onRefresh: () => Promise<void>;
  onStatusMessage: (msg: string) => void;
  onError: (msg: string) => void;
}

const OPERATORS: AlertThresholdOperator[] = ['gt', 'gte', 'lt', 'lte', 'eq'];

export function AlertRulesTab({
  orgId,
  apps,
  channels,
  rules,
  onRefresh,
  onStatusMessage,
  onError,
}: AlertRulesTabProps) {
  const [showForm, setShowForm] = useState(false);
  const [editingRule, setEditingRule] = useState<AlertRule | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [appId, setAppId] = useState('');
  const [environment, setEnvironment] = useState('');
  const [serviceName, setServiceName] = useState('');
  const [severity, setSeverity] = useState<AlertSeverity>('high');
  const [metricType, setMetricType] = useState('error_rate');
  const [thresholdOperator, setThresholdOperator] = useState<AlertThresholdOperator>('gt');
  const [thresholdValue, setThresholdValue] = useState('');
  const [evaluationWindowSeconds, setEvaluationWindowSeconds] = useState('60');
  const [notificationFrequencySeconds, setNotificationFrequencySeconds] = useState('300');
  const [cooldownSeconds, setCooldownSeconds] = useState('300');
  const [channelIds, setChannelIds] = useState<string[]>([]);

  // Rule evaluation tester
  const [evalMetric, setEvalMetric] = useState('error_rate');
  const [evalValue, setEvalValue] = useState('');
  const [evalEnv, setEvalEnv] = useState('');
  const [evalService, setEvalService] = useState('');
  const [evalAppId, setEvalAppId] = useState('');
  const [evalBusy, setEvalBusy] = useState(false);
  const [evalSummary, setEvalSummary] = useState<string | null>(null);

  const appNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of apps) map.set(a.appId, a.name);
    return map;
  }, [apps]);

  const resetForm = () => {
    setEditingRule(null);
    setName('');
    setDescription('');
    setAppId('');
    setEnvironment('');
    setServiceName('');
    setSeverity('high');
    setMetricType('error_rate');
    setThresholdOperator('gt');
    setThresholdValue('');
    setEvaluationWindowSeconds('60');
    setNotificationFrequencySeconds('300');
    setCooldownSeconds('300');
    setChannelIds([]);
  };

  const openEdit = (rule: AlertRule) => {
    setEditingRule(rule);
    setName(rule.name);
    setDescription(rule.description);
    setAppId(rule.appId ?? '');
    setEnvironment(rule.environment ?? '');
    setServiceName(rule.serviceName ?? '');
    setSeverity(rule.severity);
    setMetricType(rule.metricType);
    setThresholdOperator(rule.thresholdOperator);
    setThresholdValue(String(rule.thresholdValue));
    setEvaluationWindowSeconds(String(rule.evaluationWindowSeconds));
    setNotificationFrequencySeconds(String(rule.notificationFrequencySeconds));
    setCooldownSeconds(String(rule.cooldownSeconds));
    setChannelIds(rule.channelIds ?? []);
    setShowForm(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericThreshold = Number(thresholdValue);
    if (name.trim().length < 2 || !metricType.trim() || !Number.isFinite(numericThreshold)) {
      onError('Provide a rule name, metric name, and numeric threshold.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        description: description.trim(),
        appId: appId || null,
        environment: environment.trim() || null,
        serviceName: serviceName.trim() || null,
        severity,
        metricType: metricType.trim(),
        thresholdOperator,
        thresholdValue: numericThreshold,
        evaluationWindowSeconds: Math.max(0, Number(evaluationWindowSeconds) || 0),
        notificationFrequencySeconds: Math.max(0, Number(notificationFrequencySeconds) || 0),
        cooldownSeconds: Math.max(0, Number(cooldownSeconds) || 0),
        channelIds,
      };
      if (editingRule) {
        await alertApi(`/api/v1/alerts/rules/${encodeURIComponent(editingRule.ruleId)}`, orgId, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        onStatusMessage(`Updated rule "${payload.name}".`);
      } else {
        await alertApi('/api/v1/alerts/rules', orgId, {
          method: 'POST',
          body: JSON.stringify({ ...payload, enabled: true }),
        });
        onStatusMessage(`Created rule "${payload.name}".`);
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

  const handleToggle = async (rule: AlertRule) => {
    try {
      await alertApi(`/api/v1/alerts/rules/${encodeURIComponent(rule.ruleId)}`, orgId, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !rule.enabled }),
      });
      onStatusMessage(`Rule "${rule.name}" ${rule.enabled ? 'disabled' : 'enabled'}.`);
      await onRefresh();
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const handleDelete = async (ruleId: string) => {
    try {
      await alertApi(`/api/v1/alerts/rules/${encodeURIComponent(ruleId)}`, orgId, {
        method: 'DELETE',
      });
      setConfirmDeleteId(null);
      onStatusMessage('Alert rule deleted.');
      await onRefresh();
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const handleEvaluate = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericVal = Number(evalValue);
    if (!evalMetric.trim() || !Number.isFinite(numericVal)) {
      onError('Provide a metric name and numeric observation to evaluate.');
      return;
    }
    setEvalBusy(true);
    setEvalSummary(null);
    try {
      const res = await alertApi<{ matchedCount: number; results: Array<{ ruleName: string; event: { status: string } }> }>(
        '/api/v1/alerts/rules/evaluate',
        orgId,
        {
          method: 'POST',
          body: JSON.stringify({
            appId: evalAppId || null,
            environment: evalEnv.trim() || null,
            serviceName: evalService.trim() || null,
            metrics: { [evalMetric.trim()]: numericVal },
          }),
        },
      );
      if (res.matchedCount === 0) {
        setEvalSummary(`No enabled rules breached for ${evalMetric.trim()} = ${numericVal}.`);
      } else {
        const names = res.results.map((r) => `${r.ruleName} (${r.event.status})`).join(', ');
        setEvalSummary(`Triggered ${res.matchedCount} rule(s): ${names}.`);
      }
      await onRefresh();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setEvalBusy(false);
    }
  };

  const toggleChannel = (id: string) => {
    setChannelIds((prev) => (prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id]));
  };

  return (
    <div className="space-y-6">
      <section className="card-paper rounded-lg overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-[#e5e2da] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-stone-900">Configurable alert rules</h2>
            <p className="text-[12.5px] text-stone-500">
              Define your own thresholds, evaluation windows, cooldown grouping, and target channels.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              resetForm();
              setShowForm(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12.5px] font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            New rule
          </button>
        </div>

        {showForm && (
          <form onSubmit={(e) => void handleSave(e)} className="p-5 bg-[#faf9f6] border-b border-[#e5e2da] space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-[13.5px] font-semibold text-stone-900">
                {editingRule ? `Edit ${editingRule.name}` : 'Create alert rule'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowForm(false);
                  resetForm();
                }}
                className="p-1 text-stone-500 hover:text-stone-900 cursor-pointer"
                aria-label="Close rule form"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <label className="text-[12px] text-stone-600 space-y-1">
                <span>Rule name</span>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Checkout high error rate"
                  className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md"
                />
              </label>
              <label className="text-[12px] text-stone-600 space-y-1">
                <span>Severity</span>
                <select
                  value={severity}
                  onChange={(e) => setSeverity(e.target.value as AlertSeverity)}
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

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="text-[12px] text-stone-600 space-y-1">
                <span>Metric name</span>
                <input
                  required
                  value={metricType}
                  onChange={(e) => setMetricType(e.target.value)}
                  placeholder="error_rate, latency_ms, cpu_percent"
                  className="w-full px-2.5 py-1.5 text-[13px] font-mono bg-white border border-[#d4cfc4] rounded-md"
                />
              </label>
              <label className="text-[12px] text-stone-600 space-y-1">
                <span>Condition</span>
                <select
                  value={thresholdOperator}
                  onChange={(e) => setThresholdOperator(e.target.value as AlertThresholdOperator)}
                  className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md"
                >
                  {OPERATORS.map((op) => (
                    <option key={op} value={op}>
                      {op} ({OPERATOR_LABELS[op]})
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-[12px] text-stone-600 space-y-1">
                <span>Threshold value</span>
                <input
                  type="number"
                  step="any"
                  required
                  value={thresholdValue}
                  onChange={(e) => setThresholdValue(e.target.value)}
                  placeholder="Enter threshold"
                  className="w-full px-2.5 py-1.5 text-[13px] tabular-nums bg-white border border-[#d4cfc4] rounded-md"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <label className="text-[12px] text-stone-600 space-y-1">
                <span>Environment</span>
                <input
                  value={environment}
                  onChange={(e) => setEnvironment(e.target.value)}
                  placeholder="Any"
                  className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md"
                />
              </label>
              <label className="text-[12px] text-stone-600 space-y-1">
                <span>Service</span>
                <input
                  value={serviceName}
                  onChange={(e) => setServiceName(e.target.value)}
                  placeholder="Any"
                  className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md"
                />
              </label>
              <label className="text-[12px] text-stone-600 space-y-1">
                <span>Eval window (s)</span>
                <input
                  type="number"
                  min={0}
                  max={86400}
                  value={evaluationWindowSeconds}
                  onChange={(e) => setEvaluationWindowSeconds(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-[13px] tabular-nums bg-white border border-[#d4cfc4] rounded-md"
                />
              </label>
              <label className="text-[12px] text-stone-600 space-y-1">
                <span>Frequency (s)</span>
                <input
                  type="number"
                  min={0}
                  max={86400}
                  value={notificationFrequencySeconds}
                  onChange={(e) => setNotificationFrequencySeconds(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-[13px] tabular-nums bg-white border border-[#d4cfc4] rounded-md"
                />
              </label>
              <label className="text-[12px] text-stone-600 space-y-1">
                <span>Cooldown (s)</span>
                <input
                  type="number"
                  min={0}
                  max={86400}
                  value={cooldownSeconds}
                  onChange={(e) => setCooldownSeconds(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-[13px] tabular-nums bg-white border border-[#d4cfc4] rounded-md"
                />
              </label>
            </div>

            <label className="block text-[12px] text-stone-600 space-y-1">
              <span>Description (optional)</span>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Explain when responders should care about this rule."
                className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md"
              />
            </label>

            {channels.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[12px] text-stone-600">Notify channels (leave empty for all enabled):</p>
                <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[12.5px] text-stone-700">
                  {channels.map((ch) => (
                    <label key={ch.channelId} className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={channelIds.includes(ch.channelId)}
                        onChange={() => toggleChannel(ch.channelId)}
                      />
                      <span>
                        {ch.name} ({ch.channelType})
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}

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
                {saving ? 'Saving…' : editingRule ? 'Save changes' : 'Create rule'}
              </button>
            </div>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#e5e2da] bg-[#faf9f6] text-[11.5px] font-medium text-stone-500">
                <th className="py-2.5 px-4">Rule</th>
                <th className="py-2.5 px-3">Condition</th>
                <th className="py-2.5 px-3 hidden sm:table-cell">Scope</th>
                <th className="py-2.5 px-3">Severity</th>
                <th className="py-2.5 px-3">Cooldown</th>
                <th className="py-2.5 px-3">State</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ece9e1] text-[13px]">
              {rules.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 px-6 text-center text-stone-500">
                    No alert rules configured yet. Create one to evaluate incoming telemetry thresholds.
                  </td>
                </tr>
              ) : (
                rules.map((r) => {
                  const scope = [
                    r.appId ? appNameMap.get(r.appId) || r.appId : null,
                    r.serviceName,
                    r.environment,
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'all';
                  return (
                    <tr key={r.ruleId} className="hover:bg-[#faf9f6]">
                      <td className="py-2.5 px-4">
                        <p className="font-medium text-stone-900">{r.name}</p>
                        {r.description && <p className="text-[11.5px] text-stone-500 truncate max-w-[220px]">{r.description}</p>}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[12px] text-stone-800 whitespace-nowrap tabular-nums">
                        {r.metricType} {OPERATOR_LABELS[r.thresholdOperator] ?? r.thresholdOperator} {r.thresholdValue}
                      </td>
                      <td className="py-2.5 px-3 hidden sm:table-cell text-[12.5px] text-stone-600">{scope}</td>
                      <td className={`py-2.5 px-3 capitalize whitespace-nowrap ${severityTextClass(r.severity)}`}>
                        {r.severity}
                      </td>
                      <td className="py-2.5 px-3 text-[12.5px] text-stone-600 tabular-nums whitespace-nowrap">
                        {r.cooldownSeconds}s
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void handleToggle(r)}
                          className={`text-[12.5px] hover:underline cursor-pointer ${
                            r.enabled ? 'text-emerald-700 font-medium' : 'text-stone-500'
                          }`}
                        >
                          {r.enabled ? 'Enabled' : 'Disabled'}
                        </button>
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2.5 text-[12.5px]">
                          <button
                            type="button"
                            onClick={() => openEdit(r)}
                            className="text-stone-700 hover:text-stone-900 hover:underline cursor-pointer"
                          >
                            Edit
                          </button>
                          {confirmDeleteId === r.ruleId ? (
                            <span className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleDelete(r.ruleId)}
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
                              onClick={() => setConfirmDeleteId(r.ruleId)}
                              className="text-stone-400 hover:text-red-700 cursor-pointer"
                              aria-label={`Delete ${r.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Rule Evaluation Check */}
      <form onSubmit={(e) => void handleEvaluate(e)} className="card-paper rounded-lg p-5 space-y-4">
        <div>
          <h3 className="text-[14px] font-semibold text-stone-900">Evaluate metric against rules</h3>
          <p className="text-[12.5px] text-stone-500">
            Test how active rules respond to a live metric reading (respects cooldown windows and maintenance).
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
          <label className="text-[12px] text-stone-600 space-y-1">
            <span>Metric</span>
            <input
              required
              value={evalMetric}
              onChange={(e) => setEvalMetric(e.target.value)}
              className="w-full px-2.5 py-1.5 text-[13px] font-mono bg-[#faf9f6] border border-[#d4cfc4] rounded-md"
            />
          </label>
          <label className="text-[12px] text-stone-600 space-y-1">
            <span>Observed value</span>
            <input
              type="number"
              step="any"
              required
              value={evalValue}
              onChange={(e) => setEvalValue(e.target.value)}
              placeholder="e.g. 12.5"
              className="w-full px-2.5 py-1.5 text-[13px] tabular-nums bg-[#faf9f6] border border-[#d4cfc4] rounded-md"
            />
          </label>
          <label className="text-[12px] text-stone-600 space-y-1">
            <span>Application</span>
            <select
              value={evalAppId}
              onChange={(e) => setEvalAppId(e.target.value)}
              className="w-full px-2.5 py-1.5 text-[13px] bg-[#faf9f6] border border-[#d4cfc4] rounded-md"
            >
              <option value="">Any</option>
              {apps.map((a) => (
                <option key={a.appId} value={a.appId}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-[12px] text-stone-600 space-y-1">
            <span>Service / env</span>
            <div className="flex gap-1.5">
              <input
                value={evalService}
                onChange={(e) => setEvalService(e.target.value)}
                placeholder="service"
                className="w-1/2 px-2 py-1.5 text-[12.5px] bg-[#faf9f6] border border-[#d4cfc4] rounded-md"
              />
              <input
                value={evalEnv}
                onChange={(e) => setEvalEnv(e.target.value)}
                placeholder="env"
                className="w-1/2 px-2 py-1.5 text-[12.5px] bg-[#faf9f6] border border-[#d4cfc4] rounded-md"
              />
            </div>
          </label>
          <button
            type="submit"
            disabled={evalBusy}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-[12.5px] font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-md disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            {evalBusy ? 'Evaluating…' : 'Evaluate'}
          </button>
        </div>
        {evalSummary && (
          <p className="text-[12.5px] text-stone-800 pt-2 border-t border-[#e5e2da]">{evalSummary}</p>
        )}
      </form>
    </div>
  );
}
