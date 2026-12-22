"""Modular notification providers: Email, Slack (Block Kit), Teams (Adaptive Card), and Generic Webhooks.

Security notes:
- All dynamic values embedded in HTML email templates are strictly escaped via `html.escape`.
- Outbound webhook URLs enforce strict SSRF protection (HTTPS-only by default, blocks loopback,
  private, link-local, metadata, and reserved IPs, blocks embedded credentials, disables redirects).
- Generic webhooks sign payloads with HMAC-SHA256 (`X-Sentinel-Signature: t=...,v1=...`).
- Secrets and full webhook URLs are never logged or returned in API/delivery errors.
- Tests and local preview default to a safe capture transport unless live delivery is enabled.
"""

from __future__ import annotations

import hashlib
import hmac
import html
import ipaddress
import json
import os
import re
import smtplib
import socket
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from typing import Any, Protocol
from urllib.parse import urlparse

from alerting.models import (
    AlertEventType,
    NotificationChannelRecord,
    NotificationEventRecord,
)

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
SLACK_ALLOWED_HOSTS = ("hooks.slack.com", "hooks.slack-gov.com")
TEAMS_ALLOWED_SUFFIXES = (".webhook.office.com", ".office.com", ".logic.azure.com")


def validate_email_recipients(recipients: list[str]) -> list[str]:
    cleaned: list[str] = []
    for raw in recipients:
        addr = raw.strip()
        if not EMAIL_RE.match(addr) or len(addr) > 254:
            raise ValueError(f"Invalid email recipient address: '{addr[:64]}'.")
        cleaned.append(addr)
    if not cleaned:
        raise ValueError("At least one valid email recipient is required.")
    return cleaned


def _is_blocked_ip(ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    return (
        ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_reserved
        or ip_obj.is_unspecified
    )


def validate_webhook_url(
    url: str,
    *,
    provider: str = "webhook",
    allow_http: bool | None = None,
    allow_custom_hosts: bool | None = None,
    resolve_dns: bool = False,
) -> tuple[str, str]:
    """Validate outbound webhook URL against SSRF and provider allowlists.

    Returns (cleaned_url, safe_hostname).
    """
    cleaned = url.strip()
    if not cleaned or len(cleaned) > 1024:
        raise ValueError("Webhook URL is required and must be 1024 characters or fewer.")

    parsed = urlparse(cleaned)
    allow_http_effective = (
        os.getenv("SENTINEL_ALLOW_HTTP_WEBHOOKS", "false").lower() == "true"
        if allow_http is None
        else allow_http
    )
    allowed_schemes = ("https", "http") if allow_http_effective else ("https",)
    if parsed.scheme.lower() not in allowed_schemes:
        raise ValueError("Webhook URL must use https://.")
    if parsed.username or parsed.password:
        raise ValueError("Webhook URL must not contain embedded credentials.")
    host = (parsed.hostname or "").strip().lower().rstrip(".")
    if not host:
        raise ValueError("Webhook URL must include a valid hostname.")

    if host in {"localhost", "metadata.google.internal"} or host.endswith((".localhost", ".local", ".internal")):
        raise ValueError("Webhook URL hostname is blocked by SSRF policy.")

    try:
        literal_ip = ipaddress.ip_address(host)
    except ValueError:
        literal_ip = None

    if literal_ip is not None and _is_blocked_ip(literal_ip):
        raise ValueError("Webhook URL pointing to a private or loopback IP is blocked.")

    allow_custom = (
        os.getenv("SENTINEL_ALLOW_CUSTOM_WEBHOOK_HOSTS", "false").lower() == "true"
        if allow_custom_hosts is None
        else allow_custom_hosts
    )
    if not allow_custom:
        if provider == "slack" and host not in SLACK_ALLOWED_HOSTS:
            raise ValueError("Slack webhook URL must target hooks.slack.com.")
        if provider == "teams" and not any(host.endswith(suffix) for suffix in TEAMS_ALLOWED_SUFFIXES):
            raise ValueError("Microsoft Teams webhook URL must target an Office/Logic Apps webhook host.")

    if resolve_dns and literal_ip is None:
        try:
            infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80), type=socket.SOCK_STREAM)
        except socket.gaierror as exc:
            raise ValueError("Webhook hostname could not be resolved.") from exc
        for info in infos:
            ip_str = info[4][0]
            if _is_blocked_ip(ipaddress.ip_address(ip_str)):
                raise ValueError("Webhook URL resolves to a blocked private or loopback IP.")

    return cleaned, host


