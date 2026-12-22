import crypto from 'crypto';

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
  baseCpu: number;
  baseMemory: number;
  baseLatencyMs: number;
  baseDbLatencyMs: number;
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

const SEVERITY_MAP: Record<SimFailureType, 'medium' | 'high' | 'critical'> = {
  high_latency: 'medium',
  network_delay: 'medium',
  cpu_spike: 'high',
  memory_pressure: 'high',
  http_500: 'high',
  db_failure: 'critical',
  unavailable: 'critical',
};

const DOWNSTREAM_IMPACT: Record<SimServiceName, SimServiceName[]> = {
  'auth-service': ['auth-service', 'order-service'],
  'product-service': ['product-service', 'order-service'],
  'payment-service': ['payment-service', 'order-service'],
  'notification-service': ['notification-service', 'order-service'],
  'order-service': ['order-service'],
};

const FAULT_MESSAGES: Record<SimFailureType, string> = {
  high_latency: 'Request execution exceeded p95 latency SLA threshold',
  network_delay: 'Upstream socket latency spike detected on internal bridge network',
  cpu_spike: 'CPU saturation crossed 85% utilization threshold',
  memory_pressure: 'Container resident memory pressure exceeded 84% limit',
  http_500: 'Unhandled internal server error (HTTP 500) raised during checkout',
  db_failure: 'PostgreSQL connection pool exhausted; query timeouts triggered',
  unavailable: 'Service unreachable (HTTP 503); downstream circuit open',
};

function jitter(range: number): number {
  return (Math.random() * 2 - 1) * range;
}

function round1(val: number): number {
  return Number(val.toFixed(1));
}

function shortId(bytes = 4): string {
  return crypto.randomBytes(bytes).toString('hex');
}

class ClusterSimulator {
  private services: Map<SimServiceName, SimServiceState> = new Map();
  private logs: SimLogEntry[] = [];
  private traces: SimTrace[] = [];
  private incidents: SimLabeledIncident[] = [];
  private metricSeries: SimMetricPoint[] = [];

  constructor() {
    const initial: Array<{ name: SimServiceName; port: number; role: string; cpu: number; mem: number; lat: number; db: number }> = [
      { name: 'auth-service', port: 8001, role: 'Token validation & session checks', cpu: 18, mem: 32, lat: 16, db: 7 },
      { name: 'product-service', port: 8002, role: 'Catalog lookup & inventory checks', cpu: 21, mem: 41, lat: 24, db: 11 },
      { name: 'order-service', port: 8003, role: 'Checkout workflow orchestrator', cpu: 31, mem: 48, lat: 118, db: 8 },
      { name: 'payment-service', port: 8004, role: 'Payment authorization & ledger writes', cpu: 28, mem: 46, lat: 52, db: 19 },
      { name: 'notification-service', port: 8005, role: 'Async receipt & alert dispatch', cpu: 14, mem: 29, lat: 19, db: 4 },
    ];

    for (const s of initial) {
      this.services.set(s.name, {
        name: s.name,
        port: s.port,
        role: s.role,
        baseCpu: s.cpu,
        baseMemory: s.mem,
        baseLatencyMs: s.lat,
        baseDbLatencyMs: s.db,
        activeFault: null,
        faultStartedAt: null,
        requestCount: 0,
        errorCount: 0,
        lastLatencyMs: s.lat,
        lastDbLatencyMs: s.db,
        cpuPercent: s.cpu,
        memoryPercent: s.mem,
        errorRatePercent: 0,
        status: 'healthy',
      });
    }

    // Seed an initial nominal baseline burst so charts and trace viewer start populated
    this.generateTrafficBurst(6);
  }

  private pushLog(entry: Omit<SimLogEntry, 'id' | 'timestamp'>): void {
    this.logs.unshift({
      id: shortId(6),
      timestamp: new Date().toISOString(),
      ...entry,
    });
    if (this.logs.length > 80) {
      this.logs.length = 80;
    }
  }

