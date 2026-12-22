export type NavSection =
  | 'overview'
  | 'applications'
  | 'services'
  | 'topology'
  | 'ml'
  | 'agents'
  | 'operations'
  | 'knowledge'
  | 'alerts'
  | 'recovery'
  | 'analytics'
  | 'evaluation'
  | 'repository'
  | 'probe'
  | 'setup'
  | 'tests';

export type RepoCategory = 'backend' | 'tests' | 'config' | 'docker' | 'docs' | 'roadmap';

export interface RepoFileEntry {
  path: string;
  name: string;
  directory: string;
  extension: string;
  sizeBytes: number;
  lineCount: number;
  category: RepoCategory;
}

export interface RepoTreeResponse {
  root: string;
  totalFiles: number;
  totalBytes: number;
  totalLines: number;
  files: RepoFileEntry[];
}

export interface RepoFileContent {
  path: string;
  name: string;
  sizeBytes: number;
  lineCount: number;
  content: string;
}

export interface HealthResponse {
  status: 'ok';
  service: string;
  version: string;
  environment: string;
  phase: string;
  timestamp: string;
  uptime_seconds: number;
}

export interface SystemInfoResponse {
  app_name: string;
  app_version: string;
  app_env: string;
  phase: string;
  runtime: string;
  target_python_version: string;
  api_v1_prefix: string;
  log_level: string;
  gemini_configured: boolean;
  gemini_model: string;
  gemini_timeout_seconds: number;
  repo_file_count: number;
  python_module_count: number;
  test_file_count: number;
}

export interface GeminiHealthResponse {
  status: 'ok' | 'unconfigured' | 'error';
  configured: boolean;
  model: string;
  latency_ms: number | null;
  response_preview: string | null;
  error_type: string | null;
  error_message: string | null;
  timestamp: string;
}

export interface PyCompileFileResult {
  path: string;
  status: 'passed' | 'failed';
  error: string | null;
}

export interface PyCompileResponse {
  pythonVersion: string;
  checkedAt: string;
  total: number;
  passed: number;
  failed: number;
  results: PyCompileFileResult[];
}

export interface ProbeHistoryEntry {
  id: string;
  endpoint: string;
  method: 'GET' | 'POST';
  statusCode: number;
  latencyMs: number;
  ok: boolean;
  timestamp: string;
}

export type SimServiceName =
  | 'auth-service'
  | 'product-service'
  | 'order-service'
  | 'payment-service'
  | 'notification-service';

export type SimFailureType =
  | 'high_latency'
  | 'db_failure'
  | 'http_500'
  | 'cpu_spike'
  | 'memory_pressure'
  | 'unavailable'
  | 'network_delay';

export interface SimServiceState {
  name: SimServiceName;
  port: number;
  role: string;
  activeFault: SimFailureType | null;
  faultStartedAt: string | null;
  requestCount: number;
  errorCount: number;
  lastLatencyMs: number;
  lastDbLatencyMs: number;
  cpuPercent: number;
  memoryPercent: number;
  errorRatePercent: number;
  status: 'healthy' | 'degraded' | 'down';
}

export interface SimDependencyEdge {
  source: string;
  target: string;
  protocol: 'http' | 'postgres' | 'async';
  avgLatencyMs: number;
  errorRatePercent: number;
  status: 'healthy' | 'degraded' | 'down';
}

export interface SimLogEntry {
  id: string;
  timestamp: string;
  service: string;
  level: 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL';
  traceId: string;
  message: string;
  faultType: SimFailureType | null;
}

export interface SimTraceSpan {
  traceId: string;
  spanId: string;
  parentSpanId: string | null;
  service: string;
  operation: string;
  startOffsetMs: number;
  durationMs: number;
  status: 'ok' | 'error';
  httpStatus: number;
  errorMessage: string | null;
}

export interface SimTrace {
  traceId: string;
  timestamp: string;
  totalDurationMs: number;
  status: 'ok' | 'error';
  rootService: string;
  sku: string;
  amount: number;
  spans: SimTraceSpan[];
}

export interface SimLabeledIncident {
  incidentId: string;
  service: SimServiceName;
  failureType: SimFailureType;
  severity: 'medium' | 'high' | 'critical';
  startTime: string;
  endTime: string | null;
  groundTruthRootCause: string;
  affectedServices: string[];
  status: 'active' | 'resolved';
}

export interface SimMetricPoint {
  time: string;
  orderLatencyMs: number;
  paymentLatencyMs: number;
  avgCpuPercent: number;
  errorRatePercent: number;
}

export interface ClusterStatusResponse {
  services: SimServiceState[];
  edges: SimDependencyEdge[];
  activeIncidentsCount: number;
  totalIncidentsCount: number;
}

export interface ClusterTelemetryResponse {
  logs: SimLogEntry[];
  traces: SimTrace[];
  incidents: SimLabeledIncident[];
  metricSeries: SimMetricPoint[];
}

export type FailureCategory = 'healthy' | 'database' | 'network' | 'application' | 'infrastructure';

