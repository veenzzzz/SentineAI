# Intelligent Alerting & Notification Management

SentinelAI includes a multi-tenant alerting and notification subsystem designed to turn detected incidents and breached telemetry rules into reliable, deduplicated, auditable notifications across multiple channels.

## Architecture Overview

- **Storage schema**: `alerting/migrations/005_alerting_schema.sql` defines all 10 tables (`notification_channels`, `webhook_configurations`, `notification_rules`, `notification_events`, `notification_deliveries`, `escalation_policies`, `escalation_steps`, `alert_acknowledgements`, `maintenance_windows`, `notification_preferences`).
- **Providers (`alerting/providers.py`)**:
  - `EmailProvider` — HTML + plain-text templates with strict HTML escaping, CRLF header stripping, and safe URI filtering.
  - `SlackProvider` — Block Kit incoming webhook payloads.
  - `TeamsProvider` — Adaptive Card v1.4 payloads compatible with Teams Workflows webhooks.
  - `WebhookProvider` — JSON payloads filtered by subscribed event types, signed with HMAC-SHA256 (`X-Sentinel-Signature`).
- **Core services**:
  - `alerting/service.py` — `NotificationService`, `NotificationDeliveryTracker`, authenticated secret wrapping (`enc_v2`), tenant-namespaced idempotency, delivery metrics, and PostgreSQL adapter.
  - `alerting/rules.py` — `NotificationRuleService`, `MaintenanceWindowService`, and `AlertDeduplicationService`.
  - `alerting/escalations.py` — `EscalationService` and `PreferencesService`.
- **API routes**: `backend/api/routes/alerting.py` (mounted under `/api/v1/alerts/*`), with a matching preview mirror in `server/alertingStore.ts` and `server.ts`.
- **Dashboard UI**: `src/components/AlertingView.tsx` and sub-tabs under `src/components/alerting/` (**Alert history**, **Notification settings**, **Alert rules**, **Maintenance**, and **Escalations**).

## Safe Delivery Defaults & Environment Variables

By default, outbound SMTP and webhook calls run in a safe capture mode so local development and automated tests never send unintended external messages.

| Variable | Default | Purpose |
| -------- | ------- | ------- |
| `ALERT_SECRET_KEY` | ephemeral CSPRNG key | Server-side master key used for nonce-based Encrypt-then-MAC wrapping of channel secrets. Set a persistent secret in production. |
| `SENTINEL_ENABLE_LIVE_SMTP` | `false` | Enables real SMTP delivery when `true` and an SMTP host is configured. |
| `SMTP_HOST`, `SMTP_USERNAME`, `SMTP_PASSWORD` | unset | SMTP relay settings (never exposed to frontend responses). |
| `SENTINEL_ENABLE_LIVE_WEBHOOKS` | `false` | Enables real outbound Slack/Teams/Webhook HTTP POST delivery when `true`. |
| `SENTINEL_ALLOW_HTTP_WEBHOOKS` | `false` | Allows `http://` webhook targets only when explicitly enabled for local testing. |
| `SENTINEL_ALLOW_CUSTOM_WEBHOOK_HOSTS` | `false` | Relaxes Slack/Teams host allowlists only when explicitly enabled. |

## Webhook Signature Verification

Generic webhook deliveries include:

- `X-Sentinel-Event`: event type string (e.g. `high_error_rate`)
- `X-Sentinel-Timestamp`: Unix timestamp in seconds
- `X-Sentinel-Signature`: `t=<unix_timestamp>,v1=<hmac_sha256_hex>`

Compute `HMAC-SHA256(signing_secret, "<unix_timestamp>.<raw_json_body>")`, compare in constant time, and reject timestamps outside a 300-second replay window. Query `GET /api/v1/alerts/webhooks/spec` for the live contract.

## Security Safeguards

- All tenant endpoints require `X-Organization-ID`; cross-tenant channel, rule, policy, maintenance, event, and idempotency lookups are isolated per organization.
- Channel secrets, SMTP passwords, webhook URLs, and signing secrets are write-only and never returned in API responses or logs.
- Outbound webhook URLs enforce HTTPS-only by default, reject embedded credentials, block loopback/private/link-local/metadata addresses, disable HTTP redirects, and support DNS resolution checks in live mode.
- Dispatch and test endpoints enforce per-organization sliding-window rate limits (`429` with `Retry-After`) in the preview server.
- All HTML email fields are escaped, plain-text/HTML investigation links allow only `http(s)://`, and email subjects strip CR/LF characters.

## Running Automated Tests Locally

```powershell
cd sentinel-ai
uv run pytest tests/test_alerting_phase1.py tests/test_alerting_phase2.py tests/test_alerting_phase3.py tests/test_alerting_phase4.py tests/test_alerting_e2e.py -v
```
