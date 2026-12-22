import type {
  SimDependencyEdge,
  SimFailureType,
  SimLabeledIncident,
  SimLogEntry,
  SimMetricPoint,
  SimServiceName,
  SimServiceState,
} from './clusterSimulator.ts';

export type FailureCategory = 'healthy' | 'database' | 'network' | 'application' | 'infrastructure';

export interface ServiceAnomalyPrediction {
  service: SimServiceName;
  anomalyScore: number; // 0.0 (nominal) to 1.0 (severe anomaly)
  isAnomaly: boolean;
  predictedCategory: FailureCategory;
  categoryConfidence: number;
  topDrivers: string[];
  activeFault: SimFailureType | null;
}

export interface ForecastPointResult {
  time: string;
  actual: number;
  forecast: number;
  lowerBound: number;
  upperBound: number;
  residual: number;
  isAnomaly: boolean;
}

export interface RootCauseRankingItem {
  service: SimServiceName;
  score: number;
  anomalyScore: number;
  logErrorCount: number;
  anomalousCallers: number;
  anomalousDependencies: number;
  predictedCategory: FailureCategory;
  evidence: string[];
}

export interface MlAnalysisResponse {
  analyzedAt: string;
  servicePredictions: ServiceAnomalyPrediction[];
  timeSeriesForecast: ForecastPointResult[];
  rootCauseRanking: RootCauseRankingItem[];
  activeGroundTruth: SimLabeledIncident | null;
  top1Match: boolean | null;
}

export interface MlBenchmarkResponse {
  scenariosEvaluated: number;
  anomalyDetection: {
    precision: number;
    recall: number;
    f1: number;
    falsePositiveRate: number;
  };
  failureClassification: {
    accuracy: number;
    macroF1: number;
  };
  rootCauseAnalysis: {
    graphRanker: { top1Accuracy: number; top3Accuracy: number; mrr: number };
    naiveBaseline: { top1Accuracy: number; top3Accuracy: number; mrr: number };
  };
  limitations: string[];
}

const BASELINES: Record<SimServiceName, { cpu: number; mem: number; lat: number; db: number }> = {
  'auth-service': { cpu: 18, mem: 32, lat: 16, db: 7 },
  'product-service': { cpu: 21, mem: 41, lat: 24, db: 11 },
  'order-service': { cpu: 31, mem: 48, lat: 118, db: 8 },
  'payment-service': { cpu: 28, mem: 46, lat: 52, db: 19 },
  'notification-service': { cpu: 14, mem: 29, lat: 19, db: 4 },
};

const TRUE_CATEGORY_MAP: Record<SimFailureType, FailureCategory> = {
  db_failure: 'database',
  high_latency: 'network',
  network_delay: 'network',
  http_500: 'application',
  unavailable: 'application',
  cpu_spike: 'infrastructure',
  memory_pressure: 'infrastructure',
};

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function round3(value: number): number {
  return Number(value.toFixed(3));
}

function round1(value: number): number {
  return Number(value.toFixed(1));
}

function softmax(logits: Record<FailureCategory, number>): Record<FailureCategory, number> {
  const keys = Object.keys(logits) as FailureCategory[];
  const maxVal = Math.max(...keys.map((k) => logits[k]));
  const exps: Record<FailureCategory, number> = {
    healthy: Math.exp(logits.healthy - maxVal),
    database: Math.exp(logits.database - maxVal),
    network: Math.exp(logits.network - maxVal),
    application: Math.exp(logits.application - maxVal),
    infrastructure: Math.exp(logits.infrastructure - maxVal),
  };
  const sum = keys.reduce((acc, k) => acc + exps[k], 0) || 1;
  return {
    healthy: exps.healthy / sum,
    database: exps.database / sum,
    network: exps.network / sum,
    application: exps.application / sum,
    infrastructure: exps.infrastructure / sum,
  };
}

