import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  BookOpen,
  Bot,
  Cpu,
  Download,
  FileBarChart2,
  Flame,
  FlaskConical,
  FolderGit2,
  GitBranch,
  LayoutDashboard,
  Menu,
  Network,
  Plug,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react';
import { AgentsView } from './components/AgentsView';
import { AlertingView } from './components/AlertingView';
import { AnalyticsView } from './components/AnalyticsView';
import { ApiProbeView } from './components/ApiProbeView';
import { ApplicationsView } from './components/ApplicationsView';
import { EvaluationReportsView } from './components/EvaluationReportsView';
import { KnowledgeAndChatView } from './components/KnowledgeAndChatView';
import { MicroservicesView } from './components/MicroservicesView';
import { MlEngineView } from './components/MlEngineView';
import { OperationsView } from './components/OperationsView';
import { OverviewView } from './components/OverviewView';
import { RecoveryView } from './components/RecoveryView';
import { RepoExplorerView } from './components/RepoExplorerView';
import { TestsView } from './components/TestsView';
import { TopologyView } from './components/TopologyView';
import { WindowsSetupView } from './components/WindowsSetupView';
import type {
  GeminiHealthResponse,
  HealthResponse,
  NavSection,
  ProbeHistoryEntry,
  PyCompileResponse,
  RepoTreeResponse,
  SystemInfoResponse,
} from './types';

interface NavGroup {
  label: string;
  items: Array<{ id: NavSection; label: string; icon: typeof LayoutDashboard }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Monitor',
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'applications', label: 'Applications', icon: Plug },
      { id: 'services', label: 'Services', icon: Network },
      { id: 'topology', label: 'Service map', icon: GitBranch },
      { id: 'operations', label: 'Timeline & chaos', icon: Flame },
    ],
  },
  {
    label: 'Investigate',
    items: [
      { id: 'ml', label: 'Signals & ML', icon: Cpu },
      { id: 'agents', label: 'Investigations', icon: Bot },
      { id: 'knowledge', label: 'Notes & Q&A', icon: BookOpen },
    ],
  },
  {
    label: 'Respond',
    items: [
      { id: 'alerts', label: 'Alerts', icon: Bell },
      { id: 'recovery', label: 'Recovery', icon: ShieldCheck },
      { id: 'analytics', label: 'Trends', icon: BarChart3 },
      { id: 'evaluation', label: 'Reports & scores', icon: FileBarChart2 },
    ],
  },
  {
    label: 'Codebase',
    items: [
      { id: 'repository', label: 'Project files', icon: FolderGit2 },
      { id: 'probe', label: 'API check', icon: Activity },
      { id: 'setup', label: 'Local setup', icon: Terminal },
      { id: 'tests', label: 'Tests', icon: FlaskConical },
    ],
  },
];

const SECTION_LABELS: Record<NavSection, string> = {
  overview: 'Overview',
  applications: 'Applications',
  services: 'Services',
  topology: 'Service map',
  ml: 'Signals & ML',
  agents: 'Investigations',
  operations: 'Timeline & chaos',
  knowledge: 'Notes & Q&A',
  alerts: 'Alerts',
  recovery: 'Recovery',
  analytics: 'Trends',
  evaluation: 'Reports & scores',
  repository: 'Project files',
  probe: 'API check',
  setup: 'Local setup',
  tests: 'Tests',
};

