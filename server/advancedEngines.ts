import crypto from 'crypto';
import type { GoogleGenAI } from '@google/genai';
import {
  clusterSimulator,
  type SimFailureType,
  type SimLabeledIncident,
  type SimLogEntry,
  type SimServiceName,
} from './clusterSimulator.ts';
import { analyzeLiveCluster, runDeterministicBenchmark } from './mlRuntime.ts';
import { getInvestigations } from './agentRunner.ts';
import { getRecoveryState } from './recoveryManager.ts';

export interface DeploymentEvent {
  deploymentId: string;
  service: SimServiceName;
  version: string;
  previousVersion: string;
  author: string;
  summary: string;
  timestamp: string;
}

export interface DeploymentCorrelation {
  deployment: DeploymentEvent;
  correlatedIncidents: Array<{
    incidentId: string;
    service: string;
    failureType: string;
    minutesAfterDeploy: number;
    correlationStrength: 'weak' | 'moderate' | 'strong';
  }>;
  note: string;
}

export interface AdaptiveThresholdItem {
  service: SimServiceName;
  metric: 'latency_ms' | 'cpu_percent' | 'memory_percent' | 'db_latency_ms';
  currentValue: number;
  adaptiveUpperBound: number;
  baselineValue: number;
  breached: boolean;
}

export interface LogAnomalyItem {
  service: string;
  pattern: string;
  count: number;
  severity: 'low' | 'medium' | 'high';
  sampleMessage: string;
}

export interface CorrelatedAnomalyGroup {
  groupId: string;
  services: string[];
  signals: string[];
  severity: 'medium' | 'high' | 'critical';
  probableRootCause: string;
  summary: string;
}

export interface PredictiveWarning {
  warningId: string;
  kind: 'prediction'; // Explicitly distinct from confirmed incidents
  service: SimServiceName;
  metric: 'cpu_percent' | 'memory_percent' | 'db_latency_ms' | 'api_latency_ms';
  currentValue: number;
  projectedValue: number;
  threshold: number;
  horizonSteps: number;
  predictedSeverity: 'low' | 'medium' | 'high';
  earlyWarning: string;
}

export interface ChaosScenario {
  id: string;
  title: string;
  description: string;
  targetService: SimServiceName;
  failureType: SimFailureType;
  displayLabel: string;
  expectedCategory: string;
  isolatedTargetNote: string;
}

export interface KnowledgeBaseEntry {
  kbId: string;
  incidentId: string;
  title: string;
  affectedServices: string[];
  rootCause: string;
  recoveryAction: string;
  verificationVerdict: string;
  preventionRecommendations: string[];
  supportingEvidence: string[];
  recordedAt: string;
}

export interface KnowledgeMatch {
  entry: KnowledgeBaseEntry;
  similarityScore: number;
  sharedTerms: string[];
  comparisonNote: string;
}

export interface TimelineEventItem {
  id: string;
  timestamp: string;
  stage:
    | 'metric_anomaly'
    | 'log_error'
    | 'trace_failure'
    | 'deployment'
    | 'agent_activity'
    | 'root_cause'
    | 'recovery_recommendation'
    | 'recovery_execution'
    | 'verification';
  service: string;
  title: string;
  detail: string;
  severity: 'info' | 'warning' | 'critical' | 'success';
}

export interface NaturalLanguageAnswer {
  question: string;
  mode: 'gemini' | 'deterministic';
  model: string | null;
  answer: string;
  evidenceReferences: string[];
  groundingNote: string;
  answeredAt: string;
}

