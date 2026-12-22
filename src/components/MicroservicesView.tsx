import { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, Play, RotateCcw, Zap } from 'lucide-react';
import type {
  ClusterStatusResponse,
  ClusterTelemetryResponse,
  SimFailureType,
  SimServiceName,
  SimTrace,
} from '../types';

const SERVICE_OPTIONS: Array<{ value: SimServiceName; label: string }> = [
  { value: 'payment-service', label: 'payment-service (8004)' },
  { value: 'product-service', label: 'product-service (8002)' },
  { value: 'auth-service', label: 'auth-service (8001)' },
  { value: 'notification-service', label: 'notification-service (8005)' },
  { value: 'order-service', label: 'order-service (8003)' },
];

const FAULT_OPTIONS: Array<{ value: SimFailureType; label: string }> = [
  { value: 'db_failure', label: 'Database connection failure' },
  { value: 'high_latency', label: 'High API latency' },
  { value: 'http_500', label: 'HTTP 500 error spike' },
  { value: 'cpu_spike', label: 'CPU saturation spike' },
  { value: 'memory_pressure', label: 'Memory pressure' },
  { value: 'network_delay', label: 'Network delay' },
  { value: 'unavailable', label: 'Service unavailability (503)' },
];

function statusTextTone(status: 'healthy' | 'degraded' | 'down'): string {
  if (status === 'healthy') return 'text-emerald-700';
  if (status === 'degraded') return 'text-amber-700';
  return 'text-rose-700';
}

function statusStroke(status: 'healthy' | 'degraded' | 'down'): string {
  if (status === 'healthy') return '#334155';
  if (status === 'degraded') return '#d97706';
  return '#dc2626';
}