def sign_webhook_payload(secret: str, timestamp: int, raw_body: bytes) -> str:
    """Return `t=<unix_ts>,v1=<hmac_sha256_hex>` signature header value."""
    signed_content = f"{timestamp}.".encode("utf-8") + raw_body
    digest = hmac.new(secret.encode("utf-8"), signed_content, hashlib.sha256).hexdigest()
    return f"t={timestamp},v1={digest}"


def verify_webhook_signature(
    secret: str,
    raw_body: bytes,
    signature_header: str,
    *,
    max_age_seconds: int = 300,
    now_ts: int | None = None,
) -> bool:
    """Constant-time verification of `X-Sentinel-Signature` with optional replay window."""
    if not secret or not signature_header:
        return False
    parts: dict[str, str] = {}
    for item in signature_header.split(","):
        if "=" in item:
            k, v = item.split("=", 1)
            parts[k.strip()] = v.strip()
    ts_raw = parts.get("t")
    sig_hex = parts.get("v1")
    if not ts_raw or not sig_hex or not ts_raw.isdigit():
        return False
    ts = int(ts_raw)
    current = int(time.time()) if now_ts is None else now_ts
    if max_age_seconds > 0 and abs(current - ts) > max_age_seconds:
        return False
    expected = sign_webhook_payload(secret, ts, raw_body).split("v1=", 1)[1]
    return hmac.compare_digest(expected, sig_hex)


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[override]
        return None


def _post_json_no_redirect(
    url: str,
    payload: dict[str, Any],
    headers: dict[str, str],
    timeout_seconds: int,
) -> tuple[int, str]:
    raw_body = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    req_headers = {"Content-Type": "application/json", "User-Agent": "SentinelAI-Alerter/1.0", **headers}
    req = urllib.request.Request(url, data=raw_body, headers=req_headers, method="POST")
    opener = urllib.request.build_opener(_NoRedirectHandler)
    with opener.open(req, timeout=max(1, min(timeout_seconds, 30))) as resp:
        return int(resp.status), resp.read(256).decode("utf-8", errors="ignore")


def _safe_investigation_url(url: str | None) -> str | None:
    if url and url.startswith(("http://", "https://")):
        return url
    return None


@dataclass
class ProviderDeliveryResult:
    ok: bool
    latency_ms: float
    http_status: int | None = None
    error_message: str | None = None
    subject: str | None = None
    skipped: bool = False


class NotificationProvider(Protocol):
    def send(
        self,
        channel: NotificationChannelRecord,
        event: NotificationEventRecord,
        secret: str | None = None,
    ) -> ProviderDeliveryResult: ...