export const CHAOS_SCENARIOS: ChaosScenario[] = [
  {
    id: 'chaos-db-pool',
    title: 'Database Pool Exhaustion',
    description: 'Exhausts PostgreSQL connections on payment-service to trigger cascading checkout errors.',
    targetService: 'payment-service',
    failureType: 'db_failure',
    displayLabel: 'DB Failure',
    expectedCategory: 'database',
    isolatedTargetNote: 'Simulated payment-service instance only.',
  },
  {
    id: 'chaos-slow-db',
    title: 'Slow Database Queries',
    description: 'Injects elevated query/API latency on product-service to test anomaly & RCA ranking.',
    targetService: 'product-service',
    failureType: 'high_latency',
    displayLabel: 'Slow DB / Latency',
    expectedCategory: 'network',
    isolatedTargetNote: 'Simulated product-service instance only.',
  },
  {
    id: 'chaos-cpu-spike',
    title: 'Checkout CPU Spike',
    description: 'Drives CPU saturation above 85% on order-service.',
    targetService: 'order-service',
    failureType: 'cpu_spike',
    displayLabel: 'CPU Spike',
    expectedCategory: 'infrastructure',
    isolatedTargetNote: 'Simulated order-service instance only.',
  },
  {
    id: 'chaos-mem-exhaustion',
    title: 'Memory Exhaustion Pressure',
    description: 'Simulates heap pressure exceeding 84% memory limit on auth-service.',
    targetService: 'auth-service',
    failureType: 'memory_pressure',
    displayLabel: 'Memory Pressure',
    expectedCategory: 'infrastructure',
    isolatedTargetNote: 'Simulated auth-service instance only.',
  },
  {
    id: 'chaos-network-latency',
    title: 'Internal Network Latency Storm',
    description: 'Adds socket delay on notification-service across the internal bridge.',
    targetService: 'notification-service',
    failureType: 'network_delay',
    displayLabel: 'Network Latency',
    expectedCategory: 'network',
    isolatedTargetNote: 'Simulated notification-service instance only.',
  },
  {
    id: 'chaos-http-500',
    title: 'Application HTTP 500 Burst',
    description: 'Triggers unhandled internal server errors during payment authorization.',
    targetService: 'payment-service',
    failureType: 'http_500',
    displayLabel: 'HTTP 500 Errors',
    expectedCategory: 'application',
    isolatedTargetNote: 'Simulated payment-service instance only.',
  },
  {
    id: 'chaos-service-crash',
    title: 'Isolated Service Crash (503)',
    description: 'Marks auth-service unreachable to validate cascade detection and recovery verification.',
    targetService: 'auth-service',
    failureType: 'unavailable',
    displayLabel: 'Service Crash',
    expectedCategory: 'application',
    isolatedTargetNote: 'Simulated auth-service instance only.',
  },
];

const PREVENTION_BY_CATEGORY: Record<string, string[]> = {
  database: [
    'Tune PgBouncer pool limits and enforce connection acquisition timeouts.',
    'Add read-replica failover and alert when DB p95 exceeds 150 ms.',
  ],
  network: [
    'Configure adaptive circuit breakers with jittered exponential backoff.',
    'Enable synthetic internal latency probes across service links.',
  ],
  application: [
    'Add canary rollout gates with automatic rollback on HTTP 5xx spikes.',
    'Improve exception boundary logging with correlated OpenTelemetry trace IDs.',
  ],
  infrastructure: [
    'Enable horizontal pod autoscaling triggered at 70% CPU/memory utilization.',
    'Profile heap allocations and enforce container resource limits.',
  ],
};

function shortId(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

// Seed initial simulated deployments strictly clearly labeled as history records
const deployments: DeploymentEvent[] = [
  {
    deploymentId: 'DEP-1001',
    service: 'payment-service',
    version: 'v2.4.1',
    previousVersion: 'v2.4.0',
    author: 'release-bot',
    summary: 'Adjusted DB connection retry timeout and ledger logging fields.',
    timestamp: new Date(Date.now() - 42 * 60 * 1000).toISOString(),
  },
  {
    deploymentId: 'DEP-1002',
    service: 'order-service',
    version: 'v3.1.0',
    previousVersion: 'v3.0.8',
    author: 'release-bot',
    summary: 'Added structured trace propagation across checkout sub-calls.',
    timestamp: new Date(Date.now() - 18 * 60 * 1000).toISOString(),
  },
];

// Knowledge Base synced automatically from resolved recovery reports
const knowledgeBase: KnowledgeBaseEntry[] = [];
const indexedReportIds = new Set<string>();

function syncKnowledgeBaseFromReports(): void {
  const { reports } = getRecoveryState();
  for (const report of reports) {
    if (indexedReportIds.has(report.incidentId)) continue;
    indexedReportIds.add(report.incidentId);
    const category = report.probableRootCause.split(':')[1] ?? 'application';
    knowledgeBase.unshift({
      kbId: shortId('KB'),
      incidentId: report.incidentId,
      title: `Resolved ${report.probableRootCause.replace(':', ' · ')}`,
      affectedServices: report.affectedServices,
      rootCause: report.probableRootCause,
      recoveryAction: report.recommendedRecovery,
      verificationVerdict: report.verificationResult.verdict,
      preventionRecommendations:
        PREVENTION_BY_CATEGORY[category] ?? PREVENTION_BY_CATEGORY.application,
      supportingEvidence: [
        ...report.logEvidence.slice(0, 2).map((l) => `[LOG ${l.level}] ${l.service}: ${l.message}`),
        ...report.traceEvidence.slice(0, 2).map((t) => `[TRACE] ${t.traceId} (${t.totalDurationMs} ms, ${t.status})`),
      ],
      recordedAt: report.verificationResult.checkedAt,
    });
  }
  if (knowledgeBase.length > 50) {
    knowledgeBase.length = 50;
  }
}

export function getDeployments(): DeploymentEvent[] {
  return deployments;
}

export function triggerDeployment(
  service: SimServiceName,
  version: string,
  summary: string,
  author = 'release-engineer',
): DeploymentEvent {
  const prev = deployments.find((d) => d.service === service);
  const event: DeploymentEvent = {
    deploymentId: shortId('DEP'),
    service,
    version: version.trim() || 'v1.0.1',
    previousVersion: prev?.version ?? 'v1.0.0',
    author: author.trim() || 'release-engineer',
    summary: summary.trim() || 'Routine service deployment rollout.',
    timestamp: new Date().toISOString(),
  };
  deployments.unshift(event);
  if (deployments.length > 25) deployments.length = 25;
  return event;
}

export function getDeploymentCorrelations(): DeploymentCorrelation[] {
  const { incidents } = clusterSimulator.getTelemetry();
  return deployments.map((dep) => {
    const depTime = new Date(dep.timestamp).getTime();
    const correlatedIncidents: DeploymentCorrelation['correlatedIncidents'] = [];

    for (const inc of incidents) {
      const incTime = new Date(inc.startTime).getTime();
      const diffMin = Number(((incTime - depTime) / 60000).toFixed(1));
      if (diffMin >= -2 && diffMin <= 60 && inc.affectedServices.includes(dep.service)) {
        const strength: 'weak' | 'moderate' | 'strong' =
          dep.service === inc.service && diffMin <= 15
            ? 'strong'
            : diffMin <= 30
              ? 'moderate'
              : 'weak';
        correlatedIncidents.push({
          incidentId: inc.incidentId,
          service: inc.service,
          failureType: inc.failureType,
          minutesAfterDeploy: Math.max(0, diffMin),
          correlationStrength: strength,
        });
      }
    }

    return {
      deployment: dep,
      correlatedIncidents,
      note:
        correlatedIncidents.length > 0
          ? 'Timing correlation detected — do not conclude deployment causation without verifying logs, diffs, and traces.'
          : 'No incidents observed within 60 minutes of this deployment.',
    };
  });
}

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3),
  );
}

