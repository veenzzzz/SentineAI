import { useEffect, useState } from 'react';
import { ArrowRight, Bot, CheckCircle2, Play } from 'lucide-react';
import type { InvestigationRun, NavSection } from '../types';

interface AgentsViewProps {
  onNavigate: (section: NavSection, filePath?: string) => void;
}

export function AgentsView({ onNavigate }: AgentsViewProps) {
  const [runs, setRuns] = useState<InvestigationRun[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busyMode, setBusyMode] = useState<'deterministic' | 'gemini' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/v1/agents/investigations')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { investigations?: InvestigationRun[] } | null) => {
        if (data?.investigations && data.investigations.length > 0) {
          setRuns(data.investigations);
          setSelectedId(data.investigations[0].investigationId);
        }
      })
      .catch(() => {});
  }, []);

  const launchInvestigation = async (useGemini: boolean) => {
    setBusyMode(useGemini ? 'gemini' : 'deterministic');
    setErrorMsg(null);
    try {
      const res = await fetch('/api/v1/agents/investigate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ useGemini }),
      });
      if (!res.ok) throw new Error(`Investigation failed (${res.status})`);
      const run = (await res.json()) as InvestigationRun;
      setRuns((prev) => [run, ...prev]);
      setSelectedId(run.investigationId);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Investigation execution failed');
    } finally {
      setBusyMode(null);
    }
  };

  const activeRun = runs.find((r) => r.investigationId === selectedId) ?? runs[0] ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4 pb-5 border-b border-[#e5e2da]">
        <div className="max-w-2xl">
          <p className="text-xs font-medium text-[#2557a7]">
            Five-step investigation with audit trail
          </p>
          <h1 className="text-3xl font-medium text-stone-900 mt-1">
            Multi-agent investigation activity
          </h1>
          <p className="text-sm text-stone-600 mt-1">
            Execute the 5-agent workflow (Coordinator, Log, Metrics, Dependency, Root Cause) over live cluster telemetry with read-only tool auditing and grounded evidence verification.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void launchInvestigation(false)}
            disabled={busyMode !== null}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-stone-800 bg-white hover:bg-stone-100 border border-[#d9d5cc] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            {busyMode === 'deterministic' ? 'Investigating...' : 'Run Deterministic Flow'}
          </button>
          <button
            type="button"
            onClick={() => void launchInvestigation(true)}
            disabled={busyMode !== null}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-stone-900 hover:bg-stone-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Bot className="w-3.5 h-3.5" />
            {busyMode === 'gemini' ? 'Synthesizing...' : 'Run with Gemini Reasoning'}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="px-4 py-3 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg">
          {errorMsg}
        </div>
      )}

      {/* Agentic AI Evaluation Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 border border-[#e5e2da] rounded-xl card-paper divide-y sm:divide-y-0 sm:divide-x divide-[#efece5] overflow-hidden">
        <div className="p-5 space-y-1">
          <p className="text-xs font-medium text-stone-600">Evidence coverage</p>
          <p className="text-2xl font-semibold text-emerald-700 tabular-nums">
            {activeRun ? `${(activeRun.evidenceCoverage * 100).toFixed(0)}%` : '—'}
          </p>
          <p className="text-xs text-stone-500">4 / 4 grounded tool sources</p>
        </div>

        <div className="p-5 space-y-1">
          <p className="text-xs font-medium text-stone-600">Tool execution success</p>
          <p className="text-2xl font-semibold text-stone-900 tabular-nums">
            {activeRun ? `${(activeRun.toolSuccessRate * 100).toFixed(1)}%` : '—'}
          </p>
          <p className="text-xs text-stone-500">
            {activeRun ? `${activeRun.toolAudit.length} tool call(s)` : 'Read-only allowlist'}
          </p>
        </div>

        <div className="p-5 space-y-1">
          <p className="text-xs font-medium text-stone-600">Unsupported claims</p>
          <p className={`text-2xl font-semibold tabular-nums ${activeRun && activeRun.unsupportedClaims > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
            {activeRun ? activeRun.unsupportedClaims : '—'}
          </p>
          <p className="text-xs text-stone-500">Verified against known services</p>
        </div>

        <div className="p-5 space-y-1">
          <p className="text-xs font-medium text-stone-600">Reasoning provenance</p>
          <p className="text-2xl font-semibold text-[#2557a7] capitalize">
            {activeRun ? activeRun.reasoningMode : 'Idle'}
          </p>
          <p className="text-xs text-stone-500">
            {activeRun?.top1Match === true
              ? 'Top-1 matched ground truth'
              : activeRun?.top1Match === false
                ? 'Top-1 missed ground truth'
                : 'No active labeled fault'}
          </p>
        </div>
      </section>

      {!activeRun ? (
        <div className="card-paper border border-dashed border-[#e5e2da] rounded-xl p-10 text-center space-y-2">
          <p className="text-sm font-medium text-stone-800">No investigation executed yet</p>
          <p className="text-xs text-stone-500 max-w-md mx-auto">
            Inject a fault in the Microservices tab (optional), then launch either the deterministic flow or Gemini-grounded reasoning to inspect step execution and the tool audit trail.
          </p>
        </div>
      ) : (
        <>
          {/* 5-Agent Pipeline Strip */}
          <section className="card-paper border border-[#e5e2da] rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-stone-900">
                Workflow trace · <span className="font-mono text-[#2557a7]">{activeRun.investigationId}</span>
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('repository', 'agents/workflow.py')}
                className="text-xs text-[#2557a7] hover:text-[#2557a7] font-medium cursor-pointer"
              >
                Inspect LangGraph workflow
              </button>
            </div>

            {activeRun.geminiNote && (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                {activeRun.geminiNote}
              </p>
            )}

            <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
              {activeRun.steps.map((step, idx) => (
                <div key={step.agent} className="relative p-3.5 rounded-lg bg-[#faf9f6] border border-[#e5e2da] space-y-1.5">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-mono text-stone-500">0{idx + 1}</span>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  </div>
                  <p className="text-xs font-semibold text-stone-900 leading-snug">{step.label}</p>
                  <p className="text-[11px] text-stone-600 leading-relaxed">{step.summary}</p>
                  <p className="text-[11px] font-mono text-stone-500 tabular-nums">{step.durationMs.toFixed(1)} ms</p>
                  {idx < activeRun.steps.length - 1 && (
                    <ArrowRight className="hidden md:block w-3.5 h-3.5 text-stone-400 absolute -right-2.5 top-1/2 -translate-y-1/2 z-10" />
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* Executive Summary + Ranked Hypotheses */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <div className="lg:col-span-5 card-paper border border-[#e5e2da] rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-semibold text-stone-900">Evidence-backed summary</h2>
              <p className="text-sm leading-relaxed text-stone-800">{activeRun.executiveSummary}</p>
              <div className="pt-3 border-t border-[#e5e2da] text-xs text-stone-500 space-y-1 font-mono">
                <p>Mode: {activeRun.reasoningMode}</p>
                <p>Started: {new Date(activeRun.startedAt).toLocaleTimeString()}</p>
                <p>Ground truth: {activeRun.activeGroundTruth?.groundTruthRootCause ?? 'none'}</p>
              </div>
            </div>

            <div className="lg:col-span-7 card-paper border border-[#e5e2da] rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-semibold text-stone-900">Ranked root cause hypotheses</h2>
              <div className="divide-y divide-[#efece5]">
                {activeRun.conclusions.map((c) => (
                  <div key={c.service} className="py-3 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-semibold text-stone-900">
                        #{c.rank} · {c.service} <span className="text-stone-600 font-normal">({c.category})</span>
                      </span>
                      <span className="font-mono tabular-nums text-[#2557a7] font-medium">
                        {(c.confidence * 100).toFixed(1)}% confidence
                      </span>
                    </div>
                    <p className="text-xs text-stone-700">{c.supportingEvidence.join(' · ')}</p>
                    <p className="text-[11px] text-stone-500">{c.uncertaintyNote}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Cross-Validation Between Agents */}
          <section className="card-paper border border-[#e5e2da] rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-stone-900">Inter-agent evidence cross-validation</h2>
            <p className="text-xs text-stone-600">
              Conclusions are cross-checked against independent tool outputs rather than accepted blindly from a single agent.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="bg-[#faf9f6] border border-[#e5e2da] rounded-lg p-3.5 space-y-1">
                <p className="font-mono text-stone-600">Tool audit coverage</p>
                <p className="font-medium text-emerald-700">
                  {activeRun.toolAudit.filter((t) => t.status === 'success').length} / {activeRun.toolAudit.length} read-only tools verified
                </p>
                <p className="text-[11px] text-stone-500">Logs, metrics, graph edges, and RCA ranker checked independently.</p>
              </div>
              <div className="bg-[#faf9f6] border border-[#e5e2da] rounded-lg p-3.5 space-y-1">
                <p className="font-mono text-stone-600">Grounding check</p>
                <p className={`font-medium ${activeRun.unsupportedClaims === 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {activeRun.unsupportedClaims === 0
                    ? 'Passed (0 unsupported claims)'
                    : `${activeRun.unsupportedClaims} unsupported service claim(s)`}
                </p>
                <p className="text-[11px] text-stone-500">Every cited service validated against active telemetry snapshot.</p>
              </div>
              <div className="bg-[#faf9f6] border border-[#e5e2da] rounded-lg p-3.5 space-y-1">
                <p className="font-mono text-stone-600">Cascade confirmation</p>
                <p className="font-medium text-[#2557a7]">
                  {activeRun.conclusions[0]
                    ? `#1 ${activeRun.conclusions[0].service} (${activeRun.conclusions[0].supportingEvidence.length} signals)`
                    : 'No fault hypothesis'}
                </p>
                <p className="text-[11px] text-stone-500">Upstream orchestrator discounted when child dependency degrades.</p>
              </div>
            </div>
          </section>

          {/* Immutable Tool Audit Trail */}
          <section className="card-paper border border-[#e5e2da] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#e5e2da] text-sm font-semibold text-stone-900">
              Tool execution audit trail ({activeRun.toolAudit.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#e5e2da] text-stone-600 bg-[#faf9f6]">
                    <th className="py-2.5 px-5 whitespace-nowrap">Agent</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Tool</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Status</th>
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">Duration</th>
                    <th className="py-2.5 px-5">Grounded output summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#efece5]">
                  {activeRun.toolAudit.map((entry) => (
                    <tr key={entry.id} className="hover:bg-white">
                      <td className="py-3 px-5 font-mono text-stone-700 whitespace-nowrap">{entry.agent}</td>
                      <td className="py-3 px-4 font-mono text-[#2557a7] whitespace-nowrap">{entry.toolName}</td>
                      <td className={`py-3 px-4 font-medium capitalize whitespace-nowrap ${entry.status === 'success' ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {entry.status}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-stone-600 whitespace-nowrap">
                        {entry.durationMs.toFixed(1)} ms
                      </td>
                      <td className="py-3 px-5 text-stone-700">{entry.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
