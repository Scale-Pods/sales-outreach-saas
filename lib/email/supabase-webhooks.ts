/**
 * SSRF-Safe Webhook Dispatcher for Scalepods (Supabase Edition)
 *
 * Enforces:
 * 1. SSRF URL validation (loopback, private, cloud metadata blocked)
 * 2. HMAC-SHA256 signing (X-Scalepods-Signature-256)
 * 3. 6-second timeout via AbortController
 * 4. Immutable audit logging in webhook_deliveries
 * 5. Retries that survive restarts (migration 072): a failed delivery that may work
 *    later gets next_retry_at; the cron tick sends it again with the same body and
 *    event id, up to MAX_WEBHOOK_ATTEMPTS attempts in all.
 */

import crypto from 'crypto';
import { validateWebhookUrl } from './ssrf';
import { createAdminClient } from './supabase/admin';
import { maybeAutoPauseWebhook } from './webhook-auto-pause';

/** Attempts in all, the first one included. */
export const MAX_WEBHOOK_ATTEMPTS = 6;
/** Wait before attempt 2, 3, 4, 5 and 6. */
export const WEBHOOK_RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000, 6 * 60 * 60_000];
/** A claimed retry is due again after this long if the worker stopped before finishing it. */
export const WEBHOOK_RETRY_LEASE_MS = 5 * 60_000;

/**
 * Whether a failed delivery may work if sent again: no answer, a timeout, 408, 425, 429 or 5xx.
 * A blocked address, a redirect or any other 4xx won't change by waiting.
 */
export function isRetryableWebhookFailure(statusCode: number, responseText: string): boolean {
  if (String(responseText || '').startsWith('SSRF_BLOCKED')) return false;
  if (!statusCode) return true;
  if (statusCode >= 500) return true;
  return statusCode === 408 || statusCode === 425 || statusCode === 429;
}

/** When to try again after attempt `attempt` failed, or null when no attempts are left. */
export function nextWebhookRetryAt(attempt: number, now: Date = new Date()): string | null {
  if (!Number.isInteger(attempt) || attempt < 1 || attempt >= MAX_WEBHOOK_ATTEMPTS) return null;
  const delay = WEBHOOK_RETRY_DELAYS_MS[attempt - 1] ?? WEBHOOK_RETRY_DELAYS_MS[WEBHOOK_RETRY_DELAYS_MS.length - 1];
  return new Date(now.getTime() + delay).toISOString();
}

function isMissingColumnError(err: any): boolean {
  const code = String(err?.code || '');
  return code === '42703' || code === 'PGRST204' || /column .* does not exist|could not find the .* column/i.test(String(err?.message || ''));
}

const RETRY_COLUMNS = ['event_id', 'attempt', 'next_retry_at', 'retry_state'] as const;

/** Inserts a delivery row; before migration 072 it writes the row without the retry columns. */
async function recordDelivery(admin: any, row: Record<string, any>): Promise<{ id: string | null; retryColumns: boolean }> {
  let res = await admin.from('webhook_deliveries').insert(row).select('id').maybeSingle();
  if (res?.error && isMissingColumnError(res.error)) {
    const legacy = { ...row };
    for (const c of RETRY_COLUMNS) delete legacy[c];
    res = await admin.from('webhook_deliveries').insert(legacy).select('id').maybeSingle();
    if (res?.error) throw new Error(res.error.message);
    return { id: res?.data?.id ?? null, retryColumns: false };
  }
  if (res?.error) throw new Error(res.error.message);
  return { id: res?.data?.id ?? null, retryColumns: true };
}

export interface DeliverWebhookOptions {
  /** Schedule a retry when this attempt fails in a way that may pass later. Default true; off for test pings. */
  retry?: boolean;
  /** 1 for the first send. */
  attempt?: number;
  /** The same id on every attempt of one event, so receivers can skip repeats. */
  eventId?: string;
  /** On a retry: the exact body sent the first time. */
  envelope?: Record<string, any>;
  now?: () => Date;
  admin?: any;
}