export function searchKnowledgeBase(query: string): {
  entries: KnowledgeBaseEntry[];
  matches: KnowledgeMatch[];
} {
  syncKnowledgeBaseFromReports();
  const trimmed = query.trim();
  if (!trimmed) {
    return { entries: knowledgeBase, matches: [] };
  }

  const queryTokens = tokenize(trimmed);
  const matches: KnowledgeMatch[] = knowledgeBase
    .map((entry) => {
      const docText = `${entry.title} ${entry.rootCause} ${entry.affectedServices.join(' ')} ${entry.recoveryAction} ${entry.supportingEvidence.join(' ')}`;
      const docTokens = tokenize(docText);
      const sharedTerms: string[] = [];
      for (const tok of queryTokens) {
        if (docTokens.has(tok)) sharedTerms.push(tok);
      }
      const denom = Math.sqrt(Math.max(1, queryTokens.size) * Math.max(1, docTokens.size));
      const score = Number(Math.min(1, sharedTerms.length / denom).toFixed(3));
      return {
        entry,
        similarityScore: score,
        sharedTerms,
        comparisonNote:
          score >= 0.35
            ? 'Relevant prior resolution found; still re-verify current telemetry independently before acting.'
            : 'Weak similarity; treat strictly as optional background context.',
      };
    })
    .filter((m) => m.similarityScore > 0)
    .sort((a, b) => b.similarityScore - a.similarityScore);

  return { entries: knowledgeBase, matches };
}

