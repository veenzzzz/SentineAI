import { useEffect, useState } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3, CheckCircle2, RefreshCw } from 'lucide-react';
import type { MlAnalysisResponse, MlBenchmarkResponse, NavSection } from '../types';

interface MlEngineViewProps {
  onNavigate: (section: NavSection, filePath?: string) => void;
}

export function MlEngineView({ onNavigate }: MlEngineViewProps) {
  const [analysis, setAnalysis] = useState<MlAnalysisResponse | null>(null);
  const [benchmark, setBenchmark] = useState<MlBenchmarkResponse | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const runLiveAnalysis = async () => {
    setBusy('analyze');
    setErrorMsg(null);
    try {
      const res = await fetch('/api/v1/ml/analyze');
      if (!res.ok) throw new Error(`ML analysis failed (${res.status})`);
      setAnalysis((await res.json()) as MlAnalysisResponse);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to run ML analysis');
    } finally {
      setBusy(null);
    }
  };

  const runBenchmark = async () => {
    setBusy('benchmark');
    setErrorMsg(null);
    try {
      const res = await fetch('/api/v1/ml/evaluate', { method: 'POST' });
      if (!res.ok) throw new Error(`Benchmark failed (${res.status})`);
      setBenchmark((await res.json()) as MlBenchmarkResponse);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to run benchmark');
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    void runLiveAnalysis();
  }, []);

  const topCandidate = analysis?.rootCauseRanking[0] ?? null;
  const anomalyCount = analysis?.servicePredictions.filter((p) => p.isAnomaly).length ?? 0;
  const forecastAnomalies = analysis?.timeSeriesForecast.filter((p) => p.isAnomaly).length ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4 pb-5 border-b border-[#e5e2da]">
        <div className="max-w-2xl">
          <p className="text-xs font-medium text-[#2557a7]">
            Live signals, forecasts & root-cause scoring
          </p>
          <h1 className="text-3xl font-medium text-stone-900 mt-1">
            ML intelligence engine
          </h1>
          <p className="text-sm text-stone-600 mt-1">
            Live statistical scoring runs directly against your simulated microservice telemetry. The downloadable repository also includes scikit-learn Isolation Forest and XGBoost training modules.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void runLiveAnalysis()}
            disabled={busy !== null}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-stone-800 bg-white hover:bg-stone-100 border border-[#d9d5cc] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {busy === 'analyze' ? 'Analyzing...' : 'Refresh Live Analysis'}
          </button>
          <button
            type="button"
            onClick={() => void runBenchmark()}
            disabled={busy !== null}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-stone-900 hover:bg-stone-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <BarChart3 className="w-3.5 h-3.5" />
            {busy === 'benchmark' ? 'Evaluating...' : 'Run 35-Scenario Benchmark'}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="px-4 py-3 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg">
          {errorMsg}
        </div>
      )}

      {/* Live ML Summary Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 border border-[#e5e2da] rounded-xl card-paper divide-y sm:divide-y-0 sm:divide-x divide-[#efece5] overflow-hidden">
        <div className="p-5 space-y-1.5">
          <p className="text-xs font-medium text-stone-600">Anomalous services</p>
          <p className={`text-2xl font-semibold tabular-nums ${anomalyCount > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
            {anomalyCount} / {analysis?.servicePredictions.length ?? 5}
          </p>
          <p className="text-xs text-stone-500 font-mono">Threshold score &ge; 0.42</p>
        </div>

        <div className="p-5 space-y-1.5">
          <p className="text-xs font-medium text-stone-600">Top-ranked root cause</p>
          <p className="text-lg font-semibold font-mono text-stone-900 truncate">
            {topCandidate && topCandidate.score >= 0.42 ? topCandidate.service : 'None (Nominal)'}
          </p>
          <p className="text-xs text-stone-500 font-mono tabular-nums">
            {topCandidate ? `Score ${topCandidate.score.toFixed(3)} · ${topCandidate.predictedCategory}` : '—'}
          </p>
        </div>

        <div className="p-5 space-y-1.5">
          <p className="text-xs font-medium text-stone-600">Ground-truth match</p>
          <p className={`text-2xl font-semibold ${analysis?.top1Match === true ? 'text-emerald-700' : analysis?.top1Match === false ? 'text-rose-700' : 'text-stone-700'}`}>
            {analysis?.top1Match === true ? 'Top-1 Hit' : analysis?.top1Match === false ? 'Mismatch' : 'No active fault'}
          </p>
          <p className="text-xs text-stone-500 font-mono truncate">
            {analysis?.activeGroundTruth ? analysis.activeGroundTruth.groundTruthRootCause : 'Inject fault in Microservices'}
          </p>
        </div>

        <div className="p-5 space-y-1.5">
          <p className="text-xs font-medium text-stone-600">Forecast residual outliers</p>
          <p className={`text-2xl font-semibold tabular-nums ${forecastAnomalies > 0 ? 'text-amber-700' : 'text-stone-900'}`}>
            {forecastAnomalies}
          </p>
          <p className="text-xs text-stone-500 font-mono">Holt linear smoothing + MAD</p>
        </div>
      </section>

      {/* Forecast Chart + Root Cause Ranking Split */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        <div className="xl:col-span-7 card-paper border border-[#e5e2da] rounded-xl p-5 flex flex-col">
          <div className="mb-4 flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-stone-900">Actual vs. forecasted order latency</h2>
              <p className="text-xs text-stone-600 mt-0.5">
                One-step-ahead Holt exponential smoothing with adaptive upper bound.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('services')}
              className="text-xs text-[#2557a7] hover:text-[#2557a7] font-medium whitespace-nowrap cursor-pointer"
            >
              Inject fault &rarr;
            </button>
          </div>

          <div className="flex-1 min-h-[250px]">
            <ResponsiveContainer width="100%" height={250}>
              <ComposedChart data={analysis?.timeSeriesForecast ?? []} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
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
                <Area type="monotone" dataKey="upperBound" name="Upper bound (ms)" stroke="rgba(148,163,184,0.25)" fill="#334155" fillOpacity={0.22} />
                <Line type="monotone" dataKey="forecast" name="Forecast (ms)" stroke="#60a5fa" strokeDasharray="4 4" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="actual" name="Actual (ms)" stroke="#f59e0b" strokeWidth={2} dot={{ r: 3 }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="xl:col-span-5 card-paper border border-[#e5e2da] rounded-xl p-5 flex flex-col">
          <h2 className="text-base font-semibold text-stone-900">Graph-based root cause ranking</h2>
          <p className="text-xs text-stone-600 mt-0.5 mb-4">
            Combines anomaly scores, correlated error logs, and cascade discounting across upstream/downstream edges.
          </p>

          <div className="divide-y divide-[#efece5] flex-1">
            {(analysis?.rootCauseRanking ?? []).map((item, idx) => (
              <div key={item.service} className="py-3 space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono font-medium text-stone-900">
                    #{idx + 1} · {item.service}
                  </span>
                  <span className={`font-mono tabular-nums font-semibold ${item.score >= 0.42 ? 'text-amber-700' : 'text-stone-600'}`}>
                    {item.score.toFixed(3)}
                  </span>
                </div>
                <p className="text-[11px] text-stone-600 leading-relaxed">
                  {item.evidence.join(' · ')}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Per-Service Anomaly Detection & Classification Table */}
      <section className="card-paper border border-[#e5e2da] rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#e5e2da] flex items-center justify-between">
          <h2 className="text-sm font-semibold text-stone-900">Anomaly detection & failure classification</h2>
          <button
            type="button"
            onClick={() => onNavigate('repository', 'ml_engine/anomaly_detector.py')}
            className="text-xs text-[#2557a7] hover:text-[#2557a7] font-medium cursor-pointer"
          >
            Inspect Python ML modules
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#e5e2da] text-stone-600 bg-[#faf9f6]">
                <th className="py-2.5 px-5">Service</th>
                <th className="py-2.5 px-4 text-right">Anomaly Score</th>
                <th className="py-2.5 px-4">State</th>
                <th className="py-2.5 px-4">Predicted Class</th>
                <th className="py-2.5 px-4 text-right">Confidence</th>
                <th className="py-2.5 px-5">Primary Feature Drivers</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#efece5]">
              {(analysis?.servicePredictions ?? []).map((pred) => (
                <tr key={pred.service} className="hover:bg-white">
                  <td className="py-3 px-5 font-mono text-stone-900 whitespace-nowrap">{pred.service}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-stone-800">
                    {pred.anomalyScore.toFixed(3)}
                  </td>
                  <td className={`py-3 px-4 font-medium whitespace-nowrap ${pred.isAnomaly ? 'text-amber-700' : 'text-emerald-700'}`}>
                    {pred.isAnomaly ? 'Anomaly' : 'Nominal'}
                  </td>
                  <td className="py-3 px-4 font-mono text-stone-800 capitalize whitespace-nowrap">
                    {pred.predictedCategory}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-stone-700">
                    {(pred.categoryConfidence * 100).toFixed(1)}%
                  </td>
                  <td className="py-3 px-5 text-stone-600">{pred.topDrivers.join(' · ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Evaluation Benchmark Report */}
      <section className="card-paper border border-[#e5e2da] rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-stone-900">Model & RCA evaluation benchmark</h2>
            <p className="text-xs text-stone-600 mt-0.5">
              Compares graph-based root cause ranking against a naive highest-error-rate baseline across 35 fault scenarios (5 services &times; 7 failure types).
            </p>
          </div>
          {benchmark && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap">
              <CheckCircle2 className="w-3.5 h-3.5" />
              {benchmark.scenariosEvaluated} scenarios evaluated
            </span>
          )}
        </div>

        {!benchmark ? (
          <p className="text-xs text-stone-500">
            Click &ldquo;Run 35-Scenario Benchmark&rdquo; to compute live Precision, Recall, F1, false-positive rate, Top-1, Top-3, and MRR metrics.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-4 rounded-lg bg-[#faf9f6] border border-[#e5e2da] space-y-2">
                <p className="text-xs font-medium text-stone-600">Anomaly detection</p>
                <div className="space-y-1 text-xs font-mono tabular-nums">
                  <div className="flex justify-between"><span className="text-stone-500">Precision</span><span className="text-stone-900">{(benchmark.anomalyDetection.precision * 100).toFixed(1)}%</span></div>
                  <div className="flex justify-between"><span className="text-stone-500">Recall</span><span className="text-stone-900">{(benchmark.anomalyDetection.recall * 100).toFixed(1)}%</span></div>
                  <div className="flex justify-between"><span className="text-stone-500">F1-score</span><span className="text-emerald-700">{(benchmark.anomalyDetection.f1 * 100).toFixed(1)}%</span></div>
                  <div className="flex justify-between"><span className="text-stone-500">False-positive rate</span><span className="text-stone-800">{(benchmark.anomalyDetection.falsePositiveRate * 100).toFixed(1)}%</span></div>
                </div>
              </div>

              <div className="p-4 rounded-lg bg-[#faf9f6] border border-[#e5e2da] space-y-2">
                <p className="text-xs font-medium text-stone-600">Graph RCA ranker</p>
                <div className="space-y-1 text-xs font-mono tabular-nums">
                  <div className="flex justify-between"><span className="text-stone-500">Top-1 accuracy</span><span className="text-emerald-700">{(benchmark.rootCauseAnalysis.graphRanker.top1Accuracy * 100).toFixed(1)}%</span></div>
                  <div className="flex justify-between"><span className="text-stone-500">Top-3 accuracy</span><span className="text-stone-900">{(benchmark.rootCauseAnalysis.graphRanker.top3Accuracy * 100).toFixed(1)}%</span></div>
                  <div className="flex justify-between"><span className="text-stone-500">MRR</span><span className="text-[#2557a7]">{benchmark.rootCauseAnalysis.graphRanker.mrr.toFixed(3)}</span></div>
                  <div className="flex justify-between"><span className="text-stone-500">Classifier accuracy</span><span className="text-stone-900">{(benchmark.failureClassification.accuracy * 100).toFixed(1)}%</span></div>
                </div>
              </div>

              <div className="p-4 rounded-lg bg-[#faf9f6] border border-[#e5e2da] space-y-2">
                <p className="text-xs font-medium text-stone-600">Naive error-rate baseline</p>
                <div className="space-y-1 text-xs font-mono tabular-nums">
                  <div className="flex justify-between"><span className="text-stone-500">Top-1 accuracy</span><span className="text-stone-700">{(benchmark.rootCauseAnalysis.naiveBaseline.top1Accuracy * 100).toFixed(1)}%</span></div>
                  <div className="flex justify-between"><span className="text-stone-500">Top-3 accuracy</span><span className="text-stone-700">{(benchmark.rootCauseAnalysis.naiveBaseline.top3Accuracy * 100).toFixed(1)}%</span></div>
                  <div className="flex justify-between"><span className="text-stone-500">MRR</span><span className="text-stone-700">{benchmark.rootCauseAnalysis.naiveBaseline.mrr.toFixed(3)}</span></div>
                  <div className="flex justify-between"><span className="text-stone-500">Top-1 gain vs baseline</span><span className="text-[#2557a7]">+{((benchmark.rootCauseAnalysis.graphRanker.top1Accuracy - benchmark.rootCauseAnalysis.naiveBaseline.top1Accuracy) * 100).toFixed(1)}%</span></div>
                </div>
              </div>
            </div>

            <div className="space-y-1 pt-2 border-t border-[#e5e2da]">
              <p className="text-xs font-medium text-stone-700">Documented limitations</p>
              <ul className="list-disc list-inside text-xs text-stone-600 space-y-1">
                {benchmark.limitations.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
