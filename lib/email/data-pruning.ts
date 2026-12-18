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
    messages_compacted: number;
    reply_notification_logs: number;
    system_mailer_events: number;
    lead_gen_provider_runs: number;
    ops_job_events: number;
    notification_deliveries: number;
    notification_deliveries_payload_scrubbed: number;
    ai_agent_sessions: number;
    ai_agent_uploads: number;
    storage_objects: number;
  };
  duration_ms: number;
}

/**
 * Nulls `payload_json` on notification_deliveries rows older than `cutoffIso` in bounded batches,
 * preserving summary metadata rows until the 90-day hard deletion window.
 */
async function scrubNotificationPayloadsInBatch(
  admin: ReturnType<typeof createAdminClient>,
  cutoffIso: string
): Promise<number> {
  const { data: rows, error: selErr } = await admin
    .from('notification_deliveries')
    .select('id')
    .lt('created_at', cutoffIso)
    .not('payload_json', 'is', null)
    .limit(BATCH_LIMIT);

  if (selErr || !rows || rows.length === 0) {
    return 0;
  }

  const ids = rows.map((r: any) => r.id).filter(Boolean);
  if (ids.length === 0) return 0;

  const { data: updated, error: updErr } = await admin
    .from('notification_deliveries')
    .update({ payload_json: null })
    .in('id', ids)
    .select('id');

  if (updErr) {
    console.warn('[pruning] Failed scrubbing payload_json from notification_deliveries:', updErr.message);
    return 0;
  }
  return updated?.length || 0;
}

/**
 * Keeps old conversations readable while freeing most of their storage: for messages older than
 * `cutoffIso` that still have a plain-text body, drops the (much larger) HTML body. The unibox
 * falls back to body_text, so threads, reply matching and lead history all stay intact.
 */
export function isReadableTextCopy(text: unknown): boolean {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  if (t.length < 2) return false;
  if (/^<!doctype\s+html/i.test(t) || /^<html[\s>]/i.test(t) || t.startsWith('<')) return false;
  if (/\[Truncated[^\]]*message exceeded/i.test(t)) return false;
  return true;
}

async function compactOldMessagesInBatch(
  admin: ReturnType<typeof createAdminClient>,
  cutoffIso: string
): Promise<number> {
  const { data: rows, error: selErr } = await admin
    .from('messages')
    .select('id, body_text')
    .lt('received_at', cutoffIso)
    .not('body_html', 'is', null)
    .not('body_text', 'is', null)
    // Keep the HTML when the text copy is empty, cut short, or is itself HTML:
    // then the HTML is the only full readable copy.
    .neq('body_text', '')
    .not('body_text', 'ilike', '<%')
    .not('body_text', 'ilike', '%<html%')
    .not('body_text', 'ilike', '%<!doctype%')
    .not('body_text', 'ilike', '%message exceeded 150 KB]%')
    .limit(BATCH_LIMIT);

  if (selErr || !rows || rows.length === 0) return 0;
  const ids = rows
    .filter((r: any) => isReadableTextCopy(r.body_text))
    .map((r: any) => r.id)
    .filter(Boolean);
  if (ids.length === 0) return 0;

  const { data: updated, error: updErr } = await admin
    .from('messages')
    .update({ body_html: null })
    .in('id', ids)
    .select('id');

  if (updErr) {
    console.warn('[pruning] Failed compacting old message bodies:', updErr.message);
    return 0;
  }
  return updated?.length || 0;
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
 * ops.job_events is an append-only log (a few rows per minute from the email timer) that nothing
 * cleared, so it kept growing. Removes rows older than `cutoffIso`, up to `maxBatches` batches a run
 * so a long backlog clears over a few days without one large delete.
 */
async function pruneOpsJobEvents(cutoffIso: string, maxBatches = 20): Promise<number> {
  const ops = createAdminClient().schema('ops');
  let total = 0;
  for (let i = 0; i < maxBatches; i++) {
    const { data: rows, error: selErr } = await ops
      .from('job_events')
      .select('id')
      .lt('created_at', cutoffIso)
      .limit(BATCH_LIMIT);
    if (selErr || !rows || rows.length === 0) break;
    const ids = rows.map((r: any) => r.id).filter(Boolean);
    const { data: deleted, error: delErr } = await ops.from('job_events').delete().in('id', ids).select('id');
    if (delErr) {
      console.warn('[pruning] Failed deleting batch from ops.job_events:', delErr.message);
      break;
    }
    total += deleted?.length || 0;
    if (rows.length < BATCH_LIMIT) break;
  }
  return total;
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
  const cutoff180d = new Date(refNow.getTime() - 180 * 86400_000).toISOString();
  const cutoff365d = new Date(refNow.getTime() - 365 * 86400_000).toISOString();

  // 30-day policies
  const [
    webhookDeliveries,
    verificationJobs,
    domainMxCache,
    aiRetention,
    notifPayloadsScrubbed,
    mailerEvents,
  ] = await Promise.all([
      deleteOlderInBatch(admin, 'webhook_deliveries', 'delivered_at', cutoff30d),
      deleteOlderInBatch(admin, 'verification_jobs', 'created_at', cutoff30d, (q) =>
        q.in('status', ['resolved', 'failed'])
      ),
      deleteOlderInBatch(admin, 'domain_mx_cache', 'checked_at', cutoff30d, undefined, 'domain'),
      cleanupExpiredAiRetention({ now: refNow }),
      scrubNotificationPayloadsInBatch(admin, cutoff30d),
      deleteOlderInBatch(admin, 'system_mailer_events', 'created_at', cutoff30d),
    ]);
  const opsJobEvents = await pruneOpsJobEvents(cutoff30d).catch(() => 0);

  // 60-day policies
  const [aiAgentRuns, delivRecs, delivCycles] = await Promise.all([
    deleteOlderInBatch(admin, 'ai_agent_runs', 'created_at', cutoff60d),
    deleteOlderInBatch(admin, 'deliverability_recommendations', 'created_at', cutoff60d, (q) =>
      q.in('status', ['approved', 'dismissed'])
    ),
    deleteOlderInBatch(admin, 'deliverability_cycles', 'created_at', cutoff60d),
  ]);

  // 90-day policies. Messages are compacted (HTML body dropped), never deleted here:
  // deleting them would wipe reply threads, lead history and reply matching.
  const [messagesCompacted, notificationDeliveries, replyNotificationLogs] = await Promise.all([
    compactOldMessagesInBatch(admin, cutoff90d),
    deleteOlderInBatch(admin, 'notification_deliveries', 'created_at', cutoff90d),
    deleteOlderInBatch(admin, 'reply_notification_logs', 'created_at', cutoff90d),
  ]);

  // 180-day / 365-day policies
  const [leadGenProviderRuns, rawMessages] = await Promise.all([
    deleteOlderInBatch(admin, 'lead_gen_provider_runs', 'created_at', cutoff180d),
    // Only inbox mail that never belonged to a lead or campaign is ever deleted, after a year.
    deleteOlderInBatch(admin, 'messages', 'received_at', cutoff365d, (q) =>
      q.is('campaign_lead_id', null).is('lead_id', null).is('campaign_id', null)
    ),
  ]);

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
      messages_compacted: messagesCompacted,
      reply_notification_logs: replyNotificationLogs,
      system_mailer_events: mailerEvents,
      lead_gen_provider_runs: leadGenProviderRuns,
      ops_job_events: opsJobEvents,
      notification_deliveries: notificationDeliveries,
      notification_deliveries_payload_scrubbed: notifPayloadsScrubbed,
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
