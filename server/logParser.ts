import path from 'path';

export const ALLOWED_LOG_EXTENSIONS = new Set(['log', 'txt', 'json', 'jsonl']);
export const MAX_LOG_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

export interface ParsedLogEntry {
  lineNumber: number;
  timestamp: string | null;
  level: string;
  serviceName: string | null;
  message: string;
  isError: boolean;
  exceptionHint: string | null;
}

export interface LogParsePreview {
  filename: string;
  fileFormat: string;
  sizeBytes: number;
  totalLines: number;
  recordsParsed: number;
  parseErrorsCount: number;
  redactedSecretsCount: number;
  errorRecordsCount: number;
  detectedServices: string[];
  parseErrors: string[];
  entries: ParsedLogEntry[];
  truncated: boolean;
}

const TS_RE = /(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)/;
const LVL_RE = /\b(DEBUG|INFO|WARN|WARNING|ERROR|FATAL|CRITICAL)\b/i;
const SVC_RE = /\b(?:service|svc|app|logger)=([a-zA-Z0-9_.-]+)/i;
const EXC_RE =
  /(Traceback \(most recent call last\)|Exception|Error:|NullPointerException|TypeError|ValueError|TimeoutError|5\d{2}\s+Internal)/i;

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/\bsai_[a-f0-9]{8}_[A-Za-z0-9_-]{16,}\b/g, '[REDACTED_INGEST_KEY]'],
  [/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED_API_KEY]'],
  [/\bsk-[A-Za-z0-9_-]{16,}\b/g, '[REDACTED_API_KEY]'],
  [/(Bearer\s+)[A-Za-z0-9._-]{16,}/gi, '$1[REDACTED_TOKEN]'],
  [
    /((?:password|passwd|secret|api_key|apikey|token|authorization)\s*[:=]\s*['"]?)([^'"\s,;}{]+)/gi,
    '$1[REDACTED]',
  ],
];

export function sanitizeFilename(filename: string): string {
  const base = path.posix.basename(filename.trim().replace(/\\/g, '/'));
  const cleaned = base.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^[._]+|[._]+$/g, '');
  return cleaned.slice(0, 120) || 'upload.log';
}

export function validateLogFile(filename: string, sizeBytes: number): { safeName: string; ext: string } {
  const safeName = sanitizeFilename(filename);
  const dot = safeName.lastIndexOf('.');
  if (dot <= 0) {
    throw new Error('Unsupported file format. Allowed: .log, .txt, .json, .jsonl.');
  }
  const ext = safeName.slice(dot + 1).toLowerCase();
  if (!ALLOWED_LOG_EXTENSIONS.has(ext)) {
    throw new Error(`Unsupported file format '.${ext}'. Allowed: .log, .txt, .json, .jsonl.`);
  }
  if (sizeBytes <= 0) throw new Error('Log file is empty.');
  if (sizeBytes > MAX_LOG_FILE_BYTES) throw new Error('Log file exceeds the 5 MB upload limit.');
  return { safeName, ext };
}

export function redactSecrets(input: string): { text: string; count: number } {
  let count = 0;
  let text = input;
  for (const [re, repl] of SECRET_PATTERNS) {
    const matches = text.match(re);
    if (matches) count += matches.length;
    text = text.replace(re, repl);
  }
  return { text, count };
}

function normalizeLevel(raw: unknown): string {
  if (!raw) return 'INFO';
  const upper = String(raw).toUpperCase();
  if (upper === 'WARNING') return 'WARN';
  if (['DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL', 'CRITICAL'].includes(upper)) return upper;
  return 'INFO';
}

function parseJsonObject(
  obj: Record<string, unknown>,
  lineNumber: number,
  defaultService?: string,
): { entry: ParsedLogEntry; redacted: number } {
  const ts = obj.timestamp ?? obj.time ?? obj.ts ?? obj['@timestamp'];
  const level = normalizeLevel(obj.level ?? obj.severity ?? obj.log_level);
  const rawSvc = obj.service ?? obj.service_name ?? obj.serviceName ?? obj.app ?? obj.logger ?? defaultService;
  const rawMsg = obj.message ?? obj.msg ?? obj.error ?? JSON.stringify(obj);
  const redMsg = redactSecrets(String(rawMsg));
  let redacted = redMsg.count;
  let exceptionHint: string | null = null;
  const rawExc = obj.exception ?? obj.stacktrace ?? obj.err;
  if (rawExc) {
    const r = redactSecrets(String(rawExc).slice(0, 240));
    exceptionHint = r.text;
    redacted += r.count;
  } else if (EXC_RE.test(redMsg.text)) {
    exceptionHint = redMsg.text.slice(0, 200);
  }
  const isError = ['ERROR', 'FATAL', 'CRITICAL'].includes(level) || Boolean(exceptionHint);
  return {
    entry: {
      lineNumber,
      timestamp: ts ? String(ts) : null,
      level,
      serviceName: rawSvc ? String(rawSvc).trim().slice(0, 80) : null,
      message: redMsg.text.slice(0, 1000),
      isError,
      exceptionHint,
    },
    redacted,
  };
}