  private computeServiceHealth(svc: SimServiceState): void {
    const fault = svc.activeFault;
    let cpu = svc.baseCpu + jitter(3.0);
    let mem = svc.baseMemory + jitter(2.0);
    let status: 'healthy' | 'degraded' | 'down' = 'healthy';

    if (fault === 'cpu_spike') {
      cpu = 91.5 + jitter(3.5);
      status = 'degraded';
    } else if (fault === 'memory_pressure') {
      mem = 89.2 + jitter(3.0);
      status = 'degraded';
    } else if (fault === 'unavailable') {
      cpu = 0;
      mem = 0;
      status = 'down';
    } else if (fault) {
      status = 'degraded';
    }

    svc.cpuPercent = round1(Math.max(0, Math.min(100, cpu)));
    svc.memoryPercent = round1(Math.max(0, Math.min(100, mem)));
    svc.errorRatePercent = svc.requestCount > 0 ? round1((svc.errorCount / svc.requestCount) * 100) : 0;
    svc.status = status;
  }

  private evaluateOrderCascade(): void {
    const order = this.services.get('order-service');
    if (!order || order.activeFault) return;
    const hasDownOrFaultedChild = (['auth-service', 'product-service', 'payment-service', 'notification-service'] as SimServiceName[])
      .some((name) => this.services.get(name)?.activeFault !== null);
    if (hasDownOrFaultedChild) {
      order.status = 'degraded';
    }
  }

  private recordMetricPoint(): void {
    const all = [...this.services.values()];
    const avgCpu = all.reduce((sum, s) => sum + s.cpuPercent, 0) / all.length;
    const order = this.services.get('order-service')!;
    const payment = this.services.get('payment-service')!;
    const totalReq = all.reduce((sum, s) => sum + s.requestCount, 0);
    const totalErr = all.reduce((sum, s) => sum + s.errorCount, 0);
    const errRate = totalReq > 0 ? (totalErr / totalReq) * 100 : 0;

    this.metricSeries.push({
      time: new Date().toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      orderLatencyMs: round1(order.lastLatencyMs),
      paymentLatencyMs: round1(payment.lastLatencyMs),
      avgCpuPercent: round1(avgCpu),
      errorRatePercent: round1(errRate),
    });

    if (this.metricSeries.length > 24) {
      this.metricSeries.shift();
    }
  }

  public injectFault(serviceName: SimServiceName, failureType: SimFailureType): SimLabeledIncident | null {
    const svc = this.services.get(serviceName);
    if (!svc) return null;

    svc.activeFault = failureType;
    svc.faultStartedAt = new Date().toISOString();
    this.computeServiceHealth(svc);
    this.evaluateOrderCascade();

    const incident: SimLabeledIncident = {
      incidentId: `INC-${shortId(4).toUpperCase()}`,
      service: serviceName,
      failureType,
      severity: SEVERITY_MAP[failureType],
      startTime: svc.faultStartedAt,
      endTime: null,
      groundTruthRootCause: `${serviceName}:${failureType}`,
      affectedServices: DOWNSTREAM_IMPACT[serviceName],
      status: 'active',
    };

    this.incidents.unshift(incident);
    if (this.incidents.length > 30) {
      this.incidents.length = 30;
    }

    this.pushLog({
      service: serviceName,
      level: failureType === 'unavailable' || failureType === 'db_failure' ? 'CRITICAL' : 'WARNING',
      traceId: shortId(8),
      message: `Fault injected (${failureType}): ${FAULT_MESSAGES[failureType]}`,
      faultType: failureType,
    });

    // Generate immediate checkout traffic reflecting the fault impact
    this.generateTrafficBurst(4);
    return incident;
  }

  public clearFault(serviceName?: SimServiceName): void {
    const targets = serviceName ? [serviceName] : ([...this.services.keys()] as SimServiceName[]);
    const now = new Date().toISOString();

    for (const name of targets) {
      const svc = this.services.get(name);
      if (!svc) continue;
      if (svc.activeFault) {
        this.pushLog({
          service: name,
          level: 'INFO',
          traceId: shortId(8),
          message: `Fault cleared (${svc.activeFault}); returning to nominal baseline`,
          faultType: null,
        });
      }
      svc.activeFault = null;
      svc.faultStartedAt = null;
      svc.lastLatencyMs = svc.baseLatencyMs;
      svc.lastDbLatencyMs = svc.baseDbLatencyMs;
      this.computeServiceHealth(svc);
    }

    for (const inc of this.incidents) {
      if (inc.status === 'active' && targets.includes(inc.service)) {
        inc.status = 'resolved';
        inc.endTime = now;
      }
    }

    this.evaluateOrderCascade();
    this.generateTrafficBurst(3);
  }