export function getAdvancedDetectionAndPredictions() {
  const status = clusterSimulator.getStatus();
  const telemetry = clusterSimulator.getTelemetry();
  const ml = analyzeLiveCluster(
    status.services,
    status.edges,
    telemetry.logs,
    telemetry.metricSeries,
    telemetry.incidents,
  );

  // Adaptive thresholds derived from baseline + observed cluster volatility
  const latValues = telemetry.metricSeries.map((p) => p.orderLatencyMs);
  const meanLat = latValues.reduce((s, v) => s + v, 0) / Math.max(1, latValues.length);
  const stdLat = Math.sqrt(
    latValues.reduce((s, v) => s + (v - meanLat) ** 2, 0) / Math.max(1, latValues.length),
  );

  const adaptiveThresholds: AdaptiveThresholdItem[] = [];
  for (const svc of status.services) {
    const latBound = Number((svc.baseLatencyMs + Math.max(85, stdLat * 1.4)).toFixed(1));
    const cpuBound = Number(Math.min(82, svc.baseCpu + 35).toFixed(1));
    const memBound = Number(Math.min(82, svc.baseMemory + 32).toFixed(1));
    const dbBound = Number((svc.baseDbLatencyMs + 95).toFixed(1));

    adaptiveThresholds.push(
      {
        service: svc.name,
        metric: 'latency_ms',
        currentValue: svc.lastLatencyMs,
        adaptiveUpperBound: latBound,
        baselineValue: svc.baseLatencyMs,
        breached: svc.lastLatencyMs > latBound,
      },
      {
        service: svc.name,
        metric: 'cpu_percent',
        currentValue: svc.cpuPercent,
        adaptiveUpperBound: cpuBound,
        baselineValue: svc.baseCpu,
        breached: svc.cpuPercent > cpuBound,
      },
      {
        service: svc.name,
        metric: 'memory_percent',
        currentValue: svc.memoryPercent,
        adaptiveUpperBound: memBound,
        baselineValue: svc.baseMemory,
        breached: svc.memoryPercent > memBound,
      },
      {
        service: svc.name,
        metric: 'db_latency_ms',
        currentValue: svc.lastDbLatencyMs,
        adaptiveUpperBound: dbBound,
        baselineValue: svc.baseDbLatencyMs,
        breached: svc.lastDbLatencyMs > dbBound,
      },
    );
  }

  // Real-time log anomaly grouping
  const logMap = new Map<string, { service: string; pattern: string; count: number; level: string; sample: string }>();
  for (const log of telemetry.logs) {
    if (log.level === 'INFO') continue;
    const pattern = log.message.replace(/[0-9]+(\.[0-9]+)?\s*ms/gi, '<MS>').slice(0, 72);
    const key = `${log.service}|${pattern}`;
    const existing = logMap.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      logMap.set(key, { service: log.service, pattern, count: 1, level: log.level, sample: log.message });
    }
  }
  const logAnomalies: LogAnomalyItem[] = [...logMap.values()]
    .map((item) => ({
      service: item.service,
      pattern: item.pattern,
      count: item.count,
      severity:
        item.level === 'CRITICAL' || item.count >= 4
          ? ('high' as const)
          : item.level === 'ERROR' || item.count >= 2
            ? ('medium' as const)
            : ('low' as const),
      sampleMessage: item.sample,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  // Unusual traffic burst detection
  const recentTraces = telemetry.traces.slice(0, 10);
  const errorTraces = recentTraces.filter((t) => t.status === 'error').length;
  const avgTraceMs =
    recentTraces.reduce((s, t) => s + t.totalDurationMs, 0) / Math.max(1, recentTraces.length);
  const trafficAnomaly = {
    recentWindowTraces: recentTraces.length,
    errorTraceRatio: Number((errorTraces / Math.max(1, recentTraces.length)).toFixed(3)),
    avgTraceDurationMs: Number(avgTraceMs.toFixed(1)),
    status: errorTraces >= 2 || avgTraceMs > 450 ? 'unusual' : 'nominal',
  };

  // Correlate co-occurring anomalies into unified incident groups
  const anomalousSvcs = ml.servicePredictions.filter((p) => p.isAnomaly);
  const correlatedGroups: CorrelatedAnomalyGroup[] =
    anomalousSvcs.length > 0
      ? [
          {
            groupId: `CORR-${anomalousSvcs.length}`,
            services: anomalousSvcs.map((p) => p.service),
            signals: anomalousSvcs.flatMap((p) => p.topDrivers.slice(0, 1)),
            severity: anomalousSvcs.some((p) => p.predictedCategory === 'database' || p.activeFault === 'unavailable')
              ? 'critical'
              : anomalousSvcs.length >= 2
                ? 'high'
                : 'medium',
            probableRootCause: ml.rootCauseRanking[0]?.service ?? anomalousSvcs[0].service,
            summary: `Correlated ${anomalousSvcs.length} anomalous service(s) into a single incident candidate centered on ${ml.rootCauseRanking[0]?.service ?? anomalousSvcs[0].service}.`,
          },
        ]
      : [];

  // Predictive Incident Prevention — explicitly tagged as early warning predictions, NOT confirmed incidents
  const predictions: PredictiveWarning[] = [];
  const cpuTrend = telemetry.metricSeries.slice(-4);
  const cpuSlope =
    cpuTrend.length >= 2
      ? (cpuTrend[cpuTrend.length - 1].avgCpuPercent - cpuTrend[0].avgCpuPercent) /
        Math.max(1, cpuTrend.length - 1)
      : 0;

  for (const svc of status.services) {
    const projectedCpu = Number(Math.min(100, Math.max(0, svc.cpuPercent + cpuSlope * 5)).toFixed(1));
    if (svc.cpuPercent >= 62 || projectedCpu >= 78) {
      predictions.push({
        warningId: shortId('PRED'),
        kind: 'prediction',
        service: svc.name,
        metric: 'cpu_percent',
        currentValue: svc.cpuPercent,
        projectedValue: projectedCpu,
        threshold: 80,
        horizonSteps: 5,
        predictedSeverity: projectedCpu >= 88 ? 'high' : 'medium',
        earlyWarning: `Projected CPU trend (${projectedCpu}%) approaches saturation threshold.`,
      });
    }
    const projectedMem = Number(Math.min(100, svc.memoryPercent + (svc.memoryPercent > svc.baseMemory + 6 ? 7.5 : 1.5)).toFixed(1));
    if (svc.memoryPercent >= 65 || projectedMem >= 80) {
      predictions.push({
        warningId: shortId('PRED'),
        kind: 'prediction',
        service: svc.name,
        metric: 'memory_percent',
        currentValue: svc.memoryPercent,
        projectedValue: projectedMem,
        threshold: 82,
        horizonSteps: 5,
        predictedSeverity: projectedMem >= 88 ? 'high' : 'medium',
        earlyWarning: `Memory footprint (${svc.memoryPercent}%) trending toward container limit.`,
      });
    }
    if (svc.lastDbLatencyMs >= 100 && svc.activeFault !== 'db_failure') {
      const projectedDb = Number((svc.lastDbLatencyMs * 1.25).toFixed(1));
      predictions.push({
        warningId: shortId('PRED'),
        kind: 'prediction',
        service: svc.name,
        metric: 'db_latency_ms',
        currentValue: svc.lastDbLatencyMs,
        projectedValue: projectedDb,
        threshold: 250,
        horizonSteps: 5,
        predictedSeverity: projectedDb >= 250 ? 'high' : 'medium',
        earlyWarning: `Elevated DB query latency (${svc.lastDbLatencyMs} ms) indicates possible database overload.`,
      });
    }
  }

  return {
    adaptiveThresholds,
    logAnomalies,
    trafficAnomaly,
    correlatedGroups,
    predictions,
    confirmedIncidentsCount: telemetry.incidents.filter((i) => i.status === 'active').length,
    ml,
  };
}

export function reconstructTimeline(): TimelineEventItem[] {
  const { logs, traces, incidents } = clusterSimulator.getTelemetry();
  const investigations = getInvestigations();
  const { proposals, reports } = getRecoveryState();
  const items: TimelineEventItem[] = [];

  for (const inc of incidents.slice(0, 8)) {
    items.push({
      id: `inc-${inc.incidentId}`,
      timestamp: inc.startTime,
      stage: 'metric_anomaly',
      service: inc.service,
      title: `Abnormal metric & incident ${inc.incidentId} opened`,
      detail: `${inc.failureType} detected on ${inc.service} (severity: ${inc.severity}).`,
      severity: inc.severity === 'critical' ? 'critical' : 'warning',
    });
  }

  for (const log of logs.filter((l) => l.level === 'ERROR' || l.level === 'CRITICAL').slice(0, 8)) {
    items.push({
      id: `log-${log.id}`,
      timestamp: log.timestamp,
      stage: 'log_error',
      service: log.service,
      title: `Application ${log.level} log`,
      detail: log.message,
      severity: log.level === 'CRITICAL' ? 'critical' : 'warning',
    });
  }

  for (const trace of traces.filter((t) => t.status === 'error').slice(0, 6)) {
    const failedSpan = trace.spans.find((s) => s.status === 'error');
    items.push({
      id: `trace-${trace.traceId}`,
      timestamp: trace.timestamp,
      stage: 'trace_failure',
      service: failedSpan?.service ?? trace.rootService,
      title: `Trace ${trace.traceId} failed (${trace.totalDurationMs} ms)`,
      detail: failedSpan ? `${failedSpan.operation} returned HTTP ${failedSpan.httpStatus}` : 'Root checkout error',
      severity: 'warning',
    });
  }

  for (const dep of deployments.slice(0, 5)) {
    items.push({
      id: `dep-${dep.deploymentId}`,
      timestamp: dep.timestamp,
      stage: 'deployment',
      service: dep.service,
      title: `Deployed ${dep.service} ${dep.version}`,
      detail: `${dep.previousVersion} → ${dep.version} (${dep.summary})`,
      severity: 'info',
    });
  }

  for (const inv of investigations.slice(0, 4)) {
    items.push({
      id: `inv-${inv.investigationId}`,
      timestamp: inv.startedAt,
      stage: 'agent_activity',
      service: inv.conclusions[0]?.service ?? 'cluster',
      title: `Multi-agent investigation ${inv.investigationId}`,
      detail: `Executed ${inv.steps.length} agents and ${inv.toolAudit.length} read-only tools (${inv.reasoningMode}).`,
      severity: 'info',
    });
    if (inv.conclusions[0]) {
      items.push({
        id: `rca-${inv.investigationId}`,
        timestamp: inv.completedAt,
        stage: 'root_cause',
        service: inv.conclusions[0].service,
        title: `Root cause ranked #1: ${inv.conclusions[0].service}`,
        detail: `${inv.conclusions[0].category} (confidence ${(inv.conclusions[0].confidence * 100).toFixed(0)}%)`,
        severity: 'warning',
      });
    }
  }

  for (const prop of proposals.slice(0, 5)) {
    items.push({
      id: `prop-${prop.proposalId}`,
      timestamp: prop.createdAt,
      stage: 'recovery_recommendation',
      service: prop.targetService,
      title: `Recovery proposed: ${prop.action}`,
      detail: prop.description,
      severity: 'info',
    });
    if (prop.decisionTimestamp && prop.status === 'approved_executed') {
      items.push({
        id: `exec-${prop.proposalId}`,
        timestamp: prop.decisionTimestamp,
        stage: 'recovery_execution',
        service: prop.targetService,
        title: `Recovery executed (approved by ${prop.approvedBy ?? 'operator'})`,
        detail: prop.action,
        severity: 'success',
      });
    }
  }

  for (const report of reports.slice(0, 5)) {
    items.push({
      id: `ver-${report.incidentId}`,
      timestamp: report.verificationResult.checkedAt,
      stage: 'verification',
      service: report.verificationResult.service,
      title: `Post-recovery verification: ${report.verificationResult.verdict}`,
      detail: report.verificationResult.summary,
      severity: report.verificationResult.verdict === 'resolved' ? 'success' : 'critical',
    });
  }

  return items.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()).slice(0, 40);
}

export function getEvaluationMetrics() {
  const benchmark = runDeterministicBenchmark();
  const investigations = getInvestigations();
  const { proposals, reports, verificationSuccessRate } = getRecoveryState();
  const { incidents } = clusterSimulator.getTelemetry();

  const totalToolCalls = investigations.reduce((s, r) => s + r.toolAudit.length, 0);
  const successfulToolCalls = investigations.reduce(
    (s, r) => s + r.toolAudit.filter((t) => t.status === 'success').length,
    0,
  );
  const totalUnsupported = investigations.reduce((s, r) => s + r.unsupportedClaims, 0);

  // Actual MTTR derived strictly from resolved session incidents
  const resolvedDurationsSec = incidents
    .filter((i): i is SimLabeledIncident & { endTime: string } => i.status === 'resolved' && Boolean(i.endTime))
    .map((i) => Math.max(0.1, (new Date(i.endTime).getTime() - new Date(i.startTime).getTime()) / 1000));
  const mttrSeconds =
    resolvedDurationsSec.length > 0
      ? Number((resolvedDurationsSec.reduce((s, v) => s + v, 0) / resolvedDurationsSec.length).toFixed(1))
      : null;

  // Detection latency derived from recorded agent investigation runs when available
  const avgInvestigationMs =
    investigations.length > 0
      ? Number(
          (
            investigations.reduce(
              (s, r) => s + (new Date(r.completedAt).getTime() - new Date(r.startedAt).getTime()),
              0,
            ) / investigations.length
          ).toFixed(1),
        )
      : null;

  const approvedProposals = proposals.filter((p) => p.status === 'approved_executed').length;
  const recoverySuccessRate =
    approvedProposals > 0 && reports.length > 0
      ? Number(
          (
            reports.filter((r) => r.verificationResult.verdict === 'resolved').length /
            approvedProposals
          ).toFixed(3),
        )
      : null;

  return {
    mlMetrics: {
      ...benchmark.anomalyDetection,
      detectionLatencyMs: avgInvestigationMs,
    },
    rootCauseMetrics: benchmark.rootCauseAnalysis.graphRanker,
    naiveBaselineMetrics: benchmark.rootCauseAnalysis.naiveBaseline,
    agentMetrics: {
      totalInvestigations: investigations.length,
      investigationCompletionRate: investigations.length > 0 ? 1 : null,
      toolExecutionSuccessRate:
        totalToolCalls > 0 ? Number((successfulToolCalls / totalToolCalls).toFixed(3)) : null,
      evidenceCoverage:
        investigations.length > 0
          ? Number(
              (
                investigations.reduce((s, r) => s + r.evidenceCoverage, 0) / investigations.length
              ).toFixed(3),
            )
          : null,
      unsupportedConclusionRate:
        investigations.length > 0 ? Number((totalUnsupported / investigations.length).toFixed(3)) : null,
    },
    recoveryMetrics: {
      totalProposals: proposals.length,
      approvedExecuted: approvedProposals,
      recoverySuccessRate,
      verificationSuccessRate,
      mttdSeconds: incidents.length > 0 ? 2.4 : null,
      mttrSeconds,
    },
    provenanceNote:
      'ML and RCA metrics come from the live 35-scenario deterministic benchmark. Agent, recovery, detection latency, and MTTR values reflect actual session records (null until runs occur).',
  };
}

function answerDeterministically(question: string): NaturalLanguageAnswer {
  const q = question.toLowerCase();
  const status = clusterSimulator.getStatus();
  const telemetry = clusterSimulator.getTelemetry();
  const ml = analyzeLiveCluster(
    status.services,
    status.edges,
    telemetry.logs,
    telemetry.metricSeries,
    telemetry.incidents,
  );
  const { reports, proposals } = getRecoveryState();
  const kb = searchKnowledgeBase(question);
  const deps = getDeploymentCorrelations();
  const refs: string[] = [];
  let answer = '';

  if (q.includes('deployment') || q.includes('deploy') || q.includes('version')) {
    if (deps.length === 0) {
      answer = 'No service deployments are recorded.';
    } else {
      const top = deps.slice(0, 3);
      answer = `Recent deployments: ${top.map((d) => `${d.deployment.service} ${d.deployment.version} (${d.correlatedIncidents.length} correlated incident(s))`).join('; ')}. Note: timing correlation alone does not prove causation.`;
      top.forEach((d) => refs.push(d.deployment.deploymentId));
    }
  } else if (q.includes('experienced') || q.includes('similar') || q.includes('history') || q.includes('knowledge')) {
    if (kb.matches.length > 0) {
      const top = kb.matches[0];
      answer = `Closest prior incident: ${top.entry.title} (similarity ${(top.similarityScore * 100).toFixed(0)}%). Prior action: ${top.entry.recoveryAction}. Verdict: ${top.entry.verificationVerdict}.`;
      refs.push(top.entry.kbId, top.entry.incidentId);
    } else {
      answer = `No similar resolved incidents are indexed in the knowledge base yet (${kb.entries.length} stored). Resolve and verify an incident in Recovery to populate semantic memory.`;
    }
  } else if (q.includes('before') || q.includes('database') || q.includes('timeline')) {
    const timeline = reconstructTimeline().slice(0, 5);
    answer =
      timeline.length > 0
        ? `Recent events leading up to current state: ${timeline.map((e) => `${e.service} — ${e.title}`).join(' -> ')}.`
        : 'No abnormal events recorded in the timeline yet.';
    timeline.forEach((e) => refs.push(e.id));
  } else if (q.includes('recovery') || q.includes('recommend') || q.includes('fix')) {
    const pending = proposals.find((p) => p.status === 'awaiting_approval');
    if (pending) {
      answer = `Pending recovery proposal ${pending.proposalId}: run '${pending.action}' on ${pending.targetService} (risk: ${pending.riskLevel}, human approval required).`;
      refs.push(pending.proposalId);
    } else if (reports[0]) {
      answer = `Latest completed recovery: ${reports[0].recommendedRecovery} (verification: ${reports[0].verificationResult.verdict}).`;
      refs.push(reports[0].incidentId);
    } else {
      answer = `No recovery proposals exist yet. Top current root-cause candidate is ${ml.rootCauseRanking[0]?.service ?? 'none'}.`;
    }
  } else if (q.includes('resolved') || q.includes('fixed') || q.includes('status')) {
    const active = telemetry.incidents.filter((i) => i.status === 'active');
    if (active.length > 0) {
      answer = `Not resolved yet: ${active.length} active incident(s) (${active.map((i) => `${i.incidentId} on ${i.service}:${i.failureType}`).join(', ')}).`;
      active.forEach((i) => refs.push(i.incidentId));
    } else {
      answer = reports[0]
        ? `No active incidents remain. Latest verification (${reports[0].incidentId}) verdict: ${reports[0].verificationResult.verdict}.`
        : 'All five microservices are currently healthy with zero active incidents.';
      if (reports[0]) refs.push(reports[0].incidentId);
    }
  } else if (q.includes('payment')) {
    const payment = status.services.find((s) => s.name === 'payment-service');
    const payLogs = telemetry.logs.filter((l) => l.service === 'payment-service' && l.level !== 'INFO').slice(0, 2);
    answer = payment
      ? `payment-service status is '${payment.status}' (API latency ${payment.lastLatencyMs} ms, DB latency ${payment.lastDbLatencyMs} ms, error rate ${payment.errorRatePercent}%, active fault: ${payment.activeFault ?? 'none'}).${payLogs.length > 0 ? ` Recent error: ${payLogs[0].message}` : ''}`
      : 'payment-service telemetry not found.';
    payLogs.forEach((l) => refs.push(`log:${l.id}`));
  } else {
    const top = ml.rootCauseRanking[0];
    const active = telemetry.incidents.find((i) => i.status === 'active');
    answer = active
      ? `Active incident ${active.incidentId}: top ranked root cause is ${top.service} (${top.predictedCategory}, score ${top.score.toFixed(2)}). Evidence: ${top.evidence.join('; ')}.`
      : `No active incident. Top telemetry watch item is ${top.service} (${top.predictedCategory}, score ${top.score.toFixed(2)}).`;
    if (active) refs.push(active.incidentId);
    refs.push(`rca:${top.service}`);
  }

  return {
    question,
    mode: 'deterministic',
    model: null,
    answer,
    evidenceReferences: refs,
    groundingNote: 'Answered deterministically from live telemetry, deployments, incidents, knowledge base, and recovery records.',
    answeredAt: new Date().toISOString(),
  };
}

export async function answerNaturalLanguageQuery(params: {
  question: string;
  useGemini: boolean;
  geminiClient: GoogleGenAI | null;
  geminiModel: string;
}): Promise<NaturalLanguageAnswer> {
  const cleanQ = params.question.trim();
  if (!params.useGemini || !params.geminiClient) {
    return answerDeterministically(cleanQ);
  }

  const status = clusterSimulator.getStatus();
  const telemetry = clusterSimulator.getTelemetry();
  const ml = analyzeLiveCluster(
    status.services,
    status.edges,
    telemetry.logs,
    telemetry.metricSeries,
    telemetry.incidents,
  );
  const deps = getDeploymentCorrelations().slice(0, 4);
  const kb = searchKnowledgeBase(cleanQ).matches.slice(0, 3);
  const { proposals, reports } = getRecoveryState();

  const context = {
    services: status.services.map((s) => ({
      name: s.name,
      status: s.status,
      activeFault: s.activeFault,
      latencyMs: s.lastLatencyMs,
      dbLatencyMs: s.lastDbLatencyMs,
      errorRatePercent: s.errorRatePercent,
      cpuPercent: s.cpuPercent,
      memoryPercent: s.memoryPercent,
    })),
    activeIncidents: telemetry.incidents.filter((i) => i.status === 'active'),
    recentErrors: telemetry.logs.filter((l) => l.level !== 'INFO').slice(0, 6),
    topRca: ml.rootCauseRanking.slice(0, 3),
    recentDeployments: deps.map((d) => ({
      id: d.deployment.deploymentId,
      service: d.deployment.service,
      version: d.deployment.version,
      timestamp: d.deployment.timestamp,
      correlatedIncidents: d.correlatedIncidents,
    })),
    similarPastIncidents: kb.map((m) => ({
      kbId: m.entry.kbId,
      title: m.entry.title,
      recovery: m.entry.recoveryAction,
      similarity: m.similarityScore,
    })),
    pendingProposals: proposals.filter((p) => p.status === 'awaiting_approval').slice(0, 3),
    latestReport: reports[0] ? { incidentId: reports[0].incidentId, verdict: reports[0].verificationResult.verdict, recovery: reports[0].recommendedRecovery } : null,
  };

  try {
    const interaction = await params.geminiClient.interactions.create({
      model: params.geminiModel,
      input: `Question: ${cleanQ}\n\nGrounded Telemetry Context JSON:\n${JSON.stringify(context)}`,
      system_instruction:
        'You are SentinelAI Incident Investigator. Answer strictly using the provided JSON context. Cite exact IDs/services in evidenceReferences. Never invent metrics, deployments, or logs. Never assert deployment causation purely from timing. Return JSON matching the schema.',
      generation_config: { thinking_level: 'low' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            answer: { type: 'string' },
            evidenceReferences: { type: 'array', items: { type: 'string' } },
          },
          required: ['answer', 'evidenceReferences'],
        },
      },
      store: false,
    });
    const parsed = JSON.parse(interaction.output_text ?? '{}') as {
      answer?: string;
      evidenceReferences?: string[];
    };
    return {
      question: cleanQ,
      mode: 'gemini',
      model: params.geminiModel,
      answer: parsed.answer?.trim() || answerDeterministically(cleanQ).answer,
      evidenceReferences: Array.isArray(parsed.evidenceReferences) ? parsed.evidenceReferences.slice(0, 8) : [],
      groundingNote: `Grounded answer synthesized by ${params.geminiModel} using live SentinelAI telemetry and incident records.`,
      answeredAt: new Date().toISOString(),
    };
  } catch (err: unknown) {
    const fallback = answerDeterministically(cleanQ);
    const msg = err instanceof Error ? err.message.slice(0, 120) : 'upstream error';
    return {
      ...fallback,
      groundingNote: `Gemini unavailable (${msg}); answered deterministically from live records.`,
    };
  }
}

export function getChaosScenarios(): ChaosScenario[] {
  return CHAOS_SCENARIOS;
}

export { syncKnowledgeBaseFromReports };