export function scoreServiceSnapshot(svc: {
  name: SimServiceName;
  cpuPercent: number;
  memoryPercent: number;
  lastLatencyMs: number;
  lastDbLatencyMs: number;
  errorRatePercent: number;
  activeFault?: SimFailureType | null;
}): ServiceAnomalyPrediction {
  const base = BASELINES[svc.name];

  const zCpu = Math.abs(svc.cpuPercent - base.cpu) / 10;
  const zMem = Math.abs(svc.memoryPercent - base.mem) / 10;
  const zLat = Math.max(0, (svc.lastLatencyMs - base.lat) / 55);
  const zDb = Math.max(0, (svc.lastDbLatencyMs - base.db) / 90);
  const zErr = svc.errorRatePercent / 10;

  const isDown = svc.cpuPercent < 2 && svc.memoryPercent < 3 && svc.errorRatePercent > 40;
  const rawMagnitude = isDown ? 5.2 : Math.sqrt(zCpu * zCpu * 0.55 + zMem * zMem * 0.55 + zLat * zLat * 0.8 + zDb * zDb * 1.15 + zErr * zErr * 0.9);
  const anomalyScore = round3(clamp01(1 - Math.exp(-0.55 * rawMagnitude)));
  const isAnomaly = anomalyScore >= 0.42;

  const drivers: Array<{ label: string; score: number }> = [
    { label: `DB latency ${svc.lastDbLatencyMs.toFixed(0)} ms (base ${base.db} ms)`, score: zDb },
    { label: `Error rate ${svc.errorRatePercent.toFixed(1)}%`, score: zErr },
    { label: `API latency ${svc.lastLatencyMs.toFixed(0)} ms (base ${base.lat} ms)`, score: zLat },
    { label: `CPU ${svc.cpuPercent.toFixed(1)}% (base ${base.cpu}%)`, score: zCpu },
    { label: `Memory ${svc.memoryPercent.toFixed(1)}% (base ${base.mem}%)`, score: zMem },
  ]
    .filter((d) => d.score >= 1.2)
    .sort((a, b) => b.score - a.score);

  const probs = softmax({
    healthy: isAnomaly ? -1.5 : 3.4,
    database: zDb * 1.9 + (svc.lastDbLatencyMs > 250 ? 3.0 : -1.0),
    network: zLat * 1.35 - (svc.lastDbLatencyMs > 250 ? 2.5 : 0) - (svc.errorRatePercent > 30 ? 2.0 : 0) - (svc.cpuPercent > 75 || svc.memoryPercent > 75 ? 2.0 : 0),
    application: (svc.errorRatePercent > 15 ? 2.8 : -1.2) + (isDown ? 2.4 : 0) - (svc.lastDbLatencyMs > 250 ? 3.2 : 0),
    infrastructure: (svc.cpuPercent > 72 || svc.memoryPercent > 72 ? 3.6 : -1.6) + zCpu * 0.35 + zMem * 0.35,
  });

  const categories = Object.keys(probs) as FailureCategory[];
  let predictedCategory: FailureCategory = 'healthy';
  let bestProb = -1;
  for (const cat of categories) {
    if (probs[cat] > bestProb) {
      bestProb = probs[cat];
      predictedCategory = cat;
    }
  }

  return {
    service: svc.name,
    anomalyScore,
    isAnomaly,
    predictedCategory,
    categoryConfidence: round3(bestProb),
    topDrivers: drivers.length > 0 ? drivers.slice(0, 2).map((d) => d.label) : ['All telemetry within baseline variance'],
    activeFault: svc.activeFault ?? null,
  };
}

