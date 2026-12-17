/**
 * SSRF-Safe Webhook Dispatcher for Scalepods (Supabase Edition)
 *
 * Enforces:
 * 1. SSRF URL validation (loopback, private, cloud metadata blocked)
 * 2. HMAC-SHA256 signing (X-Scalepods-Signature-256)
 * 3. 6-second timeout via AbortController
 * 4. Immutable audit logging in webhook_deliveries
 */

import crypto from 'crypto';
import { validateWebhookUrl } from './ssrf';
import { createAdminClient } from './supabase/admin';
import { maybeAutoPauseWebhook } from './webhook-auto-pause';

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
}

/**
 * Delivers a single webhook payload safely with SSRF protection, HMAC signature,
 * and delivery log recording.
 */
export async function deliverWebhook(
  webhook: WebhookRecord,
  eventType: string,
  payload: any
): Promise<WebhookDeliveryResult> {
  const admin = createAdminClient();

  // 1. SSRF Validation
  const ssrfCheck = await validateWebhookUrl(webhook.url);
  if (!ssrfCheck.safe) {
    const errorMsg = ssrfCheck.error || 'Blocked by SSRF policy';
    await admin.from('webhook_deliveries').insert({
      workspace_id: webhook.workspace_id,
      webhook_id: webhook.id,
      event_type: eventType,
      payload,
      status_code: 400,
      response_body: `SSRF_BLOCKED: ${errorMsg}`,
      delivered_at: new Date().toISOString(),
    });

    return {
      webhookId: webhook.id,
      url: webhook.url,
      success: false,
      statusCode: 400,
      error: errorMsg,
    };
  }

  // 2. Prepare payload & HMAC signature
  const timestamp = Date.now();
  const envelope = {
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

  // 3. Record in webhook_deliveries
  try {
    await admin.from('webhook_deliveries').insert({
      workspace_id: webhook.workspace_id,
      webhook_id: webhook.id,
      event_type: eventType,
      payload: envelope,
      status_code: statusCode || null,
      response_body: responseText || null,
      delivered_at: new Date().toISOString(),
    });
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
      const { notifyWebhookAutoPaused } = await import('./reply-notifications');
      for (const hook of matching) {
        if (!failedIds.has(hook.id)) continue;
        await maybeAutoPauseWebhook(admin, hook as WebhookRecord, notifyWebhookAutoPaused);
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
