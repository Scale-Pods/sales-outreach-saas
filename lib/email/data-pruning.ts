import { createAdminClient } from './supabase/admin';
import { cleanupExpiredAiRetention } from './ai-retention';
import { logger } from './logger';

const BATCH_LIMIT = 1000;

export interface StoragePruningSummary {
  success: boolean;
  deleted: {
    webhook_deliveries: number;
    verification_jobs: number;
    domain_mx_cache: number;
    ai_agent_runs: number;
    deliverability_cycles: number;
    deliverability_recommendations: number;
    messages: number;
    ai_agent_sessions: number;
    ai_agent_uploads: number;
    storage_objects: number;
  };
  duration_ms: number;
}

/**
 * Deletes at most `BATCH_LIMIT` (1000) rows older than `cutoffIso` from `table`
 * by selecting matching IDs first and deleting by `.in('id', ids)` so hot tables are never locked.
 */
async function deleteOlderInBatch(
  admin: ReturnType<typeof createAdminClient>,
  table: string,
  dateColumn: string,
  cutoffIso: string,
  extraFilter?: (q: any) => any,
  pkColumn: string = 'id'
): Promise<number> {
  let sel = admin.from(table).select(pkColumn).lt(dateColumn, cutoffIso).limit(BATCH_LIMIT);
  if (extraFilter) sel = extraFilter(sel);

  const { data: rows, error: selErr } = await sel;
  if (selErr || !rows || rows.length === 0) {
    return 0;
  }

  const keys = rows.map((r: any) => r[pkColumn]).filter(Boolean);
  if (keys.length === 0) return 0;

  const { data: deleted, error: delErr } = await admin
    .from(table)
    .delete()
    .in(pkColumn, keys)
    .select(pkColumn);

  if (delErr) {
    console.warn(`[pruning] Failed deleting batch from ${table}:`, delErr.message);
    return 0;
  }
  return deleted?.length || 0;
}

/**
 * Runs bounded-batch retention pruning across operational tables and Supabase Storage.
 * Safe to invoke daily from worker-runner or via CRON_SECRET-protected cron endpoint.
 */
export async function runStoragePruning(options?: { now?: Date }): Promise<StoragePruningSummary> {
  const startedAt = Date.now();
  const admin = createAdminClient();
  const refNow = options?.now || new Date();

  const cutoff30d = new Date(refNow.getTime() - 30 * 86400_000).toISOString();
  const cutoff60d = new Date(refNow.getTime() - 60 * 86400_000).toISOString();
  const cutoff90d = new Date(refNow.getTime() - 90 * 86400_000).toISOString();

  // 30-day policies
  const [webhookDeliveries, verificationJobs, domainMxCache, aiRetention] = await Promise.all([
    deleteOlderInBatch(admin, 'webhook_deliveries', 'delivered_at', cutoff30d),
    deleteOlderInBatch(admin, 'verification_jobs', 'created_at', cutoff30d, (q) =>
      q.in('status', ['resolved', 'failed'])
    ),
    deleteOlderInBatch(admin, 'domain_mx_cache', 'checked_at', cutoff30d, undefined, 'domain'),
    cleanupExpiredAiRetention({ now: refNow }),
  ]);

  // 60-day policies
  const [aiAgentRuns, delivRecs, delivCycles] = await Promise.all([
    deleteOlderInBatch(admin, 'ai_agent_runs', 'created_at', cutoff60d),
    deleteOlderInBatch(admin, 'deliverability_recommendations', 'created_at', cutoff60d, (q) =>
      q.in('status', ['approved', 'dismissed'])
    ),
    deleteOlderInBatch(admin, 'deliverability_cycles', 'created_at', cutoff60d),
  ]);

  // 90-day policy (raw message rows in `messages`; preserves `campaign_leads` & campaign analytics counters)
  const rawMessages = await deleteOlderInBatch(admin, 'messages', 'received_at', cutoff90d);

  const summary: StoragePruningSummary = {
    success: true,
    deleted: {
      webhook_deliveries: webhookDeliveries,
      verification_jobs: verificationJobs,
      domain_mx_cache: domainMxCache,
      ai_agent_runs: aiAgentRuns,
      deliverability_cycles: delivCycles,
      deliverability_recommendations: delivRecs,
      messages: rawMessages,
      ai_agent_sessions: aiRetention.deletedSessions,
      ai_agent_uploads: aiRetention.deletedUploads,
      storage_objects: aiRetention.deletedStorageObjects,
    },
    duration_ms: Date.now() - startedAt,
  };

  logger.info({
    service: 'data_pruning',
    action: 'prune_complete',
    duration_ms: summary.duration_ms,
    deleted: summary.deleted,
  });

  return summary;
}
