import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCw,
  Trash2,
  Upload,
} from 'lucide-react';

interface AlertThresholds {
  latencyMs: number;
  errorRatePercent: number;
  cpuPercent: number;
  memoryPercent: number;
}

interface ApplicationRecord {
  appId: string;
  organizationId: string;
  organizationName: string;
  name: string;
  description: string;
  applicationType: string;
  language: string;
  framework: string;
  environment: 'development' | 'staging' | 'production';
  architecture: 'monolithic' | 'microservices';
  connectionStatus: string;
  lastTelemetryAt: string | null;
  receivedRecordsCount: number;
  discoveredServicesCount: number;
  alertThresholds: AlertThresholds;
  createdAt: string;
}

interface HealthSummary {
  overallHealth: 'unknown' | 'healthy' | 'degraded' | 'critical';
  connectionStatus: string;
  discoveredServicesCount: number;
  requestVolume: number | null;
  errorRatePercent: number | null;
  avgLatencyMs: number | null;
  cpuPercent: number | null;
  memoryPercent: number | null;
  activeIncidents: Array<{ incidentId: string; severity: string; title: string; reason: string; detectedAt: string }>;
  lastTelemetryAt: string | null;
  receivedRecordsCount: number;
  unavailableMetrics: string[];
}

interface CredentialMeta {
  credentialId: string;
  label: string;
  keyPrefix: string;
  status: 'active' | 'revoked';
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

interface DiscoveredService {
  serviceId: string;
  serviceName: string;
  version: string | null;
  environment: string | null;
  dependencies: string[];
  manuallyCorrected: boolean;
  lastSeenAt: string;
}

interface UploadRecord {
  uploadId: string;
  filename: string;
  fileFormat: string;
  sizeBytes: number;
  recordsParsed: number;
  parseErrors: number;
  uploadedAt: string;
}

interface LogPreview {
  filename: string;
  fileFormat: string;
  sizeBytes: number;
  totalLines: number;
  recordsParsed: number;
  parseErrorsCount: number;
  redactedSecretsCount: number;
  errorRecordsCount: number;
  detectedServices: string[];
  parseErrors: string[];
  entries: Array<{
    lineNumber: number;
    timestamp: string | null;
    level: string;
    serviceName: string | null;
    message: string;
    isError: boolean;
  }>;
  truncated: boolean;
}

interface AuditEntry {
  auditId: string;
  actor: string;
  action: string;
  detail: string;
  createdAt: string;
}

interface OtelGuide {
  language: string;
  endpoint: string;
  packages: string[];
  installCommand: string;
  environmentVariables: Record<string, string>;
  collectorConfigYaml: string;
  instrumentationSnippet: string;
  verifyCommand: string;
}

interface DockerGuide {
  overlayFilename: string;
  dockerComposeYaml: string;
  collectorConfigYaml: string;
  containerLabels: Record<string, string>;
  verifyCommand: string;
}

interface RestGuide {
  authHeaders: Record<string, string>;
  endpoints: Array<{ method: string; path: string; description: string; sampleCurl: string }>;
}

interface TelemetrySnapshot {
  logs: Array<{ timestamp: string; level: string; service: string | null; message: string; isError: boolean; source: string }>;
  metrics: Array<{ timestamp: string; service: string | null; name: string; value: number; unit: string }>;
  traces: Array<{ timestamp: string; traceId: string; service: string; downstreamService: string | null; durationMs: number; status: string }>;
  events: Array<{ timestamp: string; service: string | null; type: string; message: string; version: string | null }>;
}

type DetailTab = 'overview' | 'integrations' | 'credentials' | 'services' | 'settings';
type IntegrationMethod = 'otel' | 'docker' | 'upload' | 'rest';

function formatDate(iso: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function statusTone(status: string): string {
  if (status === 'healthy' || status === 'receiving_telemetry' || status === 'connected') {
    return 'text-emerald-800 bg-emerald-50 border-emerald-200';
  }
  if (status === 'degraded' || status === 'awaiting_telemetry') {
    return 'text-amber-800 bg-amber-50 border-amber-200';
  }
  if (status === 'critical' || status === 'connection_error') {
    return 'text-rose-800 bg-rose-50 border-rose-200';
  }
  return 'text-stone-600 bg-stone-100 border-[#e5e2da]';
}

function statusLabel(status: string): string {
  return status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function CodeBlock({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };
  return (
    <div className="rounded-lg border border-[#e5e2da] overflow-hidden bg-[#faf9f6]">
      <div className="px-3.5 py-2 border-b border-[#e5e2da] flex items-center justify-between gap-2">
        <span className="text-[12px] font-medium text-stone-700">{label}</span>
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1 text-[11.5px] text-stone-600 hover:text-stone-900 cursor-pointer"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="p-3.5 text-[12px] font-mono text-stone-800 overflow-x-auto whitespace-pre-wrap break-all leading-relaxed">
        {text}
      </pre>
    </div>
  );
}

export function ApplicationsView() {
  const [apps, setApps] = useState<ApplicationRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DetailTab>('overview');
  const [integrationMethod, setIntegrationMethod] = useState<IntegrationMethod>('otel');
  const [otelLang, setOtelLang] = useState<string>('python');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [loading, setLoading] = useState(false);

  // Create form state
  const [formName, setFormName] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formOrg, setFormOrg] = useState('');
  const [formType, setFormType] = useState('web_api');
  const [formLang, setFormLang] = useState('python');
  const [formFramework, setFormFramework] = useState('fastapi');
  const [formEnv, setFormEnv] = useState<'development' | 'staging' | 'production'>('development');
  const [formArch, setFormArch] = useState<'monolithic' | 'microservices'>('microservices');

  // Selected app detail states
  const [health, setHealth] = useState<HealthSummary | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [credentials, setCredentials] = useState<CredentialMeta[]>([]);
  const [newKeyReveal, setNewKeyReveal] = useState<string | null>(null);
  const [credLabel, setCredLabel] = useState('default');
  const [services, setServices] = useState<DiscoveredService[]>([]);
  const [edges, setEdges] = useState<Array<{ source: string; target: string }>>([]);
  const [editingSvcId, setEditingSvcId] = useState<string | null>(null);
  const [svcEditName, setSvcEditName] = useState('');
  const [svcEditVersion, setSvcEditVersion] = useState('');
  const [svcEditDeps, setSvcEditDeps] = useState('');
  const [uploads, setUploads] = useState<UploadRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditEntry[]>([]);

  // Guides
  const [otelGuide, setOtelGuide] = useState<OtelGuide | null>(null);
  const [dockerGuide, setDockerGuide] = useState<DockerGuide | null>(null);
  const [restGuide, setRestGuide] = useState<RestGuide | null>(null);

  // Log upload state
  const [uploadFilename, setUploadFilename] = useState('');
  const [uploadContent, setUploadContent] = useState('');
  const [uploadDefaultSvc, setUploadDefaultSvc] = useState('');
  const [logPreview, setLogPreview] = useState<LogPreview | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  // Settings form state
  const [settingsDesc, setSettingsDesc] = useState('');
  const [settingsEnv, setSettingsEnv] = useState<'development' | 'staging' | 'production'>('development');
  const [settingsArch, setSettingsArch] = useState<'monolithic' | 'microservices'>('microservices');
  const [settingsLatency, setSettingsLatency] = useState('500');
  const [settingsErrRate, setSettingsErrRate] = useState('5');
  const [settingsCpu, setSettingsCpu] = useState('85');
  const [settingsMem, setSettingsMem] = useState('85');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const selectedApp = apps.find((a) => a.appId === selectedId) ?? null;

  const flash = (kind: 'ok' | 'err', text: string) => {
    setNotice({ kind, text });
    window.setTimeout(() => setNotice(null), 5000);
  };

  const fetchApps = useCallback(async () => {
    const res = await fetch('/api/v1/applications');
    if (!res.ok) return;
    const data = (await res.json()) as { applications: ApplicationRecord[] };
    setApps(data.applications);
    setSelectedId((prev) => {
      if (prev && data.applications.some((a) => a.appId === prev)) return prev;
      return data.applications[0]?.appId ?? null;
    });
  }, []);

  const fetchAppDetails = useCallback(async (app: ApplicationRecord) => {
    const headers = { 'X-Organization-ID': app.organizationId };
    const [hRes, tRes, cRes, sRes, uRes, aRes] = await Promise.all([
      fetch(`/api/v1/applications/${app.appId}/health`, { headers }),
      fetch(`/api/v1/applications/${app.appId}/telemetry?limit=30`, { headers }),
      fetch(`/api/v1/applications/${app.appId}/credentials`, { headers }),
      fetch(`/api/v1/applications/${app.appId}/services`, { headers }),
      fetch(`/api/v1/applications/${app.appId}/logs/uploads`, { headers }),
      fetch(`/api/v1/organizations/${app.organizationId}/audit-logs?limit=50`, { headers }),
    ]);
    if (hRes.ok) setHealth((await hRes.json()) as HealthSummary);
    if (tRes.ok) setTelemetry((await tRes.json()) as TelemetrySnapshot);
    if (cRes.ok) setCredentials(((await cRes.json()) as { credentials: CredentialMeta[] }).credentials);
    if (sRes.ok) {
      const sd = (await sRes.json()) as { services: DiscoveredService[]; edges: Array<{ source: string; target: string }> };
      setServices(sd.services);
      setEdges(sd.edges);
    }
    if (uRes.ok) setUploads(((await uRes.json()) as { uploads: UploadRecord[] }).uploads);
    if (aRes.ok) setAuditLogs(((await aRes.json()) as { auditLogs: AuditEntry[] }).auditLogs);
  }, []);

  const fetchGuides = useCallback(async (app: ApplicationRecord, lang: string) => {
    const headers = { 'X-Organization-ID': app.organizationId };
    const [oRes, dRes, rRes] = await Promise.all([
      fetch(`/api/v1/applications/${app.appId}/integrations/otel?language=${encodeURIComponent(lang)}`, { headers }),
      fetch(`/api/v1/applications/${app.appId}/integrations/docker`, { headers }),
      fetch(`/api/v1/applications/${app.appId}/integrations/rest`, { headers }),
    ]);
    if (oRes.ok) setOtelGuide((await oRes.json()) as OtelGuide);
    if (dRes.ok) setDockerGuide((await dRes.json()) as DockerGuide);
    if (rRes.ok) setRestGuide((await rRes.json()) as RestGuide);
  }, []);

  useEffect(() => {
    void fetchApps();
  }, [fetchApps]);

  useEffect(() => {
    if (!selectedApp) return;
    setSettingsDesc(selectedApp.description);
    setSettingsEnv(selectedApp.environment);
    setSettingsArch(selectedApp.architecture);
    setSettingsLatency(String(selectedApp.alertThresholds.latencyMs));
    setSettingsErrRate(String(selectedApp.alertThresholds.errorRatePercent));
    setSettingsCpu(String(selectedApp.alertThresholds.cpuPercent));
    setSettingsMem(String(selectedApp.alertThresholds.memoryPercent));
    setConfirmDelete(false);
    setNewKeyReveal(null);
    setLogPreview(null);
    setOtelLang(selectedApp.language || 'python');
    void fetchAppDetails(selectedApp);
  }, [selectedApp?.appId, fetchAppDetails]);

  useEffect(() => {
    if (!selectedApp || activeTab !== 'integrations') return;
    void fetchGuides(selectedApp, otelLang);
  }, [selectedApp, activeTab, otelLang, fetchGuides]);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await fetch('/api/v1/applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formName,
          description: formDesc,
          organizationName: formOrg,
          applicationType: formType,
          language: formLang,
          framework: formFramework,
          environment: formEnv,
          architecture: formArch,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        flash('err', data.message || 'Could not register application.');
        return;
      }
      setShowCreateForm(false);
      setFormName('');
      setFormDesc('');
      setSelectedId(data.appId);
      setActiveTab('integrations');
      await fetchApps();
      flash('ok', `Registered ${data.name}. Connect telemetry to begin monitoring.`);
    } finally {
      setLoading(false);
    }
  };

