"""Application-specific OpenTelemetry, Docker Compose, and REST API setup generators (Phases 5–6).

Security note: generated snippets always use `<YOUR_INGESTION_API_KEY>` placeholders so
secrets are never embedded or echoed in API responses.
"""

from __future__ import annotations

from typing import Any

from onboarding.models import ApplicationRecord


def build_otel_collector_config(app: ApplicationRecord, base_url: str = "http://localhost:8000") -> str:
    return f"""receivers:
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
        value: "{app.app_id}"
        action: upsert
      - key: deployment.environment
        value: "{app.environment.value}"
        action: upsert

exporters:
  otlphttp/sentinel:
    endpoint: "{base_url.rstrip('/')}/api/v1/ingest/otel"
    headers:
      X-API-Key: "${{SENTINEL_INGEST_KEY}}"
      X-Application-ID: "{app.app_id}"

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
      exporters: [otlphttp/sentinel]
"""


def build_otel_guide(
    app: ApplicationRecord,
    language: str | None = None,
    base_url: str = "http://localhost:8000",
) -> dict[str, Any]:
    lang = (language or app.language or "generic").strip().lower()
    service_slug = app.name.lower().replace(" ", "-")
    env_vars = {
        "OTEL_SERVICE_NAME": service_slug,
        "OTEL_RESOURCE_ATTRIBUTES": f"deployment.environment={app.environment.value},sentinel.app_id={app.app_id}",
        "OTEL_EXPORTER_OTLP_ENDPOINT": "http://localhost:4318",
        "OTEL_EXPORTER_OTLP_PROTOCOL": "http/protobuf",
        "SENTINEL_INGEST_KEY": "<YOUR_INGESTION_API_KEY>",
    }

    if lang in {"python", "py"}:
        packages = [
            "opentelemetry-distro",
            "opentelemetry-exporter-otlp",
            "opentelemetry-instrumentation-fastapi",
        ]
        install_cmd = "pip install " + " ".join(packages) + "\nopentelemetry-bootstrap -a install"
        snippet = f"""# Run your Python app with zero-code OpenTelemetry instrumentation
opentelemetry-instrument \\
  --service_name {service_slug} \\
  --exporter_otlp_endpoint http://localhost:4318 \\
  uvicorn main:app --host 0.0.0.0 --port 8080"""
    elif lang in {"node", "nodejs", "javascript", "typescript", "js", "ts"}:
        packages = [
            "@opentelemetry/sdk-node",
            "@opentelemetry/auto-instrumentations-node",
            "@opentelemetry/exporter-trace-otlp-http",
        ]
        install_cmd = "npm install " + " ".join(packages)
        snippet = f"""// tracing.mjs — preload with: node --import ./tracing.mjs server.js
import {{ NodeSDK }} from '@opentelemetry/sdk-node';
import {{ getNodeAutoInstrumentations }} from '@opentelemetry/auto-instrumentations-node';
import {{ OTLPTraceExporter }} from '@opentelemetry/exporter-trace-otlp-http';

const sdk = new NodeSDK({{
  serviceName: '{service_slug}',
  traceExporter: new OTLPTraceExporter({{ url: 'http://localhost:4318/v1/traces' }}),
  instrumentations: [getNodeAutoInstrumentations()],
}});
sdk.start();"""
    elif lang == "java":
        packages = ["opentelemetry-javaagent.jar"]
        install_cmd = (
            "curl -L -o opentelemetry-javaagent.jar "
            "https://github.com/open-telemetry/opentelemetry-java-instrumentation/releases/latest/download/opentelemetry-javaagent.jar"
        )
        snippet = f"""java -javaagent:./opentelemetry-javaagent.jar \\
  -Dotel.service.name={service_slug} \\
  -Dotel.exporter.otlp.endpoint=http://localhost:4318 \\
  -jar app.jar"""
    elif lang in {"dotnet", ".net", "csharp", "c#"}:
        packages = ["OpenTelemetry.Extensions.Hosting", "OpenTelemetry.Exporter.OpenTelemetryProtocol"]
        install_cmd = (
            "dotnet add package OpenTelemetry.Extensions.Hosting\n"
            "dotnet add package OpenTelemetry.Exporter.OpenTelemetryProtocol"
        )
        snippet = f"""builder.Services.AddOpenTelemetry()
    .ConfigureResource(r => r.AddService("{service_slug}"))
    .WithTracing(t => t.AddAspNetCoreInstrumentation().AddOtlpExporter())
    .WithMetrics(m => m.AddAspNetCoreInstrumentation().AddOtlpExporter());"""
    else:
        lang = "generic"
        packages = ["opentelemetry-collector-contrib"]
        install_cmd = "Send OTLP JSON directly to /api/v1/ingest/otel or run the OpenTelemetry Collector."
        snippet = f"""# Configure any OTel-compatible SDK to export OTLP/HTTP to:
OTEL_EXPORTER_OTLP_ENDPOINT={base_url.rstrip('/')}/api/v1/ingest/otel
X-API-Key: <YOUR_INGESTION_API_KEY>
X-Application-ID: {app.app_id}"""

    verify_cmd = f"""curl -X POST "{base_url.rstrip('/')}/api/v1/ingest/otel" \\
  -H "Content-Type: application/json" \\
  -H "X-API-Key: <YOUR_INGESTION_API_KEY>" \\
  -H "X-Application-ID: {app.app_id}" \\
  -d '{{"resourceLogs":[{{"resource":{{"attributes":[{{"key":"service.name","value":{{"stringValue":"{service_slug}"}}}}]}},"scopeLogs":[{{"logRecords":[{{"severityText":"INFO","body":{{"stringValue":"SentinelAI OTel connectivity check"}}}}]}}]}}]}}'"""

    return {
        "app_id": app.app_id,
        "language": lang,
        "endpoint": f"{base_url.rstrip('/')}/api/v1/ingest/otel",
        "packages": packages,
        "install_command": install_cmd,
        "environment_variables": env_vars,
        "collector_config_yaml": build_otel_collector_config(app, base_url=base_url),
        "instrumentation_snippet": snippet,
        "verify_command": verify_cmd,
    }


