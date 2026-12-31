import crypto from 'node:crypto';
import { after, NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { runDispatchPass } from '@/lib/email/supabase-dispatch';
import { runWhatsAppTick } from '@/lib/whatsapp/tick';
import { runSupabaseReplySync } from '@/lib/email/supabase-reply-sync';
import { dispatchDueScheduledAutopilotReplies } from '@/lib/email/reply-agent-engine';
import { retryDueNotificationDeliveries } from '@/lib/email/reply-notifications';
import { retryDueWebhookDeliveries } from '@/lib/email/supabase-webhooks';
import { reencryptStoredInboxLogins } from '@/lib/email/credential-rekey';
import { runStoragePruning } from '@/lib/email/data-pruning';
import { pollPendingVerificationJobs } from '@/lib/email/verification-jobs';
import {
  computeTickBudgetMs,
  computeTickLockTtlSeconds,
  deriveSchedulerCallerId,
  getEmailEngineHealth,
} from '@/lib/email/health';
import { logger } from '@/lib/email/logger';
import { recordJobEvent, recordOpsWorkerHeartbeat } from '@/lib/email/ops-telemetry';
import { acquireWorkerLock, releaseWorkerLock, type WorkerLock } from '@/lib/email/worker-lock';
import { runDueDeliverabilityChecks } from '@/lib/email/deliverability-schedule';
import { runScheduledLeadCleanup } from '@/lib/email/lead-retention-runner';
import { runDailyAttentionDigest } from '@/lib/email/admin/attention-digest-runner';
import { runBillingCycleUpkeep } from '@/lib/email/billing/upkeep';
import { runSecurityAlerts } from '@/lib/security/alerts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const GLOBAL_TICK_LOCK_KEY = 'scalepods_global_tick';
const DAILY_PRUNE_LOCK_KEY = 'scalepods_daily_prune';
// Two schedulers ping this route (every minute and every two minutes). A ping soon after a pass
// started does nothing, so the same work isn't read twice.
const TICK_PACE_LOCK_KEY = 'scalepods_tick_pace';
const TICK_PACE_SECONDS = 45;
const MAX_ACCOUNTS_PER_TICK = 12;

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
  const softBudgetMs = computeTickBudgetMs(process.env.EMAIL_TICK_BUDGET_MS, maxDuration);
  const syncSoftBudgetMs = Math.min(20_000, Math.floor(softBudgetMs * 0.5));
  const admin = createAdminClient();
  let lockAcquired = false;
  let tickLock: WorkerLock = { acquired: false, token: null };
  let aborted = Boolean(request.signal?.aborted);
  const onAbort = () => {
    aborted = true;
  };
  request.signal?.addEventListener?.('abort', onAbort, { once: true });

  const schedulerInstanceId = deriveSchedulerCallerId(request.headers);
  let syncResult: any = null;
  let dispatchResult: any = null;
  let autopilotResult: any = null;
  let whatsappResult: any = null;
  let notificationRetryResult: any = null;
  let webhookRetryResult: any = null;
  let credentialRekeyResult: any = null;
  let verificationResult: any = null;
  let pruned: any = null;
  let billingResult: any = null;
  let endHeartbeatWritten = false;

  // Evaluate dead-man's switch before updating heartbeat (e.g., when daily Vercel cron runs after Cloudflare died)
  await getEmailEngineHealth({ includeDetails: false, triggerDeadMansSwitch: true }).catch(() => {});

  try {
    tickLock = await acquireWorkerLock(admin, GLOBAL_TICK_LOCK_KEY, computeTickLockTtlSeconds(maxDuration));
    const lockErr = tickLock.error;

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

    lockAcquired = tickLock.acquired;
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
          status: 'already_running',
          correlation_id: correlationId,
          skipped: true,
          reason: 'already_running',
          duration_ms: Date.now() - startedAt,
        },
        { headers: { 'x-correlation-id': correlationId } }
      );
    }

    const pace = await acquireWorkerLock(admin, TICK_PACE_LOCK_KEY, TICK_PACE_SECONDS);
    if (!pace.error && !pace.acquired) {
      endHeartbeatWritten = true; // nothing ran, so there is nothing to report
      return NextResponse.json(
        { ok: true, status: 'ran_recently', correlation_id: correlationId, skipped: true, reason: 'ran_recently', duration_ms: Date.now() - startedAt },
        { headers: { 'x-correlation-id': correlationId } }
      );
    }

    logger.info({
      service: 'cron_tick',
      action: 'tick_started',
      correlation_id: correlationId,
      scheduler_id: schedulerInstanceId,
      budget_ms: softBudgetMs,
    });
    await recordOpsWorkerHeartbeat({
      workerName: 'cron_tick',
      status: 'running',
      instanceId: schedulerInstanceId,
      metadata: { correlation_id: correlationId, budget_ms: softBudgetMs },
    });
    await recordJobEvent({
      queue: 'cron_tick',
      jobId: correlationId,
      state: 'started',
      workerId: 'cron_tick',
      correlationId,
    });

    // 1. Reply Sync first (bounded so dispatch retains budget)
    if (!aborted) {
      try {
        let syncTimer: ReturnType<typeof setTimeout> | undefined;
        syncResult = await Promise.race([
          runSupabaseReplySync({
            perAccountTimeoutMs: 12_000,
            concurrency: 4,
            maxAccounts: MAX_ACCOUNTS_PER_TICK,
            deadlineMs: startedAt + syncSoftBudgetMs,
          }),
          new Promise((resolve) => {
            syncTimer = setTimeout(
              () => resolve({ partial: true, timedOutBudget: true, reason: 'sync_soft_budget' }),
              syncSoftBudgetMs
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
    }

    // 2. Dispatch pass (respecting overall soft deadline with per-campaign isolation)
    if (!aborted && Date.now() - startedAt < softBudgetMs - 2_000) {
      try {
        dispatchResult = await runDispatchPass(undefined, {
          deadlineMs: startedAt + softBudgetMs,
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
      dispatchResult = { skipped: true, reason: aborted ? 'request_aborted' : 'soft_budget_exceeded' };
    }

    // 2a. WhatsApp: campaign sends, template approvals and number health (lib/whatsapp/tick.ts)
    if (!aborted && Date.now() - startedAt < softBudgetMs - 5_000) {
      try {
        whatsappResult = await runWhatsAppTick({ deadlineMs: Math.min(startedAt + softBudgetMs - 3_000, Date.now() + 60_000) });
      } catch (waErr: any) {
        whatsappResult = { error: waErr?.message || 'whatsapp_tick_error' };
      }
    }

    // 2b. Dispatch due scheduled AI Reply Agent autopilot drafts (reply_delay_minutes)
    if (!aborted && Date.now() - startedAt < softBudgetMs - 3_000) {
      try {
        autopilotResult = await dispatchDueScheduledAutopilotReplies();
      } catch (apErr: any) {
        autopilotResult = { error: apErr?.message || 'autopilot_dispatch_error' };
      }
    }

    // 2c. Retry due customer notification outbox deliveries (bounded inside tick budget)
    if (!aborted && Date.now() - startedAt < softBudgetMs - 3_000) {
      try {
        notificationRetryResult = await retryDueNotificationDeliveries();
      } catch (nrErr: any) {
        notificationRetryResult = { error: nrErr?.message || 'notification_retry_error' };
      }
    }

    // 2c'. Send due webhook retries again (failed deliveries that may pass now)
    if (!aborted && Date.now() - startedAt < softBudgetMs - 8_000) {
      try {
        webhookRetryResult = await retryDueWebhookDeliveries({
          admin,
          limit: 25,
          deadlineMs: startedAt + softBudgetMs - 5_000,
        });
      } catch (wrErr: any) {
        webhookRetryResult = { error: wrErr?.message || 'webhook_retry_error' };
      }
    }

    // 2c''. Re-encrypt old inbox logins that are still on the old built-in key or unencrypted (#7)
    if (!aborted && Date.now() - startedAt < softBudgetMs - 8_000) {
      try {
        credentialRekeyResult = await reencryptStoredInboxLogins({
          admin,
          limit: 25,
          deadlineMs: startedAt + softBudgetMs - 5_000,
        });
      } catch (rkErr: any) {
        credentialRekeyResult = { error: rkErr?.message || 'credential_rekey_error' };
      }
    }

    // 2d. Move email verification jobs forward even when nobody has the page open (#27)
    if (!aborted && Date.now() - startedAt < softBudgetMs - 10_000) {
      try {
        const advanced = await pollPendingVerificationJobs(undefined, {
          deadlineMs: startedAt + softBudgetMs - 5_000,
          limit: 10,
          maxSmallJobs: 2,
        });
        verificationResult = { advanced };
      } catch (vErr: any) {
        verificationResult = { error: vErr?.message || 'verification_poll_error' };
      }
    }

    // 2e. Credits: top up non-paying workspaces on their monthly date, and catch renewals whose webhook never came
    if (!aborted && Date.now() - startedAt < softBudgetMs - 8_000) {
      try {
        billingResult = await runBillingCycleUpkeep(admin, { deadlineMs: startedAt + softBudgetMs - 5_000 });
      } catch (bErr: any) {
        billingResult = { error: bErr?.message || 'billing_upkeep_error' };
      }
    }

    // 3. Storage pruning at most once per 24 hours (if time budget permits)
    if (!aborted && Date.now() - startedAt < softBudgetMs - 5_000) {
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

    // 4. Daily attention digest to the ScalePods team: once a day after 9:00 India time,
    // after the response so it never eats into the send budget. It has its own daily lock.
    if (!aborted) {
      after(() => runDailyAttentionDigest(admin).then(() => undefined).catch(() => undefined));
    }

    // 5. Daily deliverability checks (SPF, DKIM, DMARC, blocklists, alerts): each active
    // deliverability agent once a day, two at a time, after the response.
    if (!aborted) {
      after(() =>
        runDueDeliverabilityChecks(admin, { deadlineMs: Date.now() + 120_000 })
          .then(() => undefined)
          .catch(() => undefined)
      );
    }

    // 6. Lead storage by plan: notices, then removal of leads that stayed out of every
    // campaign past the plan's period. Off unless LEAD_CLEANUP_ENABLED=true.
    if (!aborted) {
      after(() =>
        runScheduledLeadCleanup(admin, { deadlineMs: Date.now() + 120_000 })
          .then(() => undefined)
          .catch(() => undefined)
      );
    }

    // 7. Unusual activity (credit spending spikes, forged billing webhooks): e-mails the owner and ScalePods.
    if (!aborted) {
      after(() => runSecurityAlerts(admin).then(() => undefined).catch((e) => console.error('[alerts]', e?.message || e)));
    }

    const durationMs = Date.now() - startedAt;
    const syncErrorsCount = Array.isArray(syncResult?.details)
      ? syncResult.details.filter((d: any) => d?.type === 'error' || d?.type === 'timeout').length
      : syncResult?.error
      ? 1
      : 0;
    const isPartial = Boolean(
      aborted ||
        syncResult?.partial ||
        syncResult?.timedOutBudget ||
        dispatchResult?.reason === 'soft_budget_exceeded' ||
        dispatchResult?.reason === 'request_aborted'
    );
    const hasSubError = Boolean(syncResult?.error || dispatchResult?.error);
    const endStatus = isPartial ? 'partial' : hasSubError ? 'error' : 'ok';
    await recordOpsWorkerHeartbeat({
      workerName: 'cron_tick',
      status: endStatus,
      instanceId: schedulerInstanceId,
      metadata: {
        correlation_id: correlationId,
        duration_ms: durationMs,
        partial: isPartial,
        aborted,
        accounts_synced: syncResult?.syncedAccounts ?? 0,
        new_messages: syncResult?.repliesFound ?? 0,
        bounces_found: syncResult?.bouncesFound ?? 0,
        backlog_skipped: syncResult?.backlogSkipped ?? 0,
        errors: syncErrorsCount + (dispatchResult?.failed ?? 0),
        sent: dispatchResult?.sent ?? 0,
        skipped: dispatchResult?.skipped ?? 0,
        failed: dispatchResult?.failed ?? 0,
      },
    });
    endHeartbeatWritten = true;
    await recordJobEvent({
      queue: 'cron_tick',
      jobId: correlationId,
      state: isPartial ? 'partial' : hasSubError ? 'completed_with_errors' : 'completed',
      workerId: 'cron_tick',
      errorMessage: syncResult?.error || dispatchResult?.error || null,
      correlationId,
    });
    logger.info({
      service: 'cron_tick',
      action: 'tick_completed',
      correlation_id: correlationId,
      duration_ms: durationMs,
      status: endStatus,
      sent: dispatchResult?.sent ?? 0,
      skipped: dispatchResult?.skipped ?? 0,
      failed: dispatchResult?.failed ?? 0,
    });

    return NextResponse.json(
      {
        ok: true,
        status: endStatus,
        correlation_id: correlationId,
        duration_ms: durationMs,
        dispatch: dispatchResult,
        whatsapp: whatsappResult,
        autopilot: autopilotResult,
        notifications_retry: notificationRetryResult,
        webhook_retries: webhookRetryResult,
        credential_rekey: credentialRekeyResult,
        verification: verificationResult,
        billing: billingResult,
        sync: syncResult,
        pruned,
      },
      { headers: { 'x-correlation-id': correlationId } }
    );
  } finally {
    request.signal?.removeEventListener?.('abort', onAbort);
    if (lockAcquired && !endHeartbeatWritten) {
      await recordOpsWorkerHeartbeat({
        workerName: 'cron_tick',
        status: aborted ? 'partial' : 'error',
        instanceId: schedulerInstanceId,
        metadata: {
          correlation_id: correlationId,
          duration_ms: Date.now() - startedAt,
          aborted,
          partial: aborted,
        },
      }).catch(() => {});
    }
    if (lockAcquired) {
      try {
        // Only frees the lock while this run still holds it (a newer run may have taken it).
        await releaseWorkerLock(admin, GLOBAL_TICK_LOCK_KEY, tickLock);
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
