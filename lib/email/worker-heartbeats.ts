/**
 * Worker Heartbeat and System Health Monitoring
 * Tracks execution states, throughput, and staleness for dispatch and reply sync workers.
 */

import { createAdminClient } from './supabase/admin';
import { recordOpsWorkerHeartbeat } from './ops-telemetry';

function normalizeOpsWorkerName(workerName: string): string {
  if (workerName === 'reply_sync_worker') return 'reply_sync';
  return workerName;
}

export type WorkerStatus = 'running' | 'ok' | 'error';

export interface WorkerHeartbeatRecord {
  worker_name: string;
  last_started_at: string | null;
  last_finished_at: string | null;
  status: WorkerStatus;
  items_processed: number;
  last_error: string | null;
  updated_at: string;
  is_stale?: boolean;
}

/**
 * Records the start of a background worker run.
 */
export async function recordWorkerStart(workerName: string): Promise<void> {
  try {
    const admin = createAdminClient();
    const nowIso = new Date().toISOString();

    await admin.from('worker_heartbeats').upsert({
      worker_name: workerName,
      last_started_at: nowIso,
      status: 'running',
      updated_at: nowIso,
    });

    await recordOpsWorkerHeartbeat({
      workerName: normalizeOpsWorkerName(workerName),
      status: 'running',
      metadata: { last_started_at: nowIso },
    });
  } catch (err) {
    console.warn(`[heartbeat] failed to record start for ${workerName}:`, err);
  }
}

/**
 * Records the completion or error of a background worker run.
 */
export async function recordWorkerFinish(
  workerName: string,
  itemsProcessed: number = 0,
  error?: string | null,
  extraMetadata?: Record<string, any>
): Promise<void> {
  try {
    const admin = createAdminClient();
    const nowIso = new Date().toISOString();

    await admin.from('worker_heartbeats').upsert({
      worker_name: workerName,
      last_finished_at: nowIso,
      status: error ? 'error' : 'ok',
      items_processed: itemsProcessed,
      last_error: error || null,
      updated_at: nowIso,
    });

    await admin.from('system_heartbeats').upsert({
      service_name: workerName,
      status: error ? 'degraded' : 'ok',
      last_seen_at: nowIso,
      updated_at: nowIso,
      metadata: { items_processed: itemsProcessed, ...(extraMetadata || {}) },
    });

    await recordOpsWorkerHeartbeat({
      workerName: normalizeOpsWorkerName(workerName),
      status: error ? 'error' : 'ok',
      metadata: {
        items_processed: itemsProcessed,
        ...(extraMetadata || {}),
        last_error: error || null,
        last_finished_at: nowIso,
      },
    });
  } catch (err) {
    console.warn(`[heartbeat] failed to record finish for ${workerName}:`, err);
  }
}

/**
 * Retrieves all registered worker heartbeats with staleness analysis.
 */
export async function getWorkerHeartbeats(): Promise<WorkerHeartbeatRecord[]> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from('worker_heartbeats')
    .select('*')
    .order('worker_name', { ascending: true });

  if (error) throw new Error(error.message);

  const STALE_THRESHOLD_MS = 30 * 60 * 1000; // 30 minutes
  const nowTs = Date.now();

  return (data || []).map((row) => {
    let isStale = false;
    if (row.status === 'running') {
      const startTs = row.last_started_at ? new Date(row.last_started_at).getTime() : 0;
      isStale = nowTs - startTs > 15 * 60 * 1000; // Running > 15m is considered hung/stale
    } else if (row.last_finished_at) {
      const finishTs = new Date(row.last_finished_at).getTime();
      isStale = nowTs - finishTs > STALE_THRESHOLD_MS;
    } else {
      isStale = true;
    }

    return {
      ...row,
      is_stale: isStale,
    };
  });
}