export default function App() {
  const [section, setSection] = useState<NavSection>('overview');
  const [selectedRepoPath, setSelectedRepoPath] = useState<string | null>('backend/main.py');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [systemInfo, setSystemInfo] = useState<SystemInfoResponse | null>(null);
  const [geminiStatus, setGeminiStatus] = useState<GeminiHealthResponse | null>(null);
  const [repoTree, setRepoTree] = useState<RepoTreeResponse | null>(null);
  const [pyVerify, setPyVerify] = useState<PyCompileResponse | null>(null);
  const [probeHistory, setProbeHistory] = useState<ProbeHistoryEntry[]>([]);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);

  const recordProbe = useCallback((entry: ProbeHistoryEntry) => {
    setProbeHistory((prev) => [...prev.slice(-29), entry]);
  }, []);

  const runHealthCheck = useCallback(async () => {
    setBusyAction('health');
    const started = performance.now();
    try {
      const res = await fetch('/api/v1/health');
      const latencyMs = Number((performance.now() - started).toFixed(1));
      if (res.ok) {
        const data = (await res.json()) as HealthResponse;
        setHealth(data);
      }
      recordProbe({
        id: `${Date.now()}-health`,
        endpoint: '/api/v1/health',
        method: 'GET',
        statusCode: res.status,
        latencyMs,
        ok: res.ok,
        timestamp: new Date().toLocaleTimeString(),
      });
    } finally {
      setBusyAction(null);
    }
  }, [recordProbe]);

  const runGeminiProbe = useCallback(async () => {
    setBusyAction('gemini');
    const started = performance.now();
    try {
      const res = await fetch('/api/v1/health/gemini', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'Reply with exactly: SENTINEL_OK' }),
      });
      const latencyMs = Number((performance.now() - started).toFixed(1));
      const data = (await res.json()) as GeminiHealthResponse;
      setGeminiStatus(data);
      recordProbe({
        id: `${Date.now()}-gemini`,
        endpoint: '/api/v1/health/gemini',
        method: 'POST',
        statusCode: res.status,
        latencyMs,
        ok: res.ok,
        timestamp: new Date().toLocaleTimeString(),
      });
    } finally {
      setBusyAction(null);
    }
  }, [recordProbe]);

  const runVerifyPython = useCallback(async () => {
    setBusyAction('pycheck');
    try {
      const res = await fetch('/api/v1/repo/verify-python', { method: 'POST' });
      if (res.ok) {
        const data = (await res.json()) as PyCompileResponse;
        setPyVerify(data);
      }
    } finally {
      setBusyAction(null);
    }
  }, []);

  const handleDownloadZip = useCallback(async () => {
    setIsDownloading(true);
    try {
      const res = await fetch('/api/v1/repo/export');
      if (!res.ok) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'sentinel-ai.zip';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } finally {
      setIsDownloading(false);
    }
  }, []);

  const handleNavigate = useCallback((nextSection: NavSection, filePath?: string) => {
    setSection(nextSection);
    if (filePath) {
      setSelectedRepoPath(filePath);
    }
    setMobileMenuOpen(false);
  }, []);

  useEffect(() => {
    const loadInitial = async () => {
      const startedHealth = performance.now();
      const [healthRes, infoRes, treeRes] = await Promise.all([
        fetch('/api/v1/health').catch(() => null),
        fetch('/api/v1/system/info').catch(() => null),
        fetch('/api/v1/repo/tree').catch(() => null),
      ]);
      const healthLatency = Number((performance.now() - startedHealth).toFixed(1));

      if (healthRes && healthRes.ok) {
        const data = (await healthRes.json()) as HealthResponse;
        setHealth(data);
        recordProbe({
          id: `${Date.now()}-boot-health`,
          endpoint: '/api/v1/health',
          method: 'GET',
          statusCode: healthRes.status,
          latencyMs: healthLatency,
          ok: true,
          timestamp: new Date().toLocaleTimeString(),
        });
      }
      if (infoRes && infoRes.ok) {
        setSystemInfo((await infoRes.json()) as SystemInfoResponse);
      }
      if (treeRes && treeRes.ok) {
        setRepoTree((await treeRes.json()) as RepoTreeResponse);
      }
    };
    void loadInitial();
  }, [recordProbe]);

  const renderNavGroups = () => (
    <div className="space-y-5">
      {NAV_GROUPS.map((group) => (
        <div key={group.label} className="space-y-0.5">
          <p className="px-3 pb-1 text-[11px] font-medium text-stone-500">
            {group.label}
          </p>
          {group.items.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-1.5 text-[13px] rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-white text-stone-900 font-medium shadow-[0_1px_2px_rgba(28,25,23,0.06)] border border-[#e5e2da]'
                    : 'text-stone-600 hover:text-stone-900 hover:bg-stone-200/50 border border-transparent'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-stone-900' : 'text-stone-400'}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f6f5f1] text-stone-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-56 lg:shrink-0 border-r border-[#e2ded5] bg-[#efece6]">
        <div className="h-14 px-5 flex items-center gap-2 border-b border-[#e2ded5]">
          <span className="w-2.5 h-2.5 rounded-full bg-stone-900 shrink-0" aria-hidden="true" />
          <span className="font-display text-[19px] font-medium tracking-tight text-stone-900 whitespace-nowrap">
            Sentinel
          </span>
        </div>

        <nav className="flex-1 p-3 overflow-y-auto">{renderNavGroups()}</nav>

        <div className="px-5 py-4 border-t border-[#e2ded5] text-[12px] text-stone-500 leading-snug">
          <p className="text-stone-700 font-medium">Local sandbox</p>
          <p>Five services · live preview</p>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-stone-900/30 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-64 max-w-[82vw] bg-[#efece6] border-r border-[#e2ded5] flex flex-col">
            <div className="h-14 px-5 flex items-center justify-between border-b border-[#e2ded5]">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-stone-900" aria-hidden="true" />
                <span className="font-display text-[19px] font-medium tracking-tight text-stone-900">
                  Sentinel
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-stone-500 hover:text-stone-900 rounded-md cursor-pointer"
                aria-label="Close navigation"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="p-3 overflow-y-auto flex-1">{renderNavGroups()}</nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 px-4 sm:px-8 border-b border-[#e5e2da] bg-[#f6f5f1]/90 backdrop-blur-sm sticky top-0 z-30 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-stone-600 hover:text-stone-900 rounded-md cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-[13px] text-stone-500 truncate">
              <span className="hidden sm:inline">Sentinel</span>
              <span className="hidden sm:inline mx-2 text-stone-300">/</span>
              <span className="text-stone-900 font-medium">{SECTION_LABELS[section]}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDownloadZip}
              disabled={isDownloading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12.5px] font-medium text-stone-700 bg-white hover:bg-stone-50 border border-[#d9d5cc] disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{isDownloading ? 'Packing…' : 'Export ZIP'}</span>
            </button>
            <button
              type="button"
              onClick={() => void runHealthCheck()}
              disabled={busyAction !== null}
              className="px-3.5 py-1.5 text-[12.5px] font-medium text-white bg-stone-900 hover:bg-stone-800 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {busyAction === 'health' ? 'Checking…' : 'Check health'}
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-8 py-8 max-w-[1200px] w-full mx-auto">
          {section === 'overview' && <OverviewView onNavigate={handleNavigate} />}

          {section === 'applications' && <ApplicationsView />}
          {section === 'services' && <MicroservicesView />}
          {section === 'topology' && <TopologyView />}
          {section === 'ml' && <MlEngineView onNavigate={handleNavigate} />}
          {section === 'agents' && <AgentsView onNavigate={handleNavigate} />}
          {section === 'operations' && <OperationsView />}
          {section === 'knowledge' && <KnowledgeAndChatView />}
          {section === 'alerts' && <AlertingView />}
          {section === 'recovery' && <RecoveryView onNavigate={handleNavigate} />}
          {section === 'analytics' && <AnalyticsView />}
          {section === 'evaluation' && <EvaluationReportsView />}

          {section === 'repository' && (
            <RepoExplorerView
              repoTree={repoTree}
              selectedPath={selectedRepoPath}
              onSelectPath={setSelectedRepoPath}
              onDownloadZip={() => void handleDownloadZip()}
              isDownloading={isDownloading}
            />
          )}

          {section === 'probe' && (
            <ApiProbeView
              onRecordProbe={recordProbe}
              probeHistory={probeHistory}
            />
          )}

          {section === 'setup' && (
            <WindowsSetupView
              onDownloadZip={() => void handleDownloadZip()}
              isDownloading={isDownloading}
            />
          )}

          {section === 'tests' && (
            <TestsView
              pyVerify={pyVerify}
              busyAction={busyAction}
              onVerifyPython={() => void runVerifyPython()}
              onNavigate={handleNavigate}
            />
          )}
        </main>
      </div>
    </div>
  );
}
