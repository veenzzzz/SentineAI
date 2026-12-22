import { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { RefreshCw } from 'lucide-react';
import type { AnalyticsSummaryResponse } from '../types';

export function AnalyticsView() {
  const [data, setData] = useState<AnalyticsSummaryResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const loadAnalytics = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/v1/analytics/summary');
      if (res.ok) {
        setData((await res.json()) as AnalyticsSummaryResponse);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAnalytics();
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-[#e5e2da]">
        <div>
          <p className="text-xs font-medium text-[#2557a7]">
            Service health & session trends
          </p>
          <h1 className="text-3xl font-medium text-stone-900 mt-1">
            Analytics & evaluation trends
          </h1>
          <p className="text-sm text-stone-600 mt-1">
            A running snapshot of errors, latency, investigations, and fixes from this session.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadAnalytics()}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-stone-800 bg-white hover:bg-stone-100 border border-[#d9d5cc] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          {loading ? 'Refreshing...' : 'Refresh Analytics'}
        </button>
      </div>

      {/* 6 Executive AIOps KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-6 border border-[#e5e2da] rounded-xl card-paper divide-y lg:divide-y-0 lg:divide-x divide-[#efece5] overflow-hidden">
        <div className="p-4 space-y-1">
          <p className="text-xs text-stone-600">System health</p>
          <p className={`text-xl font-semibold tabular-nums ${(data?.systemHealthPercent ?? 100) === 100 ? 'text-emerald-700' : 'text-amber-700'}`}>
            {data ? `${data.systemHealthPercent}%` : '—'}
          </p>
          <p className="text-[11px] text-stone-500 font-mono">
            {data ? `${data.healthyServices}/${data.totalServices} healthy` : '—'}
          </p>
        </div>
        <div className="p-4 space-y-1">
          <p className="text-xs text-stone-600">Active incidents</p>
          <p className={`text-xl font-semibold tabular-nums ${(data?.activeIncidents ?? 0) > 0 ? 'text-rose-700' : 'text-stone-900'}`}>
            {data?.activeIncidents ?? '—'}
          </p>
          <p className="text-[11px] text-stone-500">Unresolved faults</p>
        </div>
        <div className="p-4 space-y-1">
          <p className="text-xs text-stone-600">Total incidents</p>
          <p className="text-xl font-semibold text-stone-900 tabular-nums">{data?.totalIncidents ?? '—'}</p>
          <p className="text-[11px] text-stone-500">Session history</p>
        </div>
        <div className="p-4 space-y-1">
          <p className="text-xs text-stone-600">Critical incidents</p>
          <p className={`text-xl font-semibold tabular-nums ${(data?.criticalIncidents ?? 0) > 0 ? 'text-rose-700' : 'text-stone-900'}`}>
            {data?.criticalIncidents ?? '—'}
          </p>
          <p className="text-[11px] text-stone-500">DB / 503 outages</p>
        </div>
        <div className="p-4 space-y-1">
          <p className="text-xs text-stone-600">Avg response time</p>
          <p className="text-xl font-semibold text-stone-900 tabular-nums">
            {data ? `${data.avgResponseTimeMs} ms` : '—'}
          </p>
          <p className="text-[11px] text-stone-500">Across 5 services</p>
        </div>
        <div className="p-4 space-y-1">
          <p className="text-xs text-stone-600">Anomaly count</p>
          <p className={`text-xl font-semibold tabular-nums ${(data?.anomalyCount ?? 0) > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
            {data?.anomalyCount ?? '—'}
          </p>
          <p className="text-[11px] text-stone-500">Live ML flag count</p>
        </div>
      </section>

      {/* Trend Charts */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        <div className="xl:col-span-6 card-paper border border-[#e5e2da] rounded-xl p-5 flex flex-col">
          <h2 className="text-sm font-semibold text-stone-900">Anomaly & error rate trend</h2>
          <p className="text-xs text-stone-600 mt-0.5 mb-4">
            Error rate (%) and average cluster CPU utilization across recent traffic bursts.
          </p>
          <div className="flex-1 min-h-[240px]">
            <ResponsiveContainer width="100%" height={240}>
              <AreaChart data={data?.metricSeries ?? []} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#ebe8e1" vertical={false} />
                <XAxis dataKey="time" tick={{ fill: '#78716c', fontSize: 11 }} axisLine={{ stroke: '#e5e2da' }} tickLine={false} />
                <YAxis tick={{ fill: '#78716c', fontSize: 11 }} axisLine={false} tickLine={false} unit="%" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    border: '1px solid #dfdacf',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#1c1917',
                  }}
                />
                <Area type="monotone" dataKey="errorRatePercent" name="Error rate (%)" stroke="#b91c1c" fill="#b91c1c" fillOpacity={0.14} strokeWidth={2} />
                <Area type="monotone" dataKey="avgCpuPercent" name="Avg CPU (%)" stroke="#2557a7" fill="#292524" fillOpacity={0.12} strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="xl:col-span-6 card-paper border border-[#e5e2da] rounded-xl p-5 flex flex-col">
          <h2 className="text-sm font-semibold text-stone-900">Incident frequency by microservice</h2>
          <p className="text-xs text-stone-600 mt-0.5 mb-4">
            Ground-truth labeled incidents triggered per service in this session.
          </p>
          <div className="flex-1 min-h-[240px]">
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={data?.incidentsByService ?? []} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#ebe8e1" vertical={false} />
                <XAxis dataKey="service" tick={{ fill: '#78716c', fontSize: 10 }} axisLine={{ stroke: '#e5e2da' }} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fill: '#78716c', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip
                  cursor={{ fill: 'rgba(28,25,23,0.04)' }}
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    border: '1px solid #dfdacf',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#1c1917',
                  }}
                />
                <Bar dataKey="count" name="Incidents" fill="#292524" radius={[4, 4, 0, 0]} maxBarSize={42} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Evaluation Metrics Matrix */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="card-paper border border-[#e5e2da] rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-semibold text-stone-900">ML & RCA benchmark</h2>
          {data ? (
            <div className="space-y-2 text-xs font-mono tabular-nums">
              <div className="flex justify-between"><span className="text-stone-600">Anomaly precision</span><span className="text-stone-900">{(data.benchmark.anomalyDetection.precision * 100).toFixed(1)}%</span></div>
              <div className="flex justify-between"><span className="text-stone-600">Anomaly recall</span><span className="text-stone-900">{(data.benchmark.anomalyDetection.recall * 100).toFixed(1)}%</span></div>
              <div className="flex justify-between"><span className="text-stone-600">Anomaly F1</span><span className="text-emerald-700">{(data.benchmark.anomalyDetection.f1 * 100).toFixed(1)}%</span></div>
              <div className="flex justify-between"><span className="text-stone-600">False-positive rate</span><span className="text-stone-800">{(data.benchmark.anomalyDetection.falsePositiveRate * 100).toFixed(1)}%</span></div>
              <div className="flex justify-between"><span className="text-stone-600">Graph RCA Top-1</span><span className="text-[#2557a7]">{(data.benchmark.rootCauseAnalysis.graphRanker.top1Accuracy * 100).toFixed(1)}%</span></div>
              <div className="flex justify-between"><span className="text-stone-600">Graph RCA Top-3</span><span className="text-stone-900">{(data.benchmark.rootCauseAnalysis.graphRanker.top3Accuracy * 100).toFixed(1)}%</span></div>
              <div className="flex justify-between"><span className="text-stone-600">Graph RCA MRR</span><span className="text-[#2557a7]">{data.benchmark.rootCauseAnalysis.graphRanker.mrr.toFixed(3)}</span></div>
            </div>
          ) : (
            <p className="text-xs text-stone-500">Loading benchmark...</p>
          )}
        </div>

        <div className="card-paper border border-[#e5e2da] rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-semibold text-stone-900">Agentic AI reliability</h2>
          <div className="space-y-2 text-xs font-mono tabular-nums">
            <div className="flex justify-between"><span className="text-stone-600">Investigations run</span><span className="text-stone-900">{data?.agentMetrics.totalInvestigations ?? 0}</span></div>
            <div className="flex justify-between"><span className="text-stone-600">Completion rate</span><span className="text-stone-900">{data?.agentMetrics.completionRate != null ? `${(data.agentMetrics.completionRate * 100).toFixed(0)}%` : '—'}</span></div>
            <div className="flex justify-between"><span className="text-stone-600">Evidence coverage</span><span className="text-emerald-700">{data?.agentMetrics.avgEvidenceCoverage != null ? `${(data.agentMetrics.avgEvidenceCoverage * 100).toFixed(0)}%` : '—'}</span></div>
            <div className="flex justify-between"><span className="text-stone-600">Tool success rate</span><span className="text-stone-900">{data?.agentMetrics.toolSuccessRate != null ? `${(data.agentMetrics.toolSuccessRate * 100).toFixed(1)}%` : '—'}</span></div>
            <div className="flex justify-between"><span className="text-stone-600">Unsupported rate</span><span className="text-emerald-700">{data?.agentMetrics.unsupportedConclusionRate != null ? `${(data.agentMetrics.unsupportedConclusionRate * 100).toFixed(1)}%` : '—'}</span></div>
          </div>
          <p className="text-[11px] text-stone-500 pt-1">
            Run an investigation in the Agents tab to populate live agentic scores.
          </p>
        </div>

        <div className="card-paper border border-[#e5e2da] rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-semibold text-stone-900">Root cause distribution & recovery</h2>
          <div className="space-y-2 text-xs font-mono tabular-nums">
            <div className="flex justify-between"><span className="text-stone-600">Recovery proposals</span><span className="text-stone-900">{data?.recoveryMetrics.totalProposals ?? 0}</span></div>
            <div className="flex justify-between"><span className="text-stone-600">Pending approvals</span><span className="text-amber-700">{data?.recoveryMetrics.pendingApprovals ?? 0}</span></div>
            <div className="flex justify-between"><span className="text-stone-600">Verified reports</span><span className="text-stone-900">{data?.recoveryMetrics.totalReports ?? 0}</span></div>
            <div className="flex justify-between"><span className="text-stone-600">Verification success</span><span className="text-emerald-700">{data?.recoveryMetrics.verificationSuccessRate != null ? `${(data.recoveryMetrics.verificationSuccessRate * 100).toFixed(0)}%` : '—'}</span></div>
          </div>
          <div className="pt-2 border-t border-[#e5e2da] space-y-1">
            {(data?.rootCauseDistribution ?? []).length === 0 ? (
              <p className="text-[11px] text-stone-500">No fault categories injected yet.</p>
            ) : (
              data!.rootCauseDistribution.map((item) => (
                <div key={item.cause} className="flex justify-between text-xs font-mono">
                  <span className="text-stone-700">{item.cause}</span>
                  <span className="text-stone-600 tabular-nums">{item.count}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