export interface WebhookRecord {
  id: string;
  workspace_id: string;
  name: string;
  url: string;
  secret: string;
  events: string[];
  is_active: boolean;
  created_at: string;
}

export interface WebhookDeliveryResult {
  webhookId: string;
  url: string;
  success: boolean;
  statusCode?: number;
  responseBody?: string;
  error?: string;
  attempt?: number;
  eventId?: string;
  /** Set when this failure will be sent again. */
  nextRetryAt?: string | null;
}

/**
 * Delivers a single webhook payload safely with SSRF protection, HMAC signature,
 * and delivery log recording.
 */
export async function deliverWebhook(
  webhook: WebhookRecord,
  eventType: string,
  payload: any,
  opts: DeliverWebhookOptions = {}
): Promise<WebhookDeliveryResult> {
  const admin = opts.admin || createAdminClient();
  const now = opts.now || (() => new Date());
  const attempt = Math.max(1, Math.floor(opts.attempt || 1));
  const eventId =
    opts.eventId ||
    (typeof opts.envelope?.id === 'string' ? opts.envelope.id : null) ||
    crypto.randomUUID();

  // 1. SSRF Validation
  const ssrfCheck = await validateWebhookUrl(webhook.url);
  if (!ssrfCheck.safe) {
    const errorMsg = ssrfCheck.error || 'Blocked by SSRF policy';
    try {
      await recordDelivery(admin, {
        workspace_id: webhook.workspace_id,
        webhook_id: webhook.id,
        event_type: eventType,
        payload: opts.envelope || payload,
        status_code: 400,
        response_body: `SSRF_BLOCKED: ${errorMsg}`,
        delivered_at: now().toISOString(),
        event_id: eventId,
        attempt,
        next_retry_at: null,
        retry_state: null,
      });
    } catch (dbErr) {
      console.error('Failed to record webhook delivery:', dbErr);
    }

    return {
      webhookId: webhook.id,
      url: webhook.url,
      success: false,
      statusCode: 400,
      error: errorMsg,
      attempt,
      eventId,
      nextRetryAt: null,
    };
  }

  // 2. Prepare payload & HMAC signature
  const timestamp = now().getTime();
  const envelope = opts.envelope || {
    id: eventId,
    event: eventType,
    timestamp,
    workspace_id: webhook.workspace_id,
    data: payload,
  };
  const rawBody = JSON.stringify(envelope);

  const signature = crypto
    .createHmac('sha256', webhook.secret)
    .update(rawBody)
    .digest('hex');

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 6000);

  let statusCode = 0;
  let responseText = '';
  let isSuccess = false;

  try {
    const res = await fetch(webhook.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'ScalePods-Webhooks/1.0',
        'X-Scalepods-Signature-256': `sha256=${signature}`,
        'X-Scalepods-Event': eventType,
        'X-Scalepods-Timestamp': timestamp.toString(),
        'X-Scalepods-Event-Id': eventId,
        'X-Scalepods-Attempt': String(attempt),
      },
      body: rawBody,
      signal: controller.signal,
      redirect: 'manual', // Enforce manual redirect handling to prevent 3xx SSRF bypass
    });

    clearTimeout(timeoutId);

    // Explicitly reject 3xx redirects to prevent redirection to private/cloud-metadata networks
    if (res.status >= 300 && res.status < 400) {
      const redirectLocation = res.headers.get('location') || 'unknown';
      const redirectError = `SSRF_BLOCKED: HTTP ${res.status} redirect to "${redirectLocation}" is rejected by webhook security policy`;
      statusCode = res.status;
      responseText = redirectError;
      isSuccess = false;
    } else {
      statusCode = res.status;
      isSuccess = res.ok;

      try {
        responseText = (await res.text()).substring(0, 1000);
      } catch (_) {
        responseText = '';
      }
    }
  } catch (err: any) {
    clearTimeout(timeoutId);
    statusCode = 0;
    responseText = err?.name === 'AbortError' ? 'Webhook delivery timed out after 6000ms' : err?.message || 'Connection failed';
    isSuccess = false;
  }

  // 3. Record in webhook_deliveries, with the next try when this one may pass later
  const nextRetryAt =
    !isSuccess && opts.retry !== false && isRetryableWebhookFailure(statusCode, responseText)
      ? nextWebhookRetryAt(attempt, now())
      : null;
  const gaveUp = !isSuccess && opts.retry !== false && !nextRetryAt && isRetryableWebhookFailure(statusCode, responseText);
  let recordedRetry = false;
  try {
    const rec = await recordDelivery(admin, {
      workspace_id: webhook.workspace_id,
      webhook_id: webhook.id,
      event_type: eventType,
      payload: envelope,
      status_code: statusCode || null,
      response_body: responseText || null,
      delivered_at: now().toISOString(),
      event_id: eventId,
      attempt,
      next_retry_at: nextRetryAt,
      retry_state: nextRetryAt ? 'scheduled' : gaveUp ? 'gave_up' : null,
    });
    recordedRetry = rec.retryColumns;
  } catch (dbErr) {
    console.error('Failed to record webhook delivery:', dbErr);
  }

  return {
    webhookId: webhook.id,
    url: webhook.url,
    success: isSuccess,
    statusCode,
    responseBody: responseText,
    error: isSuccess ? undefined : responseText,
    attempt,
    eventId,
    nextRetryAt: recordedRetry ? nextRetryAt : null,
  };
}

