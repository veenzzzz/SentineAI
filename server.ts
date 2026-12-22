import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import JSZip from 'jszip';
import { GoogleGenAI } from '@google/genai';
import { clusterSimulator, type SimFailureType, type SimServiceName } from './server/clusterSimulator.ts';
import { analyzeLiveCluster, runDeterministicBenchmark } from './server/mlRuntime.ts';
import { getInvestigations, runLiveInvestigation } from './server/agentRunner.ts';
import {
  approveAndExecuteRecovery,
  getRecoveryState,
  proposeRecovery,
  rejectRecovery,
} from './server/recoveryManager.ts';
import {
  answerNaturalLanguageQuery,
  getAdvancedDetectionAndPredictions,
  getChaosScenarios,
  getDeploymentCorrelations,
  getEvaluationMetrics,
  reconstructTimeline,
  searchKnowledgeBase,
  syncKnowledgeBaseFromReports,
  triggerDeployment,
} from './server/advancedEngines.ts';
import {
  createOrganization,
  deleteApplication,
  deleteOrganization,
  DuplicateOrganizationError,
  getApplication,
  getOrganization,
  listApplications,
  listOnboardingAuditLogs,
  listOrganizations,
  recordOnboardingAudit,
  registerApplication,
  syncApplicationTelemetryState,
  updateApplication,
  updateOrganization,
  type ApplicationArchitecture,
  type DeploymentEnvironment,
} from './server/onboardingStore.ts';
import {
  isValidTenantId,
  resolveTenantMiddleware,
  verifyOrgPathAccess,
  type TenantRequest,
} from './server/tenantMiddleware.ts';
import {
  issueCredential,
  listCredentials,
  purgeCredentialsForApp,
  purgeCredentialsForOrg,
  revokeCredential,
  rotateCredentials,
} from './server/credentialStore.ts';
import {
  requireIngestionAuth,
  type AuthenticatedIngestionRequest,
} from './server/authMiddleware.ts';
import { parseLogContent } from './server/logParser.ts';
import { buildDockerGuide, buildOtelGuide, buildRestApiGuide } from './server/integrationGuides.ts';
import {
  computeApplicationHealth,
  getRecentTelemetry,
  ingestEvents,
  ingestLogs,
  ingestMetrics,
  ingestOtlp,
  ingestParsedUpload,
  ingestTraces,
  listDiscoveredServices,
  listUploads,
  purgeTelemetryForApp,
  purgeTelemetryForOrg,
  updateDiscoveredService,
} from './server/telemetryStore.ts';
import {
  checkAlertRateLimit,
  createAlertChannel,
  createAlertRule,
  createEscalationPolicy,
  createMaintenanceWindow,
  deleteAlertChannel,
  deleteAlertRule,
  deleteEscalationPolicy,
  deleteMaintenanceWindow,
  dispatchAlertEvent,
  evaluateAndDispatchRules,
  getAlertEventDetail,
  getAlertMetrics,
  getNotificationPreferences,
  getWebhookSpec,
  listAlertActions,
  listAlertChannels,
  listAlertEvents,
  listAlertRules,
  listEscalationHistory,
  listEscalationPolicies,
  listMaintenanceWindows,
  recordAlertAction,
  runEscalationTick,
  testAlertChannel,
  updateAlertChannel,
  updateAlertRule,
  updateEscalationPolicy,
  updateNotificationPreferences,
  type AlertEventType,
  type AlertSeverity,
  type AlertWorkflowStatus,
  type ChannelType,
  type ThresholdOperator,
} from './server/alertingStore.ts';

const execFileAsync = promisify(execFile);

const PORT = Number(process.env.PORT || 3000);
const APP_ROOT = process.cwd();
const REPO_ROOT = path.resolve(APP_ROOT, 'sentinel-ai');
const DIST_DIR = path.resolve(APP_ROOT, 'dist');
const SERVER_STARTED_AT = Date.now();
const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || 'gemini-helium';
const IGNORED_DIRS = new Set(['__pycache__', '.venv', 'venv', 'node_modules', '.git', '.pytest_cache', '.ruff_cache']);

interface RepoFileEntry {
  path: string;
  name: string;
  directory: string;
  extension: string;
  sizeBytes: number;
  lineCount: number;
  category: 'backend' | 'tests' | 'config' | 'docker' | 'docs' | 'roadmap';
}

interface PyCompileFileResult {
  path: string;
  status: 'passed' | 'failed';
  error: string | null;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function classifyRepoFile(relPath: string): RepoFileEntry['category'] {
  if (relPath.startsWith('backend/')) return 'backend';
  if (relPath.startsWith('microservices/')) return 'backend';
  if (relPath.startsWith('telemetry/')) return 'backend';
  if (relPath.startsWith('ml_engine/')) return 'backend';
  if (relPath.startsWith('agents/')) return 'backend';
  if (relPath.startsWith('tests/')) return 'tests';
  if (relPath === 'Dockerfile' || relPath === 'docker-compose.yml' || relPath.startsWith('docker/')) return 'docker';
  if (relPath === 'pyproject.toml' || relPath === '.env.example' || relPath === '.gitignore') return 'config';
  if (relPath === 'README.md' || relPath.startsWith('docs/')) return 'docs';
  return 'roadmap';
}

function scanRepoFiles(dirPath: string, results: RepoFileEntry[] = []): RepoFileEntry[] {
  if (!fs.existsSync(dirPath)) {
    return results;
  }
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name) || entry.name.endsWith('.pyc')) {
      continue;
    }
    const absPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      scanRepoFiles(absPath, results);
    } else if (entry.isFile()) {
      const relPath = path.relative(REPO_ROOT, absPath).replace(/\\/g, '/');
      const stat = fs.statSync(absPath);
      const content = fs.readFileSync(absPath, 'utf-8');
      const lineCount = content.length === 0 ? 0 : content.split('\n').length;
      const ext = path.extname(entry.name).toLowerCase() || (entry.name.startsWith('.') ? entry.name : 'text');
      const parentDir = path.dirname(relPath).replace(/\\/g, '/');
      results.push({
        path: relPath,
        name: entry.name,
        directory: parentDir === '.' ? '/' : parentDir,
        extension: ext,
        sizeBytes: stat.size,
        lineCount,
        category: classifyRepoFile(relPath),
      });
    }
  }
  return results.sort((a, b) => a.path.localeCompare(b.path));
}

function resolveSafeRepoFile(requestedPath: string): string | null {
  if (!requestedPath || requestedPath.includes('\0')) {
    return null;
  }
  const normalized = path.normalize(requestedPath).replace(/^(\.\.(\/|\\|$))+/, '');
  const resolved = path.resolve(REPO_ROOT, normalized);
  if (!resolved.startsWith(REPO_ROOT + path.sep)) {
    return null;
  }
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    return null;
  }
  return resolved;
}

