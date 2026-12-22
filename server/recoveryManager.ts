import crypto from 'crypto';
import type { SimServiceName, SimServiceState } from './clusterSimulator.ts';
import { clusterSimulator } from './clusterSimulator.ts';
import { analyzeLiveCluster } from './mlRuntime.ts';
import { getInvestigations } from './agentRunner.ts';

export type AllowedRecoveryAction =
  | 'reset_db_connection_pool'
  | 'flush_network_routes_and_reset_circuit'
  | 'restart_service_deployment'
  | 'scale_service_replicas'
  | 'monitor_only';

export interface RecoveryProposal {
  proposalId: string;
  incidentId: string;
  targetService: SimServiceName;
  failureCategory: string;
  action: AllowedRecoveryAction;
  description: string;
  riskLevel: 'low' | 'medium' | 'high';
  requiresHumanApproval: boolean;
  rollbackPlan: string;
  confidence: number;
  uncertaintyNote: string;
  affectedServices: string[];
  beforeMetrics: {
    apiLatencyMs: number;
    dbLatencyMs: number;
    errorRatePercent: number;
    cpuPercent: number;
    memoryPercent: number;
    status: string;
  };
  status: 'awaiting_approval' | 'approved_executed' | 'rejected';
  approvedBy: string | null;
  rejectionReason: string | null;
  createdAt: string;
  decisionTimestamp: string | null;
}

export interface VerificationCheck {
  metric: string;
  before: number;
  after: number;
  threshold: number;
  passed: boolean;
}

export interface VerificationResult {
  service: SimServiceName;
  verdict: 'resolved' | 'unresolved';
  checkedAt: string;
  summary: string;
  checks: VerificationCheck[];
}

export interface IncidentReportRecord {
  incidentId: string;
  detectionTimestamp: string;
  affectedServices: string[];
  severity: 'low' | 'medium' | 'high' | 'critical';
  anomalousMetrics: Record<string, number | string>;
  logEvidence: Array<{ timestamp: string; level: string; service: string; message: string }>;
  traceEvidence: Array<{ traceId: string; totalDurationMs: number; status: string; spansCount: number }>;
  probableRootCause: string;
  confidence: number;
  uncertaintyNote: string;
  recommendedRecovery: string;
  verificationResult: VerificationResult;
}

const ACTION_MAP: Record<
  string,
  { action: AllowedRecoveryAction; description: string; riskLevel: 'low' | 'medium' | 'high'; rollbackPlan: string }
> = {
  database: {
    action: 'reset_db_connection_pool',
    description: 'Drain stalled PostgreSQL connections, recycle pool workers, and re-verify query latency.',
    riskLevel: 'high',
    rollbackPlan: 'Restore previous pool sizing configuration and route read queries to standby replica.',
  },
  network: {
    action: 'flush_network_routes_and_reset_circuit',
    description: 'Clear transient network delay rules and reset upstream circuit breaker state.',
    riskLevel: 'medium',
    rollbackPlan: 'Re-enable previous routing table snapshot and increase retry backoff interval.',
  },
  application: {
    action: 'restart_service_deployment',
    description: 'Perform graceful rolling restart of the affected service container instance.',
    riskLevel: 'medium',
    rollbackPlan: 'Roll back container image tag to the last known healthy release.',
  },
  infrastructure: {
    action: 'scale_service_replicas',
    description: 'Scale service replica count horizontally and rebalance incoming checkout load.',
    riskLevel: 'low',
    rollbackPlan: 'Scale back down to baseline replica count once CPU and memory stabilize.',
  },
};

const proposals: RecoveryProposal[] = [];
const reports: IncidentReportRecord[] = [];

