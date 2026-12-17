/**
 * Auto-pause for webhooks that keep failing.
 *
 * A receiver that is gone (deleted bin, expired tunnel, request limit) used to fail
 * on every event forever. After WEBHOOK_PAUSE_MIN_FAILURES failed deliveries in a row,
 * the first of them at least WEBHOOK_PAUSE_MIN_SPAN_MS ago, the webhook is switched
 * off and the workspace gets one alert. A short outage never pauses a webhook, and
 * one successful delivery anywhere in the window resets the streak.
 */

export const WEBHOOK_PAUSE_MIN_FAILURES = 20;
export const WEBHOOK_PAUSE_MIN_SPAN_MS = 24 * 60 * 60 * 1000;

export interface WebhookDeliveryRow {
  status_code: number | null;
  delivered_at: string;
}

export function isSuccessfulDelivery(row: Pick<WebhookDeliveryRow, 'status_code'>): boolean {
  return typeof row.status_code === 'number' && row.status_code >= 200 && row.status_code < 300;
}

/**
 * `recent` must be the webhook's newest deliveries, newest first.
 */
export function shouldAutoPauseWebhook(
  recent: WebhookDeliveryRow[],
  nowMs: number = Date.now()
): boolean {
  if (!Array.isArray(recent) || recent.length < WEBHOOK_PAUSE_MIN_FAILURES) return false;
  const window = recent.slice(0, WEBHOOK_PAUSE_MIN_FAILURES);
  if (window.some(isSuccessfulDelivery)) return false;
  const times = window.map((r) => Date.parse(r.delivered_at)).filter((t) => Number.isFinite(t));
  if (times.length < WEBHOOK_PAUSE_MIN_FAILURES) return false;
  const oldest = Math.min(...times);
  return nowMs - oldest >= WEBHOOK_PAUSE_MIN_SPAN_MS;
}

export interface AutoPauseWebhook {
  id: string;
  workspace_id: string;
  name?: string | null;
  url?: string | null;
}

export interface AutoPauseResult {
  paused: boolean;
  notified: boolean;
}

export type WebhookPausedNotifier = (params: {
  workspaceId: string;
  webhookId: string;
  webhookName: string;
  webhookHost: string;
  failures: number;
  lastStatus: number | null;
}) => Promise<unknown>;

export function webhookHost(url: string | null | undefined): string {
  if (!url) return 'unknown host';
  try {
    return new URL(url).host || 'unknown host';
  } catch {
    return 'unknown host';
  }
}

/**
 * Checks the webhook's recent deliveries and switches it off when it has kept failing.
 * Never throws. Only the call that actually flips is_active from true to false sends
 * the alert, so concurrent failures can't send it twice.
 */
export async function maybeAutoPauseWebhook(
  db: any,
  webhook: AutoPauseWebhook,
  notify: WebhookPausedNotifier | null,
  nowMs: number = Date.now()
): Promise<AutoPauseResult> {
  try {
    const { data: recent, error } = await db
      .from('webhook_deliveries')
      .select('status_code, delivered_at')
      .eq('workspace_id', webhook.workspace_id)
      .eq('webhook_id', webhook.id)
      .order('delivered_at', { ascending: false })
      .limit(WEBHOOK_PAUSE_MIN_FAILURES);
    if (error || !Array.isArray(recent)) return { paused: false, notified: false };
    if (!shouldAutoPauseWebhook(recent as WebhookDeliveryRow[], nowMs)) {
      return { paused: false, notified: false };
    }

    const { data: flipped, error: updErr } = await db
      .from('webhooks')
      .update({ is_active: false })
      .eq('id', webhook.id)
      .eq('workspace_id', webhook.workspace_id)
      .eq('is_active', true)
      .select('id');
    if (updErr || !Array.isArray(flipped) || flipped.length === 0) {
      return { paused: false, notified: false };
    }

    let notified = false;
    if (notify) {
      try {
        await notify({
          workspaceId: webhook.workspace_id,
          webhookId: webhook.id,
          webhookName: (webhook.name || '').trim() || 'Webhook',
          webhookHost: webhookHost(webhook.url),
          failures: recent.length,
          lastStatus: (recent[0] as WebhookDeliveryRow)?.status_code ?? null,
        });
        notified = true;
      } catch {
        notified = false;
      }
    }
    return { paused: true, notified };
  } catch {
    return { paused: false, notified: false };
  }
}