def build_docker_guide(app: ApplicationRecord, base_url: str = "http://localhost:8000") -> dict[str, Any]:
    service_slug = app.name.lower().replace(" ", "-")
    compose_overlay = f"""# Save as docker-compose.sentinel.yml alongside your existing docker-compose.yml
# Run without replacing your app config:
#   docker compose -f docker-compose.yml -f docker-compose.sentinel.yml up -d

services:
  sentinel-otel-collector:
    image: otel/opentelemetry-collector-contrib:0.114.0
    command: ["--config=/etc/otel/config.yaml"]
    environment:
      SENTINEL_INGEST_KEY: "${{SENTINEL_INGEST_KEY}}"
    volumes:
      - ./otel-collector-config.yaml:/etc/otel/config.yaml:ro
    ports:
      - "4317:4317"
      - "4318:4318"
    labels:
      sentinel.app_id: "{app.app_id}"
      sentinel.environment: "{app.environment.value}"
    restart: unless-stopped

  # Attach these environment variables to your existing app service:
  # {service_slug}:
  #   environment:
  #     OTEL_SERVICE_NAME: "{service_slug}"
  #     OTEL_EXPORTER_OTLP_ENDPOINT: "http://sentinel-otel-collector:4318"
  #     OTEL_RESOURCE_ATTRIBUTES: "sentinel.app_id={app.app_id},deployment.environment={app.environment.value}"
  #   labels:
  #     sentinel.app_id: "{app.app_id}"
  #     sentinel.service_name: "{service_slug}"
"""
    return {
        "app_id": app.app_id,
        "overlay_filename": "docker-compose.sentinel.yml",
        "docker_compose_yaml": compose_overlay,
        "collector_config_yaml": build_otel_collector_config(app, base_url=base_url),
        "container_labels": {
            "sentinel.app_id": app.app_id,
            "sentinel.service_name": service_slug,
            "sentinel.environment": app.environment.value,
        },
        "verify_command": "docker compose -f docker-compose.yml -f docker-compose.sentinel.yml config --quiet && echo OK",
    }


def build_rest_api_guide(app: ApplicationRecord, base_url: str = "http://localhost:8000") -> dict[str, Any]:
    root = base_url.rstrip("/")
    service_slug = app.name.lower().replace(" ", "-")
    return {
        "app_id": app.app_id,
        "auth_headers": {
            "X-API-Key": "<YOUR_INGESTION_API_KEY>",
            "X-Application-ID": app.app_id,
            "Content-Type": "application/json",
        },
        "endpoints": [
            {
                "method": "POST",
                "path": "/api/v1/ingest/logs",
                "description": "Ingest structured log records for this application.",
                "sample_curl": f"""curl -X POST "{root}/api/v1/ingest/logs" -H "Content-Type: application/json" -H "X-API-Key: <YOUR_INGESTION_API_KEY>" -d '{{"logs":[{{"service":"{service_slug}","level":"ERROR","message":"Database timeout on checkout"}}]}}'""",
            },
            {
                "method": "POST",
                "path": "/api/v1/ingest/metrics",
                "description": "Ingest latency, error rate, CPU, memory, and request count metrics.",
                "sample_curl": f"""curl -X POST "{root}/api/v1/ingest/metrics" -H "Content-Type: application/json" -H "X-API-Key: <YOUR_INGESTION_API_KEY>" -d '{{"metrics":[{{"service":"{service_slug}","name":"latency_ms","value":184.2}},{{"service":"{service_slug}","name":"cpu_percent","value":62.5}}]}}'""",
            },
            {
                "method": "POST",
                "path": "/api/v1/ingest/traces",
                "description": "Ingest distributed spans to automatically discover service dependencies.",
                "sample_curl": f"""curl -X POST "{root}/api/v1/ingest/traces" -H "Content-Type: application/json" -H "X-API-Key: <YOUR_INGESTION_API_KEY>" -d '{{"spans":[{{"trace_id":"t-100","span_id":"s-1","service":"{service_slug}","downstream_service":"orders-db","duration_ms":42.1,"status":"ok"}}]}}'""",
            },
            {
                "method": "POST",
                "path": "/api/v1/ingest/events",
                "description": "Ingest deployment, scaling, or operational events.",
                "sample_curl": f"""curl -X POST "{root}/api/v1/ingest/events" -H "Content-Type: application/json" -H "X-API-Key: <YOUR_INGESTION_API_KEY>" -d '{{"events":[{{"service":"{service_slug}","type":"deployment","version":"1.4.2","message":"Rolled out v1.4.2"}}]}}'""",
            },
        ],
    }
