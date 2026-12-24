import crypto from 'node:crypto';
import { createAdminClient } from './supabase/admin';
import { sanitizeTransportError } from './transport-resilience';
import { redactSecrets } from '../whatsapp/meta';

export function getOpsDb() {
  return createAdminClient().schema('ops');
}

export function extractProviderCode(errOrRes: any): string | null {
  if (!errOrRes) return null;
  if (typeof errOrRes === 'string') {
    const m = errOrRes.match(/\b([245]\d{2}(?:\s+\d\.\d\.\d)?)\b/);
    return m ? m[1] : null;
  }
  if (errOrRes.responseCode) {
    const enhanced =
      typeof errOrRes.response === 'string'
        ? errOrRes.response.match(/\b([245]\d{2}\s+\d\.\d\.\d)\b/)?.[1]
        : null;
    return enhanced || String(errOrRes.responseCode);
  }
  if (errOrRes.status) return String(errOrRes.status);
  if (errOrRes.code) return String(errOrRes.code);
  const text = `${errOrRes.response || ''} ${errOrRes.message || ''}`;
  const m = text.match(/\b([245]\d{2}(?:\s+\d\.\d\.\d)?)\b/);
  return m ? m[1] : null;
}

export async function recordSendAttempt(input: {
  workspaceId: string;
  campaignId?: string | null;
  inboxId?: string | null;
  messageId?: string | null;
  status: string;
  providerCode?: string | null;
  errorMessage?: string | null;
  latencyMs?: number | null;
  scheduledAt?: string | null;
  sentAt?: string | null;
  correlationId?: string | null;
}): Promise<void> {
  try {
    const opsDb = getOpsDb();
    await opsDb.from('send_attempts').insert({
      workspace_id: input.workspaceId,
      campaign_id: input.campaignId || null,
      inbox_id: input.inboxId || null,
      message_id: input.messageId || null,
      status: input.status,
      provider_code: input.providerCode || null,
      error_message: input.errorMessage ? sanitizeTransportError(input.errorMessage).slice(0, 1000) : null,
      latency_ms:
        typeof input.latencyMs === 'number' && Number.isFinite(input.latencyMs)
          ? Math.max(0, Math.round(input.latencyMs))
          : null,
      scheduled_at: input.scheduledAt || null,
      sent_at: input.sentAt || null,
      correlation_id: input.correlationId || null,
    });
  } catch (err) {
    console.warn('[ops-telemetry] send_attempts insert failed:', (err as any)?.message || err);
  }
}

export async function recordJobEvent(input: {
  workspaceId?: string | null;
  queue: string;
  jobId?: string | null;
  state: string;
  workerId?: string | null;
  errorMessage?: string | null;
  correlationId?: string | null;
}): Promise<void> {
  try {
    const opsDb = getOpsDb();
    await opsDb.from('job_events').insert({
      workspace_id: input.workspaceId || null,
      queue: input.queue,
      job_id: input.jobId || null,
      state: input.state,
      worker_id: input.workerId || null,
      error_message: input.errorMessage ? sanitizeTransportError(input.errorMessage).slice(0, 1000) : null,
      correlation_id: input.correlationId || null,
    });
  } catch (err) {
    console.warn('[ops-telemetry] job_events insert failed:', (err as any)?.message || err);
  }
}

export async function recordConnectionEvent(input: {
  workspaceId: string;
  channel: 'email' | 'whatsapp' | 'voice';
  provider?: string | null;
  accountId?: string | null;
  eventType: string;
  errorCode?: string | null;
  errorMessage?: string | null;
}): Promise<void> {
  try {
    const opsDb = getOpsDb();
    await opsDb.from('connection_events').insert({
      workspace_id: input.workspaceId,
      channel: input.channel,
      provider: input.provider || null,
      account_id: input.accountId || null,
      event_type: input.eventType,
      error_code: input.errorCode || null,
      error_message: input.errorMessage ? sanitizeTransportError(input.errorMessage).slice(0, 1000) : null,
    });
  } catch (err) {
    console.warn('[ops-telemetry] connection_events insert failed:', (err as any)?.message || err);
  }
}