/**
 * Fires a webhook event across all active webhooks subscribed to this event in the workspace.
 * Uses Promise.allSettled to ensure that individual failures do not disrupt delivery across other endpoints.
 */
export async function dispatchWebhookEvent(
  workspaceId: string,
  eventType: string,
  payload: any
): Promise<WebhookDeliveryResult[]> {
  try {
    const admin = createAdminClient();

    const { data: webhooks, error } = await admin
      .from('webhooks')
      .select('*')
      .eq('workspace_id', workspaceId)
      .eq('is_active', true);

    if (error || !webhooks || webhooks.length === 0) {
      return [];
    }

    const matching = webhooks.filter((w) => {
      if (!Array.isArray(w.events)) return false;
      return w.events.includes('*') || w.events.includes(eventType);
    });

    if (matching.length === 0) return [];

    // Bounded concurrent dispatch via Promise.allSettled
    const settled = await Promise.allSettled(
      matching.map((w) => deliverWebhook(w as WebhookRecord, eventType, payload))
    );

    const results: WebhookDeliveryResult[] = [];
    for (let i = 0; i < settled.length; i++) {
      const outcome = settled[i];
      if (outcome.status === 'fulfilled') {
        results.push(outcome.value);
      } else {
        const failedHook = matching[i];
        results.push({
          webhookId: failedHook.id,
          url: failedHook.url,
          success: false,
          error: outcome.reason?.message || 'Dispatch rejected',
        });
      }
    }

    // Switch off webhooks that have kept failing for over a day, and tell the workspace once.
    const failedIds = new Set(results.filter((r) => !r.success).map((r) => r.webhookId));
    if (failedIds.size > 0) {
      try {
        const { notifyWebhookAutoPaused } = await import('./reply-notifications');
        for (const hook of matching) {
          if (!failedIds.has(hook.id)) continue;
          await maybeAutoPauseWebhook(admin, hook as WebhookRecord, notifyWebhookAutoPaused);
        }
      } catch (pauseErr) {
        // Pausing is best effort; the delivery results still go back to the caller.
        console.error('Webhook auto-pause check failed:', pauseErr);
      }
    }

    return results;
  } catch (err) {
    console.error(`dispatchWebhookEvent error for ${eventType}:`, err);
    return [];
  }
}

/**
 * Non-blocking fire-and-forget webhook dispatcher.
 * Guaranteed never to throw, block, or stall mailbox polling or background workers.
 */