  const handleIssueKey = async (rotate = false) => {
    if (!selectedApp) return;
    setLoading(true);
    try {
      const url = rotate
        ? `/api/v1/applications/${selectedApp.appId}/credentials/rotate`
        : `/api/v1/applications/${selectedApp.appId}/credentials`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Organization-ID': selectedApp.organizationId },
        body: JSON.stringify({ label: credLabel || (rotate ? 'rotated' : 'default') }),
      });
      const data = await res.json();
      if (!res.ok) {
        flash('err', data.message || 'Failed to update credentials.');
        return;
      }
      setNewKeyReveal(data.apiKey);
      await fetchAppDetails(selectedApp);
      flash('ok', rotate ? 'Credentials rotated. Copy the new key now.' : 'New key issued. Copy it now—it will not be shown again.');
    } finally {
      setLoading(false);
    }
  };

  const handleRevokeKey = async (credentialId: string) => {
    if (!selectedApp) return;
    const res = await fetch(`/api/v1/applications/${selectedApp.appId}/credentials/${credentialId}`, {
      method: 'DELETE',
      headers: { 'X-Organization-ID': selectedApp.organizationId },
    });
    if (res.ok) {
      await fetchAppDetails(selectedApp);
      flash('ok', 'Credential revoked immediately.');
    }
  };

  const readDroppedFile = (file: File) => {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (!['log', 'txt', 'json', 'jsonl'].includes(ext)) {
      flash('err', `Unsupported file '.${ext}'. Upload .log, .txt, .json, or .jsonl.`);
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      flash('err', 'File exceeds the 5 MB upload limit.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setUploadFilename(file.name);
      setUploadContent(String(reader.result ?? ''));
      setLogPreview(null);
    };
    reader.readAsText(file);
  };

  const handlePreviewLogs = async () => {
    if (!selectedApp || !uploadFilename || !uploadContent) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/v1/applications/${selectedApp.appId}/logs/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Organization-ID': selectedApp.organizationId },
        body: JSON.stringify({
          filename: uploadFilename,
          content: uploadContent,
          defaultService: uploadDefaultSvc || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        flash('err', data.message || 'Could not parse log file.');
        return;
      }
      setLogPreview(data as LogPreview);
    } finally {
      setLoading(false);
    }
  };

  const handleCommitLogs = async () => {
    if (!selectedApp || !uploadFilename || !uploadContent) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/v1/applications/${selectedApp.appId}/logs/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Organization-ID': selectedApp.organizationId },
        body: JSON.stringify({
          filename: uploadFilename,
          content: uploadContent,
          defaultService: uploadDefaultSvc || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        flash('err', data.message || 'Log upload failed.');
        return;
      }
      setLogPreview(data.preview as LogPreview);
      await fetchApps();
      await fetchAppDetails(selectedApp);
      flash('ok', `Ingested ${data.preview.recordsParsed} log entries (${data.preview.redactedSecretsCount} secrets redacted).`);
    } finally {
      setLoading(false);
    }
  };

  const handleSaveService = async (serviceId: string) => {
    if (!selectedApp) return;
    const deps = svcEditDeps.split(',').map((s) => s.trim()).filter(Boolean);
    const res = await fetch(`/api/v1/applications/${selectedApp.appId}/services/${serviceId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Organization-ID': selectedApp.organizationId },
      body: JSON.stringify({
        serviceName: svcEditName,
        version: svcEditVersion,
        dependencies: deps,
      }),
    });
    if (res.ok) {
      setEditingSvcId(null);
      await fetchAppDetails(selectedApp);
      flash('ok', 'Service details updated.');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedApp) return;
    const res = await fetch(`/api/v1/applications/${selectedApp.appId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Organization-ID': selectedApp.organizationId },
      body: JSON.stringify({
        description: settingsDesc,
        environment: settingsEnv,
        architecture: settingsArch,
        alertThresholds: {
          latencyMs: Number(settingsLatency) || 500,
          errorRatePercent: Number(settingsErrRate) || 5,
          cpuPercent: Number(settingsCpu) || 85,
          memoryPercent: Number(settingsMem) || 85,
        },
      }),
    });
    if (res.ok) {
      await fetchApps();
      await fetchAppDetails(selectedApp);
      flash('ok', 'Application settings saved.');
    }
  };

  const handleDeleteApp = async () => {
    if (!selectedApp) return;
    const res = await fetch(`/api/v1/applications/${selectedApp.appId}`, {
      method: 'DELETE',
      headers: { 'X-Organization-ID': selectedApp.organizationId },
    });
    if (res.ok) {
      setSelectedId(null);
      setConfirmDelete(false);
      await fetchApps();
      flash('ok', 'Application and its credentials/telemetry were removed.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-[32px] leading-tight text-stone-900">Applications</h1>
          <p className="text-[14px] text-stone-600 mt-1 max-w-2xl">
            Register external services, issue scoped ingestion keys, and connect OpenTelemetry, Docker, log files, or REST APIs. Each application stays isolated to its organization.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreateForm((v) => !v)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-[13px] font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Register application
        </button>
      </div>

      {notice && (
        <div
          className={`rounded-lg border px-4 py-2.5 text-[13px] ${
            notice.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {notice.text}
        </div>
      )}

      {showCreateForm && (
        <form onSubmit={(e) => void handleRegister(e)} className="card-paper rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-[16px] font-semibold text-stone-900">Register a new application</h2>
            <button type="button" onClick={() => setShowCreateForm(false)} className="text-[12.5px] text-stone-500 hover:text-stone-900 cursor-pointer">
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <label className="space-y-1 text-[12.5px] text-stone-700">
              <span>Application name *</span>
              <input required minLength={2} value={formName} onChange={(e) => setFormName(e.target.value)} placeholder="Checkout API" className="w-full px-3 py-2 rounded-md border border-[#d4cfc4] bg-white text-[13px]" />
            </label>
            <label className="space-y-1 text-[12.5px] text-stone-700">
              <span>Organization name *</span>
              <input required minLength={2} value={formOrg} onChange={(e) => setFormOrg(e.target.value)} placeholder="Acme Corp" className="w-full px-3 py-2 rounded-md border border-[#d4cfc4] bg-white text-[13px]" />
            </label>
            <label className="space-y-1 text-[12.5px] text-stone-700">
              <span>Application type</span>
              <input required value={formType} onChange={(e) => setFormType(e.target.value)} placeholder="web_api" className="w-full px-3 py-2 rounded-md border border-[#d4cfc4] bg-white text-[13px]" />
            </label>
            <label className="space-y-1 text-[12.5px] text-stone-700">
              <span>Language</span>
              <select value={formLang} onChange={(e) => setFormLang(e.target.value)} className="w-full px-3 py-2 rounded-md border border-[#d4cfc4] bg-white text-[13px]">
                <option value="python">Python</option>
                <option value="node">Node.js</option>
                <option value="java">Java</option>
                <option value="dotnet">.NET</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label className="space-y-1 text-[12.5px] text-stone-700">
              <span>Framework</span>
              <input value={formFramework} onChange={(e) => setFormFramework(e.target.value)} placeholder="fastapi / express" className="w-full px-3 py-2 rounded-md border border-[#d4cfc4] bg-white text-[13px]" />
            </label>
            <label className="space-y-1 text-[12.5px] text-stone-700">
              <span>Environment</span>
              <select value={formEnv} onChange={(e) => setFormEnv(e.target.value as 'development' | 'staging' | 'production')} className="w-full px-3 py-2 rounded-md border border-[#d4cfc4] bg-white text-[13px]">
                <option value="development">Development</option>
                <option value="staging">Staging</option>
                <option value="production">Production</option>
              </select>
            </label>
            <label className="space-y-1 text-[12.5px] text-stone-700">
              <span>Architecture</span>
              <select value={formArch} onChange={(e) => setFormArch(e.target.value as 'monolithic' | 'microservices')} className="w-full px-3 py-2 rounded-md border border-[#d4cfc4] bg-white text-[13px]">
                <option value="microservices">Microservices</option>
                <option value="monolithic">Monolithic</option>
              </select>
            </label>
            <label className="space-y-1 text-[12.5px] text-stone-700">
              <span>Description</span>
              <input value={formDesc} onChange={(e) => setFormDesc(e.target.value)} placeholder="Optional summary" className="w-full px-3 py-2 rounded-md border border-[#d4cfc4] bg-white text-[13px]" />
            </label>
          </div>
          <div className="flex justify-end">
            <button type="submit" disabled={loading} className="px-4 py-2 text-[13px] font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-md cursor-pointer disabled:opacity-60">
              Create application
            </button>
          </div>
        </form>
      )}

      {/* Registered Apps Grid */}
      {apps.length === 0 ? (
        <div className="card-paper rounded-xl p-10 text-center space-y-2">
          <p className="text-[15px] font-medium text-stone-900">No external applications registered yet</p>
          <p className="text-[13.5px] text-stone-500 max-w-md mx-auto">
            Register an application to generate its unique ID, ingestion key, and setup guides. Newly registered apps report zero telemetry until connected.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* App Selector List */}
          <aside className="lg:col-span-3 card-paper rounded-xl divide-y divide-[#efece6] overflow-hidden">
            {apps.map((app) => {
              const active = app.appId === selectedId;
              return (
                <button
                  key={app.appId}
                  type="button"
                  onClick={() => setSelectedId(app.appId)}
                  className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer ${
                    active ? 'bg-[#f4f1ea]' : 'bg-white hover:bg-[#faf9f6]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13.5px] font-medium text-stone-900 truncate">{app.name}</span>
                    <span className={`text-[10.5px] px-1.5 py-0.5 rounded border shrink-0 ${statusTone(app.connectionStatus)}`}>
                      {app.connectionStatus === 'receiving_telemetry' ? 'Live' : 'Idle'}
                    </span>
                  </div>
                  <p className="text-[12px] text-stone-500 mt-0.5 truncate">{app.organizationName} · {app.environment}</p>
                  <p className="text-[11px] font-mono text-stone-400 mt-1">{app.appId}</p>
                </button>
              );
            })}
          </aside>

          {/* Detail Workspace */}
          {selectedApp && (
            <section className="lg:col-span-9 card-paper rounded-xl overflow-hidden">
              <div className="px-6 pt-5 pb-4 border-b border-[#e5e2da] flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2 className="text-[20px] font-semibold text-stone-900">{selectedApp.name}</h2>
                    <span className={`text-[11.5px] px-2 py-0.5 rounded border font-medium ${statusTone(health?.overallHealth ?? 'unknown')}`}>
                      Health: {health ? statusLabel(health.overallHealth) : 'Unknown'}
                    </span>
                  </div>
                  <p className="text-[12.5px] text-stone-500 mt-1">
                    {selectedApp.organizationName} · {selectedApp.language}/{selectedApp.framework} · {selectedApp.environment} ·{' '}
                    <span className="font-mono">{selectedApp.appId}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void fetchAppDetails(selectedApp)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] text-stone-700 border border-[#d9d5cc] rounded-md hover:bg-stone-50 cursor-pointer shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Refresh
                </button>
              </div>

              {/* Horizontal Tabs */}
              <div className="px-6 border-b border-[#e5e2da] flex items-center gap-5 overflow-x-auto bg-[#faf9f6]">
                {([
                  ['overview', 'Overview & Health'],
                  ['integrations', 'Integration Setup'],
                  ['credentials', 'Credentials'],
                  ['services', 'Services'],
                  ['settings', 'Settings & Audit'],
                ] as Array<[DetailTab, string]>).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setActiveTab(id)}
                    className={`py-3 text-[13px] border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                      activeTab === id
                        ? 'border-stone-900 text-stone-900 font-medium'
                        : 'border-transparent text-stone-500 hover:text-stone-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="p-6 space-y-6">
                {/* OVERVIEW & HEALTH TAB */}
                {activeTab === 'overview' && health && (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                      <div className="p-4 rounded-lg border border-[#e5e2da] bg-[#faf9f6]">
                        <p className="text-[11.5px] text-stone-500">Discovered services</p>
                        <p className="text-xl font-semibold text-stone-900 tabular-nums mt-1">{health.discoveredServicesCount}</p>
                      </div>
                      <div className="p-4 rounded-lg border border-[#e5e2da] bg-[#faf9f6]">
                        <p className="text-[11.5px] text-stone-500">Request volume</p>
                        <p className="text-xl font-semibold text-stone-900 tabular-nums mt-1">{health.requestVolume ?? 'Unavailable'}</p>
                      </div>
                      <div className="p-4 rounded-lg border border-[#e5e2da] bg-[#faf9f6]">
                        <p className="text-[11.5px] text-stone-500">Error rate</p>
                        <p className="text-xl font-semibold text-stone-900 tabular-nums mt-1">
                          {health.errorRatePercent !== null ? `${health.errorRatePercent}%` : 'Unavailable'}
                        </p>
                      </div>
                      <div className="p-4 rounded-lg border border-[#e5e2da] bg-[#faf9f6]">
                        <p className="text-[11.5px] text-stone-500">Avg latency</p>
                        <p className="text-xl font-semibold text-stone-900 tabular-nums mt-1">
                          {health.avgLatencyMs !== null ? `${health.avgLatencyMs} ms` : 'Unavailable'}
                        </p>
                      </div>
                      <div className="p-4 rounded-lg border border-[#e5e2da] bg-[#faf9f6]">
                        <p className="text-[11.5px] text-stone-500">CPU usage</p>
                        <p className="text-lg font-semibold text-stone-900 tabular-nums mt-1">
                          {health.cpuPercent !== null ? `${health.cpuPercent}%` : 'Unavailable'}
                        </p>
                      </div>
                      <div className="p-4 rounded-lg border border-[#e5e2da] bg-[#faf9f6]">
                        <p className="text-[11.5px] text-stone-500">Memory usage</p>
                        <p className="text-lg font-semibold text-stone-900 tabular-nums mt-1">
                          {health.memoryPercent !== null ? `${health.memoryPercent}%` : 'Unavailable'}
                        </p>
                      </div>
                      <div className="p-4 rounded-lg border border-[#e5e2da] bg-[#faf9f6]">
                        <p className="text-[11.5px] text-stone-500">Connection status</p>
                        <p className="text-[13.5px] font-medium text-stone-900 mt-1">{statusLabel(health.connectionStatus)}</p>
                      </div>
                      <div className="p-4 rounded-lg border border-[#e5e2da] bg-[#faf9f6]">
                        <p className="text-[11.5px] text-stone-500">Last telemetry</p>
                        <p className="text-[12.5px] font-medium text-stone-900 mt-1">{formatDate(health.lastTelemetryAt)}</p>
                      </div>
                    </div>

                    {health.activeIncidents.length > 0 && (
                      <div className="space-y-2">
                        <h3 className="text-[14px] font-semibold text-stone-900">Active isolated incidents</h3>
                        {health.activeIncidents.map((inc) => (
                          <div key={inc.incidentId} className="p-3.5 rounded-lg border border-rose-200 bg-rose-50 text-[13px] text-rose-900">
                            <span className="font-semibold">{inc.title}</span> — {inc.reason}
                          </div>
                        ))}
                      </div>
                    )}

                    {telemetry && telemetry.logs.length > 0 ? (
                      <div className="space-y-2">
                        <h3 className="text-[14px] font-semibold text-stone-900">Recent isolated logs ({telemetry.logs.length})</h3>
                        <div className="border border-[#e5e2da] rounded-lg divide-y divide-[#efece6] max-h-64 overflow-y-auto">
                          {telemetry.logs.map((l, i) => (
                            <div key={`${l.timestamp}-${i}`} className="px-3.5 py-2 text-[12px] flex items-start gap-3">
                              <span className={`font-mono font-medium shrink-0 ${l.isError ? 'text-rose-700' : 'text-stone-500'}`}>{l.level}</span>
                              <span className="font-mono text-stone-500 shrink-0">{l.service ?? '—'}</span>
                              <span className="text-stone-800 break-words">{l.message}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-lg border border-dashed border-[#d4cfc4] p-5 text-[13px] text-stone-600">
                        No telemetry has arrived for this application yet. Metrics stay marked <strong>Unavailable</strong> until real logs, metrics, traces, or uploads arrive.
                      </div>
                    )}
                  </>
                )}

                {/* INTEGRATIONS TAB */}
                {activeTab === 'integrations' && (
                  <div className="space-y-5">
                    <div className="flex flex-wrap gap-2">
                      {([
                        ['otel', 'OpenTelemetry'],
                        ['docker', 'Docker Compose'],
                        ['upload', 'Log File Upload'],
                        ['rest', 'REST API'],
                      ] as Array<[IntegrationMethod, string]>).map(([m, label]) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setIntegrationMethod(m)}
                          className={`px-3 py-1.5 text-[12.5px] rounded-md border transition-colors cursor-pointer ${
                            integrationMethod === m
                              ? 'bg-stone-900 text-white border-stone-900'
                              : 'bg-white text-stone-700 border-[#d4cfc4] hover:bg-stone-50'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    {integrationMethod === 'otel' && otelGuide && (
                      <div className="space-y-4">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[12.5px] text-stone-600">Language:</span>
                          {['python', 'node', 'java', 'dotnet', 'generic'].map((lang) => (
                            <button
                              key={lang}
                              type="button"
                              onClick={() => setOtelLang(lang)}
                              className={`px-2.5 py-1 text-[12px] rounded border cursor-pointer ${
                                otelLang === lang
                                  ? 'bg-[#f4f1ea] border-stone-900 text-stone-900 font-medium'
                                  : 'bg-white border-[#e5e2da] text-stone-600'
                              }`}
                            >
                              {lang === 'dotnet' ? '.NET' : lang.charAt(0).toUpperCase() + lang.slice(1)}
                            </button>
                          ))}
                        </div>
                        <CodeBlock label="Install packages" text={otelGuide.installCommand} />
                        <CodeBlock
                          label="Environment variables"
                          text={Object.entries(otelGuide.environmentVariables).map(([k, v]) => `${k}=${v}`).join('\n')}
                        />
                        <CodeBlock label="Instrumentation snippet" text={otelGuide.instrumentationSnippet} />
                        <CodeBlock label="OpenTelemetry Collector config (otel-collector-config.yaml)" text={otelGuide.collectorConfigYaml} />
                        <CodeBlock label="Verify connectivity" text={otelGuide.verifyCommand} />
                      </div>
                    )}

                    {integrationMethod === 'docker' && dockerGuide && (
                      <div className="space-y-4">
                        <p className="text-[13px] text-stone-600">
                          Drop this overlay next to your existing <code className="font-mono">docker-compose.yml</code> so your app configuration stays untouched.
                        </p>
                        <CodeBlock label={dockerGuide.overlayFilename} text={dockerGuide.dockerComposeYaml} />
                        <CodeBlock label="otel-collector-config.yaml" text={dockerGuide.collectorConfigYaml} />
                        <CodeBlock label="Validate compose config" text={dockerGuide.verifyCommand} />
                      </div>
                    )}

                    {integrationMethod === 'upload' && (
                      <div className="space-y-5">
                        <div
                          onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
                          onDragLeave={() => setIsDragging(false)}
                          onDrop={(e) => {
                            e.preventDefault();
                            setIsDragging(false);
                            const f = e.dataTransfer.files?.[0];
                            if (f) readDroppedFile(f);
                          }}
                          className={`rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
                            isDragging ? 'border-stone-900 bg-[#f4f1ea]' : 'border-[#d4cfc4] bg-[#faf9f6]'
                          }`}
                        >
                          <Upload className="w-6 h-6 mx-auto text-stone-500 mb-2" />
                          <p className="text-[13.5px] font-medium text-stone-900">
                            {uploadFilename ? `Loaded: ${uploadFilename}` : 'Drag and drop a log file here'}
                          </p>
                          <p className="text-[12px] text-stone-500 mt-1">Accepted formats: .log, .txt, .json, .jsonl (max 5 MB). Secrets are redacted automatically.</p>
                          <label className="inline-block mt-3 px-3.5 py-1.5 text-[12.5px] font-medium text-stone-800 bg-white border border-[#d4cfc4] rounded-md cursor-pointer hover:bg-stone-50">
                            Choose file
                            <input
                              type="file"
                              accept=".log,.txt,.json,.jsonl"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) readDroppedFile(f);
                              }}
                            />
                          </label>
                        </div>

                        <div className="flex flex-wrap items-end gap-3">
                          <label className="space-y-1 text-[12.5px] text-stone-700">
                            <span>Default service name (optional)</span>
                            <input value={uploadDefaultSvc} onChange={(e) => setUploadDefaultSvc(e.target.value)} placeholder="checkout-api" className="px-3 py-1.5 rounded-md border border-[#d4cfc4] bg-white text-[13px]" />
                          </label>
                          <button type="button" disabled={!uploadContent || loading} onClick={() => void handlePreviewLogs()} className="px-3.5 py-1.5 text-[12.5px] font-medium text-stone-800 bg-white border border-[#d4cfc4] rounded-md hover:bg-stone-50 disabled:opacity-50 cursor-pointer">
                            Preview logs
                          </button>
                          <button type="button" disabled={!uploadContent || loading} onClick={() => void handleCommitLogs()} className="px-3.5 py-1.5 text-[12.5px] font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-md disabled:opacity-50 cursor-pointer">
                            Ingest parsed logs
                          </button>
                        </div>

                        {logPreview && (
                          <div className="space-y-3 border border-[#e5e2da] rounded-lg p-4 bg-white">
                            <div className="flex flex-wrap gap-4 text-[12.5px] text-stone-700">
                              <span><strong>{logPreview.recordsParsed}</strong> parsed</span>
                              <span><strong>{logPreview.errorRecordsCount}</strong> errors/exceptions</span>
                              <span><strong>{logPreview.redactedSecretsCount}</strong> secrets redacted</span>
                              <span><strong>{logPreview.parseErrorsCount}</strong> parse errors</span>
                              <span>Services: {logPreview.detectedServices.join(', ') || 'None detected'}</span>
                            </div>
                            {logPreview.parseErrors.length > 0 && (
                              <div className="text-[12px] text-amber-800 bg-amber-50 border border-amber-200 rounded p-2.5 space-y-1">
                                {logPreview.parseErrors.map((err, idx) => <p key={idx}>{err}</p>)}
                              </div>
                            )}
                            <div className="max-h-56 overflow-y-auto border border-[#efece6] rounded divide-y divide-[#efece6]">
                              {logPreview.entries.slice(0, 30).map((entry) => (
                                <div key={entry.lineNumber} className="px-3 py-1.5 text-[11.5px] flex gap-2.5">
                                  <span className="font-mono text-stone-400 shrink-0">#{entry.lineNumber}</span>
                                  <span className={`font-mono font-medium shrink-0 ${entry.isError ? 'text-rose-700' : 'text-stone-600'}`}>{entry.level}</span>
                                  <span className="font-mono text-stone-500 shrink-0">{entry.serviceName ?? '—'}</span>
                                  <span className="text-stone-800 break-all">{entry.message}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {uploads.length > 0 && (
                          <div className="space-y-2">
                            <h3 className="text-[13.5px] font-semibold text-stone-900">Upload history</h3>
                            <div className="border border-[#e5e2da] rounded-lg divide-y divide-[#efece6]">
                              {uploads.map((u) => (
                                <div key={u.uploadId} className="px-3.5 py-2.5 text-[12.5px] flex items-center justify-between gap-4">
                                  <span className="font-mono text-stone-800">{u.filename}</span>
                                  <span className="text-stone-500">{u.recordsParsed} parsed · {u.parseErrors} errors · {formatDate(u.uploadedAt)}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {integrationMethod === 'rest' && restGuide && (
                      <div className="space-y-4">
                        <p className="text-[13px] text-stone-600">
                          Authenticate every request with your application ingestion key using <code className="font-mono">X-API-Key</code> or <code className="font-mono">Authorization: Bearer</code>.
                        </p>
                        {restGuide.endpoints.map((ep) => (
                          <div key={ep.path} className="space-y-2">
                            <div className="flex items-center gap-2 text-[13px]">
                              <span className="font-mono font-semibold text-stone-900">{ep.method} {ep.path}</span>
                              <span className="text-stone-500">— {ep.description}</span>
                            </div>
                            <CodeBlock label="Sample request" text={ep.sampleCurl} />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* CREDENTIALS TAB */}
                {activeTab === 'credentials' && (
                  <div className="space-y-5">
                    <div className="flex flex-wrap items-end gap-3">
                      <label className="space-y-1 text-[12.5px] text-stone-700">
                        <span>Key label</span>
                        <input value={credLabel} onChange={(e) => setCredLabel(e.target.value)} placeholder="prod-collector" className="px-3 py-1.5 rounded-md border border-[#d4cfc4] bg-white text-[13px]" />
                      </label>
                      <button type="button" disabled={loading} onClick={() => void handleIssueKey(false)} className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12.5px] font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-md cursor-pointer">
                        <KeyRound className="w-3.5 h-3.5" />
                        Issue key
                      </button>
                      <button type="button" disabled={loading} onClick={() => void handleIssueKey(true)} className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12.5px] font-medium text-stone-800 bg-white border border-[#d4cfc4] hover:bg-stone-50 rounded-md cursor-pointer">
                        <RotateCw className="w-3.5 h-3.5" />
                        Rotate active keys
                      </button>
                    </div>

                    {newKeyReveal && (
                      <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 space-y-2">
                        <p className="text-[12.5px] font-medium text-amber-900">
                          Copy this key now. Only its SHA-256 hash is stored, so it will never be displayed again.
                        </p>
                        <CodeBlock label="New ingestion API key" text={newKeyReveal} />
                      </div>
                    )}

                    <div className="border border-[#e5e2da] rounded-lg overflow-hidden">
                      {credentials.length === 0 ? (
                        <p className="p-5 text-[13px] text-stone-500">No credentials issued yet.</p>
                      ) : (
                        <table className="w-full text-[12.5px] text-left">
                          <thead className="bg-[#faf9f6] border-b border-[#e5e2da] text-stone-500">
                            <tr>
                              <th className="px-4 py-2 font-medium">Prefix</th>
                              <th className="px-4 py-2 font-medium">Label</th>
                              <th className="px-4 py-2 font-medium">Status</th>
                              <th className="px-4 py-2 font-medium">Last used</th>
                              <th className="px-4 py-2 font-medium text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#efece6]">
                            {credentials.map((c) => (
                              <tr key={c.credentialId}>
                                <td className="px-4 py-2.5 font-mono text-stone-800">{c.keyPrefix}…</td>
                                <td className="px-4 py-2.5 text-stone-700">{c.label}</td>
                                <td className="px-4 py-2.5">
                                  <span className={`px-1.5 py-0.5 rounded border text-[11px] ${c.status === 'active' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-stone-100 border-[#e5e2da] text-stone-500'}`}>
                                    {c.status}
                                  </span>
                                </td>
                                <td className="px-4 py-2.5 text-stone-500">{formatDate(c.lastUsedAt)}</td>
                                <td className="px-4 py-2.5 text-right">
                                  {c.status === 'active' && (
                                    <button type="button" onClick={() => void handleRevokeKey(c.credentialId)} className="text-rose-700 hover:underline cursor-pointer">
                                      Revoke
                                    </button>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  </div>
                )}

                {/* SERVICES TAB */}
                {activeTab === 'services' && (
                  <div className="space-y-4">
                    {services.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-[#d4cfc4] p-6 text-[13px] text-stone-600">
                        No services discovered yet. Services and dependency edges appear here automatically once logs, traces, or metrics with service names arrive.
                      </div>
                    ) : (
                      <>
                        <div className="border border-[#e5e2da] rounded-lg divide-y divide-[#efece6]">
                          {services.map((svc) => (
                            <div key={svc.serviceId} className="p-4 space-y-2">
                              {editingSvcId === svc.serviceId ? (
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                  <input value={svcEditName} onChange={(e) => setSvcEditName(e.target.value)} placeholder="Service name" className="px-2.5 py-1.5 text-[12.5px] border border-[#d4cfc4] rounded" />
                                  <input value={svcEditVersion} onChange={(e) => setSvcEditVersion(e.target.value)} placeholder="Version" className="px-2.5 py-1.5 text-[12.5px] border border-[#d4cfc4] rounded" />
                                  <input value={svcEditDeps} onChange={(e) => setSvcEditDeps(e.target.value)} placeholder="Dependencies (comma-separated)" className="px-2.5 py-1.5 text-[12.5px] border border-[#d4cfc4] rounded" />
                                  <div className="flex gap-2">
                                    <button type="button" onClick={() => void handleSaveService(svc.serviceId)} className="px-3 py-1 text-[12px] bg-stone-900 text-white rounded cursor-pointer">Save</button>
                                    <button type="button" onClick={() => setEditingSvcId(null)} className="px-3 py-1 text-[12px] border border-[#d4cfc4] rounded cursor-pointer">Cancel</button>
                                  </div>
                                </div>
                              ) : (
                                <div className="flex items-start justify-between gap-4">
                                  <div>
                                    <p className="text-[13.5px] font-medium text-stone-900">
                                      {svc.serviceName}{' '}
                                      {svc.version && <span className="font-mono text-[11.5px] text-stone-500">v{svc.version}</span>}
                                      {svc.manuallyCorrected && <span className="ml-2 text-[11px] text-amber-700">(manually edited)</span>}
                                    </p>
                                    <p className="text-[12px] text-stone-500 mt-0.5">
                                      Calls: {svc.dependencies.length ? svc.dependencies.join(', ') : 'None observed'} · Last seen {formatDate(svc.lastSeenAt)}
                                    </p>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingSvcId(svc.serviceId);
                                      setSvcEditName(svc.serviceName);
                                      setSvcEditVersion(svc.version ?? '');
                                      setSvcEditDeps(svc.dependencies.join(', '));
                                    }}
                                    className="text-[12px] text-[#2557a7] hover:underline cursor-pointer shrink-0"
                                  >
                                    Edit
                                  </button>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                        {edges.length > 0 && (
                          <div className="rounded-lg border border-[#e5e2da] p-4 bg-[#faf9f6] space-y-1">
                            <p className="text-[12px] font-medium text-stone-700">Observed dependency relationships</p>
                            <div className="flex flex-wrap gap-2 pt-1">
                              {edges.map((e, i) => (
                                <span key={`${e.source}-${e.target}-${i}`} className="font-mono text-[11.5px] px-2 py-0.5 rounded bg-white border border-[#e5e2da] text-stone-700">
                                  {e.source} → {e.target}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {/* SETTINGS & AUDIT TAB */}
                {activeTab === 'settings' && (
                  <div className="space-y-6">
                    <form onSubmit={(e) => void handleSaveSettings(e)} className="space-y-4">
                      <h3 className="text-[14px] font-semibold text-stone-900">Application settings & alert thresholds</h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                        <label className="space-y-1 text-[12.5px] text-stone-700 sm:col-span-2 lg:col-span-3">
                          <span>Description</span>
                          <input value={settingsDesc} onChange={(e) => setSettingsDesc(e.target.value)} className="w-full px-3 py-2 rounded-md border border-[#d4cfc4] bg-white text-[13px]" />
                        </label>
                        <label className="space-y-1 text-[12.5px] text-stone-700">
                          <span>Environment</span>
                          <select value={settingsEnv} onChange={(e) => setSettingsEnv(e.target.value as 'development' | 'staging' | 'production')} className="w-full px-3 py-2 rounded-md border border-[#d4cfc4] bg-white text-[13px]">
                            <option value="development">Development</option>
                            <option value="staging">Staging</option>
                            <option value="production">Production</option>
                          </select>
                        </label>
                        <label className="space-y-1 text-[12.5px] text-stone-700">
                          <span>Architecture</span>
                          <select value={settingsArch} onChange={(e) => setSettingsArch(e.target.value as 'monolithic' | 'microservices')} className="w-full px-3 py-2 rounded-md border border-[#d4cfc4] bg-white text-[13px]">
                            <option value="microservices">Microservices</option>
                            <option value="monolithic">Monolithic</option>
                          </select>
                        </label>
                        <label className="space-y-1 text-[12.5px] text-stone-700">
                          <span>Latency threshold (ms)</span>
                          <input type="number" min={1} value={settingsLatency} onChange={(e) => setSettingsLatency(e.target.value)} className="w-full px-3 py-2 rounded-md border border-[#d4cfc4] bg-white text-[13px]" />
                        </label>
                        <label className="space-y-1 text-[12.5px] text-stone-700">
                          <span>Error rate threshold (%)</span>
                          <input type="number" min={0} max={100} value={settingsErrRate} onChange={(e) => setSettingsErrRate(e.target.value)} className="w-full px-3 py-2 rounded-md border border-[#d4cfc4] bg-white text-[13px]" />
                        </label>
                        <label className="space-y-1 text-[12.5px] text-stone-700">
                          <span>CPU threshold (%)</span>
                          <input type="number" min={1} max={100} value={settingsCpu} onChange={(e) => setSettingsCpu(e.target.value)} className="w-full px-3 py-2 rounded-md border border-[#d4cfc4] bg-white text-[13px]" />
                        </label>
                        <label className="space-y-1 text-[12.5px] text-stone-700">
                          <span>Memory threshold (%)</span>
                          <input type="number" min={1} max={100} value={settingsMem} onChange={(e) => setSettingsMem(e.target.value)} className="w-full px-3 py-2 rounded-md border border-[#d4cfc4] bg-white text-[13px]" />
                        </label>
                      </div>
                      <button type="submit" className="px-4 py-2 text-[13px] font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-md cursor-pointer">
                        Save settings
                      </button>
                    </form>

                    <div className="pt-4 border-t border-[#e5e2da] space-y-2">
                      <h3 className="text-[14px] font-semibold text-stone-900">Organization audit log</h3>
                      {auditLogs.length === 0 ? (
                        <p className="text-[12.5px] text-stone-500">No audit entries yet.</p>
                      ) : (
                        <div className="border border-[#e5e2da] rounded-lg divide-y divide-[#efece6] max-h-56 overflow-y-auto">
                          {auditLogs.map((a) => (
                            <div key={a.auditId} className="px-3.5 py-2 text-[12px] flex flex-wrap justify-between gap-2">
                              <div>
                                <span className="font-mono text-stone-700">{a.action}</span>
                                <span className="text-stone-500"> — {a.detail}</span>
                              </div>
                              <span className="text-stone-400">{formatDate(a.createdAt)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="pt-4 border-t border-[#e5e2da] flex flex-wrap items-center justify-between gap-3">
                      <p className="text-[12.5px] text-stone-600">Removing this application deletes its credentials and ingested telemetry.</p>
                      {!confirmDelete ? (
                        <button type="button" onClick={() => setConfirmDelete(true)} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12.5px] text-rose-700 border border-rose-200 bg-rose-50 rounded-md hover:bg-rose-100 cursor-pointer">
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete application
                        </button>
                      ) : (
                        <div className="flex items-center gap-2">
                          <button type="button" onClick={() => void handleDeleteApp()} className="px-3 py-1.5 text-[12.5px] text-white bg-rose-700 rounded-md cursor-pointer">
                            Confirm delete
                          </button>
                          <button type="button" onClick={() => setConfirmDelete(false)} className="px-3 py-1.5 text-[12.5px] text-stone-700 border border-[#d4cfc4] rounded-md cursor-pointer">
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