def build_email_content(event: NotificationEventRecord) -> tuple[str, str, str]:
    """Return (subject, plain_text_body, html_body) with strictly HTML-escaped dynamic fields."""
    sev = event.severity.value.upper()
    if event.event_type == AlertEventType.INCIDENT_ACKNOWLEDGED:
        prefix = "ACKNOWLEDGED"
    elif event.event_type == AlertEventType.INCIDENT_RESOLVED:
        prefix = "RESOLVED"
    elif event.event_type == AlertEventType.TEST_NOTIFICATION:
        prefix = "TEST"
    else:
        prefix = sev

    raw_subject = f"[SentinelAI {prefix}] {event.title}"
    subject = re.sub(r"[\r\n]+", " ", raw_subject).strip()
    service_label = event.service_name or "application"
    detected_str = event.detected_at.isoformat()

    plain_lines = [
        f"Incident ID: {event.incident_id}",
        f"Severity: {sev}",
        f"Service: {service_label}",
        f"Detected: {detected_str}",
        "",
        event.description,
    ]
    if event.root_cause_summary:
        plain_lines.append(f"\nRoot cause: {event.root_cause_summary}")
    if event.recommended_action:
        plain_lines.append(f"Recommended action: {event.recommended_action}")
    safe_url = _safe_investigation_url(event.investigation_url)
    if safe_url:
        plain_lines.append(f"Investigate: {safe_url}")

    e_title = html.escape(event.title)
    e_desc = html.escape(event.description)
    e_inc = html.escape(event.incident_id)
    e_svc = html.escape(service_label)
    e_sev = html.escape(sev)
    e_ts = html.escape(detected_str)
    e_rc = html.escape(event.root_cause_summary) if event.root_cause_summary else ""
    e_act = html.escape(event.recommended_action) if event.recommended_action else ""
    safe_url = _safe_investigation_url(event.investigation_url)
    e_url = html.escape(safe_url, quote=True) if safe_url else ""

    color = "#b91c1c" if sev == "CRITICAL" else "#b45309" if sev in {"HIGH", "WARNING"} else "#2557a7"
    extra_html = ""
    if e_rc:
        extra_html += f"<p><strong>Root cause:</strong> {e_rc}</p>"
    if e_act:
        extra_html += f"<p><strong>Recommended action:</strong> {e_act}</p>"
    if e_url:
        extra_html += f'<p><a href="{e_url}" style="color:#2557a7;">Open incident investigation</a></p>'

    html_body = (
        f'<div style="font-family:system-ui,sans-serif;color:#1c1917;max-width:600px;">'
        f'<div style="border-left:4px solid {color};padding:12px 16px;background:#faf9f6;">'
        f'<p style="margin:0 0 6px;font-size:12px;color:{color};font-weight:600;">{e_sev} · {e_inc}</p>'
        f'<h2 style="margin:0 0 8px;font-size:18px;">{e_title}</h2>'
        f'<p style="margin:0 0 8px;font-size:14px;">{e_desc}</p>'
        f'<p style="margin:0;font-size:12px;color:#57534e;">Service: {e_svc} · Detected: {e_ts}</p>'
        f"{extra_html}"
        f"</div></div>"
    )
    return subject, "\n".join(plain_lines), html_body


def build_slack_payload(event: NotificationEventRecord) -> dict[str, Any]:
    """Build structured Slack Block Kit message payload."""
    sev = event.severity.value.upper()
    service_label = event.service_name or "application"
    blocks: list[dict[str, Any]] = [
        {
            "type": "header",
            "text": {"type": "plain_text", "text": f"[{sev}] {event.title}"[:150]},
        },
        {
            "type": "section",
            "text": {"type": "mrkdwn", "text": event.description[:2500]},
        },
        {
            "type": "section",
            "fields": [
                {"type": "mrkdwn", "text": f"*Incident:*\n`{event.incident_id}`"},
                {"type": "mrkdwn", "text": f"*Service:*\n{service_label}"},
                {"type": "mrkdwn", "text": f"*Event:*\n{event.event_type.value}"},
                {"type": "mrkdwn", "text": f"*Detected:*\n{event.detected_at.isoformat()}"},
            ],
        },
    ]
    if event.root_cause_summary:
        blocks.append(
            {"type": "section", "text": {"type": "mrkdwn", "text": f"*Root cause:* {event.root_cause_summary}"}}
        )
    if event.recommended_action:
        blocks.append(
            {"type": "section", "text": {"type": "mrkdwn", "text": f"*Recommended action:* {event.recommended_action}"}}
        )
    safe_url = _safe_investigation_url(event.investigation_url)
    if safe_url:
        blocks.append(
            {
                "type": "actions",
                "elements": [
                    {
                        "type": "button",
                        "text": {"type": "plain_text", "text": "Investigate in SentinelAI"},
                        "url": safe_url,
                    }
                ],
            }
        )
    return {"text": f"[SentinelAI {sev}] {event.title}", "blocks": blocks}


