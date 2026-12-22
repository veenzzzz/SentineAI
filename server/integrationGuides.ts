import type { ApplicationRecord } from './onboardingStore.ts';

function slugName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'my-app';
}

export function buildCollectorConfig(app: ApplicationRecord, baseUrl: string): string {
  return `receivers:
  otlp:
    protocols:
      grpc:
        endpoint: 0.0.0.0:4317
      http:
        endpoint: 0.0.0.0:4318

processors:
  batch:
    timeout: 5s
  resource:
    attributes:
      - key: sentinel.app_id
        value: "${app.appId}"
        action: upsert
      - key: deployment.environment
        value: "${app.environment}"
        action: upsert

exporters:
  otlphttp/sentinel:
    endpoint: "${baseUrl}/api/v1/ingest/otel"
    headers:
      X-API-Key: "\${SENTINEL_INGEST_KEY}"
      X-Application-ID: "${app.appId}"

service:
  pipelines:
    traces:
      receivers: [otlp]
      processors: [resource, batch]
      exporters: [otlphttp/sentinel]
    metrics:
      receivers: [otlp]
      processors: [resource, batch]
      exporters: [otlphttp/sentinel]
    logs:
      receivers: [otlp]
      processors: [resource, batch]
      exporters: [otlphttp/sentinel]`;
}

export function buildOtelGuide(app: ApplicationRecord, language: string | undefined, baseUrl: string) {
  const lang = (language || app.language || 'generic').trim().toLowerCase();
  const slug = slugName(app.name);
  const envVars = {
    OTEL_SERVICE_NAME: slug,
    OTEL_RESOURCE_ATTRIBUTES: `deployment.environment=${app.environment},sentinel.app_id=${app.appId}`,
    OTEL_EXPORTER_OTLP_ENDPOINT: 'http://localhost:4318',
    OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf',
    SENTINEL_INGEST_KEY: '<YOUR_INGESTION_API_KEY>',
  };

  let packages: string[];
  let installCommand: string;
  let snippet: string;
  let normalizedLang = lang;

  if (lang === 'python' || lang === 'py') {
    normalizedLang = 'python';
    packages = ['opentelemetry-distro', 'opentelemetry-exporter-otlp', 'opentelemetry-instrumentation-fastapi'];
    installCommand = `pip install ${packages.join(' ')}\nopentelemetry-bootstrap -a install`;
    snippet = `opentelemetry-instrument \\\n  --service_name ${slug} \\\n  --exporter_otlp_endpoint http://localhost:4318 \\\n  uvicorn main:app --host 0.0.0.0 --port 8080`;
  } else if (['node', 'nodejs', 'javascript', 'typescript', 'js', 'ts'].includes(lang)) {
    normalizedLang = 'node';
    packages = ['@opentelemetry/sdk-node', '@opentelemetry/auto-instrumentations-node', '@opentelemetry/exporter-trace-otlp-http'];
    installCommand = `npm install ${packages.join(' ')}`;
    snippet = `// tracing.mjs — preload with: node --import ./tracing.mjs server.js\nimport { NodeSDK } from '@opentelemetry/sdk-node';\nimport { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';\nimport { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';\n\nconst sdk = new NodeSDK({\n  serviceName: '${slug}',\n  traceExporter: new OTLPTraceExporter({ url: 'http://localhost:4318/v1/traces' }),\n  instrumentations: [getNodeAutoInstrumentations()],\n});\nsdk.start();`;
  } else if (lang === 'java') {
    packages = ['opentelemetry-javaagent.jar'];
    installCommand =
      'curl -L -o opentelemetry-javaagent.jar https://github.com/open-telemetry/opentelemetry-java-instrumentation/releases/latest/download/opentelemetry-javaagent.jar';
    snippet = `java -javaagent:./opentelemetry-javaagent.jar \\\n  -Dotel.service.name=${slug} \\\n  -Dotel.exporter.otlp.endpoint=http://localhost:4318 \\\n  -jar app.jar`;
  } else if (['dotnet', '.net', 'csharp', 'c#'].includes(lang)) {
    normalizedLang = 'dotnet';
    packages = ['OpenTelemetry.Extensions.Hosting', 'OpenTelemetry.Exporter.OpenTelemetryProtocol'];
    installCommand =
      'dotnet add package OpenTelemetry.Extensions.Hosting\ndotnet add package OpenTelemetry.Exporter.OpenTelemetryProtocol';
    snippet = `builder.Services.AddOpenTelemetry()\n    .ConfigureResource(r => r.AddService("${slug}"))\n    .WithTracing(t => t.AddAspNetCoreInstrumentation().AddOtlpExporter())\n    .WithMetrics(m => m.AddAspNetCoreInstrumentation().AddOtlpExporter());`;
  } else {
    normalizedLang = 'generic';
    packages = ['opentelemetry-collector-contrib'];
    installCommand = 'Send OTLP JSON directly to /api/v1/ingest/otel or run the OpenTelemetry Collector.';
    snippet = `OTEL_EXPORTER_OTLP_ENDPOINT=${baseUrl}/api/v1/ingest/otel\nX-API-Key: <YOUR_INGESTION_API_KEY>\nX-Application-ID: ${app.appId}`;
  }

  const verifyCommand = `curl -X POST "${baseUrl}/api/v1/ingest/otel" \\\n  -H "Content-Type: application/json" \\\n  -H "X-API-Key: <YOUR_INGESTION_API_KEY>" \\\n  -H "X-Application-ID: ${app.appId}" \\\n  -d '{"resourceLogs":[{"resource":{"attributes":[{"key":"service.name","value":{"stringValue":"${slug}"}}]},"scopeLogs":[{"logRecords":[{"severityText":"INFO","body":{"stringValue":"SentinelAI OTel connectivity check"}}]}]}]}'`;

  return {
    appId: app.appId,
    language: normalizedLang,
    endpoint: `${baseUrl}/api/v1/ingest/otel`,
    packages,
    installCommand,
    environmentVariables: envVars,
    collectorConfigYaml: buildCollectorConfig(app, baseUrl),
    instrumentationSnippet: snippet,
    verifyCommand,
  };
}