function id(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function captureSnapshot(svc: SimServiceState) {
  return {
    apiLatencyMs: svc.lastLatencyMs,
    dbLatencyMs: svc.lastDbLatencyMs,
    errorRatePercent: svc.errorRatePercent,
    cpuPercent: svc.cpuPercent,
    memoryPercent: svc.memoryPercent,
    status: svc.status,
  };
}

function computeVerification(
  service: SimServiceName,
  before: RecoveryProposal['beforeMetrics'],
  after: RecoveryProposal['beforeMetrics'],
): VerificationResult {
  const checks: VerificationCheck[] = [
    { metric: 'api_latency_ms', before: before.apiLatencyMs, after: after.apiLatencyMs, threshold: 220, passed: after.apiLatencyMs <= 220 },
    { metric: 'db_latency_ms', before: before.dbLatencyMs, after: after.dbLatencyMs, threshold: 80, passed: after.dbLatencyMs <= 80 },
    { metric: 'error_rate_percent', before: before.errorRatePercent, after: after.errorRatePercent, threshold: 5, passed: after.errorRatePercent <= 5 },
    { metric: 'cpu_percent', before: before.cpuPercent, after: after.cpuPercent, threshold: 75, passed: after.cpuPercent <= 75 },
    { metric: 'memory_percent', before: before.memoryPercent, after: after.memoryPercent, threshold: 75, passed: after.memoryPercent <= 75 },
  ];

  const allPassed = checks.every((c) => c.passed) && after.status !== 'down';
  const passedCount = checks.filter((c) => c.passed).length;

  return {
    service,
    verdict: allPassed ? 'resolved' : 'unresolved',
    checkedAt: new Date().toISOString(),
    summary: allPassed
      ? `All ${passedCount}/${checks.length} post-recovery telemetry checks passed for ${service}; incident verified resolved.`
      : `Only ${passedCount}/${checks.length} checks passed for ${service}; error rate or latency remains above recovery thresholds.`,
    checks,
  };
}

export function proposeRecovery(): RecoveryProposal {
  const status = clusterSimulator.getStatus();
  const telemetry = clusterSimulator.getTelemetry();
  const ml = analyzeLiveCluster(status.services, status.edges, telemetry.logs, telemetry.metricSeries, telemetry.incidents);
  const latestRun = getInvestigations()[0] ?? null;

  const topCandidate = ml.rootCauseRanking[0];
  const targetService = (latestRun?.conclusions[0]?.service as SimServiceName | undefined) ?? topCandidate.service;
  const svcState = status.services.find((s) => s.name === targetService) ?? status.services[0];
  const category = topCandidate.score >= 0.42 ? topCandidate.predictedCategory : 'healthy';

  const mapped = ACTION_MAP[category] ?? {
    action: 'monitor_only' as AllowedRecoveryAction,
    description: 'All telemetry metrics are within nominal thresholds; continue passive monitoring.',
    riskLevel: 'low' as const,
    rollbackPlan: 'No rollback needed for passive monitoring.',
  };

  const activeIncident = telemetry.incidents.find((i) => i.status === 'active');
  const affectedServices = activeIncident
    ? activeIncident.affectedServices
    : Array.from(new Set([targetService, ...status.services.filter((s) => s.status !== 'healthy').map((s) => s.name)]));

  const proposal: RecoveryProposal = {
    proposalId: id('REC'),
    incidentId: activeIncident?.incidentId ?? latestRun?.investigationId ?? id('INC'),
    targetService,
    failureCategory: category,
    action: mapped.action,
    description: mapped.description,
    riskLevel: mapped.riskLevel,
    requiresHumanApproval: mapped.action !== 'monitor_only',
    rollbackPlan: mapped.rollbackPlan,
    confidence: Number(Math.min(0.96, Math.max(0.15, topCandidate.score / 1.35)).toFixed(3)),
    uncertaintyNote:
      topCandidate.score >= 0.7
        ? 'High corroboration across metric anomalies, logs, and dependency graph.'
        : 'Lower signal strength; confirm telemetry before authorizing disruptive changes.',
    affectedServices,
    beforeMetrics: captureSnapshot(svcState),
    status: 'awaiting_approval',
    approvedBy: null,
    rejectionReason: null,
    createdAt: new Date().toISOString(),
    decisionTimestamp: null,
  };

  proposals.unshift(proposal);
  if (proposals.length > 25) proposals.length = 25;
  return proposal;
}

export function approveAndExecuteRecovery(
  proposalId: string,
  approver: string,
): { proposal: RecoveryProposal; report: IncidentReportRecord } | null {
  const proposal = proposals.find((p) => p.proposalId === proposalId);
  if (!proposal || proposal.status !== 'awaiting_approval') {
    return null;
  }

  // Execute strictly allowlisted simulated remediation
  if (proposal.action !== 'monitor_only') {
    clusterSimulator.clearFault(proposal.targetService);
  } else {
    clusterSimulator.generateTrafficBurst(3);
  }

  // Run fresh post-recovery telemetry verification
  const afterStatus = clusterSimulator.getStatus();
  const afterTelemetry = clusterSimulator.getTelemetry();
  const afterSvc = afterStatus.services.find((s) => s.name === proposal.targetService)!;
  const afterMetrics = captureSnapshot(afterSvc);
  const verification = computeVerification(proposal.targetService, proposal.beforeMetrics, afterMetrics);

  proposal.status = 'approved_executed';
  proposal.approvedBy = approver.trim() || 'oncall-engineer';
  proposal.decisionTimestamp = new Date().toISOString();

  const severity: IncidentReportRecord['severity'] =
    proposal.riskLevel === 'high' ? 'critical' : proposal.riskLevel === 'medium' ? 'high' : 'low';

  const report: IncidentReportRecord = {
    incidentId: proposal.incidentId,
    detectionTimestamp: proposal.createdAt,
    affectedServices: proposal.affectedServices,
    severity,
    anomalousMetrics: {
      service: proposal.targetService,
      beforeApiLatencyMs: proposal.beforeMetrics.apiLatencyMs,
      beforeDbLatencyMs: proposal.beforeMetrics.dbLatencyMs,
      beforeErrorRatePercent: proposal.beforeMetrics.errorRatePercent,
      beforeCpuPercent: proposal.beforeMetrics.cpuPercent,
      beforeMemoryPercent: proposal.beforeMetrics.memoryPercent,
    },
    logEvidence: afterTelemetry.logs
      .filter((l) => l.level === 'ERROR' || l.level === 'CRITICAL' || l.level === 'WARNING')
      .slice(0, 6)
      .map((l) => ({
        timestamp: l.timestamp,
        level: l.level,
        service: l.service,
        message: l.message,
      })),
    traceEvidence: afterTelemetry.traces.slice(0, 5).map((t) => ({
      traceId: t.traceId,
      totalDurationMs: t.totalDurationMs,
      status: t.status,
      spansCount: t.spans.length,
    })),
    probableRootCause: `${proposal.targetService}:${proposal.failureCategory}`,
    confidence: proposal.confidence,
    uncertaintyNote: proposal.uncertaintyNote,
    recommendedRecovery: `${proposal.action} — ${proposal.description}`,
    verificationResult: verification,
  };

  reports.unshift(report);
  if (reports.length > 25) reports.length = 25;
  return { proposal, report };
}

export function rejectRecovery(proposalId: string, reason: string): RecoveryProposal | null {
  const proposal = proposals.find((p) => p.proposalId === proposalId);
  if (!proposal || proposal.status !== 'awaiting_approval') {
    return null;
  }
  proposal.status = 'rejected';
  proposal.rejectionReason = reason.trim() || 'Rejected by operator during human approval review.';
  proposal.decisionTimestamp = new Date().toISOString();
  return proposal;
}

export function getRecoveryState() {
  const executed = reports.length;
  const resolved = reports.filter((r) => r.verificationResult.verdict === 'resolved').length;
  return {
    proposals,
    reports,
    verificationSuccessRate: executed > 0 ? Number((resolved / executed).toFixed(3)) : null,
    pendingApprovalCount: proposals.filter((p) => p.status === 'awaiting_approval').length,
  };
}
