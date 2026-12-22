import { useEffect, useState } from 'react';
import { ArrowRight, Flame, GitBranch, Plug, ShieldCheck, Bot } from 'lucide-react';
import type { AnalyticsSummaryResponse, NavSection } from '../types';

interface OverviewApplicationItem {
  appId: string;
  name: string;
  organizationName: string;
  environment: string;
  connectionStatus: string;
  discoveredServicesCount: number;
  lastTelemetryAt: string | null;
}

interface OverviewViewProps {
  onNavigate: (section: NavSection, filePath?: string) => void;
}

export function OverviewView({ onNavigate }: OverviewViewProps) {
  const [analytics, setAnalytics] = useState<AnalyticsSummaryResponse | null>(null);
  const [apps, setApps] = useState<OverviewApplicationItem[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        setLoadError(null);
        const [aRes, appsRes] = await Promise.all([
          fetch('/api/v1/analytics/summary'),
          fetch('/api/v1/applications'),
        ]);
        if (!aRes.ok && active) {
          setLoadError(`Could not load service summary (HTTP ${aRes.status}).`);
        } else if (aRes.ok && active) {
          setAnalytics((await aRes.json()) as AnalyticsSummaryResponse);
        }
        if (appsRes.ok && active) {
          const data = (await appsRes.json()) as { applications: OverviewApplicationItem[] };
          setApps(data.applications ?? []);
        }
      } catch {
        if (active) setLoadError('Could not reach the backend server. Please try again.');
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [reloadTick]);

  const headline = !analytics
    ? loadError
      ? 'Unable to reach your services.'
      : 'Checking your services…'
    : analytics.activeIncidents === 0
      ? 'Everything looks steady.'
      : `${analytics.activeIncidents} incident${analytics.activeIncidents === 1 ? '' : 's'} need${analytics.activeIncidents === 1 ? 's' : ''} attention.`;

  const subtitle = !analytics
    ? loadError ?? 'Pulling the latest telemetry from your monitored services.'
    : analytics.activeIncidents === 0
      ? `All ${analytics.healthyServices} services are healthy right now.`
      : `${analytics.healthyServices} of ${analytics.totalServices} services are healthy. Open Service map or Investigations to trace the cause.`;

  const liveApps = apps.filter((a) => a.connectionStatus === 'receiving_telemetry').length;

  return (
    <div className="space-y-8">
      {loadError && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 flex items-center justify-between gap-4 text-[13px] text-rose-900">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => setReloadTick((n) => n + 1)}
            className="px-3 py-1 text-[12px] font-medium bg-white border border-rose-200 rounded-md hover:bg-rose-100 cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}
      {/* Header */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[#e5e2da]">
        <div className="max-w-xl space-y-1.5">
          <h1 className="text-3xl sm:text-4xl font-medium text-stone-900 leading-tight">
            {headline}
          </h1>
          <p className="text-[14.5px] leading-relaxed text-stone-600">{subtitle}</p>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('applications')}
          className="inline-flex items-center gap-2 px-4 py-2 text-[13px] font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plug className="w-4 h-4" />
          Connect application
        </button>
      </section>

      {/* Core metrics only */}
      <section className="grid grid-cols-2 lg:grid-cols-4 card-paper rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-[#ebe8e1] overflow-hidden">
        <div className="p-5 space-y-1">
          <p className="text-[12px] text-stone-500">System health</p>
          <p
            className={`text-2xl font-semibold tabular-nums tracking-tight ${
              !analytics
                ? 'text-stone-400'
                : analytics.systemHealthPercent >= 80
                  ? 'text-emerald-700'
                  : analytics.systemHealthPercent >= 50
                    ? 'text-amber-700'
                    : 'text-rose-700'
            }`}
          >
            {analytics ? `${analytics.systemHealthPercent.toFixed(0)}%` : '—'}
          </p>
          <p className="text-[12px] text-stone-500 tabular-nums">
            {analytics ? `${analytics.healthyServices} of ${analytics.totalServices} services up` : 'Loading'}
          </p>
        </div>

        <div className="p-5 space-y-1">
          <p className="text-[12px] text-stone-500">Open incidents</p>
          <p
            className={`text-2xl font-semibold tabular-nums tracking-tight ${
              !analytics
                ? 'text-stone-400'
                : analytics.activeIncidents > 0
                  ? 'text-rose-700'
                  : 'text-stone-900'
            }`}
          >
            {analytics ? analytics.activeIncidents : '—'}
          </p>
          <p className="text-[12px] text-stone-500 tabular-nums">
            {analytics && analytics.criticalIncidents > 0
              ? `${analytics.criticalIncidents} critical`
              : 'None critical'}
          </p>
        </div>

        <div className="p-5 space-y-1">
          <p className="text-[12px] text-stone-500">Avg response</p>
          <p className="text-2xl font-semibold text-stone-900 tabular-nums tracking-tight">
            {analytics ? `${analytics.avgResponseTimeMs.toFixed(0)} ms` : '—'}
          </p>
          <p className="text-[12px] text-stone-500">Across monitored services</p>
        </div>

        <div className="p-5 space-y-1">
          <p className="text-[12px] text-stone-500">Unusual signals</p>
          <p
            className={`text-2xl font-semibold tabular-nums tracking-tight ${
              analytics && analytics.anomalyCount > 0 ? 'text-amber-700' : 'text-stone-900'
            }`}
          >
            {analytics ? analytics.anomalyCount : '—'}
          </p>
          <p className="text-[12px] text-stone-500">Flagged right now</p>
        </div>
      </section>

      {/* Connected Applications + Primary Workflows */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 card-paper rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-[15px] font-semibold text-stone-900">Connected applications</h2>
              <p className="text-[13px] text-stone-500 mt-0.5">
                {apps.length === 0
                  ? 'No external applications connected yet.'
                  : `${liveApps} of ${apps.length} sending telemetry.`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('applications')}
              className="text-[12.5px] font-medium text-[#2557a7] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Manage
            </button>
          </div>

          {apps.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#ded9ce] p-6 text-center space-y-2">
              <p className="text-[13.5px] text-stone-700 font-medium">Ready for your first application</p>
              <p className="text-[12.5px] text-stone-500 max-w-sm mx-auto">
                Connect via OpenTelemetry, Docker Compose, log upload, or REST API to monitor it separately.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#efece5] border border-[#e5e2da] rounded-lg overflow-hidden">
              {apps.slice(0, 5).map((app) => (
                <button
                  key={app.appId}
                  type="button"
                  onClick={() => onNavigate('applications')}
                  className="w-full px-4 py-3 flex items-center justify-between gap-4 text-left bg-white hover:bg-[#faf9f6] transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-medium text-stone-900 truncate">{app.name}</p>
                    <p className="text-[12px] text-stone-500 truncate">
                      {app.organizationName} · {app.environment} · {app.discoveredServicesCount} service{app.discoveredServicesCount === 1 ? '' : 's'}
                    </p>
                  </div>
                  <span
                    className={`text-[11px] font-medium px-2 py-0.5 rounded border shrink-0 ${
                      app.connectionStatus === 'receiving_telemetry'
                        ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                        : 'text-stone-600 bg-stone-100 border-[#e5e2da]'
                    }`}
                  >
                    {app.connectionStatus === 'receiving_telemetry' ? 'Receiving data' : 'Not configured'}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 card-paper rounded-xl p-6 space-y-3">
          <h2 className="text-[15px] font-semibold text-stone-900">Quick actions</h2>
          <div className="divide-y divide-[#efece5]">
            {[
              { id: 'topology' as NavSection, label: 'Service map', desc: 'Inspect health and dependencies', icon: GitBranch },
              { id: 'agents' as NavSection, label: 'Investigations', desc: 'Review root-cause findings', icon: Bot },
              { id: 'recovery' as NavSection, label: 'Recovery', desc: 'Approve or reject actions', icon: ShieldCheck },
              { id: 'operations' as NavSection, label: 'Timeline & chaos', desc: 'Simulate faults and trace events', icon: Flame },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className="w-full py-3 flex items-center justify-between gap-3 text-left group hover:bg-[#faf9f6] -mx-2 px-2 rounded-md transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Icon className="w-4 h-4 text-stone-400 group-hover:text-stone-900 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-[13.5px] font-medium text-stone-900">{item.label}</p>
                      <p className="text-[12px] text-stone-500 truncate">{item.desc}</p>
                    </div>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-stone-300 group-hover:text-stone-600 shrink-0" />
                </button>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
