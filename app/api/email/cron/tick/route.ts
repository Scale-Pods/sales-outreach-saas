import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { runDispatchPass } from '@/lib/email/supabase-dispatch';
import { runSupabaseReplySync } from '@/lib/email/supabase-reply-sync';
import { dispatchDueScheduledAutopilotReplies } from '@/lib/email/reply-agent-engine';
import { retryDueNotificationDeliveries } from '@/lib/email/reply-notifications';
import { runStoragePruning } from '@/lib/email/data-pruning';
import { logger } from '@/lib/email/logger';
import { recordJobEvent, recordOpsWorkerHeartbeat } from '@/lib/email/ops-telemetry';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const GLOBAL_TICK_LOCK_KEY = 'scalepods_global_tick';
const DAILY_PRUNE_LOCK_KEY = 'scalepods_daily_prune';
const SOFT_BUDGET_MS = 45_000;
const SYNC_SOFT_BUDGET_MS = 20_000;

function verifyCronSecret(authHeader: string | null, expectedSecret: string): boolean {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return false;
  }
  const provided = authHeader.slice('Bearer '.length).trim();
  if (!provided || !expectedSecret) {
    return false;
  }
  // Hash both sides to fixed 32-byte digests so timingSafeEqual never throws or leaks secret length.
  const digestA = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(expectedSecret, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

async function handleCronTick(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const expectedSecret = (process.env.CRON_SECRET || '').trim();
  if (!expectedSecret) {
    return NextResponse.json(
      { ok: false, correlation_id: correlationId, error: 'CRON_SECRET is not configured on server' },
      { status: 503, headers: { 'x-correlation-id': correlationId } }
    );
  }

  if (!verifyCronSecret(request.headers.get('authorization'), expectedSecret)) {
    logger.warn({
      service: 'cron_tick',
      action: 'unauthorized',
      correlation_id: correlationId,
    });
    return NextResponse.json(
      { ok: false, correlation_id: correlationId, error: 'Unauthorized' },
      { status: 401, headers: { 'x-correlation-id': correlationId } }
    );
  }

  const startedAt = Date.now();
  const admin = createAdminClient();
  let lockAcquired = false;

  try {
    const { data: acquired, error: lockErr } = await admin.rpc('try_acquire_worker_lock', {
      p_lock_key: GLOBAL_TICK_LOCK_KEY,
      p_ttl_seconds: 120,
    });

    if (lockErr) {
      logger.error({
        service: 'cron_tick',
        action: 'lock_error',
        correlation_id: correlationId,
        error_code: lockErr.code || 'LOCK_ERR',
        message: lockErr.message,
      });
      return NextResponse.json(
        { ok: false, correlation_id: correlationId, error: `Lock acquisition failed: ${lockErr.message}` },
        { status: 500, headers: { 'x-correlation-id': correlationId } }
      );
    }

    lockAcquired = Boolean(acquired);
    if (!lockAcquired) {
      logger.info({
        service: 'cron_tick',
        action: 'lock_skipped',
        correlation_id: correlationId,
        duration_ms: Date.now() - startedAt,
      });
      return NextResponse.json(
        {
          ok: true,
          correlation_id: correlationId,
          skipped: true,
          reason: 'lock_held',
          duration_ms: Date.now() - startedAt,
        },
        { headers: { 'x-correlation-id': correlationId } }
      );
    }

    logger.info({
      service: 'cron_tick',
      action: 'tick_started',
      correlation_id: correlationId,
    });
    await recordOpsWorkerHeartbeat({
      workerName: 'cron_tick',
      status: 'running',
      metadata: { correlation_id: correlationId },
    });
    await recordJobEvent({
      queue: 'cron_tick',
      jobId: correlationId,
      state: 'started',
      workerId: 'cron_tick',
      correlationId,
    });

    let syncResult: any = null;
    let dispatchResult: any = null;
    let pruned: any = null;

    // 1. Reply Sync first (bounded to 20s so dispatch ALWAYS retains >=25s inside the 45s budget)
    try {
      let syncTimer: ReturnType<typeof setTimeout> | undefined;
      syncResult = await Promise.race([
        runSupabaseReplySync({ perAccountTimeoutMs: 12_000, concurrency: 4 }),
        new Promise((resolve) => {
          syncTimer = setTimeout(
            () => resolve({ partial: true, reason: 'sync_soft_budget_20s' }),
            SYNC_SOFT_BUDGET_MS
          );
        }),
      ]).finally(() => {
        if (syncTimer) clearTimeout(syncTimer);
      });
    } catch (syncErr: any) {
      logger.error({
        service: 'cron_tick',
        action: 'reply_sync_error',
        correlation_id: correlationId,
        message: syncErr?.message || 'reply_sync_error',
      });
      syncResult = { error: syncErr?.message || 'reply_sync_error' };
    }

    // 2. Dispatch pass (respecting overall soft deadline with per-campaign isolation)
    if (Date.now() - startedAt < SOFT_BUDGET_MS - 2_000) {
      try {
        dispatchResult = await runDispatchPass(undefined, {
          deadlineMs: startedAt + SOFT_BUDGET_MS,
          correlationId,
        });
      } catch (dispErr: any) {
        logger.error({
          service: 'cron_tick',
          action: 'dispatch_error',
          correlation_id: correlationId,
          message: dispErr?.message || 'dispatch_error',
        });
        dispatchResult = { error: dispErr?.message || 'dispatch_error' };
      }
    } else {
      dispatchResult = { skipped: true, reason: 'soft_budget_exceeded' };
    }

    // 2b. Dispatch due scheduled AI Reply Agent autopilot drafts (reply_delay_minutes)
    let autopilotResult: any = null;
    if (Date.now() - startedAt < SOFT_BUDGET_MS - 3_000) {
      try {
        autopilotResult = await dispatchDueScheduledAutopilotReplies();
      } catch (apErr: any) {
        autopilotResult = { error: apErr?.message || 'autopilot_dispatch_error' };
      }
    }

    // 2c. Retry due customer notification outbox deliveries (bounded inside tick budget)
    let notificationRetryResult: any = null;
    if (Date.now() - startedAt < SOFT_BUDGET_MS - 3_000) {
      try {
        notificationRetryResult = await retryDueNotificationDeliveries();
      } catch (nrErr: any) {
        notificationRetryResult = { error: nrErr?.message || 'notification_retry_error' };
      }
    }

    // 3. Storage pruning at most once per 24 hours (if time budget permits)
    if (Date.now() - startedAt < SOFT_BUDGET_MS - 5_000) {
      try {
        const { data: shouldPrune } = await admin.rpc('try_acquire_worker_lock', {
          p_lock_key: DAILY_PRUNE_LOCK_KEY,
          p_ttl_seconds: 86_400,
        });
        if (shouldPrune) {
          pruned = await runStoragePruning();
        }
      } catch (pruneErr: any) {
        pruned = { error: pruneErr?.message || 'prune_error' };
      }
    }

    const durationMs = Date.now() - startedAt;
    const hasSubError = Boolean(syncResult?.error || dispatchResult?.error);
    await recordOpsWorkerHeartbeat({
      workerName: 'cron_tick',
      status: hasSubError ? 'error' : 'ok',
      metadata: {
        correlation_id: correlationId,
        duration_ms: durationMs,
        sent: dispatchResult?.sent ?? 0,
        skipped: dispatchResult?.skipped ?? 0,
        failed: dispatchResult?.failed ?? 0,
      },
    });
    await recordJobEvent({
      queue: 'cron_tick',
      jobId: correlationId,
      state: hasSubError ? 'completed_with_errors' : 'completed',
      workerId: 'cron_tick',
      errorMessage: syncResult?.error || dispatchResult?.error || null,
      correlationId,
    });
    logger.info({
      service: 'cron_tick',
      action: 'tick_completed',
      correlation_id: correlationId,
      duration_ms: durationMs,
      sent: dispatchResult?.sent ?? 0,
      skipped: dispatchResult?.skipped ?? 0,
      failed: dispatchResult?.failed ?? 0,
    });

    return NextResponse.json(
      {
        ok: true,
        correlation_id: correlationId,
        duration_ms: durationMs,
        dispatch: dispatchResult,
        autopilot: autopilotResult,
        notifications_retry: notificationRetryResult,
        sync: syncResult,
        pruned,
      },
      { headers: { 'x-correlation-id': correlationId } }
    );
  } finally {
    if (lockAcquired) {
      try {
        await admin.rpc('release_worker_lock', { p_lock_key: GLOBAL_TICK_LOCK_KEY });
      } catch {
        // Ignore lock release failure (TTL expires automatically)
      }
    }
  }
}

export async function POST(request: NextRequest) {
  return handleCronTick(request);
}

export async function GET(request: NextRequest) {
  return handleCronTick(request);
}