  private simulateChildCall(
    svc: SimServiceState,
    operation: string,
    traceId: string,
    parentSpanId: string,
    startOffsetMs: number,
  ): SimTraceSpan {
    const fault = svc.activeFault;
    svc.requestCount += 1;
    let duration = Math.max(5, svc.baseLatencyMs + jitter(5));
    let dbLat = Math.max(2, svc.baseDbLatencyMs + jitter(2));
    let status: 'ok' | 'error' = 'ok';
    let httpStatus = 200;
    let errorMessage: string | null = null;

    if (fault === 'high_latency') {
      duration = 620 + Math.random() * 240;
    } else if (fault === 'network_delay') {
      duration = 490 + Math.random() * 190;
    } else if (fault === 'cpu_spike') {
      duration = svc.baseLatencyMs + 165 + Math.random() * 75;
    } else if (fault === 'memory_pressure') {
      duration = svc.baseLatencyMs + 115 + Math.random() * 55;
    } else if (fault === 'db_failure') {
      dbLat = 860 + Math.random() * 180;
      duration = 320 + Math.random() * 140;
      status = 'error';
      httpStatus = 500;
      errorMessage = 'Database connection pool exhausted';
      svc.errorCount += 1;
    } else if (fault === 'http_500') {
      duration = svc.baseLatencyMs + 25 + Math.random() * 35;
      status = 'error';
      httpStatus = 500;
      errorMessage = 'Internal server error';
      svc.errorCount += 1;
    } else if (fault === 'unavailable') {
      duration = 8 + Math.random() * 10;
      status = 'error';
      httpStatus = 503;
      errorMessage = 'Service unavailable';
      svc.errorCount += 1;
    }

    svc.lastLatencyMs = round1(duration);
    svc.lastDbLatencyMs = round1(dbLat);
    this.computeServiceHealth(svc);

    if (status === 'error' || duration > 350) {
      this.pushLog({
        service: svc.name,
        level: status === 'error' ? 'ERROR' : 'WARNING',
        traceId,
        message: errorMessage ? `${operation} failed (${httpStatus}): ${errorMessage}` : `${operation} slow response: ${round1(duration)} ms`,
        faultType: fault,
      });
    }

    return {
      traceId,
      spanId: shortId(6),
      parentSpanId,
      service: svc.name,
      operation,
      startOffsetMs: round1(startOffsetMs),
      durationMs: round1(duration),
      status,
      httpStatus,
      errorMessage,
    };
  }

  public generateTrafficBurst(count = 5): SimTrace[] {
    const safeCount = Math.max(1, Math.min(20, count));
    const skus = ['SKU-101', 'SKU-204', 'SKU-309'];
    const created: SimTrace[] = [];

    for (let i = 0; i < safeCount; i++) {
      const traceId = shortId(8);
      const rootSpanId = shortId(6);
      const order = this.services.get('order-service')!;
      const auth = this.services.get('auth-service')!;
      const product = this.services.get('product-service')!;
      const payment = this.services.get('payment-service')!;
      const notification = this.services.get('notification-service')!;
      const sku = skus[i % skus.length];
      const amount = i % 2 === 0 ? 129 : 89;

      order.requestCount += 1;
      const spans: SimTraceSpan[] = [];
      let cursor = 12;
      let traceError = false;
      let orderHttpStatus = 200;
      let orderErrMsg: string | null = null;

      if (order.activeFault === 'unavailable' || order.activeFault === 'http_500' || order.activeFault === 'db_failure') {
        traceError = true;
        orderHttpStatus = order.activeFault === 'unavailable' ? 503 : 500;
        orderErrMsg = FAULT_MESSAGES[order.activeFault];
        order.errorCount += 1;
        order.lastLatencyMs = round1(order.activeFault === 'db_failure' ? 410 + Math.random() * 90 : 28 + Math.random() * 18);
        this.pushLog({
          service: 'order-service',
          level: 'ERROR',
          traceId,
          message: `POST /orders/checkout failed (${orderHttpStatus}): ${orderErrMsg}`,
          faultType: order.activeFault,
        });
      } else {
        const orderDelay =
          order.activeFault === 'high_latency'
            ? 560
            : order.activeFault === 'network_delay'
              ? 420
              : order.activeFault === 'cpu_spike'
                ? 140
                : order.activeFault === 'memory_pressure'
                  ? 95
                  : 0;
        cursor += orderDelay;

        const callPlan: Array<{ svc: SimServiceState; op: string }> = [
          { svc: auth, op: 'POST /auth/verify' },
          { svc: product, op: `GET /products/${sku}` },
          { svc: payment, op: 'POST /payments/charge' },
          { svc: notification, op: 'POST /notifications/send' },
        ];

        for (const step of callPlan) {
          const span = this.simulateChildCall(step.svc, step.op, traceId, rootSpanId, cursor);
          spans.push(span);
          cursor += span.durationMs + 4;
          if (span.status === 'error') {
            traceError = true;
            orderHttpStatus = span.httpStatus === 503 ? 503 : 502;
            orderErrMsg = `Downstream failure in ${step.svc.name}: ${span.errorMessage ?? 'error'}`;
            order.errorCount += 1;
            this.pushLog({
              service: 'order-service',
              level: 'ERROR',
              traceId,
              message: `Checkout aborted (${orderHttpStatus}): ${orderErrMsg}`,
              faultType: step.svc.activeFault,
            });
            break;
          }
        }
        order.lastLatencyMs = round1(cursor + 6);
      }

      this.computeServiceHealth(order);
      this.evaluateOrderCascade();

      const totalDuration = round1(order.lastLatencyMs);
      const rootSpan: SimTraceSpan = {
        traceId,
        spanId: rootSpanId,
        parentSpanId: null,
        service: 'order-service',
        operation: 'POST /orders/checkout',
        startOffsetMs: 0,
        durationMs: totalDuration,
        status: traceError ? 'error' : 'ok',
        httpStatus: orderHttpStatus,
        errorMessage: orderErrMsg,
      };

      const trace: SimTrace = {
        traceId,
        timestamp: new Date().toISOString(),
        totalDurationMs: totalDuration,
        status: traceError ? 'error' : 'ok',
        rootService: 'order-service',
        sku,
        amount,
        spans: [rootSpan, ...spans],
      };

      this.traces.unshift(trace);
      created.push(trace);
    }

    if (this.traces.length > 35) {
      this.traces.length = 35;
    }

    this.recordMetricPoint();
    return created;
  }

