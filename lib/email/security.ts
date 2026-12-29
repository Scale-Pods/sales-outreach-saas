import crypto from 'crypto';
import { readTextWithLimit } from './read-limited';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { logger } from '@/lib/email/logger';
import { handleWorkspaceError } from '@/lib/email/workspace';
import { recordOpsErrorEvent } from '@/lib/email/ops-telemetry';
import { inputProblem, type InputRules } from '@/lib/validation/limits';

export const DEFAULT_MAX_JSON_BYTES = 256 * 1024; // 256 KB
export const BULK_IMPORT_MAX_JSON_BYTES = 4 * 1024 * 1024; // 4 MB

const DEFAULT_FORBIDDEN_FIELDS = [
  'workspace_id',
  'role',
  'plan_slug',
  'credit_balance_paise',
  'owner_id',
] as const;

/**
 * Validates that a redirect target is strictly a relative local path (`^\/(?!\/|\\)`),
 * blocking protocol-relative (`//evil.com`), backslash (`/\evil.com`), control chars, and external URLs.
 */
export function sanitizeLocalRedirectPath(raw: unknown, fallback = '/'): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) return fallback;
  if (!/^\/(?!\/|\\)/.test(trimmed)) return fallback;
  try {
    const parsed = new URL(trimmed, 'http://localhost');
    if (parsed.origin !== 'http://localhost') return fallback;
    if (/^\/[\\/]/.test(parsed.pathname)) return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

export function getRequestCorrelationId(request?: Request): string {
  const existing = request?.headers?.get('x-correlation-id')?.trim();
  return existing || crypto.randomUUID();
}

export interface BoundedJsonOptions<T> {
  maxBytes?: number;
  schema?: z.ZodType<T>;
  allowEmpty?: boolean;
  /** Length and name checks on every field (lib/validation/limits.ts). Off unless a route asks. */
  input?: InputRules;
  /** Privilege/tenant keys that callers must never supply unless explicitly allowlisted */
  allowKeys?: Array<'workspace_id' | 'role' | 'plan_slug' | 'credit_balance_paise' | 'owner_id'>;
}

export type BoundedJsonResult<T> =
  | { ok: true; data: T }
  | { ok: false; response: NextResponse };

/**
 * Enforces strict raw-byte body limits (`413 Payload Too Large`), rejects privilege/tenant
 * mass-assignment fields (`400`), and optionally validates against a Zod schema (`400`).
 */
export async function readBoundedJson<T = Record<string, any>>(
  request: Request,
  options: BoundedJsonOptions<T> = {}
): Promise<BoundedJsonResult<T>> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_JSON_BYTES;
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredBytes = Number(contentLengthHeader);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      return {
        ok: false,
        response: NextResponse.json(
          {
            success: false,
            code: 'PAYLOAD_TOO_LARGE',
            error: `Request payload exceeds the ${Math.round(maxBytes / 1024)} KB limit.`,
          },
          { status: 413 }
        ),
      };
    }
  }

  let rawText = '';
  let tooLarge = false;
  try {
    const read = await readTextWithLimit(request, maxBytes);
    if (read.ok) rawText = read.text;
    else tooLarge = true;
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { success: false, code: 'INVALID_BODY', error: 'Unable to read request body.' },
        { status: 400 }
      ),
    };
  }

  if (tooLarge || Buffer.byteLength(rawText, 'utf8') > maxBytes) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          success: false,
          code: 'PAYLOAD_TOO_LARGE',
          error: `Request payload exceeds the ${Math.round(maxBytes / 1024)} KB limit.`,
        },
        { status: 413 }
      ),
    };
  }

  if (!rawText.trim()) {
    if (options.allowEmpty) {
      return { ok: true, data: {} as T };
    }
    return {
      ok: false,
      response: NextResponse.json(
        { success: false, code: 'INVALID_JSON', error: 'JSON body is required.' },
        { status: 400 }
      ),
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { success: false, code: 'INVALID_JSON', error: 'Malformed JSON payload.' },
        { status: 400 }
      ),
    };
  }

  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const allowed = new Set<string>(options.allowKeys || []);
    const obj = parsed as Record<string, unknown>;
    const injected = DEFAULT_FORBIDDEN_FIELDS.filter(
      (k) => !allowed.has(k) && Object.prototype.hasOwnProperty.call(obj, k) && obj[k] !== undefined
    );
    if (injected.length > 0) {
      return {
        ok: false,
        response: NextResponse.json(
          {
            success: false,
            code: 'MASS_ASSIGNMENT_REJECTED',
            error: `Restricted field(s) cannot be set by client: ${injected.join(', ')}`,
          },
          { status: 400 }
        ),
      };
    }
  }

  const problem = options.input ? inputProblem(parsed, options.input) : null;
  if (problem) {
    return {
      ok: false,
      response: NextResponse.json({ success: false, ok: false, code: 'INVALID_INPUT', error: problem }, { status: 400 }),
    };
  }

  if (options.schema) {
    const validated = options.schema.safeParse(parsed);
    if (!validated.success) {
      const firstIssue = validated.error.issues[0];
      return {
        ok: false,
        response: NextResponse.json(
          {
            success: false,
            code: 'VALIDATION_ERROR',
            error: firstIssue?.message || 'Invalid request payload.',
          },
          { status: 400 }
        ),
      };
    }
    return { ok: true, data: validated.data };
  }

  return { ok: true, data: parsed as T };
}