export function buildDockerGuide(app: ApplicationRecord, baseUrl: string) {
  const slug = slugName(app.name);
  return {
    appId: app.appId,
    overlayFilename: 'docker-compose.sentinel.yml',
    dockerComposeYaml: `# Save alongside your existing docker-compose.yml (non-destructive overlay)\n# Run: docker compose -f docker-compose.yml -f docker-compose.sentinel.yml up -d\n\nservices:\n  sentinel-otel-collector:\n    image: otel/opentelemetry-collector-contrib:0.114.0\n    command: ["--config=/etc/otel/config.yaml"]\n    environment:\n      SENTINEL_INGEST_KEY: "\${SENTINEL_INGEST_KEY}"\n    volumes:\n      - ./otel-collector-config.yaml:/etc/otel/config.yaml:ro\n    ports:\n      - "4317:4317"\n      - "4318:4318"\n    labels:\n      sentinel.app_id: "${app.appId}"\n      sentinel.environment: "${app.environment}"\n    restart: unless-stopped\n\n  # Optional env/labels to attach to your existing '${slug}' service:\n  # ${slug}:\n  #   environment:\n  #     OTEL_SERVICE_NAME: "${slug}"\n  #     OTEL_EXPORTER_OTLP_ENDPOINT: "http://sentinel-otel-collector:4318"\n  #   labels:\n  #     sentinel.app_id: "${app.appId}"`,
    collectorConfigYaml: buildCollectorConfig(app, baseUrl),
    containerLabels: {
      'sentinel.app_id': app.appId,
      'sentinel.service_name': slug,
      'sentinel.environment': app.environment,
    },
    verifyCommand: 'docker compose -f docker-compose.yml -f docker-compose.sentinel.yml config --quiet && echo OK',
  };
}

export function buildRestApiGuide(app: ApplicationRecord, baseUrl: string) {
  const slug = slugName(app.name);
  return {
    appId: app.appId,
    authHeaders: {
      'X-API-Key': '<YOUR_INGESTION_API_KEY>',
      'X-Application-ID': app.appId,
      'Content-Type': 'application/json',
    },
    endpoints: [
      {
        method: 'POST',
        path: '/api/v1/ingest/logs',
        description: 'Ingest structured log records for this application.',
        sampleCurl: `curl -X POST "${baseUrl}/api/v1/ingest/logs" -H "Content-Type: application/json" -H "X-API-Key: <YOUR_INGESTION_API_KEY>" -d '{"logs":[{"service":"${slug}","level":"ERROR","message":"Database timeout on checkout"}]}'`,
      },
      {
        method: 'POST',
        path: '/api/v1/ingest/metrics',
        description: 'Ingest latency, error rate, CPU, memory, and request metrics.',
        sampleCurl: `curl -X POST "${baseUrl}/api/v1/ingest/metrics" -H "Content-Type: application/json" -H "X-API-Key: <YOUR_INGESTION_API_KEY>" -d '{"metrics":[{"service":"${slug}","name":"latency_ms","value":184.2},{"service":"${slug}","name":"cpu_percent","value":62.5}]}'`,
      },
      {
        method: 'POST',
        path: '/api/v1/ingest/traces',
        description: 'Ingest distributed spans to auto-discover service dependencies.',
        sampleCurl: `curl -X POST "${baseUrl}/api/v1/ingest/traces" -H "Content-Type: application/json" -H "X-API-Key: <YOUR_INGESTION_API_KEY>" -d '{"spans":[{"traceId":"t-100","spanId":"s-1","service":"${slug}","downstreamService":"orders-db","durationMs":42.1,"status":"ok"}]}'`,
      },
      {
        method: 'POST',
        path: '/api/v1/ingest/events',
        description: 'Ingest deployment, scaling, or operational events.',
        sampleCurl: `curl -X POST "${baseUrl}/api/v1/ingest/events" -H "Content-Type: application/json" -H "X-API-Key: <YOUR_INGESTION_API_KEY>" -d '{"events":[{"service":"${slug}","type":"deployment","version":"1.4.2","message":"Rolled out v1.4.2"}]}'`,
      },
    ],
  };
}