def build_teams_payload(event: NotificationEventRecord) -> dict[str, Any]:
    """Build Microsoft Teams Adaptive Card v1.4 payload (current Workflows webhook format)."""
    sev = event.severity.value.upper()
    color = "Attention" if sev == "CRITICAL" else "Warning" if sev in {"HIGH", "WARNING"} else "Accent"
    facts: list[dict[str, str]] = [
        {"title": "Incident ID", "value": event.incident_id},
        {"title": "Severity", "value": sev},
        {"title": "Service", "value": event.service_name or "application"},
        {"title": "Event", "value": event.event_type.value},
        {"title": "Detected", "value": event.detected_at.isoformat()},
    ]
    if event.environment:
        facts.append({"title": "Environment", "value": event.environment})

    body: list[dict[str, Any]] = [
        {"type": "TextBlock", "text": f"[SentinelAI {sev}] {event.title}", "weight": "Bolder", "size": "Medium", "color": color, "wrap": True},
        {"type": "TextBlock", "text": event.description, "wrap": True},
        {"type": "FactSet", "facts": facts},
    ]
    if event.root_cause_summary:
        body.append({"type": "TextBlock", "text": f"**Root cause:** {event.root_cause_summary}", "wrap": True})
    if event.recommended_action:
        body.append({"type": "TextBlock", "text": f"**Recommended action:** {event.recommended_action}", "wrap": True})

    card: dict[str, Any] = {
        "$schema": "http://adaptivecards.io/schemas/adaptive-card.json",
        "type": "AdaptiveCard",
        "version": "1.4",
        "body": body,
    }
    safe_url = _safe_investigation_url(event.investigation_url)
    if safe_url:
        card["actions"] = [{"type": "Action.OpenUrl", "title": "Investigate Incident", "url": safe_url}]

    return {
        "type": "message",
        "attachments": [
            {
                "contentType": "application/vnd.microsoft.card.adaptive",
                "contentUrl": None,
                "content": card,
            }
        ],
    }


def build_webhook_payload(event: NotificationEventRecord) -> dict[str, Any]:
    """Build normalized JSON event payload for generic customer webhooks."""
    return {
        "event_id": event.event_id,
        "event_type": event.event_type.value,
        "organization_id": event.organization_id,
        "app_id": event.app_id,
        "incident_id": event.incident_id,
        "severity": event.severity.value,
        "service_name": event.service_name,
        "environment": event.environment,
        "title": event.title,
        "description": event.description,
        "root_cause_summary": event.root_cause_summary,
        "recommended_action": event.recommended_action,
        "investigation_url": _safe_investigation_url(event.investigation_url),
        "anomaly_details": event.anomaly_details,
        "detected_at": event.detected_at.isoformat(),
    }


class EmailProvider:
    """SMTP email provider supporting safe HTML templates and deterministic capture mode."""

    def __init__(self, allow_live_smtp: bool | None = None) -> None:
        if allow_live_smtp is None:
            self._allow_live_smtp = os.getenv("SENTINEL_ENABLE_LIVE_SMTP", "false").lower() == "true"
        else:
            self._allow_live_smtp = allow_live_smtp
        self.captured_messages: list[dict[str, object]] = []

    def send(
        self,
        channel: NotificationChannelRecord,
        event: NotificationEventRecord,
        secret: str | None = None,
    ) -> ProviderDeliveryResult:
        started = time.perf_counter()
        raw_recipients = channel.config.get("recipients", [])
        try:
            recipients = validate_email_recipients(list(raw_recipients))
        except ValueError as exc:
            return ProviderDeliveryResult(
                ok=False,
                latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
                error_message=str(exc),
            )

        subject, plain_body, html_body = build_email_content(event)
        smtp_host = channel.config.get("smtp_host") or os.getenv("SMTP_HOST")

        if not self._allow_live_smtp or not smtp_host:
            self.captured_messages.append(
                {
                    "channel_id": channel.channel_id,
                    "event_id": event.event_id,
                    "recipients": recipients,
                    "subject": subject,
                    "html": html_body,
                    "text": plain_body,
                }
            )
            return ProviderDeliveryResult(
                ok=True,
                latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
                http_status=200,
                subject=subject,
            )

        smtp_port = int(channel.config.get("smtp_port", 587))
        smtp_host_str = str(smtp_host).strip()
        if any(ch in smtp_host_str for ch in ("\r", "\n", " ", "\t")):
            return ProviderDeliveryResult(
                ok=False,
                latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
                error_message="Invalid SMTP host configuration.",
                subject=subject,
            )
        from_addr = re.sub(r"[\r\n]+", "", str(channel.config.get("from_address") or "alerts@sentinelai.local")).strip()
        username = channel.config.get("smtp_username") or os.getenv("SMTP_USERNAME")
        password = secret or os.getenv("SMTP_PASSWORD")

        msg = MIMEMultipart("alternative")
        msg["Subject"] = subject
        msg["From"] = from_addr
        msg["To"] = ", ".join(recipients)
        msg.attach(MIMEText(plain_body, "plain", "utf-8"))
        msg.attach(MIMEText(html_body, "html", "utf-8"))

        try:
            with smtplib.SMTP(smtp_host_str, smtp_port, timeout=10) as client:
                if channel.config.get("use_tls", True):
                    client.starttls()
                if username and password:
                    client.login(str(username), str(password))
                client.sendmail(from_addr, recipients, msg.as_string())
            return ProviderDeliveryResult(
                ok=True,
                latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
                http_status=250,
                subject=subject,
            )
        except Exception as exc:
            return ProviderDeliveryResult(
                ok=False,
                latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
                error_message=f"SMTP delivery error: {type(exc).__name__}",
                subject=subject,
            )


