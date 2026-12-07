/**
 * ScalePods Autonomous Always-On Multi-Tenant Background Worker Runner
 *
 * Runs independently of user browser sessions using Supabase `service_role`:
 * - Dispatch Worker: Every 60s across all active workspaces & campaigns
 *   (uses atomic `claim_next_campaign_lead` FOR UPDATE SKIP LOCKED, enforces daily limits & quotas)
 * - Reply Sync Worker: Every 180s (3m) across all connected active mailboxes
 *   (silent OAuth token refresh, per-account error isolation, IMAP toggle awareness)
 *
 * Usage:
 *   npm run email:worker           # Continuous autonomous daemon
 *   npm run email:worker -- --once # Single verification pass (runs 1 dispatch + 1 reply-sync tick and exits)
 */

import { runDispatchPass } from '../lib/email/supabase-dispatch';
import { runSupabaseReplySync } from '../lib/email/supabase-reply-sync';
import { cleanupExpiredAiRetention } from '../lib/email/ai-retention';
import { runStoragePruning } from '../lib/email/data-pruning';
import { runDeliverabilityCycle } from '../lib/email/deliverability-agent';
import { pollPendingVerificationJobs } from '../lib/email/verification-jobs';
import { createAdminClient } from '../lib/email/supabase/admin';
import { logger } from '../lib/email/logger';

const DISPATCH_INTERVAL_MS = 60 * 1000; // 60 seconds
const REPLY_SYNC_INTERVAL_MS = 60 * 1000; // 60 seconds (runs before dispatch to guarantee stop_on_reply accuracy)
const RETENTION_INTERVAL_MS = 24 * 60 * 60 * 1000; // Daily 30-day AI session/file retention cleanup
const DELIVERABILITY_INTERVAL_MS = 6 * 60 * 60 * 1000; // Every 6 hours for active Deliverability Agents

let isShuttingDown = false;
let isDispatchRunning = false;
let isReplySyncRunning = false;
let lastRetentionCleanupAt = 0;
let lastDeliverabilityRunAt = 0;

export async function runWorkerTick(options: { includeReplySync?: boolean } = {}) {
  const admin = createAdminClient();

  // Verify service_role connectivity and count active workspaces for observability
  const { count: activeWorkspaces } = await admin
    .from('workspaces')
    .select('id', { count: 'exact', head: true });

  const ts = new Date().toISOString();
  console.log(`[worker ${ts}] Tick started (workspaces=${activeWorkspaces ?? 0})`);

  let dispatchResult: any = null;
  let syncResult: any = null;

  // Run reply-sync BEFORE dispatch so incoming replies & bounces stop queued follow-ups on the same tick
  if (options.includeReplySync !== false && !isReplySyncRunning) {
    isReplySyncRunning = true;
    try {
      syncResult = await runSupabaseReplySync();
      console.log(
        `[worker:reply-sync] accounts=${syncResult.syncedAccounts} replies=${syncResult.repliesFound} bounces=${syncResult.bouncesFound}`
      );
    } catch (err: any) {
      console.error('[worker:reply-sync] Cycle error (isolated):', err?.message || err);
    } finally {
      isReplySyncRunning = false;
    }
  }

  if (!isDispatchRunning) {
    isDispatchRunning = true;
    try {
      dispatchResult = await runDispatchPass();
      console.log(
        `[worker:dispatch] processed=${dispatchResult.processed} sent=${dispatchResult.sent} skipped=${dispatchResult.skipped} failed=${dispatchResult.failed}`
      );
    } catch (err: any) {
      console.error('[worker:dispatch] Cycle error (isolated):', err?.message || err);
    } finally {
      isDispatchRunning = false;
    }
  }

  // Daily 24h retention & storage pruning across tables and AI attachments
  if (!process.argv.includes('--once') && Date.now() - lastRetentionCleanupAt >= RETENTION_INTERVAL_MS) {
    lastRetentionCleanupAt = Date.now();
    try {
      const pruneRes = await runStoragePruning();
      logger.info({
        service: 'worker_runner',
        action: 'storage_pruning',
        duration_ms: pruneRes.duration_ms,
        deleted: pruneRes.deleted,
      });
    } catch (retErr: any) {
      logger.error({
        service: 'worker_runner',
        action: 'storage_pruning_error',
        error: retErr?.message || String(retErr),
      });
    }
  }

  // 6-hour Deliverability Agent diagnostic pass for active workspaces
  if (!process.argv.includes('--once') && Date.now() - lastDeliverabilityRunAt >= DELIVERABILITY_INTERVAL_MS) {
    lastDeliverabilityRunAt = Date.now();
    try {
      const { data: activeDelivAgents } = await admin
        .from('workspace_agents')
        .select('id, workspace_id')
        .eq('agent_type', 'deliverability_agent')
        .eq('status', 'active');

      for (const ag of activeDelivAgents || []) {
        await runDeliverabilityCycle(ag.workspace_id, ag.id).catch((e: any) =>
          console.error(`[worker:deliverability] Workspace ${ag.workspace_id} error:`, e?.message || e)
        );
      }
    } catch (delivErr: any) {
      console.error('[worker:deliverability] Cycle error (isolated):', delivErr?.message || delivErr);
    }
  }

  // Poll active Reoon verification jobs so background verifications finish across page navigation
  try {
    await pollPendingVerificationJobs();
  } catch (verErr: any) {
    console.error('[worker:verification] Poller error (isolated):', verErr?.message || verErr);
  }

  // Record unified system_heartbeats pulse
  try {
    const nowIso = new Date().toISOString();
    await admin.from('system_heartbeats').upsert({
      service_name: 'worker_runner',
      status: 'ok',
      last_seen_at: nowIso,
      updated_at: nowIso,
      metadata: {
        sent: dispatchResult?.sent || 0,
        processed: dispatchResult?.processed || 0,
        synced: syncResult?.synced || 0,
      },
    });
    logger.info({
      service: 'worker_runner',
      action: 'tick_complete',
      sent: dispatchResult?.sent || 0,
      processed: dispatchResult?.processed || 0,
      synced: syncResult?.synced || 0,
    });
  } catch (hbErr: any) {
    console.warn('[worker:heartbeat] Failed to upsert system_heartbeats:', hbErr?.message || hbErr);
  }

  return { dispatchResult, syncResult };
}

