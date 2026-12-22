import { useEffect, useState } from 'react';
import { Check, CheckCircle2, Copy, ShieldAlert, XCircle } from 'lucide-react';
import type { IncidentReportRecord, NavSection, RecoveryStateResponse } from '../types';

interface RecoveryViewProps {
  onNavigate: (section: NavSection, filePath?: string) => void;
}

export function RecoveryView({ onNavigate }: RecoveryViewProps) {
  const [state, setState] = useState<RecoveryStateResponse | null>(null);
  const [approver, setApprover] = useState('oncall-engineer');
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [copiedReport, setCopiedReport] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadState = async () => {
    try {
      const res = await fetch('/api/v1/recovery/state');
      if (!res.ok) throw new Error('Failed to load recovery state');
      const data = (await res.json()) as RecoveryStateResponse;
      setState(data);
      if (data.reports.length > 0 && !selectedReportId) {
        setSelectedReportId(data.reports[0].incidentId);
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to fetch recovery state');
    }
  };

  useEffect(() => {
    void loadState();
  }, []);

  const createProposal = async () => {
    setBusy('propose');
    setErrorMsg(null);
    try {
      const res = await fetch('/api/v1/recovery/propose', { method: 'POST' });
      if (!res.ok) throw new Error('Failed to create recovery proposal');
      const data = (await res.json()) as { state: RecoveryStateResponse };
      setState(data.state);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Proposal failed');
    } finally {
      setBusy(null);
    }
  };

  const approveProposal = async (proposalId: string) => {
    setBusy(proposalId);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/v1/recovery/${encodeURIComponent(proposalId)}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approver }),
      });
      if (!res.ok) throw new Error('Approval execution failed');
      const data = (await res.json()) as {
        report: IncidentReportRecord;
        state: RecoveryStateResponse;
      };
      setState(data.state);
      setSelectedReportId(data.report.incidentId);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Approval failed');
    } finally {
      setBusy(null);
    }
  };

  const rejectProposal = async (proposalId: string) => {
    setBusy(proposalId);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/v1/recovery/${encodeURIComponent(proposalId)}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Rejected during human approval gate review.' }),
      });
      if (!res.ok) throw new Error('Rejection request failed');
      const data = (await res.json()) as { state: RecoveryStateResponse };
      setState(data.state);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Rejection failed');
    } finally {
      setBusy(null);
    }
  };

  const activeReport =
    state?.reports.find((r) => r.incidentId === selectedReportId) ?? state?.reports[0] ?? null;

  const copyReportJson = async () => {
    if (!activeReport) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(activeReport, null, 2));
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 1800);
    } catch {
      setCopiedReport(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4 pb-5 border-b border-[#e5e2da]">
        <div className="max-w-2xl">
          <p className="text-xs font-medium text-[#2557a7]">
            Review & approve fixes before anything runs
          </p>
          <h1 className="text-3xl font-medium text-stone-900 mt-1">
            Recovery approval & incident reports
          </h1>
          <p className="text-sm text-stone-600 mt-1">
            Generate allowlisted corrective actions from live telemetry, require explicit human sign-off before execution, verify post-recovery metrics against baseline thresholds, and inspect 11-field incident reports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <input
            type="text"
            value={approver}
            onChange={(e) => setApprover(e.target.value)}
            placeholder="Approver ID"
            aria-label="Approver identifier"
            className="w-40 px-3 py-2 text-xs font-mono card-paper border border-[#e5e2da] rounded-lg text-stone-800 focus:outline-none focus:border-blue-500"
          />
          <button
            type="button"
            onClick={() => void createProposal()}
            disabled={busy !== null}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-stone-900 hover:bg-stone-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            {busy === 'propose' ? 'Analyzing...' : 'Propose Recovery'}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="px-4 py-3 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg">
          {errorMsg}
        </div>
      )}

      {/* Summary Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-3 border border-[#e5e2da] rounded-xl card-paper divide-y sm:divide-y-0 sm:divide-x divide-[#efece5] overflow-hidden">
        <div className="p-5 space-y-1">
          <p className="text-xs font-medium text-stone-600">Pending human approvals</p>
          <p className={`text-2xl font-semibold tabular-nums ${(state?.pendingApprovalCount ?? 0) > 0 ? 'text-amber-700' : 'text-stone-900'}`}>
            {state?.pendingApprovalCount ?? 0}
          </p>
          <p className="text-xs text-stone-500">Execution blocked until approved</p>
        </div>

        <div className="p-5 space-y-1">
          <p className="text-xs font-medium text-stone-600">Verification success rate</p>
          <p className="text-2xl font-semibold text-emerald-700 tabular-nums">
            {state?.verificationSuccessRate != null ? `${(state.verificationSuccessRate * 100).toFixed(0)}%` : '—'}
          </p>
          <p className="text-xs text-stone-500">Post-recovery threshold checks</p>
        </div>

        <div className="p-5 space-y-1">
          <p className="text-xs font-medium text-stone-600">Generated incident reports</p>
          <p className="text-2xl font-semibold text-stone-900 tabular-nums">
            {state?.reports.length ?? 0}
          </p>
          <p className="text-xs text-stone-500">11 structured report fields</p>
        </div>
      </section>

      {/* Proposals Queue */}
      <section className="card-paper border border-[#e5e2da] rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#e5e2da] flex items-center justify-between">
          <h2 className="text-sm font-semibold text-stone-900">Human approval queue</h2>
          <button
            type="button"
            onClick={() => onNavigate('repository', 'agents/recovery.py')}
            className="text-xs text-[#2557a7] hover:text-[#2557a7] font-medium cursor-pointer"
          >
            Inspect approval gate code
          </button>
        </div>

        {(state?.proposals ?? []).length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <p className="text-sm font-medium text-stone-800">No recovery proposals created yet</p>
            <p className="text-xs text-stone-500">
              Inject a failure in Microservices, then click &ldquo;Propose Recovery&rdquo; to generate an allowlisted remediation plan awaiting your approval.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#efece5]">
            {state!.proposals.map((prop) => (
              <div key={prop.proposalId} className="p-5 space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                      <span className="text-stone-900 font-semibold">{prop.proposalId}</span>
                      <span className="text-stone-500">·</span>
                      <span className="text-[#2557a7]">{prop.targetService}</span>
                      <span className="text-stone-500">·</span>
                      <span className={prop.riskLevel === 'high' ? 'text-rose-700' : prop.riskLevel === 'medium' ? 'text-amber-700' : 'text-emerald-700'}>
                        {prop.riskLevel} risk
                      </span>
                      <span className="text-stone-500">·</span>
                      <span className="capitalize text-stone-700">
                        {prop.status.replace('_', ' ')}
                      </span>
                    </div>
                    <p className="text-sm font-mono text-stone-800">{prop.action}</p>
                    <p className="text-xs text-stone-600">{prop.description}</p>
                    <p className="text-[11px] text-stone-500">Rollback plan: {prop.rollbackPlan}</p>
                  </div>

                  {prop.status === 'awaiting_approval' ? (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void rejectProposal(prop.proposalId)}
                        disabled={busy !== null}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-stone-800 bg-stone-100 hover:bg-stone-100 border border-[#d9d5cc] rounded-lg cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5 text-rose-700" />
                        Reject
                      </button>
                      <button
                        type="button"
                        onClick={() => void approveProposal(prop.proposalId)}
                        disabled={busy !== null}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {busy === prop.proposalId ? 'Executing...' : 'Approve & Execute'}
                      </button>
                    </div>
                  ) : (
                    <div className="text-xs font-mono text-stone-600 shrink-0 text-right">
                      {prop.status === 'approved_executed' ? `Approved by ${prop.approvedBy}` : 'Rejected'}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Post-Recovery Verification & 11-Field Incident Report */}
      {activeReport && (
        <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
          <div className="xl:col-span-6 card-paper border border-[#e5e2da] rounded-xl overflow-hidden flex flex-col">
            <div className="px-5 py-3.5 border-b border-[#e5e2da] flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-stone-900">Post-recovery verification</h2>
                <p className="text-xs text-stone-600 mt-0.5">{activeReport.verificationResult.summary}</p>
              </div>
              <span
                className={`text-xs font-semibold capitalize whitespace-nowrap ${
                  activeReport.verificationResult.verdict === 'resolved' ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {activeReport.verificationResult.verdict}
              </span>
            </div>

            <div className="overflow-x-auto flex-1">
              <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                <thead>
                  <tr className="border-b border-[#e5e2da] text-stone-600 bg-[#faf9f6] font-sans">
                    <th className="py-2.5 px-5">Metric</th>
                    <th className="py-2.5 px-3 text-right">Before</th>
                    <th className="py-2.5 px-3 text-right">After</th>
                    <th className="py-2.5 px-3 text-right">Threshold</th>
                    <th className="py-2.5 px-5 text-right">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#efece5]">
                  {activeReport.verificationResult.checks.map((chk) => (
                    <tr key={chk.metric} className="hover:bg-white">
                      <td className="py-2.5 px-5 text-stone-700">{chk.metric}</td>
                      <td className="py-2.5 px-3 text-right text-stone-600">{chk.before.toFixed(1)}</td>
                      <td className="py-2.5 px-3 text-right text-stone-900">{chk.after.toFixed(1)}</td>
                      <td className="py-2.5 px-3 text-right text-stone-500">&le; {chk.threshold}</td>
                      <td className={`py-2.5 px-5 text-right font-sans font-medium ${chk.passed ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {chk.passed ? 'Pass' : 'Fail'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="xl:col-span-6 card-paper border border-[#e5e2da] rounded-xl overflow-hidden flex flex-col">
            <div className="px-5 py-3.5 border-b border-[#e5e2da] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-stone-900 truncate">
                  Incident report · <span className="font-mono text-[#2557a7]">{activeReport.incidentId}</span>
                </h2>
                <p className="text-xs text-stone-500 mt-0.5">
                  Root cause: {activeReport.probableRootCause} · {(activeReport.confidence * 100).toFixed(1)}% confidence
                </p>
              </div>
              <button
                type="button"
                onClick={() => void copyReportJson()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 hover:text-stone-900 bg-stone-100 hover:bg-stone-100 border border-[#d9d5cc] rounded-md whitespace-nowrap cursor-pointer"
              >
                {copiedReport ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedReport ? 'Copied' : 'Copy JSON'}
              </button>
            </div>
            <pre className="p-4 text-[11px] leading-5 font-mono text-stone-800 bg-[#faf9f6] overflow-auto max-h-[300px] flex-1">
              {JSON.stringify(activeReport, null, 2)}
            </pre>
          </div>
        </section>
      )}
    </div>
  );
}