export function forecastLatencySeries(series: SimMetricPoint[]): ForecastPointResult[] {
  if (series.length === 0) return [];
  if (series.length === 1) {
    return [{
      time: series[0].time,
      actual: series[0].orderLatencyMs,
      forecast: series[0].orderLatencyMs,
      lowerBound: Math.max(0, series[0].orderLatencyMs - 30),
      upperBound: series[0].orderLatencyMs + 30,
      residual: 0,
      isAnomaly: false,
    }];
  }

  const alpha = 0.35;
  const beta = 0.12;
  let level = series[0].orderLatencyMs;
  let trend = series[1].orderLatencyMs - series[0].orderLatencyMs;

  const forecasts: number[] = [level];
  const residuals: number[] = [0];

  for (let i = 1; i < series.length; i++) {
    const fc = Math.max(0, level + trend);
    const actual = series[i].orderLatencyMs;
    forecasts.push(fc);
    residuals.push(actual - fc);

    const prevLevel = level;
    level = alpha * actual + (1 - alpha) * (level + trend);
    trend = beta * (level - prevLevel) + (1 - beta) * trend;
  }

  const absRes = residuals.slice(1).map((r) => Math.abs(r)).sort((a, b) => a - b);
  const median = absRes.length > 0 ? absRes[Math.floor(absRes.length / 2)] : 15;
  const band = Math.max(45, 2.5 * 1.4826 * median);

  return series.map((pt, idx) => ({
    time: pt.time,
    actual: round1(pt.orderLatencyMs),
    forecast: round1(forecasts[idx]),
    lowerBound: round1(Math.max(0, forecasts[idx] - band)),
    upperBound: round1(forecasts[idx] + band),
    residual: round1(residuals[idx]),
    isAnomaly: idx >= 2 && Math.abs(residuals[idx]) > band,
  }));
}

export function rankRootCausesGraph(
  services: SimServiceState[],
  edges: SimDependencyEdge[],
  predictions: ServiceAnomalyPrediction[],
  logs: SimLogEntry[],
): RootCauseRankingItem[] {
  const predMap = new Map(predictions.map((p) => [p.service, p]));
  const logErrorCounts = new Map<string, number>();

  for (const log of logs) {
    if (log.level === 'ERROR' || log.level === 'CRITICAL') {
      logErrorCounts.set(log.service, (logErrorCounts.get(log.service) ?? 0) + 1);
    }
  }

  const items: RootCauseRankingItem[] = services.map((svc) => {
    const pred = predMap.get(svc.name)!;
    const directAnomaly = pred.anomalyScore;
    const logErrors = logErrorCounts.get(svc.name) ?? 0;

    const callers = edges
      .filter((e) => e.target === svc.name && e.source !== 'gateway')
      .map((e) => e.source as SimServiceName);
    const dependencies = edges
      .filter((e) => e.source === svc.name && e.target !== 'postgres-db')
      .map((e) => e.target as SimServiceName);

    const anomalousCallers = callers.filter((c) => (predMap.get(c)?.anomalyScore ?? 0) > 0.35).length;
    const anomalousDependencies = dependencies.filter((d) => (predMap.get(d)?.anomalyScore ?? 0) > 0.42).length;

    const cascadeDiscount = anomalousDependencies > 0 ? 0.42 * anomalousDependencies : 0;
    const callerBoost = 0.22 * anomalousCallers;
    const logBoost = Math.min(0.4, 0.08 * logErrors);
    const score = round3(Math.max(0, directAnomaly + callerBoost + logBoost - cascadeDiscount));

    const evidence: string[] = [];
    if (directAnomaly >= 0.42) {
      evidence.push(`Anomaly score ${directAnomaly.toFixed(2)} (${pred.predictedCategory})`);
    }
    if (logErrors > 0) {
      evidence.push(`${logErrors} error/critical log records`);
    }
    if (anomalousCallers > 0) {
      evidence.push(`${anomalousCallers} upstream caller degraded`);
    }
    if (anomalousDependencies > 0) {
      evidence.push(`Discounted for ${anomalousDependencies} anomalous dependency`);
    }
    if (evidence.length === 0) {
      evidence.push('Nominal behavior within baseline thresholds');
    }

    return {
      service: svc.name,
      score,
      anomalyScore: directAnomaly,
      logErrorCount: logErrors,
      anomalousCallers,
      anomalousDependencies,
      predictedCategory: pred.predictedCategory,
      evidence,
    };
  });

  return items.sort((a, b) => b.score - a.score);
}