async function startServer() {
  const app = express();
  const smallJson = express.json({ limit: '256kb' });
  const largeJson = express.json({ limit: '6mb' });
  app.use((req, res, next) => {
    const isLargeUpload =
      req.path.endsWith('/logs/preview') ||
      req.path.endsWith('/logs/upload') ||
      req.path === '/api/v1/ingest/otel';
    (isLargeUpload ? largeJson : smallJson)(req, res, next);
  });

  app.use((req: Request, res: Response, next: NextFunction) => {
    const incomingId = req.header('X-Request-ID');
    const requestId = incomingId && /^[a-zA-Z0-9._-]{1,64}$/.test(incomingId)
      ? incomingId
      : crypto.randomUUID();
    res.setHeader('X-Request-ID', requestId);
    next();
  });

  app.get('/api/v1/health', (_req: Request, res: Response) => {
    const uptimeSeconds = Number(((Date.now() - SERVER_STARTED_AT) / 1000).toFixed(3));
    res.json({
      status: 'ok',
      service: 'SentinelAI',
      version: '0.1.0',
      environment: process.env.NODE_ENV || 'development',
      phase: 'phase-1',
      timestamp: new Date().toISOString(),
      uptime_seconds: uptimeSeconds,
    });
  });

  app.get('/api/v1/system/info', (_req: Request, res: Response) => {
    const files = scanRepoFiles(REPO_ROOT);
    const pythonFiles = files.filter((f) => f.extension === '.py');
    const testFiles = files.filter((f) => f.category === 'tests' && f.name.startsWith('test_'));
    res.json({
      app_name: 'SentinelAI',
      app_version: '0.1.0',
      app_env: process.env.NODE_ENV || 'development',
      phase: 'phase-7',
      runtime: `Node.js ${process.version}`,
      target_python_version: '3.12',
      api_v1_prefix: '/api/v1',
      log_level: process.env.LOG_LEVEL || 'INFO',
      gemini_configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      gemini_model: GEMINI_MODEL,
      gemini_timeout_seconds: 20,
      repo_file_count: files.length,
      python_module_count: pythonFiles.length,
      test_file_count: testFiles.length,
    });
  });

  app.post('/api/v1/health/gemini', async (req: Request, res: Response) => {
    const rawPrompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const prompt = rawPrompt.length > 0 ? rawPrompt : 'Reply with exactly: SENTINEL_OK';

    if (prompt.length > 500) {
      res.status(422).json({
        error: 'validation_error',
        message: 'Prompt must be 500 characters or fewer.',
      });
      return;
    }

    const client = getGeminiClient();
    const now = new Date().toISOString();

    if (!client) {
      res.status(503).json({
        status: 'unconfigured',
        configured: false,
        model: GEMINI_MODEL,
        latency_ms: null,
        response_preview: null,
        error_type: 'GeminiNotConfiguredError',
        error_message: 'GEMINI_API_KEY is not configured in the server environment.',
        timestamp: now,
      });
      return;
    }

    const started = performance.now();
    try {
      const interaction = await client.interactions.create({
        model: GEMINI_MODEL,
        input: prompt,
        system_instruction: 'You are the Phase 1 health probe for SentinelAI. Respond concisely and directly to the prompt without invented telemetry.',
        generation_config: { thinking_level: 'low' },
        store: false,
      });
      const latencyMs = Number((performance.now() - started).toFixed(2));
      const preview = (interaction.output_text ?? '').trim().slice(0, 320);

      res.json({
        status: 'ok',
        configured: true,
        model: GEMINI_MODEL,
        latency_ms: latencyMs,
        response_preview: preview,
        error_type: null,
        error_message: null,
        timestamp: now,
      });
    } catch (err: unknown) {
      const latencyMs = Number((performance.now() - started).toFixed(2));
      const message = err instanceof Error ? err.message : 'Unknown upstream Gemini API error';
      const statusHint = /429|RESOURCE_EXHAUSTED/i.test(message)
        ? 429
        : /403|PERMISSION_DENIED|API_KEY_INVALID/i.test(message)
          ? 403
          : /404|NOT_FOUND/i.test(message)
            ? 404
            : 502;

      res.status(statusHint).json({
        status: 'error',
        configured: true,
        model: GEMINI_MODEL,
        latency_ms: latencyMs,
        response_preview: null,
        error_type: err instanceof Error ? err.name : 'APIError',
        error_message: message.slice(0, 300),
        timestamp: now,
      });
    }
  });

  app.get('/api/v1/repo/tree', (_req: Request, res: Response) => {
    const files = scanRepoFiles(REPO_ROOT);
    const totalBytes = files.reduce((acc, file) => acc + file.sizeBytes, 0);
    const totalLines = files.reduce((acc, file) => acc + file.lineCount, 0);
    res.json({
      root: 'sentinel-ai',
      totalFiles: files.length,
      totalBytes,
      totalLines,
      files,
    });
  });

  app.get('/api/v1/repo/file', (req: Request, res: Response) => {
    const requested = typeof req.query.path === 'string' ? req.query.path : '';
    const safePath = resolveSafeRepoFile(requested);
    if (!safePath) {
      res.status(404).json({
        error: 'not_found',
        message: 'Requested repository file was not found.',
      });
      return;
    }

    const content = fs.readFileSync(safePath, 'utf-8');
    const relPath = path.relative(REPO_ROOT, safePath).replace(/\\/g, '/');
    res.json({
      path: relPath,
      name: path.basename(safePath),
      sizeBytes: Buffer.byteLength(content, 'utf-8'),
      lineCount: content.length === 0 ? 0 : content.split('\n').length,
      content,
    });
  });

  app.post('/api/v1/repo/verify-python', async (_req: Request, res: Response) => {
    const files = scanRepoFiles(REPO_ROOT).filter((file) => file.extension === '.py');
    let pythonVersion = 'unknown';

    try {
      const versionOut = await execFileAsync('python3', ['--version']);
      pythonVersion = (versionOut.stdout || versionOut.stderr).trim();
    } catch {
      res.status(503).json({
        error: 'python_unavailable',
        message: 'python3 runtime is not available in this server container.',
      });
      return;
    }

    const results: PyCompileFileResult[] = [];
    for (const file of files) {
      const safePath = resolveSafeRepoFile(file.path);
      if (!safePath) continue;
      try {
        await execFileAsync('python3', ['-B', '-c', 'import py_compile, sys; py_compile.compile(sys.argv[1], doraise=True)', safePath], {
          timeout: 5000,
        });
        results.push({ path: file.path, status: 'passed', error: null });
      } catch (err: unknown) {
        const stderr = err && typeof err === 'object' && 'stderr' in err ? String(err.stderr) : 'Syntax verification failed';
        results.push({ path: file.path, status: 'failed', error: stderr.trim().slice(0, 300) });
      }
    }

    const passed = results.filter((r) => r.status === 'passed').length;
    const failed = results.filter((r) => r.status === 'failed').length;

    res.json({
      pythonVersion,
      checkedAt: new Date().toISOString(),
      total: results.length,
      passed,
      failed,
      results,
    });
  });

  app.get('/api/v1/repo/export', async (_req: Request, res: Response) => {
    try {
      const files = scanRepoFiles(REPO_ROOT);
      const zip = new JSZip();
      const folder = zip.folder('sentinel-ai');
      if (!folder) {
        res.status(500).json({ error: 'archive_error', message: 'Failed to create archive root.' });
        return;
      }

      for (const file of files) {
        const safePath = resolveSafeRepoFile(file.path);
        if (!safePath) continue;
        folder.file(file.path, fs.readFileSync(safePath));
      }

      const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="sentinel-ai.zip"');
      res.setHeader('Content-Length', String(buffer.length));
      res.send(buffer);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to build ZIP archive';
      res.status(500).json({ error: 'archive_error', message });
    }
  });

  // ---- Phase 2: Simulated E-Commerce Microservices & Telemetry Routes ----
  const ALLOWED_SERVICES = new Set<SimServiceName>([
    'auth-service',
    'product-service',
    'order-service',
    'payment-service',
    'notification-service',
  ]);
  const ALLOWED_FAULTS = new Set<SimFailureType>([
    'high_latency',
    'db_failure',
    'http_500',
    'cpu_spike',
    'memory_pressure',
    'unavailable',
    'network_delay',
  ]);

  app.get('/api/v1/cluster/status', (_req: Request, res: Response) => {
    res.json(clusterSimulator.getStatus());
  });

  app.get('/api/v1/cluster/telemetry', (_req: Request, res: Response) => {
    res.json(clusterSimulator.getTelemetry());
  });

  app.post('/api/v1/cluster/fault', (req: Request, res: Response) => {
    const service = req.body?.service as SimServiceName;
    const failureType = req.body?.failureType as SimFailureType;

    if (!ALLOWED_SERVICES.has(service) || !ALLOWED_FAULTS.has(failureType)) {
      res.status(422).json({
        error: 'validation_error',
        message: 'Invalid service or failureType provided.',
      });
      return;
    }

    const incident = clusterSimulator.injectFault(service, failureType);
    res.json({
      incident,
      status: clusterSimulator.getStatus(),
      telemetry: clusterSimulator.getTelemetry(),
    });
  });

  app.post('/api/v1/cluster/fault/clear', (req: Request, res: Response) => {
    const service = req.body?.service as SimServiceName | undefined;
    if (service !== undefined && !ALLOWED_SERVICES.has(service)) {
      res.status(422).json({
        error: 'validation_error',
        message: 'Invalid service name provided.',
      });
      return;
    }

    clusterSimulator.clearFault(service);
    res.json({
      status: clusterSimulator.getStatus(),
      telemetry: clusterSimulator.getTelemetry(),
    });
  });

  app.post('/api/v1/cluster/traffic', (req: Request, res: Response) => {
    const rawCount = Number(req.body?.count ?? 5);
    const count = Number.isFinite(rawCount) ? Math.max(1, Math.min(20, Math.round(rawCount))) : 5;
    const traces = clusterSimulator.generateTrafficBurst(count);
    res.json({
      generatedCount: traces.length,
      status: clusterSimulator.getStatus(),
      telemetry: clusterSimulator.getTelemetry(),
    });
  });

  // ---- Phase 3: Live ML Intelligence Engine Routes ----
  app.get('/api/v1/ml/analyze', (_req: Request, res: Response) => {
    const status = clusterSimulator.getStatus();
    const telemetry = clusterSimulator.getTelemetry();
    const result = analyzeLiveCluster(
      status.services,
      status.edges,
      telemetry.logs,
      telemetry.metricSeries,
      telemetry.incidents,
    );
    res.json(result);
  });

  app.post('/api/v1/ml/evaluate', (_req: Request, res: Response) => {
    res.json(runDeterministicBenchmark());
  });

  // ---- Phase 4: Multi-Agent Investigation Workflow Routes ----
  app.get('/api/v1/agents/investigations', (_req: Request, res: Response) => {
    res.json({ investigations: getInvestigations() });
  });

  app.post('/api/v1/agents/investigate', async (req: Request, res: Response) => {
    const useGemini = Boolean(req.body?.useGemini);
    const status = clusterSimulator.getStatus();
    const telemetry = clusterSimulator.getTelemetry();

    const run = await runLiveInvestigation({
      services: status.services,
      edges: status.edges,
      logs: telemetry.logs,
      metricSeries: telemetry.metricSeries,
      incidents: telemetry.incidents,
      useGemini,
      geminiClient: getGeminiClient(),
      geminiModel: GEMINI_MODEL,
    });
    res.json(run);
  });

  // ---- Phase 5: Recovery Recommendations, Human Approval & Verification ----
  app.get('/api/v1/recovery/state', (_req: Request, res: Response) => {
    res.json(getRecoveryState());
  });

  app.post('/api/v1/recovery/propose', (_req: Request, res: Response) => {
    const proposal = proposeRecovery();
    res.json({ proposal, state: getRecoveryState() });
  });

  // ---- Phase 6: Executive Analytics Summary ----
  app.get('/api/v1/analytics/summary', (_req: Request, res: Response) => {
    const cluster = clusterSimulator.getStatus();
    const telemetry = clusterSimulator.getTelemetry();
    const ml = analyzeLiveCluster(
      cluster.services,
      cluster.edges,
      telemetry.logs,
      telemetry.metricSeries,
      telemetry.incidents,
    );
    const investigations = getInvestigations();
    const recovery = getRecoveryState();

    const avgLatencyMs =
      cluster.services.length > 0
        ? Number(
            (
              cluster.services.reduce((sum, s) => sum + s.lastLatencyMs, 0) /
              cluster.services.length
            ).toFixed(1),
          )
        : 0;
    const healthyServices = cluster.services.filter((s) => s.status === 'healthy').length;
    const criticalIncidents = telemetry.incidents.filter((i) => i.severity === 'critical').length;
    const anomalyCount = ml.servicePredictions.filter((p) => p.isAnomaly).length;

    const incidentsByServiceMap = new Map<string, number>();
    const rootCauseDistMap = new Map<string, number>();

    for (const svc of cluster.services) {
      incidentsByServiceMap.set(svc.name, 0);
    }
    for (const inc of telemetry.incidents) {
      incidentsByServiceMap.set(inc.service, (incidentsByServiceMap.get(inc.service) ?? 0) + 1);
      rootCauseDistMap.set(inc.failureType, (rootCauseDistMap.get(inc.failureType) ?? 0) + 1);
    }

    const totalToolCalls = investigations.reduce((sum, r) => sum + r.toolAudit.length, 0);
    const successfulToolCalls = investigations.reduce(
      (sum, r) => sum + r.toolAudit.filter((t) => t.status === 'success').length,
      0,
    );
    const totalUnsupported = investigations.reduce((sum, r) => sum + r.unsupportedClaims, 0);
    const avgEvidenceCoverage =
      investigations.length > 0
        ? Number(
            (
              investigations.reduce((sum, r) => sum + r.evidenceCoverage, 0) /
              investigations.length
            ).toFixed(3),
          )
        : null;

    res.json({
      systemHealthPercent: Number(((healthyServices / cluster.services.length) * 100).toFixed(0)),
      healthyServices,
      totalServices: cluster.services.length,
      activeIncidents: cluster.activeIncidentsCount,
      totalIncidents: cluster.totalIncidentsCount,
      criticalIncidents,
      avgResponseTimeMs: avgLatencyMs,
      anomalyCount,
      metricSeries: telemetry.metricSeries,
      incidentsByService: [...incidentsByServiceMap.entries()].map(([service, count]) => ({
        service,
        count,
      })),
      rootCauseDistribution: [...rootCauseDistMap.entries()].map(([cause, count]) => ({
        cause,
        count,
      })),
      agentMetrics: {
        totalInvestigations: investigations.length,
        completionRate: investigations.length > 0 ? 1 : null,
        avgEvidenceCoverage,
        toolSuccessRate: totalToolCalls > 0 ? Number((successfulToolCalls / totalToolCalls).toFixed(3)) : null,
        unsupportedConclusionRate:
          investigations.length > 0 ? Number((totalUnsupported / investigations.length).toFixed(3)) : null,
      },
      recoveryMetrics: {
        totalProposals: recovery.proposals.length,
        pendingApprovals: recovery.pendingApprovalCount,
        totalReports: recovery.reports.length,
        verificationSuccessRate: recovery.verificationSuccessRate,
      },
      benchmark: runDeterministicBenchmark(),
    });
  });

  app.post('/api/v1/recovery/:proposalId/approve', (req: Request, res: Response) => {
    const approver = typeof req.body?.approver === 'string' ? req.body.approver : 'oncall-engineer';
    const result = approveAndExecuteRecovery(String(req.params.proposalId), approver);
    if (!result) {
      res.status(404).json({
        error: 'not_found',
        message: 'Pending recovery proposal not found or already decided.',
      });
      return;
    }
    syncKnowledgeBaseFromReports();
    res.json({ ...result, state: getRecoveryState() });
  });

  // ---- Advanced Features API Routes ----
  app.get('/api/v1/advanced/detection', (_req: Request, res: Response) => {
    res.json(getAdvancedDetectionAndPredictions());
  });

  app.get('/api/v1/advanced/topology', (_req: Request, res: Response) => {
    const status = clusterSimulator.getStatus();
    const telemetry = clusterSimulator.getTelemetry();
    const ml = analyzeLiveCluster(
      status.services,
      status.edges,
      telemetry.logs,
      telemetry.metricSeries,
      telemetry.incidents,
    );
    res.json({
      services: status.services,
      edges: status.edges,
      probableRootCause: ml.rootCauseRanking[0] ?? null,
      rootCauseRanking: ml.rootCauseRanking,
      traces: telemetry.traces.slice(0, 8),
      logs: telemetry.logs.slice(0, 20),
    });
  });

  app.get('/api/v1/advanced/chaos/scenarios', (_req: Request, res: Response) => {
    res.json({ scenarios: getChaosScenarios() });
  });

  app.post('/api/v1/advanced/chaos/run', (req: Request, res: Response) => {
    const scenarioId = typeof req.body?.scenarioId === 'string' ? req.body.scenarioId : '';
    const scenario = getChaosScenarios().find((s) => s.id === scenarioId);
    if (!scenario) {
      res.status(404).json({ error: 'not_found', message: 'Chaos scenario not found.' });
      return;
    }
    const incident = clusterSimulator.injectFault(scenario.targetService, scenario.failureType);
    res.json({
      scenario,
      incident,
      status: clusterSimulator.getStatus(),
      telemetry: clusterSimulator.getTelemetry(),
    });
  });

  app.get('/api/v1/advanced/deployments', (_req: Request, res: Response) => {
    res.json({ correlations: getDeploymentCorrelations() });
  });

  app.post('/api/v1/advanced/deployments', (req: Request, res: Response) => {
    const service = req.body?.service as SimServiceName;
    if (!ALLOWED_SERVICES.has(service)) {
      res.status(422).json({ error: 'validation_error', message: 'Invalid service name.' });
      return;
    }
    const version = typeof req.body?.version === 'string' ? req.body.version : 'v1.0.1';
    const summary = typeof req.body?.summary === 'string' ? req.body.summary : 'Simulated deployment.';
    const author = typeof req.body?.author === 'string' ? req.body.author : 'release-engineer';
    const deployment = triggerDeployment(service, version, summary, author);
    res.json({ deployment, correlations: getDeploymentCorrelations() });
  });

  app.get('/api/v1/advanced/timeline', (_req: Request, res: Response) => {
    res.json({ events: reconstructTimeline() });
  });

  app.get('/api/v1/advanced/knowledge', (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    res.json(searchKnowledgeBase(q));
  });

  app.get('/api/v1/advanced/evaluation', (_req: Request, res: Response) => {
    res.json(getEvaluationMetrics());
  });

  app.post('/api/v1/investigate/ask', async (req: Request, res: Response) => {
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    const useGemini = Boolean(req.body?.useGemini);
    if (!question || question.length > 400) {
      res.status(422).json({
        error: 'validation_error',
        message: 'Question must be between 1 and 400 characters.',
      });
      return;
    }
    const answer = await answerNaturalLanguageQuery({
      question,
      useGemini,
      geminiClient: getGeminiClient(),
      geminiModel: GEMINI_MODEL,
    });
    res.json(answer);
  });

  // ---- Application Onboarding Phase 1: Registration Routes ----
  const ALLOWED_ENVS = new Set<DeploymentEnvironment>(['development', 'staging', 'production']);
  const ALLOWED_ARCH = new Set<ApplicationArchitecture>(['monolithic', 'microservices']);

  // Phase 2: Organization Management & Tenant Isolation
  app.post('/api/v1/organizations', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const body = req.body ?? {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const description = typeof body.description === 'string' ? body.description : '';
    if (name.length < 2 || name.length > 120) {
      res.status(422).json({ error: 'validation_error', message: 'Organization name must be 2–120 characters.' });
      return;
    }
    try {
      const org = createOrganization({ name, description }, req.tenant?.actor ?? 'workspace');
      res.status(201).json(org);
    } catch (err) {
      if (err instanceof DuplicateOrganizationError) {
        res.status(409).json({ error: 'conflict', message: err.message });
        return;
      }
      throw err;
    }
  });

  app.get('/api/v1/organizations', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    res.json({ organizations: listOrganizations(req.tenant?.organizationId ?? undefined) });
  });

  app.get('/api/v1/organizations/:orgId', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = verifyOrgPathAccess(req, res, String(req.params.orgId));
    if (!orgId) return;
    const org = getOrganization(orgId);
    if (!org) {
      res.status(404).json({ error: 'not_found', message: 'Organization not found.' });
      return;
    }
    res.json(org);
  });

  app.patch('/api/v1/organizations/:orgId', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = verifyOrgPathAccess(req, res, String(req.params.orgId));
    if (!orgId) return;
    const body = req.body ?? {};
    const patch: { name?: string; description?: string } = {};
    if (typeof body.name === 'string') {
      if (body.name.trim().length < 2 || body.name.trim().length > 120) {
        res.status(422).json({ error: 'validation_error', message: 'Organization name must be 2–120 characters.' });
        return;
      }
      patch.name = body.name;
    }
    if (typeof body.description === 'string') patch.description = body.description;
    try {
      const updated = updateOrganization(orgId, patch, req.tenant?.actor ?? 'workspace');
      if (!updated) {
        res.status(404).json({ error: 'not_found', message: 'Organization not found.' });
        return;
      }
      res.json(updated);
    } catch (err) {
      if (err instanceof DuplicateOrganizationError) {
        res.status(409).json({ error: 'conflict', message: err.message });
        return;
      }
      throw err;
    }
  });

  app.delete('/api/v1/organizations/:orgId', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = verifyOrgPathAccess(req, res, String(req.params.orgId));
    if (!orgId) return;
    const deleted = deleteOrganization(orgId);
    if (!deleted) {
      res.status(404).json({ error: 'not_found', message: 'Organization not found.' });
      return;
    }
    purgeCredentialsForOrg(orgId);
    purgeTelemetryForOrg(orgId);
    res.status(204).send();
  });

  app.get('/api/v1/organizations/:orgId/applications', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = verifyOrgPathAccess(req, res, String(req.params.orgId));
    if (!orgId) return;
    if (!getOrganization(orgId)) {
      res.status(404).json({ error: 'not_found', message: 'Organization not found.' });
      return;
    }
    res.json({ applications: listApplications(orgId) });
  });

  app.get('/api/v1/organizations/:orgId/audit-logs', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = verifyOrgPathAccess(req, res, String(req.params.orgId));
    if (!orgId) return;
    if (!getOrganization(orgId)) {
      res.status(404).json({ error: 'not_found', message: 'Organization not found.' });
      return;
    }
    const rawLimit = Number(req.query.limit ?? 100);
    const limit = Number.isFinite(rawLimit) ? rawLimit : 100;
    res.json({ auditLogs: listOnboardingAuditLogs(orgId, limit) });
  });

  app.post('/api/v1/applications', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const body = req.body ?? {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const organizationName = typeof body.organizationName === 'string' ? body.organizationName.trim() : '';
    const applicationType = typeof body.applicationType === 'string' ? body.applicationType.trim() : '';
    const language = typeof body.language === 'string' ? body.language.trim() : '';
    const environment = (typeof body.environment === 'string' ? body.environment : 'development') as DeploymentEnvironment;
    const architecture = (typeof body.architecture === 'string' ? body.architecture : 'microservices') as ApplicationArchitecture;

    if (name.length < 2 || organizationName.length < 2 || applicationType.length < 2 || language.length < 1) {
      res.status(422).json({
        error: 'validation_error',
        message: 'name, organizationName, applicationType, and language are required.',
      });
      return;
    }
    if (!ALLOWED_ENVS.has(environment) || !ALLOWED_ARCH.has(architecture)) {
      res.status(422).json({
        error: 'validation_error',
        message: 'Invalid environment or architecture value.',
      });
      return;
    }

    let bodyOrg: string | undefined;
    if (typeof body.organizationId === 'string' && body.organizationId.trim() !== '') {
      if (!isValidTenantId(body.organizationId)) {
        res.status(422).json({ error: 'validation_error', message: 'Invalid organizationId format.' });
        return;
      }
      bodyOrg = body.organizationId.trim();
    }
    const tenantOrg = req.tenant?.organizationId ?? null;
    if (tenantOrg && bodyOrg && tenantOrg !== bodyOrg) {
      res.status(403).json({
        error: 'tenant_conflict',
        message: 'Conflicting organizationId between request context and body.',
      });
      return;
    }

    const appRecord = registerApplication(
      {
        name,
        description: typeof body.description === 'string' ? body.description : '',
        organizationName,
        organizationId: tenantOrg ?? bodyOrg,
        applicationType,
        language,
        framework: typeof body.framework === 'string' ? body.framework : 'none',
        environment,
        architecture,
      },
      req.tenant?.actor ?? 'workspace',
    );
    res.status(201).json(appRecord);
  });

  app.get('/api/v1/applications', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    res.json({ applications: listApplications(req.tenant?.organizationId ?? undefined) });
  });

  app.get('/api/v1/applications/:appId', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const record = getApplication(String(req.params.appId), req.tenant?.organizationId ?? undefined);
    if (!record) {
      res.status(404).json({ error: 'not_found', message: 'Application not found.' });
      return;
    }
    res.json(record);
  });

  app.patch('/api/v1/applications/:appId', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const body = req.body ?? {};
    const patch: Record<string, unknown> = {};
    if (typeof body.name === 'string' && body.name.trim().length >= 2) patch.name = body.name.trim();
    if (typeof body.description === 'string') patch.description = body.description;
    if (typeof body.framework === 'string') patch.framework = body.framework;
    if (typeof body.environment === 'string' && ALLOWED_ENVS.has(body.environment as DeploymentEnvironment)) {
      patch.environment = body.environment;
    }
    if (typeof body.architecture === 'string' && ALLOWED_ARCH.has(body.architecture as ApplicationArchitecture)) {
      patch.architecture = body.architecture;
    }
    if (body.alertThresholds && typeof body.alertThresholds === 'object') {
      const th = body.alertThresholds as Record<string, unknown>;
      const cleanedTh: Record<string, number> = {};
      if (typeof th.latencyMs === 'number' && th.latencyMs > 0) cleanedTh.latencyMs = th.latencyMs;
      if (typeof th.errorRatePercent === 'number' && th.errorRatePercent >= 0 && th.errorRatePercent <= 100) {
        cleanedTh.errorRatePercent = th.errorRatePercent;
      }
      if (typeof th.cpuPercent === 'number' && th.cpuPercent > 0 && th.cpuPercent <= 100) {
        cleanedTh.cpuPercent = th.cpuPercent;
      }
      if (typeof th.memoryPercent === 'number' && th.memoryPercent > 0 && th.memoryPercent <= 100) {
        cleanedTh.memoryPercent = th.memoryPercent;
      }
      if (Object.keys(cleanedTh).length > 0) patch.alertThresholds = cleanedTh;
    }
    const updated = updateApplication(
      String(req.params.appId),
      patch,
      req.tenant?.organizationId ?? undefined,
      req.tenant?.actor ?? 'workspace',
    );
    if (!updated) {
      res.status(404).json({ error: 'not_found', message: 'Application not found.' });
      return;
    }
    res.json(updated);
  });

  app.delete('/api/v1/applications/:appId', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const appId = String(req.params.appId);
    const deleted = deleteApplication(
      appId,
      req.tenant?.organizationId ?? undefined,
      req.tenant?.actor ?? 'workspace',
    );
    if (!deleted) {
      res.status(404).json({ error: 'not_found', message: 'Application not found.' });
      return;
    }
    purgeCredentialsForApp(appId);
    purgeTelemetryForApp(appId);
    res.status(204).send();
  });

  // Phase 3: Application Credentials (SHA-256 hash-only, rotation, revocation, rate limiting)
  app.post('/api/v1/applications/:appId/credentials', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const appRecord = getApplication(String(req.params.appId), req.tenant?.organizationId ?? undefined);
    if (!appRecord) {
      res.status(404).json({ error: 'not_found', message: 'Application not found.' });
      return;
    }
    const label = typeof req.body?.label === 'string' && req.body.label.trim() ? req.body.label.trim() : 'default';
    const issued = issueCredential(appRecord.appId, appRecord.organizationId, label);
    recordOnboardingAudit(
      appRecord.organizationId,
      appRecord.appId,
      req.tenant?.actor ?? 'workspace',
      'credential.created',
      `Issued ingestion credential '${issued.keyPrefix}' (label: ${issued.label}).`,
    );
    res.status(201).json(issued);
  });

  app.get('/api/v1/applications/:appId/credentials', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const appRecord = getApplication(String(req.params.appId), req.tenant?.organizationId ?? undefined);
    if (!appRecord) {
      res.status(404).json({ error: 'not_found', message: 'Application not found.' });
      return;
    }
    res.json({ credentials: listCredentials(appRecord.appId, appRecord.organizationId) });
  });

  app.post('/api/v1/applications/:appId/credentials/rotate', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const appRecord = getApplication(String(req.params.appId), req.tenant?.organizationId ?? undefined);
    if (!appRecord) {
      res.status(404).json({ error: 'not_found', message: 'Application not found.' });
      return;
    }
    const label = typeof req.body?.label === 'string' && req.body.label.trim() ? req.body.label.trim() : 'rotated';
    const { credential, revokedCount } = rotateCredentials(appRecord.appId, appRecord.organizationId, label);
    recordOnboardingAudit(
      appRecord.organizationId,
      appRecord.appId,
      req.tenant?.actor ?? 'workspace',
      'credential.rotated',
      `Rotated credentials (revoked ${revokedCount}); issued '${credential.keyPrefix}'.`,
    );
    res.json({ ...credential, revokedPreviousCount: revokedCount });
  });

  app.delete('/api/v1/applications/:appId/credentials/:credentialId', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const appRecord = getApplication(String(req.params.appId), req.tenant?.organizationId ?? undefined);
    if (!appRecord) {
      res.status(404).json({ error: 'not_found', message: 'Application not found.' });
      return;
    }
    const revoked = revokeCredential(String(req.params.credentialId), appRecord.appId, appRecord.organizationId);
    if (!revoked) {
      res.status(404).json({ error: 'not_found', message: 'Credential not found.' });
      return;
    }
    recordOnboardingAudit(
      appRecord.organizationId,
      appRecord.appId,
      req.tenant?.actor ?? 'workspace',
      'credential.revoked',
      `Revoked credential '${revoked.keyPrefix}' (${revoked.credentialId}).`,
    );
    res.json(revoked);
  });

  app.post('/api/v1/credentials/verify', requireIngestionAuth, (req: AuthenticatedIngestionRequest, res: Response) => {
    res.json(req.ingestionAuth);
  });

  // Phase 4: Log File Upload, Secret Redaction & Parsing
  app.post('/api/v1/applications/:appId/logs/preview', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const appRecord = getApplication(String(req.params.appId), req.tenant?.organizationId ?? undefined);
    if (!appRecord) {
      res.status(404).json({ error: 'not_found', message: 'Application not found.' });
      return;
    }
    const filename = typeof req.body?.filename === 'string' ? req.body.filename : '';
    const content = typeof req.body?.content === 'string' ? req.body.content : '';
    const defaultService = typeof req.body?.defaultService === 'string' ? req.body.defaultService : undefined;
    try {
      const { preview } = parseLogContent(filename, content, defaultService);
      res.json(preview);
    } catch (err) {
      res.status(400).json({ error: 'invalid_log_file', message: (err as Error).message });
    }
  });

  app.post('/api/v1/applications/:appId/logs/upload', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const appRecord = getApplication(String(req.params.appId), req.tenant?.organizationId ?? undefined);
    if (!appRecord) {
      res.status(404).json({ error: 'not_found', message: 'Application not found.' });
      return;
    }
    const filename = typeof req.body?.filename === 'string' ? req.body.filename : '';
    const content = typeof req.body?.content === 'string' ? req.body.content : '';
    const defaultService = typeof req.body?.defaultService === 'string' ? req.body.defaultService : undefined;
    try {
      const { preview, entries } = parseLogContent(filename, content, defaultService);
      const { upload, servicesCount } = ingestParsedUpload(
        appRecord,
        {
          appId: appRecord.appId,
          organizationId: appRecord.organizationId,
          filename: preview.filename,
          fileFormat: preview.fileFormat,
          sizeBytes: preview.sizeBytes,
          recordsParsed: preview.recordsParsed,
          parseErrors: preview.parseErrorsCount,
        },
        entries,
      );
      syncApplicationTelemetryState(appRecord.appId, preview.recordsParsed, servicesCount);
      emitAppIncidentsToAlerts(appRecord);
      recordOnboardingAudit(
        appRecord.organizationId,
        appRecord.appId,
        req.tenant?.actor ?? 'workspace',
        'logs.uploaded',
        `Uploaded '${preview.filename}' (${preview.recordsParsed} parsed, ${preview.redactedSecretsCount} redacted).`,
      );
      res.status(201).json({ upload, preview });
    } catch (err) {
      res.status(400).json({ error: 'invalid_log_file', message: (err as Error).message });
    }
  });

  app.get('/api/v1/applications/:appId/logs/uploads', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const appRecord = getApplication(String(req.params.appId), req.tenant?.organizationId ?? undefined);
    if (!appRecord) {
      res.status(404).json({ error: 'not_found', message: 'Application not found.' });
      return;
    }
    res.json({ uploads: listUploads(appRecord.organizationId, appRecord.appId) });
  });

  // Phases 5 & 6: Integration Setup Guides
  const getBaseUrl = (req: Request): string => {
    const proto = req.header('x-forwarded-proto') || req.protocol || 'http';
    const host = req.header('x-forwarded-host') || req.header('host') || `localhost:${PORT}`;
    return `${proto}://${host}`;
  };

  app.get('/api/v1/applications/:appId/integrations/otel', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const appRecord = getApplication(String(req.params.appId), req.tenant?.organizationId ?? undefined);
    if (!appRecord) {
      res.status(404).json({ error: 'not_found', message: 'Application not found.' });
      return;
    }
    const lang = typeof req.query.language === 'string' ? req.query.language : undefined;
    res.json(buildOtelGuide(appRecord, lang, getBaseUrl(req)));
  });

  app.get('/api/v1/applications/:appId/integrations/docker', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const appRecord = getApplication(String(req.params.appId), req.tenant?.organizationId ?? undefined);
    if (!appRecord) {
      res.status(404).json({ error: 'not_found', message: 'Application not found.' });
      return;
    }
    res.json(buildDockerGuide(appRecord, getBaseUrl(req)));
  });

  app.get('/api/v1/applications/:appId/integrations/rest', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const appRecord = getApplication(String(req.params.appId), req.tenant?.organizationId ?? undefined);
    if (!appRecord) {
      res.status(404).json({ error: 'not_found', message: 'Application not found.' });
      return;
    }
    res.json(buildRestApiGuide(appRecord, getBaseUrl(req)));
  });

  // Phases 5 & 6: Authenticated Telemetry Ingestion APIs
  app.post('/api/v1/ingest/otel', requireIngestionAuth, (req: AuthenticatedIngestionRequest, res: Response) => {
    const auth = req.ingestionAuth!;
    const appRecord = getApplication(auth.appId, auth.organizationId);
    if (!appRecord) {
      res.status(404).json({ error: 'not_found', message: 'Application not found.' });
      return;
    }
    const result = ingestOtlp(appRecord, (req.body ?? {}) as Record<string, unknown>);
    if (result.total > 0) {
      syncApplicationTelemetryState(appRecord.appId, result.total, result.servicesCount);
      emitAppIncidentsToAlerts(appRecord);
    }
    res.status(202).json({ appId: appRecord.appId, ingested: result });
  });

  app.post('/api/v1/ingest/logs', requireIngestionAuth, (req: AuthenticatedIngestionRequest, res: Response) => {
    const auth = req.ingestionAuth!;
    const appRecord = getApplication(auth.appId, auth.organizationId);
    if (!appRecord) {
      res.status(404).json({ error: 'not_found', message: 'Application not found.' });
      return;
    }
    const logs = Array.isArray(req.body?.logs) ? req.body.logs : [];
    if (logs.length === 0 || logs.length > 500) {
      res.status(422).json({ error: 'validation_error', message: 'Provide 1–500 log items in logs[].' });
      return;
    }
    const result = ingestLogs(appRecord, logs);
    syncApplicationTelemetryState(appRecord.appId, result.count, result.servicesCount);
    emitAppIncidentsToAlerts(appRecord);
    res.status(202).json({ appId: appRecord.appId, ingestedLogs: result.count });
  });

  app.post('/api/v1/ingest/metrics', requireIngestionAuth, (req: AuthenticatedIngestionRequest, res: Response) => {
    const auth = req.ingestionAuth!;
    const appRecord = getApplication(auth.appId, auth.organizationId);
    if (!appRecord) {
      res.status(404).json({ error: 'not_found', message: 'Application not found.' });
      return;
    }
    const metrics = Array.isArray(req.body?.metrics) ? req.body.metrics : [];
    if (metrics.length === 0 || metrics.length > 500) {
      res.status(422).json({ error: 'validation_error', message: 'Provide 1–500 metric items in metrics[].' });
      return;
    }
    const result = ingestMetrics(appRecord, metrics);
    syncApplicationTelemetryState(appRecord.appId, result.count, result.servicesCount);
    emitAppIncidentsToAlerts(appRecord);
    res.status(202).json({ appId: appRecord.appId, ingestedMetrics: result.count });
  });

  app.post('/api/v1/ingest/traces', requireIngestionAuth, (req: AuthenticatedIngestionRequest, res: Response) => {
    const auth = req.ingestionAuth!;
    const appRecord = getApplication(auth.appId, auth.organizationId);
    if (!appRecord) {
      res.status(404).json({ error: 'not_found', message: 'Application not found.' });
      return;
    }
    const spans = Array.isArray(req.body?.spans) ? req.body.spans : [];
    if (spans.length === 0 || spans.length > 500) {
      res.status(422).json({ error: 'validation_error', message: 'Provide 1–500 span items in spans[].' });
      return;
    }
    const result = ingestTraces(appRecord, spans);
    syncApplicationTelemetryState(appRecord.appId, result.count, result.servicesCount);
    emitAppIncidentsToAlerts(appRecord);
    res.status(202).json({ appId: appRecord.appId, ingestedSpans: result.count });
  });

  app.post('/api/v1/ingest/events', requireIngestionAuth, (req: AuthenticatedIngestionRequest, res: Response) => {
    const auth = req.ingestionAuth!;
    const appRecord = getApplication(auth.appId, auth.organizationId);
    if (!appRecord) {
      res.status(404).json({ error: 'not_found', message: 'Application not found.' });
      return;
    }
    const events = Array.isArray(req.body?.events) ? req.body.events : [];
    if (events.length === 0 || events.length > 200) {
      res.status(422).json({ error: 'validation_error', message: 'Provide 1–200 event items in events[].' });
      return;
    }
    const result = ingestEvents(appRecord, events);
    syncApplicationTelemetryState(appRecord.appId, result.count, result.servicesCount);
    res.status(202).json({ appId: appRecord.appId, ingestedEvents: result.count });
  });

  // Phase 7: Automatic Service Discovery & Manual Corrections
  app.get('/api/v1/applications/:appId/services', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const appRecord = getApplication(String(req.params.appId), req.tenant?.organizationId ?? undefined);
    if (!appRecord) {
      res.status(404).json({ error: 'not_found', message: 'Application not found.' });
      return;
    }
    res.json(listDiscoveredServices(appRecord.organizationId, appRecord.appId));
  });

  app.patch('/api/v1/applications/:appId/services/:serviceId', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const appRecord = getApplication(String(req.params.appId), req.tenant?.organizationId ?? undefined);
    if (!appRecord) {
      res.status(404).json({ error: 'not_found', message: 'Application not found.' });
      return;
    }
    const updated = updateDiscoveredService(
      appRecord.organizationId,
      appRecord.appId,
      String(req.params.serviceId),
      {
        serviceName: typeof req.body?.serviceName === 'string' ? req.body.serviceName : undefined,
        version: typeof req.body?.version === 'string' ? req.body.version : undefined,
        environment: typeof req.body?.environment === 'string' ? req.body.environment : undefined,
        dependencies: Array.isArray(req.body?.dependencies) ? req.body.dependencies : undefined,
      },
    );
    if (!updated) {
      res.status(404).json({ error: 'not_found', message: 'Discovered service not found.' });
      return;
    }
    res.json(updated);
  });

  // Phase 8: Application Health Monitoring & Isolated Telemetry
  app.get('/api/v1/applications/:appId/health', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const appRecord = getApplication(String(req.params.appId), req.tenant?.organizationId ?? undefined);
    if (!appRecord) {
      res.status(404).json({ error: 'not_found', message: 'Application not found.' });
      return;
    }
    res.json(computeApplicationHealth(appRecord));
  });

  app.get('/api/v1/applications/:appId/telemetry', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const appRecord = getApplication(String(req.params.appId), req.tenant?.organizationId ?? undefined);
    if (!appRecord) {
      res.status(404).json({ error: 'not_found', message: 'Application not found.' });
      return;
    }
    const rawLimit = Number(req.query.limit ?? 50);
    res.json(getRecentTelemetry(appRecord.organizationId, appRecord.appId, Number.isFinite(rawLimit) ? rawLimit : 50));
  });

  app.post('/api/v1/recovery/:proposalId/reject', (req: Request, res: Response) => {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : 'Rejected by operator.';
    const proposal = rejectRecovery(String(req.params.proposalId), reason);
    if (!proposal) {
      res.status(404).json({
        error: 'not_found',
        message: 'Pending recovery proposal not found or already decided.',
      });
      return;
    }
    res.json({ proposal, state: getRecoveryState() });
  });

  // ---- Alerting & Notification Management (Phase 1) ----
  function requireOrgId(req: TenantRequest, res: Response): string | null {
    const orgId = req.tenant?.organizationId ?? null;
    if (!orgId) {
      res.status(400).json({
        error: 'missing_organization',
        message: 'X-Organization-ID header or organization_id query parameter is required.',
      });
      return null;
    }
    return orgId;
  }

  function emitAppIncidentsToAlerts(appRecord: NonNullable<ReturnType<typeof getApplication>>): void {
    try {
      const health = computeApplicationHealth(appRecord);
      for (const inc of health.activeIncidents) {
        const titleLower = inc.title.toLowerCase();
        const eventType: AlertEventType = titleLower.includes('error rate')
          ? 'high_error_rate'
          : titleLower.includes('latency')
            ? 'latency_spike'
            : 'resource_spike';
        const severity: AlertSeverity = inc.severity === 'critical' ? 'critical' : 'warning';
        dispatchAlertEvent(appRecord.organizationId, {
          appId: appRecord.appId,
          incidentId: inc.incidentId,
          eventType,
          severity,
          environment: appRecord.environment,
          title: `${appRecord.name}: ${inc.title}`,
          description: inc.reason,
          anomalyDetails: { overallHealth: health.overallHealth },
        });
      }
    } catch {
      // Alert dispatch failures must never interrupt telemetry ingestion.
    }
  }

  const ALLOWED_CHANNEL_TYPES = new Set<ChannelType>(['email', 'slack', 'teams', 'webhook']);
  const ALLOWED_ALERT_SEVERITIES = new Set<AlertSeverity>(['info', 'warning', 'high', 'critical']);
  const ALLOWED_ALERT_EVENT_TYPES = new Set<AlertEventType>([
    'critical_anomaly',
    'application_downtime',
    'high_error_rate',
    'latency_spike',
    'resource_spike',
    'database_failure',
    'dependency_failure',
    'incident_created',
    'incident_escalated',
    'incident_acknowledged',
    'incident_resolved',
    'test_notification',
  ]);

  app.post('/api/v1/alerts/channels', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const body = req.body ?? {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const channelType = (typeof body.channelType === 'string' ? body.channelType : body.channel_type ?? 'email') as ChannelType;
    if (name.length < 2 || name.length > 120) {
      res.status(422).json({ error: 'validation_error', message: 'Channel name must be 2–120 characters.' });
      return;
    }
    if (!ALLOWED_CHANNEL_TYPES.has(channelType)) {
      res.status(422).json({ error: 'validation_error', message: 'Invalid channel type.' });
      return;
    }
    const appId = typeof body.appId === 'string' ? body.appId : typeof body.app_id === 'string' ? body.app_id : null;
    try {
      const created = createAlertChannel(orgId, {
        name,
        channelType,
        appId,
        enabled: body.enabled !== false,
        config: body.config && typeof body.config === 'object' ? body.config : {},
        secret: typeof body.secret === 'string' ? body.secret : null,
      });
      res.status(201).json(created);
    } catch (err) {
      res.status(422).json({ error: 'validation_error', message: (err as Error).message });
    }
  });

  app.get('/api/v1/alerts/channels', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const appId = typeof req.query.app_id === 'string'
      ? req.query.app_id
      : typeof req.query.appId === 'string'
        ? req.query.appId
        : undefined;
    res.json({ channels: listAlertChannels(orgId, appId) });
  });

  app.patch('/api/v1/alerts/channels/:channelId', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const body = req.body ?? {};
    const patch: { name?: string; enabled?: boolean; config?: Record<string, unknown>; secret?: string } = {};
    if (typeof body.name === 'string') {
      if (body.name.trim().length < 2 || body.name.trim().length > 120) {
        res.status(422).json({ error: 'validation_error', message: 'Channel name must be 2–120 characters.' });
        return;
      }
      patch.name = body.name;
    }
    if (typeof body.enabled === 'boolean') patch.enabled = body.enabled;
    if (body.config && typeof body.config === 'object') patch.config = body.config;
    if (typeof body.secret === 'string') patch.secret = body.secret;
    try {
      const updated = updateAlertChannel(String(req.params.channelId), orgId, patch);
      if (!updated) {
        res.status(404).json({ error: 'not_found', message: 'Notification channel not found.' });
        return;
      }
      res.json(updated);
    } catch (err) {
      res.status(422).json({ error: 'validation_error', message: (err as Error).message });
    }
  });

  app.delete('/api/v1/alerts/channels/:channelId', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    if (!deleteAlertChannel(String(req.params.channelId), orgId)) {
      res.status(404).json({ error: 'not_found', message: 'Notification channel not found.' });
      return;
    }
    res.status(204).send();
  });

  app.post('/api/v1/alerts/channels/:channelId/test', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const rl = checkAlertRateLimit(orgId, 'test', 30);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({ error: 'rate_limited', message: 'Too many test notifications. Please retry shortly.' });
      return;
    }
    const result = testAlertChannel(String(req.params.channelId), orgId);
    if (!result) {
      res.status(404).json({ error: 'not_found', message: 'Notification channel not found.' });
      return;
    }
    res.json({ event: result.event, deliveries: result.deliveries });
  });

  app.post('/api/v1/alerts/dispatch', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const rl = checkAlertRateLimit(orgId, 'dispatch', 120);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({ error: 'rate_limited', message: 'Alert dispatch rate limit exceeded.' });
      return;
    }
    const body = req.body ?? {};
    const incidentId = typeof body.incidentId === 'string' ? body.incidentId.trim() : typeof body.incident_id === 'string' ? body.incident_id.trim() : '';
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    if (!incidentId || title.length < 2 || description.length < 2) {
      res.status(422).json({ error: 'validation_error', message: 'incidentId, title, and description are required.' });
      return;
    }
    const eventType = (body.eventType ?? body.event_type ?? 'incident_created') as AlertEventType;
    const severity = (body.severity ?? 'warning') as AlertSeverity;
    if (!ALLOWED_ALERT_EVENT_TYPES.has(eventType) || !ALLOWED_ALERT_SEVERITIES.has(severity)) {
      res.status(422).json({ error: 'validation_error', message: 'Invalid eventType or severity.' });
      return;
    }
    const result = dispatchAlertEvent(orgId, {
      appId: typeof body.appId === 'string' ? body.appId : typeof body.app_id === 'string' ? body.app_id : null,
      incidentId,
      eventType,
      severity,
      serviceName: typeof body.serviceName === 'string' ? body.serviceName : typeof body.service_name === 'string' ? body.service_name : null,
      environment: typeof body.environment === 'string' ? body.environment : null,
      title,
      description,
      rootCauseSummary: typeof body.rootCauseSummary === 'string' ? body.rootCauseSummary : typeof body.root_cause_summary === 'string' ? body.root_cause_summary : null,
      recommendedAction: typeof body.recommendedAction === 'string' ? body.recommendedAction : typeof body.recommended_action === 'string' ? body.recommended_action : null,
      investigationUrl: typeof body.investigationUrl === 'string' ? body.investigationUrl : typeof body.investigation_url === 'string' ? body.investigation_url : null,
      anomalyDetails: body.anomalyDetails && typeof body.anomalyDetails === 'object' ? body.anomalyDetails : body.anomaly_details && typeof body.anomaly_details === 'object' ? body.anomaly_details : {},
      channelIds: Array.isArray(body.channelIds) ? body.channelIds : Array.isArray(body.channel_ids) ? body.channel_ids : undefined,
      idempotencyKey: typeof body.idempotencyKey === 'string' ? body.idempotencyKey : typeof body.idempotency_key === 'string' ? body.idempotency_key : undefined,
      cooldownSeconds: Number.isFinite(Number(body.cooldownSeconds ?? body.cooldown_seconds)) ? Number(body.cooldownSeconds ?? body.cooldown_seconds) : 0,
      respectMaintenance: body.respectMaintenance !== false && body.respect_maintenance !== false,
    });
    res.status(202).json(result);
  });

  app.get('/api/v1/alerts/events', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const appId = typeof req.query.app_id === 'string'
      ? req.query.app_id
      : typeof req.query.appId === 'string'
        ? req.query.appId
        : undefined;
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : undefined;
    const rawLimit = Number(req.query.limit ?? 100);
    res.json({ events: listAlertEvents(orgId, appId, statusFilter, Number.isFinite(rawLimit) ? rawLimit : 100) });
  });

  app.get('/api/v1/alerts/events/:eventId', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const detail = getAlertEventDetail(String(req.params.eventId), orgId);
    if (!detail) {
      res.status(404).json({ error: 'not_found', message: 'Notification event not found.' });
      return;
    }
    res.json(detail);
  });

  app.get('/api/v1/alerts/metrics', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    res.json(getAlertMetrics(orgId));
  });

  app.get('/api/v1/alerts/webhooks/spec', (_req: Request, res: Response) => {
    res.json(getWebhookSpec());
  });

  // ---- Alerting Phase 3: Configurable Rules & Maintenance Windows ----
  const ALLOWED_OPS = new Set<ThresholdOperator>(['gt', 'gte', 'lt', 'lte', 'eq']);

  app.post('/api/v1/alerts/rules', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const body = req.body ?? {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const metricType = typeof body.metricType === 'string' ? body.metricType.trim() : typeof body.metric_type === 'string' ? body.metric_type.trim() : '';
    const thresholdValue = Number(body.thresholdValue ?? body.threshold_value);
    const op = (body.thresholdOperator ?? body.threshold_operator ?? 'gt') as ThresholdOperator;
    const severity = (body.severity ?? 'warning') as AlertSeverity;
    if (name.length < 2 || !metricType || !Number.isFinite(thresholdValue) || !ALLOWED_OPS.has(op) || !ALLOWED_ALERT_SEVERITIES.has(severity)) {
      res.status(422).json({ error: 'validation_error', message: 'Valid name, metricType, thresholdOperator, thresholdValue, and severity are required.' });
      return;
    }
    const rule = createAlertRule(orgId, {
      name,
      description: typeof body.description === 'string' ? body.description : '',
      appId: typeof body.appId === 'string' ? body.appId : typeof body.app_id === 'string' ? body.app_id : null,
      environment: typeof body.environment === 'string' ? body.environment : null,
      serviceName: typeof body.serviceName === 'string' ? body.serviceName : typeof body.service_name === 'string' ? body.service_name : null,
      severity,
      metricType,
      thresholdOperator: op,
      thresholdValue,
      evaluationWindowSeconds: Number(body.evaluationWindowSeconds ?? body.evaluation_window_seconds ?? 60),
      channelIds: Array.isArray(body.channelIds) ? body.channelIds : Array.isArray(body.channel_ids) ? body.channel_ids : [],
      notificationFrequencySeconds: Number(body.notificationFrequencySeconds ?? body.notification_frequency_seconds ?? 300),
      cooldownSeconds: Number(body.cooldownSeconds ?? body.cooldown_seconds ?? 300),
      enabled: body.enabled !== false,
    });
    res.status(201).json(rule);
  });

  app.get('/api/v1/alerts/rules', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const appId = typeof req.query.app_id === 'string' ? req.query.app_id : typeof req.query.appId === 'string' ? req.query.appId : undefined;
    res.json({ rules: listAlertRules(orgId, appId) });
  });

  app.patch('/api/v1/alerts/rules/:ruleId', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const body = req.body ?? {};
    const patch: Record<string, unknown> = {};
    if (typeof body.name === 'string') patch.name = body.name;
    if (typeof body.description === 'string') patch.description = body.description;
    if (typeof body.environment === 'string') patch.environment = body.environment;
    if (typeof body.serviceName === 'string' || typeof body.service_name === 'string') patch.serviceName = body.serviceName ?? body.service_name;
    if (typeof body.severity === 'string' && ALLOWED_ALERT_SEVERITIES.has(body.severity as AlertSeverity)) patch.severity = body.severity;
    if (typeof body.metricType === 'string' || typeof body.metric_type === 'string') patch.metricType = body.metricType ?? body.metric_type;
    if (typeof body.thresholdOperator === 'string' && ALLOWED_OPS.has(body.thresholdOperator as ThresholdOperator)) patch.thresholdOperator = body.thresholdOperator;
    if (typeof body.threshold_operator === 'string' && ALLOWED_OPS.has(body.threshold_operator as ThresholdOperator)) patch.thresholdOperator = body.threshold_operator;
    if (body.thresholdValue !== undefined || body.threshold_value !== undefined) patch.thresholdValue = Number(body.thresholdValue ?? body.threshold_value);
    if (body.cooldownSeconds !== undefined || body.cooldown_seconds !== undefined) patch.cooldownSeconds = Number(body.cooldownSeconds ?? body.cooldown_seconds);
    if (Array.isArray(body.channelIds) || Array.isArray(body.channel_ids)) patch.channelIds = body.channelIds ?? body.channel_ids;
    if (typeof body.enabled === 'boolean') patch.enabled = body.enabled;
    const updated = updateAlertRule(String(req.params.ruleId), orgId, patch);
    if (!updated) {
      res.status(404).json({ error: 'not_found', message: 'Alert rule not found.' });
      return;
    }
    res.json(updated);
  });

  app.delete('/api/v1/alerts/rules/:ruleId', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    if (!deleteAlertRule(String(req.params.ruleId), orgId)) {
      res.status(404).json({ error: 'not_found', message: 'Alert rule not found.' });
      return;
    }
    res.status(204).send();
  });

  app.post('/api/v1/alerts/rules/evaluate', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const body = req.body ?? {};
    const metrics = body.metrics && typeof body.metrics === 'object' ? (body.metrics as Record<string, number>) : {};
    const results = evaluateAndDispatchRules(orgId, {
      appId: typeof body.appId === 'string' ? body.appId : typeof body.app_id === 'string' ? body.app_id : null,
      environment: typeof body.environment === 'string' ? body.environment : null,
      serviceName: typeof body.serviceName === 'string' ? body.serviceName : typeof body.service_name === 'string' ? body.service_name : null,
      incidentId: typeof body.incidentId === 'string' ? body.incidentId : typeof body.incident_id === 'string' ? body.incident_id : null,
      metrics,
    });
    res.json({ matchedCount: results.length, results });
  });

  app.post('/api/v1/alerts/maintenance', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const body = req.body ?? {};
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    const startsAt = typeof body.startsAt === 'string' ? body.startsAt : typeof body.starts_at === 'string' ? body.starts_at : '';
    const endsAt = typeof body.endsAt === 'string' ? body.endsAt : typeof body.ends_at === 'string' ? body.ends_at : '';
    if (reason.length < 2 || !startsAt || !endsAt) {
      res.status(422).json({ error: 'validation_error', message: 'reason, startsAt, and endsAt are required.' });
      return;
    }
    try {
      const win = createMaintenanceWindow(orgId, {
        appId: typeof body.appId === 'string' ? body.appId : typeof body.app_id === 'string' ? body.app_id : null,
        serviceName: typeof body.serviceName === 'string' ? body.serviceName : typeof body.service_name === 'string' ? body.service_name : null,
        environment: typeof body.environment === 'string' ? body.environment : null,
        reason,
        startsAt,
        endsAt,
        createdBy: req.tenant?.actor ?? 'workspace',
      });
      res.status(201).json(win);
    } catch (err) {
      res.status(422).json({ error: 'validation_error', message: (err as Error).message });
    }
  });

  app.get('/api/v1/alerts/maintenance', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const appId = typeof req.query.app_id === 'string' ? req.query.app_id : typeof req.query.appId === 'string' ? req.query.appId : undefined;
    const activeOnly = req.query.active_only === 'true' || req.query.activeOnly === 'true';
    res.json({ windows: listMaintenanceWindows(orgId, appId, activeOnly) });
  });

  app.delete('/api/v1/alerts/maintenance/:windowId', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    if (!deleteMaintenanceWindow(String(req.params.windowId), orgId)) {
      res.status(404).json({ error: 'not_found', message: 'Maintenance window not found.' });
      return;
    }
    res.status(204).send();
  });

  // ---- Alerting Phase 4: Escalations, Workflow Actions & Preferences ----
  const ALLOWED_WORKFLOW_STATUSES = new Set<AlertWorkflowStatus>(['open', 'acknowledged', 'investigating', 'resolved']);

  app.post('/api/v1/alerts/escalations/policies', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const body = req.body ?? {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const minSeverity = (body.minSeverity ?? body.min_severity ?? 'high') as AlertSeverity;
    if (name.length < 2 || !ALLOWED_ALERT_SEVERITIES.has(minSeverity)) {
      res.status(422).json({ error: 'validation_error', message: 'Valid name, minSeverity, and steps are required.' });
      return;
    }
    try {
      const policy = createEscalationPolicy(orgId, {
        name,
        description: typeof body.description === 'string' ? body.description : '',
        appId: typeof body.appId === 'string' ? body.appId : typeof body.app_id === 'string' ? body.app_id : null,
        minSeverity,
        enabled: body.enabled !== false,
        steps: Array.isArray(body.steps) ? body.steps : [],
      });
      res.status(201).json(policy);
    } catch (err) {
      res.status(422).json({ error: 'validation_error', message: (err as Error).message });
    }
  });

  app.get('/api/v1/alerts/escalations/policies', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const appId = typeof req.query.app_id === 'string' ? req.query.app_id : typeof req.query.appId === 'string' ? req.query.appId : undefined;
    res.json({ policies: listEscalationPolicies(orgId, appId) });
  });

  app.patch('/api/v1/alerts/escalations/policies/:policyId', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const body = req.body ?? {};
    try {
      const updated = updateEscalationPolicy(String(req.params.policyId), orgId, {
        name: typeof body.name === 'string' ? body.name : undefined,
        description: typeof body.description === 'string' ? body.description : undefined,
        minSeverity: ALLOWED_ALERT_SEVERITIES.has(body.minSeverity ?? body.min_severity) ? (body.minSeverity ?? body.min_severity) : undefined,
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
        steps: Array.isArray(body.steps) ? body.steps : undefined,
      });
      if (!updated) {
        res.status(404).json({ error: 'not_found', message: 'Escalation policy not found.' });
        return;
      }
      res.json(updated);
    } catch (err) {
      res.status(422).json({ error: 'validation_error', message: (err as Error).message });
    }
  });

  app.delete('/api/v1/alerts/escalations/policies/:policyId', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    if (!deleteEscalationPolicy(String(req.params.policyId), orgId)) {
      res.status(404).json({ error: 'not_found', message: 'Escalation policy not found.' });
      return;
    }
    res.status(204).send();
  });

  app.post('/api/v1/alerts/escalations/run', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const asOf = typeof req.query.as_of === 'string' ? req.query.as_of : typeof req.body?.asOf === 'string' ? req.body.asOf : undefined;
    try {
      const escalations = runEscalationTick(orgId, asOf);
      res.json({ triggeredCount: escalations.length, escalations });
    } catch (err) {
      res.status(422).json({ error: 'validation_error', message: (err as Error).message });
    }
  });

  app.get('/api/v1/alerts/escalations/history', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const eventId = typeof req.query.event_id === 'string' ? req.query.event_id : typeof req.query.eventId === 'string' ? req.query.eventId : undefined;
    res.json({ history: listEscalationHistory(orgId, eventId) });
  });

  app.post('/api/v1/alerts/events/:eventId/actions', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const body = req.body ?? {};
    const statusRaw = typeof body.status === 'string' ? body.status.toLowerCase() : undefined;
    if (statusRaw && !ALLOWED_WORKFLOW_STATUSES.has(statusRaw as AlertWorkflowStatus)) {
      res.status(422).json({ error: 'validation_error', message: 'Invalid alert workflow status.' });
      return;
    }
    const created = recordAlertAction(String(req.params.eventId), orgId, {
      status: statusRaw as AlertWorkflowStatus | undefined,
      assignedTo: typeof body.assignedTo === 'string' ? body.assignedTo : typeof body.assigned_to === 'string' ? body.assigned_to : undefined,
      actor: typeof body.actor === 'string' ? body.actor : (req.tenant?.actor ?? 'workspace'),
      comment: typeof body.comment === 'string' ? body.comment : '',
    });
    if (!created) {
      res.status(404).json({ error: 'not_found', message: 'Notification event not found.' });
      return;
    }
    res.status(201).json(created);
  });

  app.get('/api/v1/alerts/events/:eventId/actions', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const actions = listAlertActions(String(req.params.eventId), orgId);
    if (!actions) {
      res.status(404).json({ error: 'not_found', message: 'Notification event not found.' });
      return;
    }
    res.json({ actions });
  });

  app.get('/api/v1/alerts/preferences', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const appId = typeof req.query.app_id === 'string' ? req.query.app_id : typeof req.query.appId === 'string' ? req.query.appId : null;
    res.json(getNotificationPreferences(orgId, appId));
  });

  app.put('/api/v1/alerts/preferences', resolveTenantMiddleware, (req: TenantRequest, res: Response) => {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const body = req.body ?? {};
    try {
      const updated = updateNotificationPreferences(orgId, {
        appId: typeof body.appId === 'string' ? body.appId : typeof body.app_id === 'string' ? body.app_id : null,
        severityRouting: body.severityRouting ?? body.severity_routing,
        digestEnabled: typeof body.digestEnabled === 'boolean' ? body.digestEnabled : typeof body.digest_enabled === 'boolean' ? body.digest_enabled : undefined,
        defaultEmailRecipients: Array.isArray(body.defaultEmailRecipients) ? body.defaultEmailRecipients : Array.isArray(body.default_email_recipients) ? body.default_email_recipients : undefined,
      });
      res.json(updated);
    } catch (err) {
      res.status(422).json({ error: 'validation_error', message: (err as Error).message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(DIST_DIR)) {
    app.use(express.static(DIST_DIR));
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SentinelAI Workbench listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