export function MicroservicesView() {
  const [status, setStatus] = useState<ClusterStatusResponse | null>(null);
  const [telemetry, setTelemetry] = useState<ClusterTelemetryResponse | null>(null);
  const [selectedService, setSelectedService] = useState<SimServiceName>('payment-service');
  const [selectedFault, setSelectedFault] = useState<SimFailureType>('db_failure');
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'traces' | 'logs' | 'incidents'>('traces');
  const [busy, setBusy] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadCluster = async () => {
    try {
      const [statusRes, telRes] = await Promise.all([
        fetch('/api/v1/cluster/status'),
        fetch('/api/v1/cluster/telemetry'),
      ]);
      if (!statusRes.ok || !telRes.ok) {
        throw new Error('Failed to load simulated microservice telemetry');
      }
      const nextStatus = (await statusRes.json()) as ClusterStatusResponse;
      const nextTelemetry = (await telRes.json()) as ClusterTelemetryResponse;
      setStatus(nextStatus);
      setTelemetry(nextTelemetry);
      setSelectedTraceId((prev) => prev ?? nextTelemetry.traces[0]?.traceId ?? null);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Cluster fetch failed');
    }
  };

  useEffect(() => {
    void loadCluster();
  }, []);

  const injectFault = async () => {
    setBusy('inject');
    setErrorMsg(null);
    try {
      const res = await fetch('/api/v1/cluster/fault', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ service: selectedService, failureType: selectedFault }),
      });
      if (!res.ok) throw new Error('Fault injection request failed');
      const data = (await res.json()) as {
        status: ClusterStatusResponse;
        telemetry: ClusterTelemetryResponse;
      };
      setStatus(data.status);
      setTelemetry(data.telemetry);
      setSelectedTraceId(data.telemetry.traces[0]?.traceId ?? null);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to inject fault');
    } finally {
      setBusy(null);
    }
  };

  const clearFaults = async (service?: SimServiceName) => {
    setBusy('clear');
    setErrorMsg(null);
    try {
      const res = await fetch('/api/v1/cluster/fault/clear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(service ? { service } : {}),
      });
      if (!res.ok) throw new Error('Failed to clear fault state');
      const data = (await res.json()) as {
        status: ClusterStatusResponse;
        telemetry: ClusterTelemetryResponse;
      };
      setStatus(data.status);
      setTelemetry(data.telemetry);
      setSelectedTraceId(data.telemetry.traces[0]?.traceId ?? null);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to clear fault');
    } finally {
      setBusy(null);
    }
  };

  const sendTrafficBurst = async () => {
    setBusy('traffic');
    setErrorMsg(null);
    try {
      const res = await fetch('/api/v1/cluster/traffic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ count: 6 }),
      });
      if (!res.ok) throw new Error('Traffic generation request failed');
      const data = (await res.json()) as {
        status: ClusterStatusResponse;
        telemetry: ClusterTelemetryResponse;
      };
      setStatus(data.status);
      setTelemetry(data.telemetry);
      setSelectedTraceId(data.telemetry.traces[0]?.traceId ?? null);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to generate traffic');
    } finally {
      setBusy(null);
    }
  };

  const svcMap = new Map(status?.services.map((s) => [s.name, s]) ?? []);
  const selectedTrace: SimTrace | null =
    telemetry?.traces.find((t) => t.traceId === selectedTraceId) ?? telemetry?.traces[0] ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4 pb-5 border-b border-[#e5e2da]">
        <div className="max-w-2xl">
          <p className="text-xs font-medium text-[#2557a7]">
            Five simulated services running in this preview
          </p>
          <h1 className="text-3xl font-medium text-stone-900 mt-1">
            Microservices & telemetry pipeline
          </h1>
          <p className="text-sm text-stone-600 mt-1">
            Inject controlled failures into any e-commerce microservice to generate cascading latency, structured logs, distributed trace spans, and labeled incidents for Phase 3 ML training.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void sendTrafficBurst()}
            disabled={busy !== null}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-stone-900 hover:bg-stone-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Zap className="w-3.5 h-3.5" />
            {busy === 'traffic' ? 'Sending...' : 'Send 6 Checkout Traces'}
          </button>
          <button
            type="button"
            onClick={() => void clearFaults()}
            disabled={busy !== null}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-stone-800 bg-white hover:bg-stone-100 border border-[#d9d5cc] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset All Faults
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="px-4 py-3 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg">
          {errorMsg}
        </div>
      )}

      {/* Controlled Failure Injection Toolbar */}
      <section className="card-paper border border-[#e5e2da] rounded-xl p-5">
        <div className="flex flex-col md:flex-row md:items-end gap-4">
          <div className="flex-1 space-y-1.5">
            <label htmlFor="fault-service" className="block text-xs font-medium text-stone-700">
              Target microservice
            </label>
            <select
              id="fault-service"
              value={selectedService}
              onChange={(e) => setSelectedService(e.target.value as SimServiceName)}
              className="w-full px-3 py-2 text-sm bg-[#f5f3ed] border border-[#e5e2da] rounded-lg text-stone-900 focus:outline-none focus:border-blue-500"
            >
              {SERVICE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex-1 space-y-1.5">
            <label htmlFor="fault-type" className="block text-xs font-medium text-stone-700">
              Failure scenario
            </label>
            <select
              id="fault-type"
              value={selectedFault}
              onChange={(e) => setSelectedFault(e.target.value as SimFailureType)}
              className="w-full px-3 py-2 text-sm bg-[#f5f3ed] border border-[#e5e2da] rounded-lg text-stone-900 focus:outline-none focus:border-blue-500"
            >
              {FAULT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => void injectFault()}
            disabled={busy !== null}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-amber-600 hover:bg-amber-500 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <AlertTriangle className="w-4 h-4" />
            {busy === 'inject' ? 'Injecting...' : 'Inject Failure'}
          </button>
        </div>
      </section>

      {/* Topology + Time Series Split */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        {/* Service Dependency Graph */}
        <div className="xl:col-span-6 card-paper border border-[#e5e2da] rounded-xl p-5 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-semibold text-stone-900">Service dependency topology</h2>
              <p className="text-xs text-stone-600 mt-0.5">
                Live call graph across Order orchestrator, 4 downstream services, and PostgreSQL.
              </p>
            </div>
            <span className="text-xs font-mono text-stone-600 tabular-nums whitespace-nowrap">
              {status ? `${status.activeIncidentsCount} active` : '—'}
            </span>
          </div>

          <div className="flex-1 bg-[#f5f3ed] border border-[#e5e2da] rounded-lg p-2 flex items-center justify-center overflow-x-auto">
            <svg viewBox="0 0 600 280" className="w-full h-auto max-w-[600px]" role="img" aria-label="Microservice dependency topology diagram">
              {/* Edges */}
              {[
                { x1: 112, y1: 140, x2: 185, y2: 140, target: 'order-service' },
                { x1: 295, y1: 120, x2: 365, y2: 45, target: 'auth-service' },
                { x1: 295, y1: 132, x2: 365, y2: 110, target: 'product-service' },
                { x1: 295, y1: 148, x2: 365, y2: 175, target: 'payment-service' },
                { x1: 295, y1: 160, x2: 365, y2: 240, target: 'notification-service' },
              ].map((edge) => {
                const svc = svcMap.get(edge.target as SimServiceName);
                const st = svc?.status ?? 'healthy';
                return (
                  <line
                    key={edge.target}
                    x1={edge.x1}
                    y1={edge.y1}
                    x2={edge.x2}
                    y2={edge.y2}
                    stroke={statusStroke(st)}
                    strokeWidth={st === 'healthy' ? 1.5 : 2.5}
                    strokeDasharray={edge.target === 'notification-service' ? '4 4' : undefined}
                  />
                );
              })}

              {/* DB edges */}
              {['auth-service', 'product-service', 'payment-service'].map((name, i) => {
                const yMap = [45, 110, 175];
                const svc = svcMap.get(name as SimServiceName);
                const isDbDown = svc?.activeFault === 'db_failure';
                return (
                  <line
                    key={`db-${name}`}
                    x1={495}
                    y1={yMap[i]}
                    x2={520}
                    y2={110}
                    stroke={isDbDown ? '#b91c1c' : '#a8a29e'}
                    strokeWidth={isDbDown ? 2.2 : 1.3}
                  />
                );
              })}

              {/* Gateway node */}
              <g>
                <rect x="16" y="116" width="96" height="48" rx="8" fill="#ffffff" stroke="#d9d5cc" />
                <text x="64" y="138" textAnchor="middle" fill="#1c1917" fontSize="11" fontWeight="600">API Gateway</text>
                <text x="64" y="153" textAnchor="middle" fill="#78716c" fontSize="10" fontFamily="monospace">checkout</text>
              </g>

              {/* Order node */}
              {(() => {
                const svc = svcMap.get('order-service');
                const st = svc?.status ?? 'healthy';
                return (
                  <g>
                    <rect x="185" y="112" width="110" height="56" rx="8" fill="#ffffff" stroke={statusStroke(st)} strokeWidth="1.7" />
                    <text x="240" y="134" textAnchor="middle" fill="#1c1917" fontSize="11" fontWeight="600">order-service</text>
                    <text x="240" y="149" textAnchor="middle" fill="#78716c" fontSize="10" fontFamily="monospace">
                      {svc ? `${svc.lastLatencyMs} ms · ${st}` : 'loading'}
                    </text>
                  </g>
                );
              })()}

              {/* Downstream 4 nodes */}
              {[
                { name: 'auth-service', label: 'auth-service', y: 21 },
                { name: 'product-service', label: 'product-service', y: 86 },
                { name: 'payment-service', label: 'payment-service', y: 151 },
                { name: 'notification-service', label: 'notification-svc', y: 216 },
              ].map((node) => {
                const svc = svcMap.get(node.name as SimServiceName);
                const st = svc?.status ?? 'healthy';
                return (
                  <g key={node.name} onClick={() => setSelectedService(node.name as SimServiceName)} className="cursor-pointer">
                    <rect x="365" y={node.y} width="130" height="48" rx="8" fill="#ffffff" stroke={statusStroke(st)} strokeWidth="1.5" />
                    <text x="430" y={node.y + 20} textAnchor="middle" fill="#1c1917" fontSize="11" fontWeight="600">
                      {node.label}
                    </text>
                    <text x="430" y={node.y + 36} textAnchor="middle" fill={st === 'healthy' ? '#57534e' : st === 'degraded' ? '#b45309' : '#b91c1c'} fontSize="10" fontFamily="monospace">
                      {svc ? `${svc.lastLatencyMs} ms · ${st}` : '—'}
                    </text>
                  </g>
                );
              })}

              {/* Postgres DB node */}
              <g>
                <rect x="520" y="84" width="70" height="52" rx="8" fill="#faf9f6" stroke="#d9d5cc" />
                <text x="555" y="108" textAnchor="middle" fill="#1c1917" fontSize="10" fontWeight="600">Postgres</text>
                <text x="555" y="122" textAnchor="middle" fill="#78716c" fontSize="9" fontFamily="monospace">DB</text>
              </g>
            </svg>
          </div>
        </div>

        {/* Latency Time-Series Chart */}
        <div className="xl:col-span-6 card-paper border border-[#e5e2da] rounded-xl p-5 flex flex-col">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-stone-900">Checkout & payment latency trends</h2>
            <p className="text-xs text-stone-600 mt-0.5">
              Measured across traffic bursts in milliseconds (Order vs Payment service).
            </p>
          </div>

          <div className="flex-1 min-h-[240px]">
            <ResponsiveContainer width="100%" height={240}>
              <AreaChart data={telemetry?.metricSeries ?? []} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#ebe8e1" vertical={false} />
                <XAxis dataKey="time" tick={{ fill: '#78716c', fontSize: 11 }} axisLine={{ stroke: '#e5e2da' }} tickLine={false} />
                <YAxis tick={{ fill: '#78716c', fontSize: 11 }} axisLine={false} tickLine={false} unit=" ms" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    border: '1px solid #dfdacf',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#1c1917',
                  }}
                />
                <Area type="monotone" dataKey="orderLatencyMs" name="Order latency (ms)" stroke="#2557a7" fill="#292524" fillOpacity={0.14} strokeWidth={2} />
                <Area type="monotone" dataKey="paymentLatencyMs" name="Payment latency (ms)" stroke="#f59e0b" fill="#f59e0b" fillOpacity={0.1} strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Per-Service Metrics Table */}
      <section className="card-paper border border-[#e5e2da] rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#e5e2da] flex items-center justify-between">
          <h2 className="text-sm font-semibold text-stone-900">Microservice health & utilization</h2>
          <span className="text-xs font-mono text-stone-500">Ports 8001–8005</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#e5e2da] text-stone-600 bg-[#faf9f6]">
                <th className="py-2.5 px-5 whitespace-nowrap">Service</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">CPU</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Memory</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">API Latency</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">DB Latency</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Error Rate</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Status</th>
                <th className="py-2.5 px-5 text-right whitespace-nowrap">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#efece5] font-mono tabular-nums">
              {(status?.services ?? []).map((svc) => (
                <tr key={svc.name} className="hover:bg-white">
                  <td className="py-3 px-5">
                    <div className="text-stone-900 font-medium">{svc.name}</div>
                    <div className="text-[11px] font-sans text-stone-500">{svc.role}</div>
                  </td>
                  <td className="py-3 px-4 text-right text-stone-700">{svc.cpuPercent.toFixed(1)}%</td>
                  <td className="py-3 px-4 text-right text-stone-700">{svc.memoryPercent.toFixed(1)}%</td>
                  <td className="py-3 px-4 text-right text-stone-800">{svc.lastLatencyMs.toFixed(1)} ms</td>
                  <td className="py-3 px-4 text-right text-stone-700">{svc.lastDbLatencyMs.toFixed(1)} ms</td>
                  <td className={`py-3 px-4 text-right ${svc.errorRatePercent > 0 ? 'text-rose-700' : 'text-stone-600'}`}>
                    {svc.errorRatePercent.toFixed(1)}%
                  </td>
                  <td className={`py-3 px-4 whitespace-nowrap font-sans font-medium ${statusTextTone(svc.status)}`}>
                    {svc.status === 'healthy' ? 'Healthy' : svc.status === 'degraded' ? 'Degraded' : 'Down'}
                    {svc.activeFault ? ` · ${svc.activeFault}` : ''}
                  </td>
                  <td className="py-3 px-5 text-right whitespace-nowrap font-sans">
                    {svc.activeFault ? (
                      <button
                        type="button"
                        onClick={() => void clearFaults(svc.name)}
                        className="text-[#2557a7] hover:text-[#2557a7] font-medium cursor-pointer"
                      >
                        Clear fault
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setSelectedService(svc.name)}
                        className="text-stone-600 hover:text-stone-800 cursor-pointer"
                      >
                        Select
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Telemetry Inspector Tabs: Traces / Logs / Labeled Incidents */}
      <section className="card-paper border border-[#e5e2da] rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-[#e5e2da] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-[#f5f3ed] border border-[#e5e2da] rounded-lg">
            {[
              { id: 'traces', label: `Distributed Traces (${telemetry?.traces.length ?? 0})` },
              { id: 'logs', label: `Structured Logs (${telemetry?.logs.length ?? 0})` },
              { id: 'incidents', label: `Labeled Incidents (${telemetry?.incidents.length ?? 0})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as 'traces' | 'logs' | 'incidents')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === tab.id ? 'bg-stone-900 text-white' : 'text-stone-600 hover:text-stone-800'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadCluster()}
            className="inline-flex items-center gap-1.5 text-xs text-stone-600 hover:text-stone-900 cursor-pointer"
          >
            <Play className="w-3 h-3" />
            Refresh telemetry
          </button>
        </div>

        {activeTab === 'traces' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[#efece5]">
            <div className="lg:col-span-4 max-h-[340px] overflow-y-auto divide-y divide-[#efece5]">
              {(telemetry?.traces ?? []).map((trace) => {
                const active = trace.traceId === selectedTrace?.traceId;
                return (
                  <button
                    key={trace.traceId}
                    type="button"
                    onClick={() => setSelectedTraceId(trace.traceId)}
                    className={`w-full px-4 py-3 text-left transition-colors cursor-pointer ${
                      active ? 'bg-stone-900' : 'hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs font-mono">
                      <span className="text-stone-800">{trace.traceId}</span>
                      <span className={trace.status === 'ok' ? 'text-emerald-700' : 'text-rose-700'}>
                        {trace.status === 'ok' ? '200 OK' : 'Error'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-stone-500 mt-1 font-mono tabular-nums">
                      <span>{trace.sku} · {trace.spans.length} spans</span>
                      <span>{trace.totalDurationMs.toFixed(1)} ms</span>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="lg:col-span-8 p-5 space-y-3 bg-[#faf9f6]">
              {!selectedTrace ? (
                <p className="text-xs text-stone-500">Select a trace to inspect its span waterfall.</p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#e5e2da] text-xs font-mono">
                    <span className="text-stone-900">Trace {selectedTrace.traceId}</span>
                    <span className="text-stone-600 tabular-nums">
                      Total {selectedTrace.totalDurationMs.toFixed(1)} ms · {selectedTrace.spans.length} spans
                    </span>
                  </div>
                  <div className="space-y-2.5">
                    {selectedTrace.spans.map((span) => {
                      const denom = Math.max(selectedTrace.totalDurationMs, 1);
                      const leftPct = Math.min(92, (span.startOffsetMs / denom) * 100);
                      const widthPct = Math.max(4, Math.min(100 - leftPct, (span.durationMs / denom) * 100));
                      return (
                        <div key={span.spanId} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs font-mono">
                            <span className="text-stone-800 truncate">
                              {span.service} · <span className="text-stone-600">{span.operation}</span>
                            </span>
                            <span className={`shrink-0 tabular-nums ${span.status === 'ok' ? 'text-stone-700' : 'text-rose-700'}`}>
                              {span.httpStatus} · {span.durationMs.toFixed(1)} ms
                            </span>
                          </div>
                          <div className="h-3 rounded bg-[#faf9f6] overflow-hidden relative">
                            <div
                              style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                              className={`absolute top-0 bottom-0 rounded ${
                                span.status === 'ok' ? 'bg-blue-500/80' : 'bg-rose-500/85'
                              }`}
                            />
                          </div>
                          {span.errorMessage && (
                            <p className="text-[11px] font-mono text-rose-700">{span.errorMessage}</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {activeTab === 'logs' && (
          <div className="max-h-[340px] overflow-auto divide-y divide-[#efece5] bg-[#faf9f6] font-mono text-xs">
            {(telemetry?.logs ?? []).length === 0 ? (
              <p className="p-5 text-stone-500 font-sans">No warning or error logs emitted yet. Inject a failure to observe structured error logging.</p>
            ) : (
              (telemetry?.logs ?? []).map((log) => (
                <div key={log.id} className="px-5 py-2.5 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4 hover:bg-white">
                  <span className="text-stone-500 tabular-nums shrink-0">
                    {new Date(log.timestamp).toLocaleTimeString()}
                  </span>
                  <span
                    className={`w-16 shrink-0 font-semibold ${
                      log.level === 'CRITICAL' || log.level === 'ERROR'
                        ? 'text-rose-700'
                        : log.level === 'WARNING'
                          ? 'text-amber-700'
                          : 'text-[#2557a7]'
                    }`}
                  >
                    {log.level}
                  </span>
                  <span className="text-stone-700 shrink-0 w-36 truncate">{log.service}</span>
                  <span className="text-stone-800 flex-1">{log.message}</span>
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === 'incidents' && (
          <div className="overflow-x-auto">
            {(telemetry?.incidents ?? []).length === 0 ? (
              <p className="p-5 text-xs text-stone-500">
                No labeled incidents recorded yet. Inject a failure above to generate ground-truth labeled incidents for Phase 3 ML evaluation.
              </p>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#e5e2da] text-stone-600 bg-[#faf9f6]">
                    <th className="py-2.5 px-5">Incident ID</th>
                    <th className="py-2.5 px-4">Ground-Truth Root Cause</th>
                    <th className="py-2.5 px-4">Severity</th>
                    <th className="py-2.5 px-4">Affected Services</th>
                    <th className="py-2.5 px-5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#efece5] font-mono">
                  {(telemetry?.incidents ?? []).map((inc) => (
                    <tr key={inc.incidentId} className="hover:bg-white">
                      <td className="py-2.5 px-5 text-stone-800 whitespace-nowrap">{inc.incidentId}</td>
                      <td className="py-2.5 px-4 text-[#2557a7] whitespace-nowrap">{inc.groundTruthRootCause}</td>
                      <td className={`py-2.5 px-4 capitalize whitespace-nowrap ${inc.severity === 'critical' ? 'text-rose-700' : inc.severity === 'high' ? 'text-amber-700' : 'text-stone-700'}`}>
                        {inc.severity}
                      </td>
                      <td className="py-2.5 px-4 text-stone-600">{inc.affectedServices.join(', ')}</td>
                      <td className={`py-2.5 px-5 text-right capitalize whitespace-nowrap ${inc.status === 'active' ? 'text-amber-700' : 'text-emerald-700'}`}>
                        {inc.status}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