function parseTextLine(rawLine: string, lineNumber: number, defaultService?: string): { entry: ParsedLogEntry; redacted: number } {
  const red = redactSecrets(rawLine.trim());
  const ts = TS_RE.exec(red.text)?.[1] ?? null;
  const lvl = LVL_RE.exec(red.text)?.[1] ?? 'INFO';
  const svc = SVC_RE.exec(red.text)?.[1] ?? defaultService ?? null;
  const exc = EXC_RE.test(red.text) ? red.text.slice(0, 200) : null;
  const level = normalizeLevel(lvl);
  return {
    entry: {
      lineNumber,
      timestamp: ts,
      level,
      serviceName: svc ? svc.trim().slice(0, 80) : null,
      message: red.text.slice(0, 1000),
      isError: ['ERROR', 'FATAL', 'CRITICAL'].includes(level) || Boolean(exc),
      exceptionHint: exc,
    },
    redacted: red.count,
  };
}

export function parseLogContent(
  filename: string,
  content: string,
  defaultService?: string,
  previewLimit = 200,
): { preview: LogParsePreview; entries: ParsedLogEntry[] } {
  const sizeBytes = Buffer.byteLength(content, 'utf8');
  const { safeName, ext } = validateLogFile(filename, sizeBytes);

  const entries: ParsedLogEntry[] = [];
  const parseErrors: string[] = [];
  let redactedSecretsCount = 0;
  let totalLines = 0;

  if (ext === 'json') {
    try {
      const parsed = JSON.parse(content);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      totalLines = list.length;
      list.forEach((item, i) => {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          const res = parseJsonObject(item as Record<string, unknown>, i + 1, defaultService);
          entries.push(res.entry);
          redactedSecretsCount += res.redacted;
        } else {
          parseErrors.push(`Item ${i + 1}: expected JSON object.`);
        }
      });
    } catch (err) {
      parseErrors.push(`Invalid JSON document: ${(err as Error).message}`);
    }
  } else if (ext === 'jsonl') {
    const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
    totalLines = lines.length;
    lines.forEach((line, i) => {
      try {
        const obj = JSON.parse(line);
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
          const res = parseJsonObject(obj as Record<string, unknown>, i + 1, defaultService);
          entries.push(res.entry);
          redactedSecretsCount += res.redacted;
        } else {
          parseErrors.push(`Line ${i + 1}: expected JSON object.`);
        }
      } catch (err) {
        parseErrors.push(`Line ${i + 1}: invalid JSON (${(err as Error).message}).`);
      }
    });
  } else {
    const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
    totalLines = lines.length;
    lines.forEach((line, i) => {
      const res = parseTextLine(line, i + 1, defaultService);
      entries.push(res.entry);
      redactedSecretsCount += res.redacted;
    });
  }

  const nowIso = new Date().toISOString();
  for (const e of entries) {
    if (!e.timestamp) e.timestamp = nowIso;
  }

  const services = [...new Set(entries.map((e) => e.serviceName).filter(Boolean) as string[])].sort();
  const errorRecordsCount = entries.filter((e) => e.isError).length;
  const safeLimit = Math.max(1, Math.min(previewLimit, 500));

  return {
    preview: {
      filename: safeName,
      fileFormat: ext,
      sizeBytes,
      totalLines,
      recordsParsed: entries.length,
      parseErrorsCount: parseErrors.length,
      redactedSecretsCount,
      errorRecordsCount,
      detectedServices: services,
      parseErrors: parseErrors.slice(0, 25),
      entries: entries.slice(0, safeLimit),
      truncated: entries.length > safeLimit,
    },
    entries,
  };
}
