import { NextRequest, NextResponse } from 'next/server';
import { describeError } from './error-message';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { HttpError } from '@/lib/platform/api';
import {
  AdminAuthError,
  AdminPermission,
  PlatformAdminContext,
  requirePlatformAdmin,
} from './auth';

const FORBIDDEN_SECRET_KEYS = new Set([
  'credentials_encrypted',
  'smtp_password_enc',
  'imap_password_enc',
  'oauth_access_token_enc',
  'oauth_refresh_token_enc',
  'smtp_password',
  'imap_password',
  'smtp_pass',
  'imap_pass',
  'oauth_access_token',
  'oauth_refresh_token',
  'access_token',
  'refresh_token',
  'app_password',
  'appPassword',
]);

/**
 * Defense-in-depth recursive stripper ensuring encrypted credential blobs or raw secrets
 * never appear in `/api/email/admin/**` payloads or `ops.admin_audit_logs` snapshots.
 */
export function stripForbiddenAdminSecrets<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripForbiddenAdminSecrets(item)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_SECRET_KEYS.has(k)) {
      continue;
    }
    out[k] = stripForbiddenAdminSecrets(v);
  }
  return out as T;
}

function getClientIp(req?: Request | NextRequest): string | null {
  if (!req) return null;
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return req.headers.get('x-real-ip')?.trim() || null;
}

export interface AdminActionOptions {
  perm: AdminPermission;
  action: string;
  workspaceId?: string | null;
  ticketId?: string | null;
  reason?: string | null;
  stepUp?: boolean;
  req: Request | NextRequest;
}

export type OpsSchemaClient = ReturnType<ReturnType<typeof createAdminClient>['schema']>;
export type PublicAdminClient = ReturnType<typeof createAdminClient>;

export interface AdminActionHandlerOutput<T> {
  before?: unknown;
  after?: unknown;
  result: T;
  workspaceId?: string | null;
  ticketId?: string | null;
  reason?: string | null;
}

const ADMIN_NO_STORE_HEADERS = {
  'Cache-Control': 'private, no-cache, no-store, max-age=0, must-revalidate',
  'X-Robots-Tag': 'noindex, nofollow',
};

/**
 * Mandatory wrapper for every `/api/email/admin/**` route.
 * Enforces AAL2 platform admin authorization, strips credential secrets,
 * executes the handler, and writes an append-only audit log entry (failing closed if audit insert fails).
 */
export async function withAdminAction<T extends Record<string, unknown>>(
  opts: AdminActionOptions,
  handler: (
    opsDb: OpsSchemaClient,
    publicDb: PublicAdminClient,
    admin: PlatformAdminContext
  ) => Promise<AdminActionHandlerOutput<T>>
): Promise<NextResponse> {
  let adminCtx: PlatformAdminContext;
  try {
    adminCtx = await requirePlatformAdmin(opts.perm, {
      stepUp: opts.stepUp,
      req: opts.req,
    });
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json(
        { ok: false, code: err.code, error: err.message },
        { status: err.statusCode, headers: ADMIN_NO_STORE_HEADERS }
      );
    }
    return NextResponse.json(
      { ok: false, code: 'AUTH_ERROR', error: 'Authentication verification failed' },
      { status: 401, headers: ADMIN_NO_STORE_HEADERS }
    );
  }

  const publicDb = createAdminClient();
  const opsDb = publicDb.schema('ops');

  // Write actions (step-up) record their intent before anything changes. If that row cannot be
  // written we stop here, so no change can ever happen without a trace in the audit log.
  if (opts.stepUp) {
    const { error: intentErr } = await opsDb.from('admin_audit_logs').insert({
      admin_user_id: adminCtx.userId,
      admin_email: adminCtx.email,
      target_workspace_id: opts.workspaceId ?? null,
      action: `${opts.action}.intent`,
      ticket_id: opts.ticketId ?? null,
      reason: opts.reason ?? null,
      before_state: null,
      after_state: null,
      ip_address: getClientIp(opts.req),
      user_agent: opts.req.headers.get('user-agent')?.slice(0, 500) || null,
    });
    if (intentErr) {
      console.error(`[withAdminAction:${opts.action}] Audit intent insert failed:`, intentErr);
      return NextResponse.json(
        {
          ok: false,
          code: 'AUDIT_LOG_FAILED',
          error: 'Failed to record mandatory audit log; nothing was changed.',
        },
        { status: 500, headers: ADMIN_NO_STORE_HEADERS }
      );
    }
  }

  let handlerOutput: AdminActionHandlerOutput<T>;
  try {
    handlerOutput = await handler(opsDb, publicDb, adminCtx);
  } catch (err) {
    if (opts.stepUp) {
      // Best effort: pair the intent row with its outcome. The intent row already exists.
      await Promise.resolve(
        opsDb.from('admin_audit_logs').insert({
          admin_user_id: adminCtx.userId,
          admin_email: adminCtx.email,
          target_workspace_id: opts.workspaceId ?? null,
          action: `${opts.action}.failed`,
          ticket_id: opts.ticketId ?? null,
          reason: opts.reason ?? null,
          before_state: null,
          after_state: { error: describeError(err, 'Admin handler failed').slice(0, 300) },
          ip_address: getClientIp(opts.req),
          user_agent: opts.req.headers.get('user-agent')?.slice(0, 500) || null,
        })
      ).catch(() => {});
    }
    if (err instanceof AdminAuthError) {
      return NextResponse.json(
        { ok: false, code: err.code, error: err.message },
        { status: err.statusCode, headers: ADMIN_NO_STORE_HEADERS }
      );
    }
    if (err instanceof HttpError) {
      return NextResponse.json(
        { ok: false, code: `HTTP_${err.status}`, error: err.message },
        { status: err.status, headers: ADMIN_NO_STORE_HEADERS }
      );
    }
    const msg = describeError(err, 'Admin handler failed');
    console.error(`[withAdminAction:${opts.action}] handler error:`, err);
    return NextResponse.json(
      { ok: false, code: 'INTERNAL_ERROR', error: msg },
      { status: 500, headers: ADMIN_NO_STORE_HEADERS }
    );
  }

  const sanitizedBefore =
    handlerOutput.before !== undefined ? stripForbiddenAdminSecrets(handlerOutput.before) : null;
  const sanitizedAfter =
    handlerOutput.after !== undefined ? stripForbiddenAdminSecrets(handlerOutput.after) : null;
  const sanitizedResult = stripForbiddenAdminSecrets(handlerOutput.result);

  const { error: auditErr } = await opsDb.from('admin_audit_logs').insert({
    admin_user_id: adminCtx.userId,
    admin_email: adminCtx.email,
    target_workspace_id: handlerOutput.workspaceId ?? opts.workspaceId ?? null,
    action: opts.action,
    ticket_id: handlerOutput.ticketId ?? opts.ticketId ?? null,
    reason: handlerOutput.reason ?? opts.reason ?? null,
    before_state: sanitizedBefore,
    after_state: sanitizedAfter,
    ip_address: getClientIp(opts.req),
    user_agent: opts.req.headers.get('user-agent')?.slice(0, 500) || null,
  });

  if (auditErr) {
    console.error(`[withAdminAction:${opts.action}] Audit log insert failed:`, auditErr);
    return NextResponse.json(
      {
        ok: false,
        code: 'AUDIT_LOG_FAILED',
        error: 'Failed to record mandatory audit log; request aborted.',
      },
      { status: 500, headers: ADMIN_NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    {
      ok: true,
      ...sanitizedResult,
    },
    { status: 200, headers: ADMIN_NO_STORE_HEADERS }
  );
}
