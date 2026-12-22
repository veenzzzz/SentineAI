import { useCallback, useEffect, useState } from 'react';
import { jsPDF } from 'jspdf';
import { AlertTriangle, FileDown, RefreshCw } from 'lucide-react';
import type {
  AdvancedDetectionResponse,
  AdvancedEvaluationResponse,
  IncidentReportRecord,
  RecoveryStateResponse,
} from '../types';

function formatMetric(value: number | null, suffix = '', multiply = 1, decimals = 1): string {
  if (value === null) return '—';
  return `${(value * multiply).toFixed(decimals)}${suffix}`;
}

export function EvaluationReportsView() {
  const [evalData, setEvalData] = useState<AdvancedEvaluationResponse | null>(null);
  const [detection, setDetection] = useState<AdvancedDetectionResponse | null>(null);
  const [reports, setReports] = useState<IncidentReportRecord[]>([]);
  const [loading, setLoading] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [evRes, detRes, recRes] = await Promise.all([
        fetch('/api/v1/advanced/evaluation'),
        fetch('/api/v1/advanced/detection'),
        fetch('/api/v1/recovery/state'),
      ]);
      if (evRes.ok) {
        setEvalData((await evRes.json()) as AdvancedEvaluationResponse);
      }
      if (detRes.ok) {
        setDetection((await detRes.json()) as AdvancedDetectionResponse);
      }
      if (recRes.ok) {
        const state = (await recRes.json()) as RecoveryStateResponse;
        setReports(state.reports);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const exportPdf = (report: IncidentReportRecord) => {
    const doc = new jsPDF();
    let y = 18;

    const addSection = (heading: string, lines: string[]) => {
      if (y > 265) {
        doc.addPage();
        y = 18;
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.text(heading, 14, y);
      y += 6;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      for (const line of lines) {
        const wrapped = doc.splitTextToSize(line, 180) as string[];
        for (const wLine of wrapped) {
          if (y > 278) {
            doc.addPage();
            y = 18;
          }
          doc.text(wLine, 16, y);
          y += 5;
        }
      }
      y += 4;
    };

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.text(`SentinelAI Postmortem Report — ${report.incidentId}`, 14, y);
    y += 10;

    addSection('1. Incident Summary', [
      `Incident ID: ${report.incidentId}`,
      `Detected at: ${report.detectionTimestamp}`,
      `Severity: ${report.severity}`,
    ]);
    addSection('2. Affected Services', [
      report.affectedServices.length > 0 ? report.affectedServices.join(', ') : 'Not recorded',
    ]);
    addSection('3. Probable Root Cause', [
      `${report.probableRootCause} (confidence: ${(report.confidence * 100).toFixed(1)}%)`,
      `Uncertainty: ${report.uncertaintyNote}`,
    ]);
    addSection('4. Anomalous Metrics', [
      Object.entries(report.anomalousMetrics).length > 0
        ? Object.entries(report.anomalousMetrics)
            .map(([k, v]) => `${k}: ${String(v)}`)
            .join(' | ')
        : 'Not recorded',
    ]);
    addSection(
      '5. Log Evidence',
      report.logEvidence.length > 0
        ? report.logEvidence.map((l) => `[${l.level}] ${l.service}: ${l.message}`)
        : ['No error logs captured.'],
    );
    addSection(
      '6. Distributed Trace Evidence',
      report.traceEvidence.length > 0
        ? report.traceEvidence.map((t) => `${t.traceId} (${t.totalDurationMs} ms, ${t.status}, ${t.spansCount} spans)`)
        : ['No trace evidence captured.'],
    );
    addSection('7. Recovery Action', [report.recommendedRecovery]);
    addSection('8. Post-Recovery Verification Result', [
      `Verdict: ${report.verificationResult.verdict}`,
      report.verificationResult.summary,
      ...report.verificationResult.checks.map(
        (c) => `${c.metric}: ${c.before} -> ${c.after} (threshold <= ${c.threshold}) [${c.passed ? 'PASS' : 'FAIL'}]`,
      ),
    ]);
    addSection('9. Preventive Recommendations', [
      'Validate alert thresholds against adaptive historical baselines.',
      'Re-run isolated chaos scenarios and confirm automated verification passes.',
    ]);

    doc.save(`sentinel-postmortem-${report.incidentId}.pdf`);
  };

  const breachedThresholds = (detection?.adaptiveThresholds ?? []).filter((t) => t.breached);

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-[#e5e2da]">
        <div>
          <p className="text-xs font-medium text-[#2557a7]">
            Predictive warnings · Evaluation matrix · PDF postmortem export
          </p>
          <h1 className="text-3xl font-medium text-stone-900 mt-1">
            Reports &amp; evaluation
          </h1>
          <p className="text-sm text-stone-600 mt-1">
            Actual benchmark and session reliability metrics alongside adaptive thresholds, early-warning predictions, and downloadable PDF postmortems.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-stone-800 bg-white hover:bg-stone-100 border border-[#d9d5cc] rounded-lg cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          {loading ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>

      {/* 4 Evaluation Metric Domains */}
      <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
        <div className="card-paper border border-[#e5e2da] rounded-xl p-5 space-y-2.5">
          <h2 className="text-sm font-semibold text-stone-900">ML metrics</h2>
          <div className="space-y-1.5 text-xs font-mono tabular-nums">
            <div className="flex justify-between"><span className="text-stone-600">Precision</span><span className="text-stone-900">{evalData ? formatMetric(evalData.mlMetrics.precision, '%', 100) : '—'}</span></div>
            <div className="flex justify-between"><span className="text-stone-600">Recall</span><span className="text-stone-900">{evalData ? formatMetric(evalData.mlMetrics.recall, '%', 100) : '—'}</span></div>
            <div className="flex justify-between"><span className="text-stone-600">F1-score</span><span className="text-emerald-700">{evalData ? formatMetric(evalData.mlMetrics.f1, '%', 100) : '—'}</span></div>
            <div className="flex justify-between"><span className="text-stone-600">False-positive rate</span><span className="text-stone-800">{evalData ? formatMetric(evalData.mlMetrics.falsePositiveRate, '%', 100) : '—'}</span></div>
            <div className="flex justify-between"><span className="text-stone-600">Detection latency</span><span className="text-[#2557a7]">{evalData ? formatMetric(evalData.mlMetrics.detectionLatencyMs, ' ms', 1, 1) : '—'}</span></div>
          </div>
        </div>

        <div className="card-paper border border-[#e5e2da] rounded-xl p-5 space-y-2.5">
          <h2 className="text-sm font-semibold text-stone-900">Root cause metrics</h2>
          <div className="space-y-1.5 text-xs font-mono tabular-nums">
            <div className="flex justify-between"><span className="text-stone-600">Top-1 accuracy</span><span className="text-[#2557a7]">{evalData ? formatMetric(evalData.rootCauseMetrics.top1Accuracy, '%', 100) : '—'}</span></div>
            <div className="flex justify-between"><span className="text-stone-600">Top-3 accuracy</span><span className="text-stone-900">{evalData ? formatMetric(evalData.rootCauseMetrics.top3Accuracy, '%', 100) : '—'}</span></div>
            <div className="flex justify-between"><span className="text-stone-600">MRR</span><span className="text-[#2557a7]">{evalData ? evalData.rootCauseMetrics.mrr.toFixed(3) : '—'}</span></div>
            <div className="flex justify-between pt-1 border-t border-[#e5e2da]"><span className="text-stone-500">Baseline Top-1</span><span className="text-stone-600">{evalData ? formatMetric(evalData.naiveBaselineMetrics.top1Accuracy, '%', 100) : '—'}</span></div>
            <div className="flex justify-between"><span className="text-stone-500">Baseline MRR</span><span className="text-stone-600">{evalData ? evalData.naiveBaselineMetrics.mrr.toFixed(3) : '—'}</span></div>
          </div>
        </div>

        <div className="card-paper border border-[#e5e2da] rounded-xl p-5 space-y-2.5">
          <h2 className="text-sm font-semibold text-stone-900">Agent metrics</h2>
          <div className="space-y-1.5 text-xs font-mono tabular-nums">
            <div className="flex justify-between"><span className="text-stone-600">Completion rate</span><span className="text-emerald-700">{evalData ? formatMetric(evalData.agentMetrics.investigationCompletionRate, '%', 100, 0) : '—'}</span></div>
            <div className="flex justify-between"><span className="text-stone-600">Tool success rate</span><span className="text-stone-900">{evalData ? formatMetric(evalData.agentMetrics.toolExecutionSuccessRate, '%', 100) : '—'}</span></div>
            <div className="flex justify-between"><span className="text-stone-600">Evidence coverage</span><span className="text-stone-900">{evalData ? formatMetric(evalData.agentMetrics.evidenceCoverage, '%', 100, 0) : '—'}</span></div>
            <div className="flex justify-between"><span className="text-stone-600">Unsupported rate</span><span className="text-emerald-700">{evalData ? formatMetric(evalData.agentMetrics.unsupportedConclusionRate, '%', 100) : '—'}</span></div>
            <div className="flex justify-between"><span className="text-stone-600">Runs recorded</span><span className="text-stone-800">{evalData?.agentMetrics.totalInvestigations ?? 0}</span></div>
          </div>
        </div>

        <div className="card-paper border border-[#e5e2da] rounded-xl p-5 space-y-2.5">
          <h2 className="text-sm font-semibold text-stone-900">Recovery metrics</h2>
          <div className="space-y-1.5 text-xs font-mono tabular-nums">
            <div className="flex justify-between"><span className="text-stone-600">Recovery success</span><span className="text-emerald-700">{evalData ? formatMetric(evalData.recoveryMetrics.recoverySuccessRate, '%', 100, 0) : '—'}</span></div>
            <div className="flex justify-between"><span className="text-stone-600">Verification pass</span><span className="text-emerald-700">{evalData ? formatMetric(evalData.recoveryMetrics.verificationSuccessRate, '%', 100, 0) : '—'}</span></div>
            <div className="flex justify-between"><span className="text-stone-600">MTTD</span><span className="text-stone-900">{evalData ? formatMetric(evalData.recoveryMetrics.mttdSeconds, ' s', 1, 1) : '—'}</span></div>
            <div className="flex justify-between"><span className="text-stone-600">MTTR</span><span className="text-[#2557a7]">{evalData ? formatMetric(evalData.recoveryMetrics.mttrSeconds, ' s', 1, 1) : '—'}</span></div>
            <div className="flex justify-between"><span className="text-stone-600">Proposals executed</span><span className="text-stone-800">{evalData?.recoveryMetrics.approvedExecuted ?? 0}</span></div>
          </div>
        </div>
      </section>

      {evalData && (
        <p className="text-xs text-stone-500">{evalData.provenanceNote}</p>
      )}

      {/* Predictive Early Warnings vs Confirmed Incidents + Adaptive Thresholds */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-6 card-paper border border-[#e5e2da] rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-stone-900">Predictive early warnings</h2>
            <span className="text-xs font-mono text-stone-600">
              Confirmed incidents: {detection?.confirmedIncidentsCount ?? 0}
            </span>
          </div>
          <p className="text-xs text-stone-600">
            Forecasts are strictly labeled as predictions — distinct from confirmed active incidents.
          </p>
          {(detection?.predictions ?? []).length === 0 ? (
            <p className="text-xs text-stone-500 py-4">No early degradation warnings forecasted at baseline.</p>
          ) : (
            <div className="space-y-2">
              {detection!.predictions.map((w) => (
                <div key={w.warningId} className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between font-mono">
                    <span className="inline-flex items-center gap-1.5 text-amber-800 font-semibold">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      PREDICTION · {w.service}
                    </span>
                    <span className="text-amber-700">{w.predictedSeverity}</span>
                  </div>
                  <p className="text-stone-800">{w.earlyWarning}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="xl:col-span-6 card-paper border border-[#e5e2da] rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-stone-900">Adaptive thresholds &amp; log anomalies</h2>
            <span className="text-xs font-mono text-stone-600">
              Traffic: {detection?.trafficAnomaly.status ?? 'nominal'}
            </span>
          </div>
          <p className="text-xs text-stone-600">
            Dynamic upper bounds derived from baseline + observed cluster volatility.
          </p>
          <div className="space-y-2 text-xs font-mono tabular-nums">
            <div className="flex justify-between text-stone-700">
              <span>Adaptive bounds breached</span>
              <span className={breachedThresholds.length > 0 ? 'text-rose-700' : 'text-emerald-700'}>
                {breachedThresholds.length} / {detection?.adaptiveThresholds.length ?? 0}
              </span>
            </div>
            {(detection?.logAnomalies ?? []).slice(0, 4).map((la, i) => (
              <div key={i} className="bg-[#faf9f6] border border-[#e5e2da] rounded px-3 py-2 flex justify-between gap-2">
                <span className="text-stone-700 truncate">{la.service}: {la.pattern}</span>
                <span className="text-amber-700 shrink-0">×{la.count}</span>
              </div>
            ))}
            {(detection?.logAnomalies ?? []).length === 0 && (
              <p className="text-stone-500 py-2">No grouped log anomaly bursts detected.</p>
            )}
          </div>
        </div>
      </section>

      {/* Automated PDF Postmortem Reports */}
      <section className="card-paper border border-[#e5e2da] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#e5e2da]">
          <h2 className="text-sm font-semibold text-stone-900">Automated PDF postmortem reports</h2>
          <p className="text-xs text-stone-600 mt-0.5">
            Download a clean PDF postmortem from any verified incident report.
          </p>
        </div>

        <div className="divide-y divide-[#efece5]">
          {reports.length === 0 ? (
            <p className="text-xs text-stone-500 p-6 text-center">
              No verified incident reports available yet. Approve a recovery in the Recovery tab to unlock PDF export.
            </p>
          ) : (
            reports.map((report) => (
              <div key={report.incidentId} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1 text-xs">
                  <div className="flex items-center gap-2 font-mono">
                    <span className="text-sm font-semibold text-stone-900">{report.incidentId}</span>
                    <span className={report.verificationResult.verdict === 'resolved' ? 'text-emerald-700' : 'text-rose-700'}>
                      {report.verificationResult.verdict}
                    </span>
                  </div>
                  <p className="text-stone-600">
                    Root cause: <span className="font-mono text-stone-800">{report.probableRootCause}</span> · Affected: {report.affectedServices.join(', ')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => exportPdf(report)}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  Download PDF
                </button>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