async function startDaemon() {
  const runOnce = process.argv.includes('--once');
  let activeTickPromise: Promise<any> | null = null;

  const executeTrackedTick = () => {
    if (isShuttingDown) return Promise.resolve();
    const p = runWorkerTick({ includeReplySync: true }).finally(() => {
      if (activeTickPromise === p) activeTickPromise = null;
    });
    activeTickPromise = p;
    return p;
  };

  if (runOnce) {
    console.log('[worker] Running single autonomous background pass (--once)...');
    await executeTrackedTick();
    console.log('[worker] Single pass complete. Exiting.');
    process.exit(0);
  }

  console.log(
    `[worker] Starting ScalePods Always-On Worker (dispatch=${DISPATCH_INTERVAL_MS / 1000}s, reply-sync=${REPLY_SYNC_INTERVAL_MS / 1000}s)`
  );

  // Run initial pass immediately on startup
  await executeTrackedTick();

  const dispatchTimer = setInterval(async () => {
    if (isShuttingDown || activeTickPromise) return;
    await executeTrackedTick();
  }, DISPATCH_INTERVAL_MS);

  const shutdown = async (signal: string) => {
    if (isShuttingDown) return;
    logger.info({ service: 'worker_runner', action: 'shutdown_started', signal });
    isShuttingDown = true;
    clearInterval(dispatchTimer);
    if (activeTickPromise) {
      await Promise.race([
        activeTickPromise.catch(() => undefined),
        new Promise((resolve) => setTimeout(resolve, 15000)),
      ]);
    }
    logger.info({ service: 'worker_runner', action: 'shutdown_complete', signal });
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

// Execute when run directly via `tsx scripts/worker-runner.ts`
const isDirectExecution =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  process.argv[1].endsWith('worker-runner.ts');

if (isDirectExecution) {
  process.on('uncaughtException', (err: any) => {
    const code = String(err?.code || '');
    const msg = String(err?.message || err || '');
    if (/^(ETIMEDOUT|ECONNRESET|EPIPE|EAI_AGAIN|ENOTFOUND|ESOCKET)$/i.test(code) || /ETIMEDOUT|ECONNRESET|socket|IMAP/i.test(msg)) {
      logger.warn({ service: 'worker_runner', action: 'isolated_transient_socket_error', code, error: msg });
      return;
    }
    console.error('[worker] Uncaught fatal exception:', err);
    process.exit(1);
  });

  process.on('unhandledRejection', (reason: any) => {
    logger.warn({
      service: 'worker_runner',
      action: 'isolated_unhandled_rejection',
      error: String(reason?.message || reason || ''),
    });
  });

  startDaemon().catch((err) => {
    console.error('[worker] Fatal startup error:', err);
    process.exit(1);
  });
}