export async function recordOpsWorkerHeartbeat(input: {
  workerName: string;
  status: string;
  version?: string | null;
  instanceId?: string | null;
  metadata?: Record<string, unknown> | null;
}): Promise<void> {
  try {
    const opsDb = getOpsDb();
    const nowIso = new Date().toISOString();
    const cutoffMs = Date.now() - 2 * 60_000;
    const currentInstanceId =
      input.instanceId ||
      (typeof input.metadata?.instance_id === 'string' ? input.metadata.instance_id : null) ||
      process.env.VERCEL_DEPLOYMENT_ID ||
      process.env.HOSTNAME ||
      'local';

    const { data: existing } = await opsDb
      .from('worker_heartbeats')
      .select('metadata')
      .eq('worker_name', input.workerName)
      .maybeSingle();

    const prevRecent = Array.isArray((existing?.metadata as any)?.recent_instances)
      ? ((existing?.metadata as any).recent_instances as Array<{ id: string; seen_at: string }>)
      : [];

    const mergedMap = new Map<string, string>();
    for (const entry of prevRecent) {
      if (entry?.id && entry?.seen_at) {
        const ts = new Date(entry.seen_at).getTime();
        if (Number.isFinite(ts) && ts >= cutoffMs) {
          mergedMap.set(entry.id, entry.seen_at);
        }
      }
    }
    mergedMap.set(currentInstanceId, nowIso);
    const recentInstances = Array.from(mergedMap.entries()).map(([id, seen_at]) => ({ id, seen_at }));

    await opsDb.from('worker_heartbeats').upsert(
      {
        worker_name: input.workerName,
        last_seen_at: nowIso,
        status: input.status,
        version: input.version || process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) || 'local',
        metadata: {
          ...(input.metadata || {}),
          instance_id: currentInstanceId,
          recent_instances: recentInstances,
        },
      },
      { onConflict: 'worker_name' }
    );
  } catch (err) {
    console.warn('[ops-telemetry] worker_heartbeats upsert failed:', (err as any)?.message || err);
  }
}

export async function recordBillingWebhookEvent(input: {
  razorpayEventId?: string | null;
  rawBody: string;
  eventType: string;
  workspaceId?: string | null;
  rawPayload: Record<string, unknown>;
  signatureValid: boolean;
  processedAt?: string | null;
  errorMessage?: string | null;
}): Promise<void> {
  try {
    const opsDb = getOpsDb();
    const fallbackId = `rzp_gen_${crypto.createHash('sha256').update(input.rawBody || '').digest('hex').slice(0, 24)}`;
    const eventKey = (input.razorpayEventId || '').trim() || fallbackId;
    await opsDb.from('billing_webhook_events').upsert(
      {
        razorpay_event_id: eventKey,
        event_type: input.eventType || 'unknown',
        workspace_id: input.workspaceId || null,
        raw_payload: input.rawPayload || {},
        signature_valid: Boolean(input.signatureValid),
        processed_at: input.processedAt || new Date().toISOString(),
        error_message: input.errorMessage ? String(input.errorMessage).slice(0, 1000) : null,
      },
      { onConflict: 'razorpay_event_id' }
    );
  } catch (err) {
    console.warn('[ops-telemetry] billing_webhook_events upsert failed:', (err as any)?.message || err);
  }
}

export async function recordOpsErrorEvent(input: {
  workspaceId?: string | null;
  userId?: string | null;
  source: 'api' | 'client' | 'worker';
  route?: string | null;
  statusCode?: number | null;
  errorCode?: string | null;
  message: string;
  correlationId?: string | null;
  metadata?: Record<string, unknown> | null;
}): Promise<void> {
  try {
    const opsDb = getOpsDb();
    await opsDb.from('error_events').insert({
      workspace_id: input.workspaceId || null,
      user_id: input.userId || null,
      source: input.source,
      route: input.route ? String(input.route).slice(0, 300) : null,
      status_code:
        typeof input.statusCode === 'number' && Number.isFinite(input.statusCode)
          ? Math.round(input.statusCode)
          : null,
      error_code: input.errorCode ? String(input.errorCode).slice(0, 100) : null,
      message: redactSecrets(sanitizeTransportError(input.message || 'Unknown error')).slice(0, 1200),
      correlation_id: input.correlationId ? String(input.correlationId).slice(0, 100) : null,
      metadata: input.metadata || {},
    });
  } catch (err) {
    console.warn('[ops-telemetry] error_events insert failed:', (err as any)?.message || err);
  }
}