class SlackProvider:
    """Slack incoming webhook provider using structured Block Kit payloads."""

    def __init__(self, allow_live_webhooks: bool | None = None) -> None:
        self._allow_live = (
            os.getenv("SENTINEL_ENABLE_LIVE_WEBHOOKS", "false").lower() == "true"
            if allow_live_webhooks is None
            else allow_live_webhooks
        )
        self.captured_messages: list[dict[str, Any]] = []

    def send(
        self,
        channel: NotificationChannelRecord,
        event: NotificationEventRecord,
        secret: str | None = None,
    ) -> ProviderDeliveryResult:
        started = time.perf_counter()
        raw_url = secret or ""
        try:
            webhook_url, host = validate_webhook_url(raw_url, provider="slack", resolve_dns=self._allow_live)
        except ValueError as exc:
            return ProviderDeliveryResult(
                ok=False,
                latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
                error_message=str(exc),
            )
        payload = build_slack_payload(event)
        subject = f"[Slack] {payload['text']}"
        if not self._allow_live:
            self.captured_messages.append({"channel_id": channel.channel_id, "host": host, "payload": payload})
            return ProviderDeliveryResult(
                ok=True,
                latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
                http_status=200,
                subject=subject,
            )
        try:
            status_code, _ = _post_json_no_redirect(webhook_url, payload, {}, timeout_seconds=8)
            ok = 200 <= status_code < 300
            return ProviderDeliveryResult(
                ok=ok,
                latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
                http_status=status_code,
                error_message=None if ok else f"Slack webhook returned HTTP {status_code}.",
                subject=subject,
            )
        except Exception as exc:
            return ProviderDeliveryResult(
                ok=False,
                latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
                error_message=f"Slack delivery error: {type(exc).__name__}",
                subject=subject,
            )


class TeamsProvider:
    """Microsoft Teams Workflows provider using Adaptive Card v1.4 payloads."""

    def __init__(self, allow_live_webhooks: bool | None = None) -> None:
        self._allow_live = (
            os.getenv("SENTINEL_ENABLE_LIVE_WEBHOOKS", "false").lower() == "true"
            if allow_live_webhooks is None
            else allow_live_webhooks
        )
        self.captured_messages: list[dict[str, Any]] = []

    def send(
        self,
        channel: NotificationChannelRecord,
        event: NotificationEventRecord,
        secret: str | None = None,
    ) -> ProviderDeliveryResult:
        started = time.perf_counter()
        raw_url = secret or ""
        try:
            webhook_url, host = validate_webhook_url(raw_url, provider="teams", resolve_dns=self._allow_live)
        except ValueError as exc:
            return ProviderDeliveryResult(
                ok=False,
                latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
                error_message=str(exc),
            )
        payload = build_teams_payload(event)
        subject = f"[Teams] {event.title}"
        if not self._allow_live:
            self.captured_messages.append({"channel_id": channel.channel_id, "host": host, "payload": payload})
            return ProviderDeliveryResult(
                ok=True,
                latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
                http_status=200,
                subject=subject,
            )
        try:
            status_code, _ = _post_json_no_redirect(webhook_url, payload, {}, timeout_seconds=8)
            ok = 200 <= status_code < 300
            return ProviderDeliveryResult(
                ok=ok,
                latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
                http_status=status_code,
                error_message=None if ok else f"Teams webhook returned HTTP {status_code}.",
                subject=subject,
            )
        except Exception as exc:
            return ProviderDeliveryResult(
                ok=False,
                latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
                error_message=f"Teams delivery error: {type(exc).__name__}",
                subject=subject,
            )