/**
 * Logs full redacted details server-side and returns a sanitized error response
 * that never leaks Postgres internal messages, hints, or stack traces.
 */
export function safeApiError(
  err: unknown,
  opts: {
    service: string;
    action: string;
    fallbackMessage?: string;
    code?: string;
    status?: number;
    request?: Request;
    workspaceId?: string;
  }
): NextResponse {
  const wsErr = handleWorkspaceError(err);
  if (wsErr) return wsErr;

  const correlationId = getRequestCorrelationId(opts.request);
  const anyErr = err as any;
  if (anyErr?.statusCode === 402 && typeof anyErr?.message === 'string') {
    return NextResponse.json(
      {
        success: false,
        code: anyErr?.code || 'PLAN_LIMIT_EXCEEDED',
        error: anyErr.message,
        correlation_id: correlationId,
      },
      { status: 402, headers: { 'x-correlation-id': correlationId } }
    );
  }

  const status = opts.status || 500;
  const pgCode = typeof anyErr?.code === 'string' ? anyErr.code : '';
  const CLIENT_INPUT_PG_CODES = new Set([
    '22P02', // invalid_text_representation (e.g. non-numeric string for integer/numeric column or bad UUID)
    '22003', // numeric_value_out_of_range
    '22007', // invalid_datetime_format
    '22008', // datetime_field_overflow
    '23502', // not_null_violation
    '23503', // foreign_key_violation
    '23514', // check_violation
  ]);

  if (!opts.status && CLIENT_INPUT_PG_CODES.has(pgCode)) {
    logger.warn({
      service: opts.service,
      action: opts.action,
      correlation_id: correlationId,
      workspace_id: opts.workspaceId,
      error_code: 'INVALID_INPUT',
      pg_code: pgCode,
    });
    return NextResponse.json(
      {
        success: false,
        code: 'INVALID_INPUT',
        error: 'Invalid or out-of-range input value.',
        correlation_id: correlationId,
      },
      { status: 400, headers: { 'x-correlation-id': correlationId } }
    );
  }

  const safeCode = opts.code || (status === 400 ? 'BAD_REQUEST' : 'INTERNAL_ERROR');
  const publicMessage = opts.fallbackMessage || 'An unexpected error occurred. Please try again.';

  logger.error({
    service: opts.service,
    action: opts.action,
    correlation_id: correlationId,
    workspace_id: opts.workspaceId,
    error_code: safeCode,
    error: err instanceof Error ? { name: err.name, message: err.message } : err,
  });

  const isCriticalAuthOrBilling =
    status === 401 ||
    status === 402 ||
    status === 403 ||
    /billing|razorpay|auth|oauth|admin/i.test(opts.service || '');

  if (status >= 500 || isCriticalAuthOrBilling) {
    let routePath: string | null = null;
    try {
      if (opts.request?.url) {
        routePath = new URL(opts.request.url).pathname;
      }
    } catch {}
    const rawMsg =
      err instanceof Error
        ? err.message
        : typeof (err as any)?.message === 'string'
        ? (err as any).message
        : publicMessage;
    void recordOpsErrorEvent({
      workspaceId: opts.workspaceId || null,
      source: 'api',
      route: routePath || opts.service,
      statusCode: status,
      errorCode: safeCode,
      message: rawMsg,
      correlationId,
      metadata: {
        service: opts.service,
        action: opts.action,
      },
    });
  }

  return NextResponse.json(
    {
      success: false,
      code: safeCode,
      error: publicMessage,
      correlation_id: correlationId,
    },
    {
      status,
      headers: { 'x-correlation-id': correlationId },
    }
  );
}
