import { useCallback, useEffect, useState } from 'react';
import { Flame, GitCommitHorizontal, History, Play, RefreshCw, RotateCcw } from 'lucide-react';
import type {
  ChaosScenario,
  DeploymentCorrelation,
  SimServiceName,
  TimelineEventItem,
} from '../types';

type SubTab = 'chaos' | 'timeline' | 'deployments';

const SERVICE_OPTIONS: SimServiceName[] = [
  'auth-service',
  'product-service',
  'order-service',
  'payment-service',
  'notification-service',
];

export function OperationsView() {
  const [tab, setTab] = useState<SubTab>('chaos');
  const [scenarios, setScenarios] = useState<ChaosScenario[]>([]);
  const [timeline, setTimeline] = useState<TimelineEventItem[]>([]);
  const [correlations, setCorrelations] = useState<DeploymentCorrelation[]>([]);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [deployService, setDeployService] = useState<SimServiceName>('payment-service');
  const [deployVersion, setDeployVersion] = useState('v2.5.0');
  const [deploySummary, setDeploySummary] = useState('Updated connection pool retry policy.');

  const loadAll = useCallback(async () => {
    const [scRes, tlRes, dpRes] = await Promise.all([
      fetch('/api/v1/advanced/chaos/scenarios'),
      fetch('/api/v1/advanced/timeline'),
      fetch('/api/v1/advanced/deployments'),
    ]);
    if (scRes.ok) {
      const json = (await scRes.json()) as { scenarios: ChaosScenario[] };
      setScenarios(json.scenarios);
    }
    if (tlRes.ok) {
      const json = (await tlRes.json()) as { events: TimelineEventItem[] };
      setTimeline(json.events);
    }
    if (dpRes.ok) {
      const json = (await dpRes.json()) as { correlations: DeploymentCorrelation[] };
      setCorrelations(json.correlations);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const runScenario = async (scenario: ChaosScenario) => {
    setBusyId(scenario.id);
    setStatusMessage(null);
    try {
      const res = await fetch('/api/v1/advanced/chaos/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenarioId: scenario.id }),
      });
      if (res.ok) {
        const json = (await res.json()) as { incident: { incidentId: string } | null };
        setStatusMessage(
          `Injected '${scenario.title}' on ${scenario.targetService}${json.incident ? ` (${json.incident.incidentId})` : ''}. Inspect Topology, ML Engine, Agents, or Timeline.`,
        );
        await loadAll();
      }
    } finally {
      setBusyId(null);
    }
  };

  const clearAllFaults = async () => {
    setBusyId('clear');
    try {
      await fetch('/api/v1/cluster/fault/clear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      setStatusMessage('Cleared all active simulated chaos faults.');
      await loadAll();
    } finally {
      setBusyId(null);
    }
  };

  const recordDeployment = async () => {
    setBusyId('deploy');
    try {
      const res = await fetch('/api/v1/advanced/deployments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          service: deployService,
          version: deployVersion,
          summary: deploySummary,
          author: 'operator',
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as { correlations: DeploymentCorrelation[] };
        setCorrelations(json.correlations);
        setStatusMessage(`Recorded simulated deployment ${deployService} ${deployVersion}.`);
        await loadAll();
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-[#e5e2da]">
        <div>
          <p className="text-xs font-medium text-[#2557a7]">
            Chaos simulator · Timeline reconstruction · Deployment correlation
          </p>
          <h1 className="text-3xl font-medium text-stone-900 mt-1">
            Operations & change impact
          </h1>
          <p className="text-sm text-stone-600 mt-1">
            Inject controlled failures on isolated simulated services, inspect reconstructed timelines, and correlate recent deployments without assuming causation.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadAll()}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-stone-800 bg-white hover:bg-stone-100 border border-[#d9d5cc] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setTab('chaos')}
          className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
            tab === 'chaos'
              ? 'bg-stone-900 text-white border-stone-900'
              : 'card-paper text-stone-600 border-[#e5e2da] hover:text-stone-900'
          }`}
        >
          <Flame className="w-3.5 h-3.5" />
          Chaos Engineering ({scenarios.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('timeline')}
          className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
            tab === 'timeline'
              ? 'bg-stone-900 text-white border-stone-900'
              : 'card-paper text-stone-600 border-[#e5e2da] hover:text-stone-900'
          }`}
        >
          <History className="w-3.5 h-3.5" />
          Incident Timeline ({timeline.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('deployments')}
          className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
            tab === 'deployments'
              ? 'bg-stone-900 text-white border-stone-900'
              : 'card-paper text-stone-600 border-[#e5e2da] hover:text-stone-900'
          }`}
        >
          <GitCommitHorizontal className="w-3.5 h-3.5" />
          Deployment Analysis ({correlations.length})
        </button>
      </div>

      {statusMessage && (
        <div className="bg-amber-50 border border-stone-300 rounded-lg px-4 py-2.5 text-xs text-stone-800">
          {statusMessage}
        </div>
      )}

      {tab === 'chaos' && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-stone-600">
              All scenarios run exclusively against isolated in-process simulated microservices.
            </p>
            <button
              type="button"
              onClick={() => void clearAllFaults()}
              disabled={busyId !== null}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-800 bg-stone-100 hover:bg-stone-100 border border-[#d9d5cc] rounded-md cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Clear All Faults
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {scenarios.map((sc) => (
              <div
                key={sc.id}
                className="card-paper border border-[#e5e2da] rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-mono">
                    <span className="text-amber-700">{sc.displayLabel}</span>
                    <span className="text-stone-500">{sc.expectedCategory}</span>
                  </div>
                  <h3 className="text-sm font-semibold text-stone-900">{sc.title}</h3>
                  <p className="text-xs text-stone-600 leading-relaxed">{sc.description}</p>
                  <p className="text-[11px] font-mono text-stone-500 pt-1">
                    Target: {sc.targetService}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => void runScenario(sc)}
                  disabled={busyId !== null}
                  className="inline-flex items-center justify-center gap-2 w-full px-3 py-2 text-xs font-medium text-white bg-stone-900 hover:bg-stone-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  {busyId === sc.id ? 'Injecting...' : 'Run Scenario'}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === 'timeline' && (
        <section className="card-paper border border-[#e5e2da] rounded-xl p-5">
          <h2 className="text-sm font-semibold text-stone-900 mb-1">Reconstructed incident timeline</h2>
          <p className="text-xs text-stone-600 mb-4">
            Chronological view uniting abnormal metrics, error logs, trace failures, deployments, agent steps, root causes, recoveries, and verification checks.
          </p>
          {timeline.length === 0 ? (
            <p className="text-xs text-stone-500 py-8 text-center">No events recorded yet. Run a Chaos scenario to populate the timeline.</p>
          ) : (
            <div className="divide-y divide-[#efece5]">
              {timeline.map((item) => (
                <div key={item.id} className="py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                      <span
                        className={
                          item.severity === 'critical'
                            ? 'text-rose-700 font-semibold'
                            : item.severity === 'warning'
                              ? 'text-amber-700 font-semibold'
                              : item.severity === 'success'
                                ? 'text-emerald-700 font-semibold'
                                : 'text-[#2557a7] font-semibold'
                        }
                      >
                        {item.stage}
                      </span>
                      <span className="text-stone-500">·</span>
                      <span className="text-stone-700">{item.service}</span>
                    </div>
                    <p className="text-sm font-medium text-stone-900">{item.title}</p>
                    <p className="text-xs text-stone-600 break-words">{item.detail}</p>
                  </div>
                  <span className="text-[11px] font-mono text-stone-500 whitespace-nowrap shrink-0 tabular-nums">
                    {new Date(item.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {tab === 'deployments' && (
        <section className="space-y-5">
          <div className="card-paper border border-[#e5e2da] rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-semibold text-stone-900">Record simulated deployment</h2>
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <select
                value={deployService}
                onChange={(e) => setDeployService(e.target.value as SimServiceName)}
                className="md:col-span-3 bg-[#faf9f6] border border-[#d9d5cc] rounded-lg px-3 py-2 text-xs text-stone-800"
              >
                {SERVICE_OPTIONS.map((svc) => (
                  <option key={svc} value={svc}>{svc}</option>
                ))}
              </select>
              <input
                type="text"
                value={deployVersion}
                onChange={(e) => setDeployVersion(e.target.value)}
                placeholder="Version (e.g. v2.5.0)"
                className="md:col-span-2 bg-[#faf9f6] border border-[#d9d5cc] rounded-lg px-3 py-2 text-xs text-stone-800"
              />
              <input
                type="text"
                value={deploySummary}
                onChange={(e) => setDeploySummary(e.target.value)}
                placeholder="Change summary"
                className="md:col-span-5 bg-[#faf9f6] border border-[#d9d5cc] rounded-lg px-3 py-2 text-xs text-stone-800"
              />
              <button
                type="button"
                onClick={() => void recordDeployment()}
                disabled={busyId !== null}
                className="md:col-span-2 px-3 py-2 text-xs font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-lg cursor-pointer"
              >
                Log Deploy
              </button>
            </div>
          </div>

          <div className="card-paper border border-[#e5e2da] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#e5e2da]">
              <h2 className="text-sm font-semibold text-stone-900">Deployment impact correlations</h2>
              <p className="text-xs text-stone-600 mt-0.5">
                Timing proximity alone never proves a deployment caused an incident — always corroborate with logs and traces.
              </p>
            </div>
            <div className="divide-y divide-[#efece5]">
              {correlations.map((c) => (
                <div key={c.deployment.deploymentId} className="p-5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-medium text-stone-900">
                      <span className="font-mono text-[#2557a7]">{c.deployment.service}</span>{' '}
                      <span className="font-mono text-xs text-stone-700">
                        {c.deployment.previousVersion} → {c.deployment.version}
                      </span>
                    </div>
                    <span className="text-xs font-mono text-stone-500 tabular-nums">
                      {c.deployment.deploymentId} · {new Date(c.deployment.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                  <p className="text-xs text-stone-600">{c.deployment.summary}</p>
                  <p className="text-[11px] text-amber-800">{c.note}</p>
                  {c.correlatedIncidents.length > 0 && (
                    <div className="pt-1 flex flex-wrap gap-3 text-xs font-mono">
                      {c.correlatedIncidents.map((inc) => (
                        <span key={inc.incidentId} className="text-rose-700">
                          {inc.incidentId} ({inc.failureType}, +{inc.minutesAfterDeploy}m, {inc.correlationStrength})
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
