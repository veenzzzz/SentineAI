import '@xyflow/react/dist/style.css';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Background,
  Controls,
  MarkerType,
  ReactFlow,
  type Edge,
  type Node,
} from '@xyflow/react';
import { RefreshCw } from 'lucide-react';
import type { TopologyResponse } from '../types';

const NODE_POSITIONS: Record<string, { x: number; y: number }> = {
  gateway: { x: 20, y: 170 },
  'order-service': { x: 245, y: 170 },
  'auth-service': { x: 515, y: 20 },
  'product-service': { x: 515, y: 120 },
  'payment-service': { x: 515, y: 220 },
  'notification-service': { x: 515, y: 320 },
  'postgres-db': { x: 785, y: 120 },
};

export function TopologyView() {
  const [topology, setTopology] = useState<TopologyResponse | null>(null);
  const [selectedService, setSelectedService] = useState<string>('payment-service');
  const [loading, setLoading] = useState(false);

  const loadTopology = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/v1/advanced/topology');
      if (res.ok) {
        setTopology((await res.json()) as TopologyResponse);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTopology();
    const interval = setInterval(() => {
      void loadTopology();
    }, 6000);
    return () => clearInterval(interval);
  }, [loadTopology]);

  const { nodes, edges } = useMemo(() => {
    if (!topology) return { nodes: [] as Node[], edges: [] as Edge[] };
    const topRca = topology.probableRootCause && topology.probableRootCause.score >= 0.42
      ? topology.probableRootCause.service
      : null;

    const svcMap = new Map(topology.services.map((s) => [s.name, s]));
    const allIds = ['gateway', ...topology.services.map((s) => s.name), 'postgres-db'];

    const flowNodes: Node[] = allIds.map((id) => {
      const svc = svcMap.get(id as never);
      const isRoot = id === topRca;
      const isSelected = id === selectedService;
      const status = svc?.status ?? 'healthy';

      const borderColor = isRoot
        ? '#be123c'
        : status === 'down'
          ? '#b91c1c'
          : status === 'degraded'
            ? '#b45309'
            : isSelected
              ? '#1c1917'
              : '#d9d5cc';

      return {
        id,
        position: NODE_POSITIONS[id] ?? { x: 0, y: 0 },
        data: {
          label: (
            <div className="text-left space-y-0.5 px-1 py-0.5">
              <div className="text-[11.5px] font-mono font-medium text-stone-900 leading-tight">
                {id}
              </div>
              {svc ? (
                <div className="text-[10.5px] text-stone-500 font-mono tabular-nums">
                  {svc.status} · {svc.lastLatencyMs} ms
                </div>
              ) : (
                <div className="text-[10.5px] text-stone-400">
                  {id === 'gateway' ? 'Entry point' : 'Shared database'}
                </div>
              )}
              {isRoot && (
                <div className="text-[10px] font-medium text-rose-700 pt-0.5">
                  Likely source
                </div>
              )}
            </div>
          ),
        },
        style: {
          background: '#ffffff',
          border: `${isRoot || isSelected ? '2px' : '1px'} solid ${borderColor}`,
          borderRadius: '10px',
          width: 192,
          boxShadow: isRoot ? '0 2px 10px rgba(190,18,60,0.14)' : '0 1px 3px rgba(28,25,23,0.06)',
          color: '#1c1917',
          cursor: 'pointer',
        },
      };
    });

    const flowEdges: Edge[] = topology.edges.map((e, idx) => {
      const impacted = e.status === 'down' || e.status === 'degraded';
      const stroke = e.status === 'down' ? '#b91c1c' : e.status === 'degraded' ? '#b45309' : '#a8a29e';
      return {
        id: `e-${idx}-${e.source}-${e.target}`,
        source: e.source,
        target: e.target,
        animated: impacted,
        label: `${e.protocol} · ${e.avgLatencyMs}ms`,
        labelStyle: { fill: impacted ? '#92400e' : '#78716c', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' },
        labelBgStyle: { fill: '#faf9f6', fillOpacity: 0.94 },
        style: { stroke, strokeWidth: impacted ? 2 : 1.3 },
        markerEnd: { type: MarkerType.ArrowClosed, color: stroke },
      };
    });

    return { nodes: flowNodes, edges: flowEdges };
  }, [topology, selectedService]);

  const activeService = topology?.services.find((s) => s.name === selectedService);
  const activeRca = topology?.rootCauseRanking.find((r) => r.service === selectedService);
  const activeLogs = (topology?.logs ?? []).filter((l) => l.service === selectedService).slice(0, 4);
  const upstreamEdges = (topology?.edges ?? []).filter((e) => e.target === selectedService);
  const downstreamEdges = (topology?.edges ?? []).filter((e) => e.source === selectedService);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-[#e5e2da]">
        <div>
          <h1 className="text-3xl font-medium text-stone-900">Service map</h1>
          <p className="text-[14px] text-stone-600 mt-1">
            Click any box to see what calls it, what it depends on, and any recent error logs.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadTopology()}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-[12.5px] font-medium text-stone-700 bg-white hover:bg-stone-50 border border-[#d9d5cc] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        <div className="xl:col-span-8 bg-[#faf9f6] border border-[#e5e2da] rounded-xl overflow-hidden h-[440px]">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            fitView
            onNodeClick={(_event, node) => setSelectedService(node.id)}
            proOptions={{ hideAttribution: true }}
          >
            <Background color="#e5e2da" gap={22} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>

        <div className="xl:col-span-4 card-paper rounded-xl p-5 flex flex-col gap-4">
          <div className="border-b border-[#efece5] pb-3">
            <p className="text-[12px] text-stone-500">Selected</p>
            <h2 className="text-[15px] font-mono font-medium text-stone-900 mt-0.5">{selectedService}</h2>
            {activeService && (
              <p className="text-[12.5px] text-stone-500 mt-1">{activeService.role}</p>
            )}
          </div>

          {activeService ? (
            <div className="grid grid-cols-2 gap-3 text-[12px] tabular-nums">
              <div>
                <p className="text-stone-500">Status</p>
                <p className={`font-medium capitalize ${activeService.status === 'healthy' ? 'text-emerald-700' : activeService.status === 'down' ? 'text-rose-700' : 'text-amber-700'}`}>
                  {activeService.status}
                </p>
              </div>
              <div>
                <p className="text-stone-500">Errors</p>
                <p className="text-stone-900 font-mono">{activeService.errorRatePercent}%</p>
              </div>
              <div>
                <p className="text-stone-500">API / DB time</p>
                <p className="text-stone-900 font-mono">{activeService.lastLatencyMs} / {activeService.lastDbLatencyMs} ms</p>
              </div>
              <div>
                <p className="text-stone-500">CPU / Memory</p>
                <p className="text-stone-900 font-mono">{activeService.cpuPercent}% / {activeService.memoryPercent}%</p>
              </div>
            </div>
          ) : (
            <p className="text-[12.5px] text-stone-500">Shared node. Pick one of the five services to inspect its numbers.</p>
          )}

          {activeRca && (
            <div className="border-t border-[#efece5] pt-3 space-y-1.5">
              <p className="text-[12.5px] font-medium text-stone-800">
                Root-cause score: <span className="font-mono text-[#2557a7]">{activeRca.score.toFixed(2)}</span> ({activeRca.predictedCategory})
              </p>
              <ul className="space-y-1 text-[12px] text-stone-600">
                {activeRca.evidence.map((ev, i) => (
                  <li key={i}>• {ev}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="border-t border-[#efece5] pt-3 text-[12px] space-y-1">
            <p className="text-stone-500">
              Called by: <span className="font-mono text-stone-800">{upstreamEdges.map((e) => e.source).join(', ') || 'none'}</span>
            </p>
            <p className="text-stone-500">
              Calls: <span className="font-mono text-stone-800">{downstreamEdges.map((e) => e.target).join(', ') || 'none'}</span>
            </p>
          </div>

          <div className="border-t border-[#efece5] pt-3 space-y-1.5 flex-1">
            <p className="text-[12px] font-medium text-stone-700">Recent logs</p>
            {activeLogs.length === 0 ? (
              <p className="text-[12px] text-stone-500">All quiet on this service.</p>
            ) : (
              activeLogs.map((log) => (
                <div key={log.id} className="text-[11px] font-mono text-stone-700 bg-[#faf9f6] border border-[#ebe8e1] rounded px-2.5 py-1.5">
                  <span className={log.level === 'CRITICAL' || log.level === 'ERROR' ? 'text-rose-700 font-medium' : 'text-amber-700 font-medium'}>
                    [{log.level}]
                  </span>{' '}
                  {log.message}
                </div>
              ))
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
