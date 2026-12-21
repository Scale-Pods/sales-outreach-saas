/**
 * Slack incoming-webhook alerts. The webhook URL is a secret (anyone holding it can
 * post to the channel), so it is stored encrypted and never sent back to the browser.
 * Only https://hooks.slack.com URLs are accepted and redirects are not followed,
 * so a saved URL can't be used to make the server call anything else.
 */
import { decryptCredential, encryptCredential } from './crypto';

export const SLACK_WEBHOOK_MAX_LENGTH = 500;

export function validateSlackWebhookUrl(
  raw: unknown
): { ok: true; url: string } | { ok: false; error: string } {
  const value = typeof raw === 'string' ? raw.trim() : '';
  const error = 'Paste a Slack incoming webhook URL. It starts with https://hooks.slack.com/';
  if (!value || value.length > SLACK_WEBHOOK_MAX_LENGTH) return { ok: false, error };
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return { ok: false, error };
  }
  if (
    u.protocol !== 'https:' ||
    u.hostname !== 'hooks.slack.com' ||
    u.port !== '' ||
    u.username !== '' ||
    u.password !== '' ||
    u.search !== '' ||
    u.hash !== '' ||
    !/^\/(services|workflows|triggers)\/[A-Za-z0-9/_-]+$/.test(u.pathname)
  ) {
    return { ok: false, error };
  }
  return { ok: true, url: `https://hooks.slack.com${u.pathname}` };
}

/**
 * Reads slack_webhook_url from a PATCH/POST body.
 * undefined: leave as is. null: remove. string: validated and encrypted.
 */
export function parseSlackWebhookPatch(
  body: Record<string, unknown>
): { ok: true; value: { slack_webhook_url?: string | null } } | { ok: false; error: string } {
  if (!Object.prototype.hasOwnProperty.call(body, 'slack_webhook_url')) return { ok: true, value: {} };
  const raw = body.slack_webhook_url;
  if (raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    return { ok: true, value: { slack_webhook_url: null } };
  }
  const v = validateSlackWebhookUrl(raw);
  if (!v.ok) return v;
  return { ok: true, value: { slack_webhook_url: encryptCredential(v.url) } };
}

export function decryptSlackWebhook(stored: string | null | undefined): string | null {
  if (!stored) return null;
  try {
    const plain = decryptCredential(stored);
    const v = validateSlackWebhookUrl(plain);
    return v.ok ? v.url : null;
  } catch {
    return null;
  }
}

/** Agent row as the browser may see it: no webhook secret, just whether one is set. */
export function publicAgentRow<T extends Record<string, any> | null | undefined>(row: T): T {
  if (!row || typeof row !== 'object') return row;
  const { slack_webhook_url, ...rest } = row as Record<string, any>;
  return { ...rest, slack_alerts_connected: Boolean(slack_webhook_url) } as unknown as T;
}

/** Slack mrkdwn needs only &, < and > escaped. */
export function escapeSlack(text: string): string {
  return String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export interface SlackPostResult {
  ok: boolean;
  status?: number;
  error?: string;
}

export async function postSlackWebhook(
  webhookUrl: string,
  payload: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 8000
): Promise<SlackPostResult> {
  const v = validateSlackWebhookUrl(webhookUrl);
  if (!v.ok) return { ok: false, error: 'invalid_webhook_url' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(v.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'manual',
      signal: controller.signal,
    });
    if (res.ok) return { ok: true, status: res.status };
    let detail = '';
    try {
      detail = (await res.text()).slice(0, 80);
    } catch {}
    // Slack answers 404 no_service / 403 invalid_token when the webhook was removed.
    return { ok: false, status: res.status, error: detail || `http_${res.status}` };
  } catch (err: any) {
    return { ok: false, error: err?.name === 'AbortError' ? 'timeout' : 'network_error' };
  } finally {
    clearTimeout(timer);
  }
}

export interface DeliverabilityAlertInput {
  score: number;
  critical: Array<{ title: string; description: string }>;
  warningsCount: number;
  reminder: boolean;
  reviewUrl: string;
}

export function buildDeliverabilitySlackMessage(input: DeliverabilityAlertInput): Record<string, unknown> {
  const head = input.reminder
    ? `Deliverability: ${input.critical.length} critical issue${input.critical.length === 1 ? '' : 's'} still open (score ${input.score}/100)`
    : `Deliverability alert: ${input.critical.length} critical issue${input.critical.length === 1 ? '' : 's'} (score ${input.score}/100)`;
  const shown = input.critical.slice(0, 8);
  const lines = shown.map((f) => `• *${escapeSlack(f.title)}*\n${escapeSlack(f.description)}`);
  if (input.critical.length > shown.length) lines.push(`…and ${input.critical.length - shown.length} more.`);
  const footer = `${input.warningsCount} warning${input.warningsCount === 1 ? '' : 's'} too. <${input.reviewUrl}|Review in ScalePods>`;
  return {
    text: head,
    blocks: [
      { type: 'section', text: { type: 'mrkdwn', text: `*${escapeSlack(head)}*` } },
      { type: 'section', text: { type: 'mrkdwn', text: lines.join('\n\n').slice(0, 2900) } },
      { type: 'context', elements: [{ type: 'mrkdwn', text: footer }] },
    ],
  };
}

export function buildSlackTestMessage(agentName: string, reviewUrl: string): Record<string, unknown> {
  const text = `Test from ScalePods: deliverability alerts for "${agentName}" will post in this channel.`;
  return {
    text,
    blocks: [
      { type: 'section', text: { type: 'mrkdwn', text: escapeSlack(text) } },
      { type: 'context', elements: [{ type: 'mrkdwn', text: `<${reviewUrl}|Open the agent>` }] },
    ],
  };
}