  public getEdges(): SimDependencyEdge[] {
    const order = this.services.get('order-service')!;
    const auth = this.services.get('auth-service')!;
    const product = this.services.get('product-service')!;
    const payment = this.services.get('payment-service')!;
    const notification = this.services.get('notification-service')!;

    return [
      { source: 'order-service', target: 'auth-service', protocol: 'http', avgLatencyMs: auth.lastLatencyMs, errorRatePercent: auth.errorRatePercent, status: auth.status },
      { source: 'order-service', target: 'product-service', protocol: 'http', avgLatencyMs: product.lastLatencyMs, errorRatePercent: product.errorRatePercent, status: product.status },
      { source: 'order-service', target: 'payment-service', protocol: 'http', avgLatencyMs: payment.lastLatencyMs, errorRatePercent: payment.errorRatePercent, status: payment.status },
      { source: 'order-service', target: 'notification-service', protocol: 'async', avgLatencyMs: notification.lastLatencyMs, errorRatePercent: notification.errorRatePercent, status: notification.status },
      { source: 'auth-service', target: 'postgres-db', protocol: 'postgres', avgLatencyMs: auth.lastDbLatencyMs, errorRatePercent: auth.activeFault === 'db_failure' ? 100 : 0, status: auth.activeFault === 'db_failure' ? 'down' : 'healthy' },
      { source: 'product-service', target: 'postgres-db', protocol: 'postgres', avgLatencyMs: product.lastDbLatencyMs, errorRatePercent: product.activeFault === 'db_failure' ? 100 : 0, status: product.activeFault === 'db_failure' ? 'down' : 'healthy' },
      { source: 'payment-service', target: 'postgres-db', protocol: 'postgres', avgLatencyMs: payment.lastDbLatencyMs, errorRatePercent: payment.activeFault === 'db_failure' ? 100 : 0, status: payment.activeFault === 'db_failure' ? 'down' : 'healthy' },
      { source: 'gateway', target: 'order-service', protocol: 'http', avgLatencyMs: order.lastLatencyMs, errorRatePercent: order.errorRatePercent, status: order.status },
    ];
  }

  public getStatus() {
    return {
      services: [...this.services.values()],
      edges: this.getEdges(),
      activeIncidentsCount: this.incidents.filter((i) => i.status === 'active').length,
      totalIncidentsCount: this.incidents.length,
    };
  }

  public getTelemetry() {
    return {
      logs: this.logs,
      traces: this.traces,
      incidents: this.incidents,
      metricSeries: this.metricSeries,
    };
  }
}

export const clusterSimulator = new ClusterSimulator();