class WebhookProvider:
    """Generic webhook provider with event filtering, SSRF checks, and HMAC-SHA256 signing."""

    def __init__(self, allow_live_webhooks: bool | None = None) -> None:
        self._allow_live = (
            os.getenv("SENTINEL_ENABLE_LIVE_WEBHOOKS", "false").lower() == "true"
            if allow_live_webhooks is None
            else allow_live_webhooks
        )
        self.captured_messages: list[dict[str, Any]] = []

    def send(
        self,
        channel: NotificationChannelRecord,
        event: NotificationEventRecord,
        secret: str | None = None,
    ) -> ProviderDeliveryResult:
        started = time.perf_counter()
        subscribed = channel.config.get("event_types")
        if (
            isinstance(subscribed, list)
            and subscribed
            and event.event_type != AlertEventType.TEST_NOTIFICATION
            and event.event_type.value not in subscribed
        ):
            return ProviderDeliveryResult(
                ok=True,
                latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
                skipped=True,
                subject=f"[Webhook skipped] {event.event_type.value}",
            )

        # Stored secret may be JSON {"endpoint_url": ..., "signing_secret": ...} or plain URL
        endpoint_url = ""
        signing_secret = ""
        if secret:
            if secret.startswith("{"):
                try:
                    parsed_secret = json.loads(secret)
                    endpoint_url = str(parsed_secret.get("endpoint_url") or "")
                    signing_secret = str(parsed_secret.get("signing_secret") or "")
                except json.JSONDecodeError:
                    endpoint_url = ""
            else:
                endpoint_url = secret

        try:
            validated_url, host = validate_webhook_url(endpoint_url, provider="webhook", resolve_dns=self._allow_live)
        except ValueError as exc:
            return ProviderDeliveryResult(
                ok=False,
                latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
                error_message=str(exc),
            )

        payload = build_webhook_payload(event)
        raw_body = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
        ts = int(time.time())
        headers: dict[str, str] = {
            "X-Sentinel-Event": event.event_type.value,
            "X-Sentinel-Timestamp": str(ts),
        }
        if signing_secret:
            headers["X-Sentinel-Signature"] = sign_webhook_payload(signing_secret, ts, raw_body)

        subject = f"[Webhook] {event.title}"
        if not self._allow_live:
            self.captured_messages.append(
                {
                    "channel_id": channel.channel_id,
                    "host": host,
                    "headers": headers,
                    "raw_body": raw_body,
                    "payload": payload,
                }
            )
            return ProviderDeliveryResult(
                ok=True,
                latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
                http_status=200,
                subject=subject,
            )

        timeout_seconds = int(channel.config.get("timeout_seconds", 5))
        try:
            status_code, _ = _post_json_no_redirect(validated_url, payload, headers, timeout_seconds=timeout_seconds)
            ok = 200 <= status_code < 300
            return ProviderDeliveryResult(
                ok=ok,
                latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
                http_status=status_code,
                error_message=None if ok else f"Webhook returned HTTP {status_code}.",
                subject=subject,
            )
        except Exception as exc:
            return ProviderDeliveryResult(
                ok=False,
                latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
                error_message=f"Webhook delivery error: {type(exc).__name__}",
                subject=subject,
            )

