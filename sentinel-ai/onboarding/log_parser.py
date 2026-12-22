"""Log file validation, secret redaction, and structured parsing (Phase 4).

Security invariants:
- Strictly allows .log, .txt, .json, and .jsonl extensions.
- Enforces a 5 MB upload ceiling.
- Sanitizes filenames to base names with safe characters only.
- Never executes uploaded content or writes executable files to disk.
- Redacts tokens, API keys, passwords, and secrets before previewing or storing.
"""

from __future__ import annotations

import json
import os
import re
from datetime import UTC, datetime
from typing import Any

from pydantic import BaseModel, Field

ALLOWED_EXTENSIONS = {"log", "txt", "json", "jsonl"}
MAX_LOG_FILE_BYTES = 5 * 1024 * 1024  # 5 MB

_SAFE_FILENAME_RE = re.compile(r"[^a-zA-Z0-9._-]+")
_TIMESTAMP_RE = re.compile(
    r"(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)"
)
_LEVEL_RE = re.compile(r"\b(DEBUG|INFO|WARN|WARNING|ERROR|FATAL|CRITICAL)\b", re.IGNORECASE)
_SERVICE_KV_RE = re.compile(r"\b(?:service|svc|app|logger)=([a-zA-Z0-9_.-]+)", re.IGNORECASE)
_EXC_RE = re.compile(
    r"(Traceback \(most recent call last\)|Exception|Error:|NullPointerException|TypeError|ValueError|TimeoutError|5\d{2}\s+Internal)",
    re.IGNORECASE,
)

# Secret redaction patterns
_SECRET_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\bsai_[a-f0-9]{8}_[A-Za-z0-9_-]{16,}\b"), "[REDACTED_INGEST_KEY]"),
    (re.compile(r"\bAIza[0-9A-Za-z_-]{20,}\b"), "[REDACTED_API_KEY]"),
    (re.compile(r"\bsk-[A-Za-z0-9_-]{16,}\b"), "[REDACTED_API_KEY]"),
    (re.compile(r"(Bearer\s+)[A-Za-z0-9._-]{16,}", re.IGNORECASE), r"\1[REDACTED_TOKEN]"),
    (
        re.compile(
            r"((?:password|passwd|secret|api_key|apikey|token|authorization)\s*[:=]\s*['\"]?)([^'\"\s,;}{]+)",
            re.IGNORECASE,
        ),
        r"\1[REDACTED]",
    ),
]


def sanitize_filename(filename: str) -> str:
    base = os.path.basename(filename.strip().replace("\\", "/"))
    cleaned = _SAFE_FILENAME_RE.sub("_", base).strip("._")
    return cleaned[:120] or "upload.log"


def validate_log_file(filename: str, size_bytes: int) -> tuple[str, str]:
    """Validate filename extension and file size; return (safe_name, extension)."""
    safe_name = sanitize_filename(filename)
    if "." not in safe_name:
        raise ValueError("Unsupported file format. Allowed: .log, .txt, .json, .jsonl.")
    ext = safe_name.rsplit(".", 1)[-1].lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise ValueError(
            f"Unsupported file format '.{ext}'. Allowed: .log, .txt, .json, .jsonl."
        )
    if size_bytes <= 0:
        raise ValueError("Log file is empty.")
    if size_bytes > MAX_LOG_FILE_BYTES:
        raise ValueError("Log file exceeds the 5 MB upload limit.")
    return safe_name, ext


def redact_secrets(text: str) -> tuple[str, int]:
    """Redact common credential/secret patterns and return (redacted_text, replacement_count)."""
    total = 0
    result = text
    for pattern, repl in _SECRET_PATTERNS:
        result, count = pattern.subn(repl, result)
        total += count
    return result, total


def _normalize_level(raw: Any) -> str:
    if not raw:
        return "INFO"
    upper = str(raw).upper()
    if upper == "WARNING":
        return "WARN"
    if upper in {"DEBUG", "INFO", "WARN", "ERROR", "FATAL", "CRITICAL"}:
        return upper
    return "INFO"


class ParsedLogEntry(BaseModel):
    line_number: int
    timestamp: str | None = None
    level: str = "INFO"
    service_name: str | None = None
    message: str
    is_error: bool = False
    exception_hint: str | None = None


class LogParsePreview(BaseModel):
    filename: str
    file_format: str
    size_bytes: int
    total_lines: int
    records_parsed: int
    parse_errors_count: int
    redacted_secrets_count: int
    error_records_count: int
    detected_services: list[str] = Field(default_factory=list)
    parse_errors: list[str] = Field(default_factory=list)
    entries: list[ParsedLogEntry] = Field(default_factory=list)
    truncated: bool = False