export function dispatchWebhookNonBlocking(
  workspaceId: string,
  eventType: string,
  payload: any
): void {
  Promise.resolve().then(async () => {
    try {
      await dispatchWebhookEvent(workspaceId, eventType, payload);
    } catch (err) {
      console.error(`Non-blocking webhook dispatch error for ${eventType}:`, err);
    }
  });
}

export interface WebhookRetryPassResult {
  available: boolean;
  due: number;
  retried: number;
  delivered: number;
  failed: number;
  gaveUp: number;
}

/**
 * Sends due webhook retries again (called from the cron tick). Each due row is claimed
 * first, so two workers can't send the same retry; the claim is a short lease, so a
 * retry whose worker stopped midway becomes due again instead of being lost.
 */
export async function retryDueWebhookDeliveries(
  opts: { admin?: any; limit?: number; now?: () => Date; deadlineMs?: number } = {}
): Promise<WebhookRetryPassResult> {
  const admin = opts.admin || createAdminClient();
  const now = opts.now || (() => new Date());
  const out: WebhookRetryPassResult = { available: true, due: 0, retried: 0, delivered: 0, failed: 0, gaveUp: 0 };

  const { data: rows, error } = await admin
    .from('webhook_deliveries')
    .select('id, workspace_id, webhook_id, event_type, payload, event_id, attempt, next_retry_at')
    .not('next_retry_at', 'is', null)
    .lte('next_retry_at', now().toISOString())
    .order('next_retry_at', { ascending: true })
    .limit(Math.max(1, Math.min(opts.limit ?? 25, 100)));
  if (error) {
    if (isMissingColumnError(error)) return { ...out, available: false };
    throw new Error(error.message);
  }
  out.due = (rows || []).length;

  for (const row of (rows || []) as any[]) {
    if (opts.deadlineMs && Date.now() > opts.deadlineMs) break;

    // Claim: only the worker whose update matches the due time it read goes on.
    const leaseUntil = new Date(now().getTime() + WEBHOOK_RETRY_LEASE_MS).toISOString();
    const { data: claimed } = await admin
      .from('webhook_deliveries')
      .update({ next_retry_at: leaseUntil, retry_state: 'retrying' })
      .eq('id', row.id)
      .eq('next_retry_at', row.next_retry_at)
      .select('id')
      .maybeSingle();
    if (!claimed?.id) continue;

    const finish = (state: 'retried' | 'gave_up') =>
      admin
        .from('webhook_deliveries')
        .update({ next_retry_at: null, retry_state: state })
        .eq('id', row.id)
        .eq('retry_state', 'retrying');

    const { data: hook } = await admin
      .from('webhooks')
      .select('*')
      .eq('id', row.webhook_id)
      .eq('workspace_id', row.workspace_id)
      .maybeSingle();
    // A webhook that was switched off or deleted gets no more tries.
    if (!hook || !hook.is_active) {
      await finish('gave_up');
      out.gaveUp++;
      continue;
    }

    const envelope = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload) ? row.payload : null;
    if (!envelope) {
      await finish('gave_up');
      out.gaveUp++;
      continue;
    }

    const result = await deliverWebhook(hook as WebhookRecord, row.event_type, envelope.data, {
      attempt: Math.max(1, Number(row.attempt) || 1) + 1,
      eventId: row.event_id || (typeof envelope.id === 'string' ? envelope.id : undefined),
      envelope,
      now,
      admin,
    });
    await finish('retried');
    out.retried++;
    if (result.success) {
      out.delivered++;
    } else {
      out.failed++;
      if (!result.nextRetryAt) out.gaveUp++;
      try {
        const { notifyWebhookAutoPaused } = await import('./reply-notifications');
        await maybeAutoPauseWebhook(admin, hook as WebhookRecord, notifyWebhookAutoPaused);
      } catch {
        // pausing is best effort
      }
    }
  }
  return out;
}