export interface ServiceAnomalyPrediction {
  service: SimServiceName;
  anomalyScore: number;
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

export interface AgentStepResult {
  agent: string;
  label: string;
  status: 'completed' | 'failed';
  durationMs: number;
  summary: string;
}

export interface AgentToolAuditEntry {
  id: string;
  agent: string;
  toolName: string;
  arguments: Record<string, string | number>;
  status: 'success' | 'error';
  durationMs: number;
  summary: string;
  timestamp: string;
}

export interface AgentRootCauseConclusion {
  rank: number;
  service: string;
  category: string;
  confidence: number;
  supportingEvidence: string[];
  uncertaintyNote: string;
}

export interface InvestigationRun {
  investigationId: string;
  startedAt: string;
  completedAt: string;
  status: 'completed' | 'failed';
  reasoningMode: 'deterministic' | 'gemini';
  geminiNote: string | null;
  activeGroundTruth: SimLabeledIncident | null;
  top1Match: boolean | null;
  evidenceCoverage: number;
  toolSuccessRate: number;
  unsupportedClaims: number;
  steps: AgentStepResult[];
  toolAudit: AgentToolAuditEntry[];
  conclusions: AgentRootCauseConclusion[];
  executiveSummary: string;
}

export interface RecoveryProposal {
  proposalId: string;
  incidentId: string;
  targetService: SimServiceName;
  failureCategory: string;
  action: string;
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

export interface RecoveryStateResponse {
  proposals: RecoveryProposal[];
  reports: IncidentReportRecord[];
  verificationSuccessRate: number | null;
  pendingApprovalCount: number;
}

export interface AnalyticsSummaryResponse {
  systemHealthPercent: number;
  healthyServices: number;
  totalServices: number;
  activeIncidents: number;
  totalIncidents: number;
  criticalIncidents: number;
  avgResponseTimeMs: number;
  anomalyCount: number;
  metricSeries: SimMetricPoint[];
  incidentsByService: Array<{ service: string; count: number }>;
  rootCauseDistribution: Array<{ cause: string; count: number }>;
  agentMetrics: {
    totalInvestigations: number;
    completionRate: number | null;
    avgEvidenceCoverage: number | null;
    toolSuccessRate: number | null;
    unsupportedConclusionRate: number | null;
  };
  recoveryMetrics: {
    totalProposals: number;
    pendingApprovals: number;
    totalReports: number;
    verificationSuccessRate: number | null;
  };
  benchmark: MlBenchmarkResponse;
}

export interface TopologyResponse {
  services: SimServiceState[];
  edges: SimDependencyEdge[];
  probableRootCause: RootCauseRankingItem | null;
  rootCauseRanking: RootCauseRankingItem[];
  traces: SimTrace[];
  logs: SimLogEntry[];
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
  kind: 'prediction';
  service: SimServiceName;
  metric: 'cpu_percent' | 'memory_percent' | 'db_latency_ms' | 'api_latency_ms';
  currentValue: number;
  projectedValue: number;
  threshold: number;
  horizonSteps: number;
  predictedSeverity: 'low' | 'medium' | 'high';
  earlyWarning: string;
}

export interface AdvancedDetectionResponse {
  adaptiveThresholds: AdaptiveThresholdItem[];
  logAnomalies: LogAnomalyItem[];
  trafficAnomaly: {
    recentWindowTraces: number;
    errorTraceRatio: number;
    avgTraceDurationMs: number;
    status: 'nominal' | 'unusual';
  };
  correlatedGroups: CorrelatedAnomalyGroup[];
  predictions: PredictiveWarning[];
  confirmedIncidentsCount: number;
  ml: MlAnalysisResponse;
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

export interface NaturalLanguageAnswer {
  question: string;
  mode: 'gemini' | 'deterministic';
  model: string | null;
  answer: string;
  evidenceReferences: string[];
  groundingNote: string;
  answeredAt: string;
}

export interface AdvancedEvaluationResponse {
  mlMetrics: {
    precision: number;
    recall: number;
    f1: number;
    falsePositiveRate: number;
    detectionLatencyMs: number | null;
  };
  rootCauseMetrics: { top1Accuracy: number; top3Accuracy: number; mrr: number };
  naiveBaselineMetrics: { top1Accuracy: number; top3Accuracy: number; mrr: number };
  agentMetrics: {
    totalInvestigations: number;
    investigationCompletionRate: number | null;
    toolExecutionSuccessRate: number | null;
    evidenceCoverage: number | null;
    unsupportedConclusionRate: number | null;
  };
  recoveryMetrics: {
    totalProposals: number;
    approvedExecuted: number;
    recoverySuccessRate: number | null;
    verificationSuccessRate: number | null;
    mttdSeconds: number | null;
    mttrSeconds: number | null;
  };
  provenanceNote: string;
}

export type AlertSeverity = 'info' | 'warning' | 'high' | 'critical';
export type AlertChannelType = 'email' | 'slack' | 'teams' | 'webhook';
export type AlertEventType =
  | 'critical_anomaly'
  | 'application_downtime'
  | 'high_error_rate'
  | 'latency_spike'
  | 'resource_spike'
  | 'database_failure'
  | 'dependency_failure'
  | 'incident_created'
  | 'incident_escalated'
  | 'incident_acknowledged'
  | 'incident_resolved'
  | 'test_notification';
export type AlertThresholdOperator = 'gt' | 'gte' | 'lt' | 'lte' | 'eq';
export type AlertWorkflowStatus = 'open' | 'acknowledged' | 'investigating' | 'resolved';

export interface AlertOrganizationOption {
  organizationId: string;
  name: string;
}

export interface AlertApplicationOption {
  appId: string;
  organizationId: string;
  name: string;
  environment: string;
}

export interface AlertChannel {
  channelId: string;
  organizationId: string;
  appId: string | null;
  name: string;
  channelType: AlertChannelType;
  enabled: boolean;
  config: Record<string, unknown>;
  hasSecret: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AlertEvent {
  eventId: string;
  organizationId: string;
  appId: string | null;
  incidentId: string;
  idempotencyKey: string;
  eventType: AlertEventType;
  severity: AlertSeverity;
  serviceName: string | null;
  environment: string | null;
  title: string;
  description: string;
  rootCauseSummary: string | null;
  recommendedAction: string | null;
  investigationUrl: string | null;
  anomalyDetails: Record<string, unknown>;
  status: 'pending' | 'delivered' | 'partial' | 'failed' | 'suppressed' | 'grouped';
  groupKey: string | null;
  suppressedReason: string | null;
  detectedAt: string;
  createdAt: string;
}

export interface AlertDelivery {
  deliveryId: string;
  eventId: string;
  channelId: string;
  organizationId: string;
  channelType: AlertChannelType;
  status: 'pending' | 'retrying' | 'delivered' | 'failed';
  attemptCount: number;
  maxAttempts: number;
  latencyMs: number | null;
  httpStatus: number | null;
  errorMessage: string | null;
  renderedSubject: string | null;
  nextRetryAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AlertActionRecord {
  ackId: string;
  eventId: string;
  organizationId: string;
  incidentId: string;
  status: AlertWorkflowStatus;
  assignedTo: string | null;
  actor: string;
  comment: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface AlertEscalationHistoryItem {
  escalationId: string;
  policyId: string;
  eventId: string;
  organizationId: string;
  incidentId: string;
  stepOrder: number;
  recipientRole: string;
  channelIds: string[];
  deliveryEventId: string | null;
  triggeredAt: string;
}

export interface AlertEventDetail {
  event: AlertEvent;
  deliveries: AlertDelivery[];
  workflowStatus: AlertWorkflowStatus;
  assignedTo: string | null;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  actions: AlertActionRecord[];
  escalations: AlertEscalationHistoryItem[];
}

export interface AlertMetrics {
  totalAlertsGenerated: number;
  notificationsDelivered: number;
  notificationsFailed: number;
  notificationsRetrying: number;
  failureRatePercent: number;
  avgDeliveryLatencyMs: number | null;
  duplicateAlertsSuppressed: number;
  groupedAlertsCount: number;
  maintenanceSuppressedCount: number;
  activeChannelsCount: number;
  activeRulesCount: number;
  activeMaintenanceWindowsCount: number;
}

export interface AlertRule {
  ruleId: string;
  organizationId: string;
  appId: string | null;
  name: string;
  description: string;
  environment: string | null;
  serviceName: string | null;
  severity: AlertSeverity;
  metricType: string;
  thresholdOperator: AlertThresholdOperator;
  thresholdValue: number;
  evaluationWindowSeconds: number;
  channelIds: string[];
  notificationFrequencySeconds: number;
  cooldownSeconds: number;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AlertMaintenanceWindow {
  windowId: string;
  organizationId: string;
  appId: string | null;
  serviceName: string | null;
  environment: string | null;
  reason: string;
  startsAt: string;
  endsAt: string;
  createdBy: string;
  createdAt: string;
}

export interface AlertEscalationStep {
  stepId?: string;
  stepOrder: number;
  waitMinutes: number;
  recipientRole: string;
  channelIds: string[];
}

export interface AlertEscalationPolicy {
  policyId: string;
  organizationId: string;
  appId: string | null;
  name: string;
  description: string;
  minSeverity: AlertSeverity;
  enabled: boolean;
  steps: AlertEscalationStep[];
  createdAt: string;
  updatedAt: string;
}

export interface AlertPreferences {
  preferenceId: string;
  organizationId: string;
  appId: string | null;
  severityRouting: Record<string, string[]>;
  digestEnabled: boolean;
  defaultEmailRecipients: string[];
  updatedAt: string;
}

export interface AlertWebhookSpec {
  signatureHeader: string;
  signatureFormat: string;
  signedPayload: string;
  timestampHeader: string;
  eventHeader: string;
  recommendedReplayWindowSeconds: number;
  supportedEventTypes: string[];
  slackFormat: string;
  teamsFormat: string;
}

