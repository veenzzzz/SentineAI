import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Plus,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AlertApplicationOption,
  AlertChannel,
  AlertChannelType,
  AlertPreferences,
  AlertWebhookSpec,
} from '../../types';
import {
  ALERT_EVENT_TYPES,
  SEVERITY_OPTIONS,
  alertApi,
  formatAlertTime,
} from './api';

interface NotificationSettingsTabProps {
  orgId: string;
  apps: AlertApplicationOption[];
  channels: AlertChannel[];
  preferences: AlertPreferences | null;
  webhookSpec: AlertWebhookSpec | null;
  onRefresh: () => Promise<void>;
  onStatusMessage: (msg: string) => void;
  onError: (msg: string) => void;
}

export function NotificationSettingsTab({
  orgId,
  apps,
  channels,
  preferences,
  webhookSpec,
  onRefresh,
  onStatusMessage,
  onError,
}: NotificationSettingsTabProps) {
  const [showForm, setShowForm] = useState(false);
  const [editingChannel, setEditingChannel] = useState<AlertChannel | null>(null);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showSpec, setShowSpec] = useState(false);

  // Channel form (write-only secret/webhook inputs are cleared on save/cancel)
  const [name, setName] = useState('');
  const [channelType, setChannelType] = useState<AlertChannelType>('email');
  const [appId, setAppId] = useState('');
  const [recipients, setRecipients] = useState('');
  const [endpointUrl, setEndpointUrl] = useState('');
  const [secretInput, setSecretInput] = useState('');
  const [timeoutSeconds, setTimeoutSeconds] = useState('5');
  const [selectedEvents, setSelectedEvents] = useState<string[]>([]);

  // Preferences form
  const [prefEmails, setPrefEmails] = useState('');
  const [digestEnabled, setDigestEnabled] = useState(false);
  const [severityRouting, setSeverityRouting] = useState<Record<string, string[]>>({});
  const [prefSaving, setPrefSaving] = useState(false);

  useEffect(() => {
    if (!preferences) return;
    setPrefEmails((preferences.defaultEmailRecipients ?? []).join(', '));
    setDigestEnabled(Boolean(preferences.digestEnabled));
    setSeverityRouting(preferences.severityRouting ?? {});
  }, [preferences]);

  const resetForm = () => {
    setEditingChannel(null);
    setName('');
    setChannelType('email');
    setAppId('');
    setRecipients('');
    setEndpointUrl('');
    setSecretInput('');
    setTimeoutSeconds('5');
    setSelectedEvents([]);
  };

  const openCreate = () => {
    resetForm();
    setShowForm(true);
  };

  const openEdit = (ch: AlertChannel) => {
    setEditingChannel(ch);
    setName(ch.name);
    setChannelType(ch.channelType);
    setAppId(ch.appId ?? '');
    const recs = Array.isArray(ch.config.recipients) ? (ch.config.recipients as string[]).join(', ') : '';
    setRecipients(recs);
    setEndpointUrl('');
    setSecretInput('');
    setTimeoutSeconds(String(ch.config.timeoutSeconds ?? 5));
    setSelectedEvents(Array.isArray(ch.config.eventTypes) ? (ch.config.eventTypes as string[]) : []);
    setShowForm(true);
  };

  const handleSaveChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      onError('Channel name must be at least 2 characters.');
      return;
    }
    setSaving(true);
    try {
      const config: Record<string, unknown> = {};
      let secret: string | undefined;

      if (channelType === 'email') {
        const list = recipients
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        if (list.length > 0 || !editingChannel) {
          config.recipients = list;
        }
        if (secretInput.trim()) secret = secretInput.trim();
      } else if (channelType === 'slack' || channelType === 'teams') {
        if (endpointUrl.trim()) secret = endpointUrl.trim();
      } else {
        if (endpointUrl.trim()) config.endpointUrl = endpointUrl.trim();
        if (secretInput.trim()) secret = secretInput.trim();
        config.timeoutSeconds = Math.max(1, Math.min(30, Number(timeoutSeconds) || 5));
        config.eventTypes = selectedEvents;
      }

      if (editingChannel) {
        await alertApi(`/api/v1/alerts/channels/${encodeURIComponent(editingChannel.channelId)}`, orgId, {
          method: 'PATCH',
          body: JSON.stringify({
            name: name.trim(),
            config: Object.keys(config).length > 0 ? config : undefined,
            secret,
          }),
        });
        onStatusMessage(`Updated channel "${name.trim()}".`);
      } else {
        await alertApi('/api/v1/alerts/channels', orgId, {
          method: 'POST',
          body: JSON.stringify({
            name: name.trim(),
            channelType,
            appId: appId || null,
            enabled: true,
            config,
            secret,
          }),
        });
        onStatusMessage(`Created ${channelType} channel "${name.trim()}".`);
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

  const handleToggleEnabled = async (ch: AlertChannel) => {
    try {
      await alertApi(`/api/v1/alerts/channels/${encodeURIComponent(ch.channelId)}`, orgId, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !ch.enabled }),
      });
      onStatusMessage(`${ch.name} ${ch.enabled ? 'disabled' : 'enabled'}.`);
      await onRefresh();
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const handleTest = async (ch: AlertChannel) => {
    setTestingId(ch.channelId);
    try {
      const res = await alertApi<{ event: { status: string }; deliveries: Array<{ status: string; errorMessage: string | null }> }>(
        `/api/v1/alerts/channels/${encodeURIComponent(ch.channelId)}/test`,
        orgId,
        { method: 'POST' },
      );
      const first = res.deliveries[0];
      if (first?.errorMessage) {
        onError(`Test failed for ${ch.name}: ${first.errorMessage}`);
      } else {
        onStatusMessage(`Test notification for "${ch.name}" completed (${res.event.status}).`);
      }
      await onRefresh();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setTestingId(null);
    }
  };

  const handleDelete = async (channelId: string) => {
    try {
      await alertApi(`/api/v1/alerts/channels/${encodeURIComponent(channelId)}`, orgId, {
        method: 'DELETE',
      });
      setConfirmDeleteId(null);
      onStatusMessage('Channel deleted.');
      await onRefresh();
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const toggleEventType = (eventType: string) => {
    setSelectedEvents((prev) =>
      prev.includes(eventType) ? prev.filter((e) => e !== eventType) : [...prev, eventType],
    );
  };

  const toggleSeverityChannel = (sev: string, chId: string) => {
    setSeverityRouting((prev) => {
      const current = prev[sev] ?? [];
      return {
        ...prev,
        [sev]: current.includes(chId) ? current.filter((id) => id !== chId) : [...current, chId],
      };
    });
  };

  const handleSavePreferences = async (e: React.FormEvent) => {
    e.preventDefault();
    setPrefSaving(true);
    try {
      const defaultEmailRecipients = prefEmails
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await alertApi('/api/v1/alerts/preferences', orgId, {
        method: 'PUT',
        body: JSON.stringify({
          digestEnabled,
          defaultEmailRecipients,
          severityRouting,
        }),
      });
      onStatusMessage('Notification preferences saved.');
      await onRefresh();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setPrefSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Channels Section */}
      <section className="card-paper rounded-lg overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-[#e5e2da] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-stone-900">Notification channels</h2>
            <p className="text-[12.5px] text-stone-500">
              Secrets and webhook URLs are write-only and never returned after saving.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12.5px] font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add channel
          </button>
        </div>

        {showForm && (
          <form onSubmit={(e) => void handleSaveChannel(e)} className="p-5 bg-[#faf9f6] border-b border-[#e5e2da] space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-[13.5px] font-semibold text-stone-900">
                {editingChannel ? `Edit ${editingChannel.name}` : 'Connect notification channel'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowForm(false);
                  resetForm();
                }}
                className="p-1 text-stone-500 hover:text-stone-900 cursor-pointer"
                aria-label="Close channel form"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="text-[12px] text-stone-600 space-y-1">
                <span>Channel name</span>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Primary on-call email"
                  className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md"
                />
              </label>
              <label className="text-[12px] text-stone-600 space-y-1">
                <span>Provider</span>
                <select
                  value={channelType}
                  disabled={Boolean(editingChannel)}
                  onChange={(e) => setChannelType(e.target.value as AlertChannelType)}
                  className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md disabled:bg-stone-100"
                >
                  <option value="email">Email (SMTP)</option>
                  <option value="slack">Slack webhook</option>
                  <option value="teams">Microsoft Teams webhook</option>
                  <option value="webhook">Generic HTTPS webhook</option>
                </select>
              </label>
              <label className="text-[12px] text-stone-600 space-y-1">
                <span>Scope</span>
                <select
                  value={appId}
                  disabled={Boolean(editingChannel)}
                  onChange={(e) => setAppId(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md disabled:bg-stone-100"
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

            {channelType === 'email' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-[12px] text-stone-600 space-y-1">
                  <span>Recipients (comma-separated)</span>
                  <input
                    required={!editingChannel}
                    value={recipients}
                    onChange={(e) => setRecipients(e.target.value)}
                    placeholder="oncall@example.com, sre@example.com"
                    className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md"
                  />
                </label>
                <label className="text-[12px] text-stone-600 space-y-1">
                  <span>SMTP secret / password (optional, write-only)</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={secretInput}
                    onChange={(e) => setSecretInput(e.target.value)}
                    placeholder={editingChannel?.hasSecret ? 'Leave blank to keep existing' : 'Optional'}
                    className="w-full px-2.5 py-1.5 text-[13px] bg-white border border-[#d4cfc4] rounded-md"
                  />
                </label>
              </div>
            )}

            {(channelType === 'slack' || channelType === 'teams') && (
              <label className="block text-[12px] text-stone-600 space-y-1">
                <span>
                  {channelType === 'slack' ? 'Slack incoming webhook URL (hooks.slack.com)' : 'Teams workflow webhook URL (*.office.com / *.logic.azure.com)'}
                </span>
                <input
                  type="password"
                  autoComplete="new-password"
                  required={!editingChannel}
                  value={endpointUrl}
                  onChange={(e) => setEndpointUrl(e.target.value)}
                  placeholder={editingChannel?.hasSecret ? 'Leave blank to keep saved webhook URL' : 'https://…'}
                  className="w-full px-2.5 py-1.5 text-[13px] font-mono bg-white border border-[#d4cfc4] rounded-md"
                />
              </label>
            )}

            {channelType === 'webhook' && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="text-[12px] text-stone-600 space-y-1 sm:col-span-2">
                    <span>Endpoint URL (HTTPS required, SSRF-checked)</span>
                    <input
                      type="url"
                      required={!editingChannel}
                      value={endpointUrl}
                      onChange={(e) => setEndpointUrl(e.target.value)}
                      placeholder={editingChannel?.hasSecret ? 'Leave blank to keep saved endpoint' : 'https://hooks.example.com/sentinel'}
                      className="w-full px-2.5 py-1.5 text-[13px] font-mono bg-white border border-[#d4cfc4] rounded-md"
                    />
                  </label>
                  <label className="text-[12px] text-stone-600 space-y-1">
                    <span>Timeout (1–30s)</span>
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={timeoutSeconds}
                      onChange={(e) => setTimeoutSeconds(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-[13px] tabular-nums bg-white border border-[#d4cfc4] rounded-md"
                    />
                  </label>
                </div>
                <label className="block text-[12px] text-stone-600 space-y-1">
                  <span>HMAC signing secret (optional, write-only)</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={secretInput}
                    onChange={(e) => setSecretInput(e.target.value)}
                    placeholder={editingChannel?.config.signingEnabled ? 'Leave blank to keep existing secret' : 'Used to compute X-Sentinel-Signature'}
                    className="w-full px-2.5 py-1.5 text-[13px] font-mono bg-white border border-[#d4cfc4] rounded-md"
                  />
                </label>
                <div className="space-y-1.5">
                  <p className="text-[12px] text-stone-600">Subscribed event types (leave empty for all):</p>
                  <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[12px] text-stone-700">
                    {ALERT_EVENT_TYPES.map((evt) => (
                      <label key={evt} className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedEvents.includes(evt)}
                          onChange={() => toggleEventType(evt)}
                        />
                        <span>{evt.replace(/_/g, ' ')}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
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
                {saving ? 'Saving…' : editingChannel ? 'Save changes' : 'Create channel'}
              </button>
            </div>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#e5e2da] bg-[#faf9f6] text-[11.5px] font-medium text-stone-500">
                <th className="py-2.5 px-4">Channel</th>
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3">Destination</th>
                <th className="py-2.5 px-3">State</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ece9e1] text-[13px]">
              {channels.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 px-6 text-center text-stone-500">
                    No notification channels configured for this organization yet.
                  </td>
                </tr>
              ) : (
                channels.map((ch) => {
                  const host = typeof ch.config.endpointHost === 'string' ? ch.config.endpointHost : null;
                  const recs = Array.isArray(ch.config.recipients) ? (ch.config.recipients as string[]).join(', ') : null;
                  const dest =
                    ch.channelType === 'email'
                      ? recs || '—'
                      : host
                        ? `${host} · URL masked`
                        : ch.hasSecret
                          ? 'Configured (masked)'
                          : '—';
                  return (
                    <tr key={ch.channelId} className="hover:bg-[#faf9f6]">
                      <td className="py-2.5 px-4">
                        <p className="font-medium text-stone-900">{ch.name}</p>
                        <p className="text-[11.5px] text-stone-500 font-mono">{ch.channelId}</p>
                      </td>
                      <td className="py-2.5 px-3 capitalize text-stone-700 whitespace-nowrap">{ch.channelType}</td>
                      <td className="py-2.5 px-3 text-[12.5px] text-stone-600 max-w-[260px] truncate">{dest}</td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void handleToggleEnabled(ch)}
                          className={`text-[12.5px] underline-offset-2 hover:underline cursor-pointer ${
                            ch.enabled ? 'text-emerald-700 font-medium' : 'text-stone-500'
                          }`}
                        >
                          {ch.enabled ? 'Enabled' : 'Disabled'}
                        </button>
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2.5 text-[12.5px]">
                          <button
                            type="button"
                            disabled={testingId === ch.channelId}
                            onClick={() => void handleTest(ch)}
                            className="inline-flex items-center gap-1 text-[#2557a7] hover:underline disabled:opacity-50 cursor-pointer"
                          >
                            <Send className="w-3 h-3" />
                            {testingId === ch.channelId ? 'Sending…' : 'Test'}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(ch)}
                            className="text-stone-700 hover:text-stone-900 hover:underline cursor-pointer"
                          >
                            Edit
                          </button>
                          {confirmDeleteId === ch.channelId ? (
                            <span className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleDelete(ch.channelId)}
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
                              onClick={() => setConfirmDeleteId(ch.channelId)}
                              className="text-stone-400 hover:text-red-700 cursor-pointer"
                              aria-label={`Delete ${ch.name}`}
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

      {/* Organization Preferences & Severity Routing */}
      <form onSubmit={(e) => void handleSavePreferences(e)} className="card-paper rounded-lg p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-stone-900">Preferences & severity routing</h2>
            <p className="text-[12.5px] text-stone-500">
              Set default email recipients, digest delivery, and which channels receive each severity level.
            </p>
          </div>
          {preferences && (
            <p className="text-[12px] text-stone-500 tabular-nums">
              Updated {formatAlertTime(preferences.updatedAt)}
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="text-[12px] text-stone-600 space-y-1">
            <span>Default email recipients (comma-separated)</span>
            <input
              value={prefEmails}
              onChange={(e) => setPrefEmails(e.target.value)}
              placeholder="alerts@example.com, lead@example.com"
              className="w-full px-2.5 py-1.5 text-[13px] bg-[#faf9f6] border border-[#d4cfc4] rounded-md"
            />
          </label>
          <div className="flex items-end pb-1.5">
            <label className="inline-flex items-center gap-2 text-[13px] text-stone-800 cursor-pointer">
              <input
                type="checkbox"
                checked={digestEnabled}
                onChange={(e) => setDigestEnabled(e.target.checked)}
              />
              <span>Enable periodic digest summaries for non-critical alerts</span>
            </label>
          </div>
        </div>

        <div className="border-t border-[#e5e2da] pt-4 space-y-2.5">
          <p className="text-[12.5px] font-medium text-stone-800">Severity-based channel routing</p>
          {channels.length === 0 ? (
            <p className="text-[12.5px] text-stone-500">Add a channel above to configure severity routing.</p>
          ) : (
            <div className="divide-y divide-[#ece9e1]">
              {SEVERITY_OPTIONS.map((sev) => (
                <div key={sev} className="py-2.5 flex flex-wrap items-center gap-4">
                  <span className="w-20 text-[12.5px] font-medium text-stone-800 capitalize">{sev}</span>
                  <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[12.5px] text-stone-700">
                    {channels.map((ch) => (
                      <label key={ch.channelId} className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={(severityRouting[sev] ?? []).includes(ch.channelId)}
                          onChange={() => toggleSeverityChannel(sev, ch.channelId)}
                        />
                        <span>
                          {ch.name} ({ch.channelType})
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={prefSaving}
            className="px-3.5 py-1.5 text-[12.5px] font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-md disabled:opacity-60 cursor-pointer"
          >
            {prefSaving ? 'Saving…' : 'Save preferences'}
          </button>
        </div>
      </form>

      {/* Collapsible Webhook Verification Spec */}
      {webhookSpec && (
        <section className="card-paper rounded-lg">
          <button
            type="button"
            onClick={() => setShowSpec((v) => !v)}
            className="w-full px-5 py-3.5 flex items-center justify-between text-left cursor-pointer"
          >
            <div>
              <h3 className="text-[13.5px] font-semibold text-stone-900">Webhook signature verification spec</h3>
              <p className="text-[12px] text-stone-500">
                HMAC-SHA256 header format and replay protection guidance for receiver endpoints.
              </p>
            </div>
            {showSpec ? <ChevronUp className="w-4 h-4 text-stone-500" /> : <ChevronDown className="w-4 h-4 text-stone-500" />}
          </button>
          {showSpec && (
            <div className="px-5 pb-5 pt-2 border-t border-[#e5e2da] text-[12.5px] grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <p className="text-stone-500">Signature header</p>
                <p className="font-mono text-stone-900">{webhookSpec.signatureHeader}</p>
              </div>
              <div>
                <p className="text-stone-500">Format</p>
                <p className="font-mono text-stone-900">{webhookSpec.signatureFormat}</p>
              </div>
              <div>
                <p className="text-stone-500">Signed payload</p>
                <p className="font-mono text-stone-900">{webhookSpec.signedPayload}</p>
              </div>
              <div>
                <p className="text-stone-500">Recommended replay window</p>
                <p className="text-stone-900 tabular-nums">{webhookSpec.recommendedReplayWindowSeconds}s</p>
              </div>
              <div>
                <p className="text-stone-500">Slack payload format</p>
                <p className="text-stone-900">{webhookSpec.slackFormat}</p>
              </div>
              <div>
                <p className="text-stone-500">Teams payload format</p>
                <p className="text-stone-900">{webhookSpec.teamsFormat}</p>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