def _parse_json_object(obj: dict[str, Any], line_no: int) -> tuple[ParsedLogEntry, int]:
    ts = obj.get("timestamp") or obj.get("time") or obj.get("ts") or obj.get("@timestamp")
    level = _normalize_level(obj.get("level") or obj.get("severity") or obj.get("log_level"))
    svc = obj.get("service") or obj.get("service_name") or obj.get("app") or obj.get("logger")
    raw_msg = obj.get("message") or obj.get("msg") or obj.get("error") or json.dumps(obj)
    redacted_msg, red_count = redact_secrets(str(raw_msg))
    exc_raw = obj.get("exception") or obj.get("stacktrace") or obj.get("err")
    exc_hint: str | None = None
    if exc_raw:
        red_exc, c2 = redact_secrets(str(exc_raw)[:240])
        exc_hint = red_exc
        red_count += c2
    elif _EXC_RE.search(redacted_msg):
        exc_hint = redacted_msg[:200]
    is_err = level in {"ERROR", "FATAL", "CRITICAL"} or bool(exc_hint)
    return (
        ParsedLogEntry(
            line_number=line_no,
            timestamp=str(ts) if ts else None,
            level=level,
            service_name=str(svc).strip()[:80] if svc else None,
            message=redacted_msg[:1000],
            is_error=is_err,
            exception_hint=exc_hint,
        ),
        red_count,
    )


def _parse_text_line(raw_line: str, line_no: int) -> tuple[ParsedLogEntry, int]:
    redacted, red_count = redact_secrets(raw_line.strip())
    ts_match = _TIMESTAMP_RE.search(redacted)
    lvl_match = _LEVEL_RE.search(redacted)
    svc_match = _SERVICE_KV_RE.search(redacted)
    exc_match = _EXC_RE.search(redacted)
    level = _normalize_level(lvl_match.group(1) if lvl_match else "INFO")
    is_err = level in {"ERROR", "FATAL", "CRITICAL"} or bool(exc_match)
    return (
        ParsedLogEntry(
            line_number=line_no,
            timestamp=ts_match.group(1) if ts_match else None,
            level=level,
            service_name=svc_match.group(1)[:80] if svc_match else None,
            message=redacted[:1000],
            is_error=is_err,
            exception_hint=redacted[:200] if exc_match else None,
        ),
        red_count,
    )


def parse_log_content(
    filename: str,
    content: str,
    default_service: str | None = None,
    preview_limit: int = 200,
) -> tuple[LogParsePreview, list[ParsedLogEntry]]:
    """Parse log file content, returning both a preview response and the full parsed entries."""
    size_bytes = len(content.encode("utf-8"))
    safe_name, ext = validate_log_file(filename, size_bytes)

    parsed: list[ParsedLogEntry] = []
    errors: list[str] = []
    redacted_total = 0
    total_lines = 0

    if ext == "json":
        try:
            loaded = json.loads(content)
            items = loaded if isinstance(loaded, list) else [loaded]
            total_lines = len(items)
            for idx, item in enumerate(items, start=1):
                if isinstance(item, dict):
                    entry, r_cnt = _parse_json_object(item, idx)
                    if not entry.service_name and default_service:
                        entry.service_name = default_service.strip()[:80]
                    parsed.append(entry)
                    redacted_total += r_cnt
                else:
                    errors.append(f"Item {idx}: expected JSON object.")
        except json.JSONDecodeError as exc:
            errors.append(f"Invalid JSON document: {exc.msg} (line {exc.lineno}).")
    elif ext == "jsonl":
        lines = [ln for ln in content.splitlines() if ln.strip()]
        total_lines = len(lines)
        for idx, line in enumerate(lines, start=1):
            try:
                obj = json.loads(line)
                if not isinstance(obj, dict):
                    errors.append(f"Line {idx}: expected JSON object.")
                    continue
                entry, r_cnt = _parse_json_object(obj, idx)
                if not entry.service_name and default_service:
                    entry.service_name = default_service.strip()[:80]
                parsed.append(entry)
                redacted_total += r_cnt
            except json.JSONDecodeError as exc:
                errors.append(f"Line {idx}: invalid JSON ({exc.msg}).")
    else:
        lines = [ln for ln in content.splitlines() if ln.strip()]
        total_lines = len(lines)
        for idx, line in enumerate(lines, start=1):
            entry, r_cnt = _parse_text_line(line, idx)
            if not entry.service_name and default_service:
                entry.service_name = default_service.strip()[:80]
            parsed.append(entry)
            redacted_total += r_cnt

    services = sorted({e.service_name for e in parsed if e.service_name})
    error_count = sum(1 for e in parsed if e.is_error)
    safe_limit = max(1, min(preview_limit, 500))
    now_iso = datetime.now(tz=UTC).isoformat()
    for e in parsed:
        if not e.timestamp:
            e.timestamp = now_iso

    preview = LogParsePreview(
        filename=safe_name,
        file_format=ext,
        size_bytes=size_bytes,
        total_lines=total_lines,
        records_parsed=len(parsed),
        parse_errors_count=len(errors),
        redacted_secrets_count=redacted_total,
        error_records_count=error_count,
        detected_services=services,
        parse_errors=errors[:25],
        entries=parsed[:safe_limit],
        truncated=len(parsed) > safe_limit,
    )
    return preview, parsed
