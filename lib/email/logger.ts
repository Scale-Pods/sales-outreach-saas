export type LogLevel = 'info' | 'warn' | 'error';

const SENSITIVE_KEY_PATTERN =
  /(password|passcode|token|secret|api[_-]?key|authorization|credentials_encrypted|private[_-]?key|body_html|body_text|email[_-]?body|raw[_-]?body)/i;

/**
 * Recursively redacts sensitive keys and secret/bearer tokens from structured log metadata.
 */
export function redactLogValue(value: unknown, depth: number = 0): unknown {
  if (depth > 6) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') {
    if (/^Bearer\s+\S+/i.test(value)) {
      return '[REDACTED]';
    }
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactLogValue(item, depth + 1));
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
    };
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactLogValue(v, depth + 1);
      }
    }
    return out;
  }

  return value;
}

export interface LogEntryInput {
  service: string;
  action: string;
  correlation_id?: string | null;
  workspace_id?: string | null;
  request_id?: string | null;
  duration_ms?: number | null;
  error_code?: string | null;
  [key: string]: unknown;
}

function emit(level: LogLevel, entry: LogEntryInput): string {
  const {
    service,
    action,
    correlation_id,
    workspace_id,
    request_id,
    duration_ms,
    error_code,
    ...rest
  } = entry;
  const safeRest = redactLogValue(rest) as Record<string, unknown>;
  const resolvedCorrelation = correlation_id ?? request_id;
  const record: Record<string, unknown> = {
    timestamp: new Date().toISOString(),
    level,
    service,
    action,
    ...(resolvedCorrelation !== undefined ? { correlation_id: resolvedCorrelation } : {}),
    ...(workspace_id !== undefined ? { workspace_id } : {}),
    ...(request_id !== undefined ? { request_id } : {}),
    ...(duration_ms !== undefined ? { duration_ms } : {}),
    ...(error_code !== undefined ? { error_code } : {}),
    ...safeRest,
  };
  const line = JSON.stringify(record);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
  return line;
}

export const logger = {
  info: (entry: LogEntryInput) => emit('info', entry),
  warn: (entry: LogEntryInput) => emit('warn', entry),
  error: (entry: LogEntryInput) => emit('error', entry),
};