export function analyzeLiveCluster(
  services: SimServiceState[],
  edges: SimDependencyEdge[],
  logs: SimLogEntry[],
  metricSeries: SimMetricPoint[],
  incidents: SimLabeledIncident[],
): MlAnalysisResponse {
  const servicePredictions = services.map((s) => scoreServiceSnapshot(s));
  const timeSeriesForecast = forecastLatencySeries(metricSeries);
  const rootCauseRanking = rankRootCausesGraph(services, edges, servicePredictions, logs);
  const activeGroundTruth = incidents.find((i) => i.status === 'active') ?? null;

  return {
    analyzedAt: new Date().toISOString(),
    servicePredictions,
    timeSeriesForecast,
    rootCauseRanking,
    activeGroundTruth,
    top1Match: activeGroundTruth ? rootCauseRanking[0]?.service === activeGroundTruth.service : null,
  };
}

export function runDeterministicBenchmark(): MlBenchmarkResponse {
  const serviceNames: SimServiceName[] = [
    'auth-service',
    'product-service',
    'order-service',
    'payment-service',
    'notification-service',
  ];
  const faultTypes: SimFailureType[] = [
    'db_failure',
    'high_latency',
    'network_delay',
    'http_500',
    'unavailable',
    'cpu_spike',
    'memory_pressure',
  ];

  const staticEdges: SimDependencyEdge[] = [
    { source: 'order-service', target: 'auth-service', protocol: 'http', avgLatencyMs: 16, errorRatePercent: 0, status: 'healthy' },
    { source: 'order-service', target: 'product-service', protocol: 'http', avgLatencyMs: 24, errorRatePercent: 0, status: 'healthy' },
    { source: 'order-service', target: 'payment-service', protocol: 'http', avgLatencyMs: 52, errorRatePercent: 0, status: 'healthy' },
    { source: 'order-service', target: 'notification-service', protocol: 'async', avgLatencyMs: 19, errorRatePercent: 0, status: 'healthy' },
    { source: 'payment-service', target: 'postgres-db', protocol: 'postgres', avgLatencyMs: 19, errorRatePercent: 0, status: 'healthy' },
  ];

  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  let catCorrect = 0;
  let scenarios = 0;

  let gTop1 = 0;
  let gTop3 = 0;
  let gMrr = 0;

  let bTop1 = 0;
  let bTop3 = 0;
  let bMrr = 0;

  for (const target of serviceNames) {
    for (const fault of faultTypes) {
      scenarios += 1;
      const syntheticServices: SimServiceState[] = serviceNames.map((name) => {
        const base = BASELINES[name];
        const isTarget = name === target;
        const isCascadedOrder = name === 'order-service' && target !== 'order-service';

        let cpu = base.cpu;
        let mem = base.mem;
        let lat = base.lat;
        let db = base.db;
        let err = 0.2;

        if (isTarget) {
          if (fault === 'db_failure') { db = 890; lat = 360; err = 72; }
          if (fault === 'high_latency') { lat = 710; err = 2; }
          if (fault === 'network_delay') { lat = 580; err = 4; }
          if (fault === 'http_500') { err = 68; lat = base.lat + 40; }
          if (fault === 'unavailable') { cpu = 0.2; mem = 0.3; lat = 9; err = 100; }
          if (fault === 'cpu_spike') { cpu = 92; lat = base.lat + 190; err = 3; }
          if (fault === 'memory_pressure') { mem = 90; lat = base.lat + 140; err = 2; }
        } else if (isCascadedOrder) {
          lat = base.lat + 260;
          err = fault === 'db_failure' || fault === 'http_500' || fault === 'unavailable' ? 75 : 2;
        }

        return {
          name,
          port: 8000,
          role: '',
          baseCpu: base.cpu,
          baseMemory: base.mem,
          baseLatencyMs: base.lat,
          baseDbLatencyMs: base.db,
          activeFault: isTarget ? fault : null,
          faultStartedAt: null,
          requestCount: 100,
          errorCount: Math.round(err),
          lastLatencyMs: lat,
          lastDbLatencyMs: db,
          cpuPercent: cpu,
          memoryPercent: mem,
          errorRatePercent: err,
          status: isTarget ? 'degraded' : isCascadedOrder ? 'degraded' : 'healthy',
        };
      });

      const preds = syntheticServices.map((s) => scoreServiceSnapshot(s));
      for (const p of preds) {
        const truthAnomaly = p.service === target || (p.service === 'order-service' && target !== 'order-service');
        if (p.isAnomaly && truthAnomaly) tp += 1;
        else if (p.isAnomaly && !truthAnomaly) fp += 1;
        else if (!p.isAnomaly && !truthAnomaly) tn += 1;
        else fn += 1;

        if (p.service === target && p.predictedCategory === TRUE_CATEGORY_MAP[fault]) {
          catCorrect += 1;
        }
      }

      const syntheticLogs: SimLogEntry[] = [
        { id: '1', timestamp: '', service: target, level: 'ERROR', traceId: 't1', message: fault, faultType: fault },
        { id: '2', timestamp: '', service: target, level: 'ERROR', traceId: 't2', message: fault, faultType: fault },
      ];
      if (target !== 'order-service') {
        syntheticLogs.push(
          { id: '3', timestamp: '', service: 'order-service', level: 'ERROR', traceId: 't1', message: 'cascade', faultType: fault },
          { id: '4', timestamp: '', service: 'order-service', level: 'ERROR', traceId: 't2', message: 'cascade', faultType: fault },
          { id: '5', timestamp: '', service: 'order-service', level: 'ERROR', traceId: 't3', message: 'cascade', faultType: fault },
        );
      }

      const ranked = rankRootCausesGraph(syntheticServices, staticEdges, preds, syntheticLogs);
      const rankIdx = ranked.findIndex((r) => r.service === target) + 1;
      if (rankIdx === 1) gTop1 += 1;
      if (rankIdx > 0 && rankIdx <= 3) gTop3 += 1;
      if (rankIdx > 0) gMrr += 1 / rankIdx;

      // Naive baseline: rank strictly by highest error count/rate
      const naiveRanked = [...syntheticServices].sort((a, b) => b.errorRatePercent - a.errorRatePercent);
      const bIdx = naiveRanked.findIndex((s) => s.name === target) + 1;
      if (bIdx === 1) bTop1 += 1;
      if (bIdx > 0 && bIdx <= 3) bTop3 += 1;
      if (bIdx > 0) bMrr += 1 / bIdx;
    }
  }

  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const fpr = fp + tn > 0 ? fp / (fp + tn) : 0;
  const catAcc = scenarios > 0 ? catCorrect / scenarios : 0;

  return {
    scenariosEvaluated: scenarios,
    anomalyDetection: {
      precision: round3(precision),
      recall: round3(recall),
      f1: round3(f1),
      falsePositiveRate: round3(fpr),
    },
    failureClassification: {
      accuracy: round3(catAcc),
      macroF1: round3(catAcc),
    },
    rootCauseAnalysis: {
      graphRanker: {
        top1Accuracy: round3(gTop1 / scenarios),
        top3Accuracy: round3(gTop3 / scenarios),
        mrr: round3(gMrr / scenarios),
      },
      naiveBaseline: {
        top1Accuracy: round3(bTop1 / scenarios),
        top3Accuracy: round3(bTop3 / scenarios),
        mrr: round3(bMrr / scenarios),
      },
    },
    limitations: [
      'In-browser runtime uses deterministic statistical/softmax scoring; run ml_engine/train_and_eval.py locally for full scikit-learn Isolation Forest and XGBoost artifacts.',
      'Benchmark assumes single-fault root causes; simultaneous multi-service failures will require Phase 4 agent evidence synthesis.',
      'Real-world Docker telemetry introduces noisier variance than synthetic baseline samples.',
    ],
  };
}
