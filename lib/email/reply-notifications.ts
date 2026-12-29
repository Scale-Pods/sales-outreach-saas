import { escapeLikePattern } from './postgrest-filter';
import { isMissingColumn, isOlderSchemaError } from './missing-column';
import { after } from 'next/server';
import { createAdminClient } from './supabase/admin';
import { buildInternalAccountRecord } from './supabase-dispatch';
import { ensureFreshGoogleAccessToken } from './google-auth';
import { sendEmailViaGmail } from './google';
import { sendEmailViaSmtp } from './smtp-imap';
import {
  getSystemMailFrom,
  mailConfigured,
  sendMailDetailed,
  type SendMailResult,
} from '@/lib/platform/mailer';
import {
  ALERT_HOURLY_LIMIT_PER_RECIPIENT,
  normalizeRecipientEmail,
  recordRecipientDeliveryOutcome,
  resolveRecipients,
  type NotificationCategoryKey,
  type NotificationRecipientRecord,
} from './notification-recipients';
import { createStopAlertsToken } from './notification-tokens';
import {
  renderReplyAlertEmail,
  resolveAlertAppBaseUrl,
  sanitizeNotificationHeaderText,
} from './notification-template';

export interface WorkspaceNotificationSettings {
  workspace_id: string;
  notify_email: string;
  notify_on_positive: boolean;
  notify_on_negative: boolean;
  notify_on_ooo: boolean;
  notify_on_all_replies: boolean;
  notify_on_disconnect: boolean;
  updated_at?: string;
}

export type NotificationCategory = 'positive' | 'negative' | 'ooo' | 'all' | 'test';

export const POSITIVE_INTENTS = new Set(['interested', 'meeting_booked', 'won']);
export const NEGATIVE_INTENTS = new Set(['not_interested', 'wrong_person']);
export const OOO_INTENTS = new Set(['out_of_office']);

const MAX_DELIVERY_ATTEMPTS = 3;

export function resolveNotificationCategory(
  settings: WorkspaceNotificationSettings,
  detectedIntent?: string | null
): 'positive' | 'negative' | 'ooo' | 'all' | null {
  const intent = String(detectedIntent || '').toLowerCase().trim();
  if (settings.notify_on_positive && POSITIVE_INTENTS.has(intent)) {
    return 'positive';
  }
  if (settings.notify_on_negative && NEGATIVE_INTENTS.has(intent)) {
    return 'negative';
  }
  if (settings.notify_on_ooo && OOO_INTENTS.has(intent)) {
    return 'ooo';
  }
  if (settings.notify_on_all_replies) {
    return 'all';
  }
  return null;
}

export function inferInboundNotificationCategory(
  detectedIntent?: string | null
): NotificationCategoryKey {
  const intent = String(detectedIntent || '').toLowerCase().trim();
  if (POSITIVE_INTENTS.has(intent)) return 'positive';
  if (NEGATIVE_INTENTS.has(intent)) return 'negative';
  if (OOO_INTENTS.has(intent)) return 'ooo';
  return 'all';
}

/**
 * Guards against triggering alerts for DSN bounces or auto-generated system mail
 * (while still allowing human OOO replies when OOO alerts are enabled).
 */
export function isSystemOrBounceInbound(params: {
  fromEmail?: string | null;
  subject?: string | null;
  headers?: Record<string, string | string[] | undefined> | null;
}): boolean {
  const from = String(params.fromEmail || '').toLowerCase().trim();
  if (
    /^(mailer-daemon|postmaster|mail-daemon|bounces?|return|noreply|no-reply|donotreply)@/i.test(
      from
    )
  ) {
    return true;
  }

  const subject = String(params.subject || '');
  if (
    /^(delivery status notification|undeliverable:|returned mail:|mail delivery failed|failure notice)/i.test(
      subject.trim()
    )
  ) {
    return true;
  }

  const headers = params.headers || {};
  const getHeader = (name: string) => {
    const entry = Object.entries(headers).find(([k]) => k.toLowerCase() === name.toLowerCase());
    if (!entry) return '';
    return Array.isArray(entry[1]) ? entry[1].join(' ') : String(entry[1] || '');
  };

  const autoSub = getHeader('auto-submitted').toLowerCase();
  if (autoSub && autoSub !== 'no' && autoSub !== 'auto-replied') {
    return true;
  }
  if (getHeader('x-failed-recipients')) {
    return true;
  }
  const precedence = getHeader('precedence').toLowerCase();
  if (/\b(bulk|junk|list)\b/.test(precedence)) {
    return true;
  }
  const returnPath = getHeader('return-path').trim();
  if (returnPath === '<>') {
    return true;
  }
  const contentType = getHeader('content-type').toLowerCase();
  if (contentType.includes('multipart/report') || contentType.includes('delivery-status')) {
    return true;
  }

  return false;
}

export async function getWorkspaceNotificationSettings(
  workspaceId: string
): Promise<WorkspaceNotificationSettings> {
  const admin = createAdminClient();
  const { data: row } = await admin
    .from('workspace_notification_settings')
    .select('*')
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  let defaultEmail = row?.notify_email || '';
  if (!defaultEmail) {
    const { data: ws } = await admin
      .from('workspaces')
      .select('owner_id')
      .eq('id', workspaceId)
      .maybeSingle();
    if (ws?.owner_id) {
      const { data: ownerData } = await admin.auth.admin.getUserById(ws.owner_id);
      defaultEmail = ownerData?.user?.email || '';
    }
  }

  return {
    workspace_id: workspaceId,
    notify_email: row?.notify_email ?? defaultEmail,
    notify_on_positive: row?.notify_on_positive ?? true,
    notify_on_negative: row?.notify_on_negative ?? false,
    notify_on_ooo: row?.notify_on_ooo ?? false,
    notify_on_all_replies: row?.notify_on_all_replies ?? false,
    notify_on_disconnect: row?.notify_on_disconnect ?? true,
    updated_at: row?.updated_at,
  };
}

/**
 * Sends a notification email through the platform mailer (`automation@scalepods.co`),
 * falling back to an active workspace inbox ONLY when platform mail is not configured.
 */
export async function sendViaWorkspaceInbox(params: {
  workspaceId: string;
  preferredAccountId?: string | null;
  toEmail: string;
  subject: string;
  htmlBody: string;
  textBody?: string;
}): Promise<{ delivered: boolean; fromEmail?: string; error?: string; provider?: string }> {
  if (params.toEmail.toLowerCase().endsWith('.internal')) {
    return {
      delivered: true,
      fromEmail: getSystemMailFrom(),
      error: 'Suppressed live SMTP/Gmail dispatch for .internal synthetic address.',
      provider: 'suppressed_internal',
    };
  }

  if (mailConfigured()) {
    const res = await sendMailDetailed({
      to: params.toEmail,
      fromName: 'ScalePods',
      subject: params.subject,
      html: params.htmlBody,
      text: params.textBody,
      purpose: 'alert',
    });
    if (res.ok) {
      return {
        delivered: true,
        fromEmail: getSystemMailFrom('alert'),
        provider: res.provider,
      };
    }
    return {
      delivered: false,
      error: res.error || 'Platform mailer delivery failed',
      provider: res.provider,
    };
  }

  const admin = createAdminClient();
  let senderAccount: any = null;
  if (params.preferredAccountId) {
    const { data: pref } = await admin
      .from('email_accounts')
      .select('*')
      .eq('id', params.preferredAccountId)
      .eq('workspace_id', params.workspaceId)
      .eq('is_active', true)
      .eq('status', 'connected')
      .neq('connection_status', 'needs_reconnect')
      .maybeSingle();
    senderAccount = pref;
  }

  if (!senderAccount) {
    const { data: candidates } = await admin
      .from('email_accounts')
      .select('*')
      .eq('workspace_id', params.workspaceId)
      .eq('is_active', true)
      .eq('status', 'connected')
      .neq('connection_status', 'needs_reconnect')
      .order('last_sent_at', { ascending: true })
      .limit(20);

    const list = candidates || [];
    senderAccount =
      list.find(
        (a: any) =>
          !String(a.email || '').toLowerCase().endsWith('@ethereal.email') &&
          a.provider === 'google_oauth'
      ) ||
      list.find((a: any) => !String(a.email || '').toLowerCase().endsWith('@ethereal.email')) ||
      list[0] ||
      null;
  }

  if (!senderAccount) {
    return { delivered: false, error: 'Platform mail not configured and no active workspace inbox available.' };
  }

  const internalAccount = buildInternalAccountRecord(senderAccount);
  if (internalAccount.auth_type === 'oauth') {
    const fresh = await ensureFreshGoogleAccessToken(senderAccount);
    internalAccount.access_token = fresh.accessToken;
    internalAccount.refresh_token = fresh.refreshToken;
    internalAccount.token_expiry = fresh.expiryDate;
    await sendEmailViaGmail({
      account: internalAccount,
      to: params.toEmail,
      subject: params.subject,
      body: params.htmlBody,
      isHtml: true,
    });
  } else if (internalAccount.auth_type === 'microsoft_oauth') {
    const { sendEmailViaMicrosoft } = await import('./microsoft');
    await sendEmailViaMicrosoft(senderAccount, internalAccount, {
      to: params.toEmail,
      subject: params.subject,
      body: params.htmlBody,
      isHtml: true,
    });
  } else {
    await sendEmailViaSmtp({
      account: internalAccount,
      to: params.toEmail,
      subject: params.subject,
      body: params.htmlBody,
      isHtml: true,
    });
  }

  return { delivered: true, fromEmail: senderAccount.email, provider: 'workspace_inbox' };
}

export interface OutboxDispatchPayload {
  workspaceId: string;
  campaignId: string | null;
  threadId: string | null;
  messageId: string;
  recipientId: string | null;
  recipientEmail: string;
  category: NotificationCategoryKey;
  purpose: 'alert';
  subject: string;
  html: string;
  text: string;
  leadEmail: string;
  detectedIntent: string | null;
  preferredAccountId?: string | null;
  dedupeKey: string;
}

export interface DeliveryPipelineDeps {
  reserveOutboxRow: (payload: OutboxDispatchPayload) => Promise<{ inserted: boolean; rowId: string }>;
  countRecentSentForRecipient: (recipientEmail: string, sinceIso: string) => Promise<number>;
  updateOutboxRow: (
    rowId: string,
    patch: {
      status: 'queued' | 'sending' | 'sent' | 'failed' | 'throttled' | 'ambiguous' | 'skipped';
      attempts: number;
      provider?: string | null;
      providerMessageId?: string | null;
      lastError?: string | null;
      nextAttemptAt?: string | null;
      sentAt?: string | null;
    }
  ) => Promise<void>;
  sendPlatformMail: (mail: {
    to: string;
    subject: string;
    html: string;
    text: string;
    purpose: 'alert';
  }) => Promise<SendMailResult>;
  sendLegacyWorkspaceMail?: (payload: OutboxDispatchPayload) => Promise<{
    delivered: boolean;
    provider?: string;
    error?: string;
  }>;
  recordRecipientOutcome?: (
    recipientId: string | null,
    outcome: { ok: boolean; hardFailure?: boolean; error?: string }
  ) => Promise<void>;
  maxInlineAttempts?: number;
  retryDelayMs?: (attempt: number) => number;
}

export function defaultSupabasePipelineDeps(admin: ReturnType<typeof createAdminClient>): DeliveryPipelineDeps {
  return {
    async reserveOutboxRow(payload) {
      const { data: inserted, error } = await admin
        .from('notification_deliveries')
        .upsert(
          {
            workspace_id: payload.workspaceId,
            campaign_id: payload.campaignId,
            thread_id: payload.threadId,
            message_id: payload.messageId,
            recipient_id:
              payload.recipientId && !payload.recipientId.startsWith('legacy_')
                ? payload.recipientId
                : null,
            recipient_email: payload.recipientEmail,
            category: payload.category,
            purpose: payload.purpose,
            status: 'queued',
            attempts: 0,
            payload_json: {
              subject: payload.subject,
              html: payload.html,
              text: payload.text,
              leadEmail: payload.leadEmail,
              detectedIntent: payload.detectedIntent,
              preferredAccountId: payload.preferredAccountId || null,
            },
            dedupe_key: payload.dedupeKey,
          },
          { onConflict: 'dedupe_key', ignoreDuplicates: true }
        )
        .select('id')
        .maybeSingle();

      if (error) {
        // Fallback when migration 048 is not yet applied
        return { inserted: true, rowId: `mem_${payload.dedupeKey}` };
      }
      if (!inserted?.id) {
        return { inserted: false, rowId: '' };
      }
      return { inserted: true, rowId: inserted.id };
    },
    async countRecentSentForRecipient(recipientEmail, sinceIso) {
      const { count, error } = await admin
        .from('notification_deliveries')
        .select('id', { count: 'exact', head: true })
        .eq('recipient_email', normalizeRecipientEmail(recipientEmail))
        .eq('status', 'sent')
        .gte('created_at', sinceIso);
      if (error) return 0;
      return count ?? 0;
    },
    async updateOutboxRow(rowId, patch) {
      if (!rowId || rowId.startsWith('mem_')) return;
      const nowIso = new Date().toISOString();
      const basePatch = {
        attempts: patch.attempts,
        ...(patch.provider !== undefined ? { provider: patch.provider } : {}),
        ...(patch.providerMessageId !== undefined
          ? { provider_message_id: patch.providerMessageId }
          : {}),
        ...(patch.lastError !== undefined ? { last_error: patch.lastError } : {}),
        ...(patch.nextAttemptAt !== undefined ? { next_attempt_at: patch.nextAttemptAt } : {}),
        ...(patch.sentAt !== undefined ? { sent_at: patch.sentAt } : {}),
      };
      const { error: updErr } = await admin
        .from('notification_deliveries')
        .update({
          status: patch.status,
          updated_at: nowIso,
          ...basePatch,
        })
        .eq('id', rowId);

      // Tolerate pre-hardened 048 schema (missing updated_at 42703 or old CHECK constraint 23514 for 'sending')
      if (isOlderSchemaError(updErr)) {
        await admin
          .from('notification_deliveries')
          .update({
            status: patch.status === 'sending' ? 'queued' : patch.status,
            ...basePatch,
          })
          .eq('id', rowId);
      }
    },
    async sendPlatformMail(mail) {
      return sendMailDetailed({
        to: mail.to,
        fromName: 'ScalePods',
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
        purpose: mail.purpose,
      });
    },
    async sendLegacyWorkspaceMail(payload) {
      return sendViaWorkspaceInbox({
        workspaceId: payload.workspaceId,
        preferredAccountId: payload.preferredAccountId,
        toEmail: payload.recipientEmail,
        subject: payload.subject,
        htmlBody: payload.html,
        textBody: payload.text,
      });
    },
    async recordRecipientOutcome(recipientId, outcome) {
      await recordRecipientDeliveryOutcome(admin, recipientId, outcome);
    },
    maxInlineAttempts: MAX_DELIVERY_ATTEMPTS,
    retryDelayMs: (attempt) => attempt * 400,
  };
}

export async function runNotificationDeliveryPipeline(
  payload: OutboxDispatchPayload,
  deps: DeliveryPipelineDeps,
  opts: { isPlatformMailConfigured?: boolean } = {}
): Promise<{
  status: 'duplicate' | 'sent' | 'throttled' | 'failed' | 'ambiguous' | 'skipped';
  attempts: number;
  provider?: string | null;
  error?: string;
}> {
  const reservation = await deps.reserveOutboxRow(payload);
  if (!reservation.inserted) {
    return { status: 'duplicate', attempts: 0 };
  }

  if (payload.recipientEmail.toLowerCase().endsWith('.internal')) {
    const skipReason = 'Suppressed synthetic .internal recipient';
    await deps.updateOutboxRow(reservation.rowId, {
      status: 'skipped',
      attempts: 0,
      lastError: skipReason,
      nextAttemptAt: null,
    });
    return { status: 'skipped', attempts: 0, error: skipReason };
  }

  const sinceIso = new Date(Date.now() - 3_600_000).toISOString();
  const recentCount = await deps.countRecentSentForRecipient(payload.recipientEmail, sinceIso);
  if (recentCount >= ALERT_HOURLY_LIMIT_PER_RECIPIENT) {
    await deps.updateOutboxRow(reservation.rowId, {
      status: 'throttled',
      attempts: 0,
      lastError: `Exceeded ${ALERT_HOURLY_LIMIT_PER_RECIPIENT} alerts/hour limit`,
      nextAttemptAt: null,
    });
    return { status: 'throttled', attempts: 0, error: `Exceeded ${ALERT_HOURLY_LIMIT_PER_RECIPIENT} alerts/hour limit` };
  }

  const platformConfigured = opts.isPlatformMailConfigured ?? mailConfigured();
  if (!platformConfigured && deps.sendLegacyWorkspaceMail) {
    await deps.updateOutboxRow(reservation.rowId, {
      status: 'sending',
      attempts: 1,
    });
    const legacy = await deps.sendLegacyWorkspaceMail(payload);
    const status = legacy.delivered ? 'sent' : 'failed';
    await deps.updateOutboxRow(reservation.rowId, {
      status,
      attempts: 1,
      provider: legacy.provider || 'workspace_inbox',
      lastError: legacy.error || null,
      sentAt: legacy.delivered ? new Date().toISOString() : null,
    });
    return {
      status,
      attempts: 1,
      provider: legacy.provider || 'workspace_inbox',
      error: legacy.error,
    };
  }

  const maxAttempts = deps.maxInlineAttempts ?? MAX_DELIVERY_ATTEMPTS;
  let lastRes: SendMailResult | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    await deps.updateOutboxRow(reservation.rowId, {
      status: 'sending',
      attempts: attempt,
    });
    lastRes = await deps.sendPlatformMail({
      to: payload.recipientEmail,
      subject: payload.subject,
      html: payload.html,
      text: payload.text,
      purpose: 'alert',
    });

    if (lastRes.ok) {
      await deps.updateOutboxRow(reservation.rowId, {
        status: 'sent',
        attempts: attempt,
        provider: lastRes.provider,
        providerMessageId: lastRes.messageId,
        lastError: null,
        nextAttemptAt: null,
        sentAt: new Date().toISOString(),
      });
      await deps.recordRecipientOutcome?.(payload.recipientId, { ok: true });
      return { status: 'sent', attempts: attempt, provider: lastRes.provider };
    }

    if (lastRes.ambiguous) {
      await deps.updateOutboxRow(reservation.rowId, {
        status: 'ambiguous',
        attempts: attempt,
        provider: lastRes.provider,
        providerMessageId: lastRes.messageId,
        lastError: lastRes.error || 'Ambiguous post-DATA timeout',
        nextAttemptAt: null,
      });
      return {
        status: 'ambiguous',
        attempts: attempt,
        provider: lastRes.provider,
        error: lastRes.error,
      };
    }

    if (attempt < maxAttempts) {
      const delay = deps.retryDelayMs ? deps.retryDelayMs(attempt) : attempt * 400;
      if (delay > 0) await new Promise((r) => setTimeout(r, delay));
    }
  }

  const nextBackoffMs = 5 * 60_000;
  await deps.updateOutboxRow(reservation.rowId, {
    status: 'failed',
    attempts: maxAttempts,
    provider: lastRes?.provider || null,
    providerMessageId: lastRes?.messageId || null,
    lastError: lastRes?.error || 'Delivery failed after retries',
    nextAttemptAt: new Date(Date.now() + nextBackoffMs).toISOString(),
  });
  await deps.recordRecipientOutcome?.(payload.recipientId, {
    ok: false,
    hardFailure: Boolean(lastRes?.hardFailure),
    error: lastRes?.error,
  });

  return {
    status: 'failed',
    attempts: maxAttempts,
    provider: lastRes?.provider || null,
    error: lastRes?.error,
  };
}

function scheduleBackgroundDelivery(task: () => Promise<void>) {
  try {
    after(task);
  } catch {
    // Outside Next.js request scope (e.g. unit test / standalone worker): detach cleanly without throwing
    void task().catch((err) => {
      console.warn('[reply-notifications] detached background alert error:', err?.message || err);
    });
  }
}

export const STALE_INFLIGHT_MS = 5 * 60_000;
/** An alert older than this is history: sending "you got a reply" days late only confuses. */
export const MAX_ALERT_AGE_MS = 24 * 3_600_000;

/**
 * Pure recovery decision for rows stuck in 'queued' or 'sending' beyond timeout:
 * - anything older than MAX_ALERT_AGE_MS -> 'ambiguous': never sent late.
 * - 'queued' with no attempt yet -> 'failed' due immediately so cron retries cleanly.
 * - 'queued' with an attempt (how a database without the 'sending' status stores an in-flight
 *   send) -> 'ambiguous', because the email may already have gone out.
 * - 'sending' that may already have submitted post-DATA -> 'ambiguous' (never auto-resend) when attempts > 0.
 * - 'sending' with attempts === 0 (never started transport) -> 'failed' due immediately.
 */
export function classifyStaleDeliveryRecovery(row: {
  status: string;
  attempts: number;
  created_at?: string | null;
}): {
  nextStatus: 'failed' | 'ambiguous';
  nextAttemptAt: string | null;
  lastError: string;
} {
  const createdMs = row.created_at ? Date.parse(row.created_at) : NaN;
  if (Number.isFinite(createdMs) && Date.now() - createdMs > MAX_ALERT_AGE_MS) {
    return { nextStatus: 'ambiguous', nextAttemptAt: null, lastError: 'Not sent: this alert is more than a day old' };
  }
  if (Number(row.attempts || 0) > 0) {
    return {
      nextStatus: 'ambiguous',
      nextAttemptAt: null,
      lastError: 'Recovered stale in-flight delivery after worker timeout; manual review required to avoid duplicate sends',
    };
  }
  return {
    nextStatus: 'failed',
    nextAttemptAt: new Date().toISOString(),
    lastError: 'Recovered stale queued delivery after worker timeout',
  };
}

/** Set once this process has seen that notification_deliveries has no updated_at column. */
let deliveriesLackUpdatedAt = false;

export async function recoverStuckNotificationDeliveries(
  admin: ReturnType<typeof createAdminClient>,
  limit = 20
): Promise<{ recoveredRetryable: number; recoveredAmbiguous: number }> {
  const cutoffIso = new Date(Date.now() - STALE_INFLIGHT_MS).toISOString();
  const readStuck = (ageColumn: 'updated_at' | 'created_at') =>
    admin
      .from('notification_deliveries')
      .select('id, status, attempts, created_at')
      .in('status', ['queued', 'sending'])
      .lte(ageColumn, cutoffIso)
      .limit(limit);
  // Remembered, so a database without updated_at doesn't log an error on every tick.
  let { data: stuckRows, error } = await readStuck(deliveriesLackUpdatedAt ? 'created_at' : 'updated_at');
  if (isMissingColumn(error)) {
    deliveriesLackUpdatedAt = true;
    ({ data: stuckRows, error } = await readStuck('created_at'));
  }

  if (error || !stuckRows || stuckRows.length === 0) {
    return { recoveredRetryable: 0, recoveredAmbiguous: 0 };
  }

  let recoveredRetryable = 0;
  let recoveredAmbiguous = 0;
  const nowIso = new Date().toISOString();

  for (const row of stuckRows as Array<{ id: string; status: string; attempts: number; created_at?: string | null }>) {
    const decision = classifyStaleDeliveryRecovery(row);
    const save = (extra: Record<string, unknown>) =>
      admin
        .from('notification_deliveries')
        .update({
          status: decision.nextStatus,
          next_attempt_at: decision.nextAttemptAt,
          last_error: decision.lastError,
          ...extra,
        })
        .eq('id', row.id)
        .in('status', ['queued', 'sending']);
    let { error: updErr } = await save(deliveriesLackUpdatedAt ? {} : { updated_at: nowIso });
    if (isMissingColumn(updErr)) ({ error: updErr } = await save({}));

    if (!updErr) {
      if (decision.nextStatus === 'ambiguous') recoveredAmbiguous += 1;
      else recoveredRetryable += 1;
    }
  }

  return { recoveredRetryable, recoveredAmbiguous };
}

export async function retryDueNotificationDeliveries(limit = 20): Promise<{
  checked: number;
  retried: number;
  sent: number;
  failed: number;
  recoveredRetryable: number;
  recoveredAmbiguous: number;
}> {
  const admin = createAdminClient();
  const recovery = await recoverStuckNotificationDeliveries(admin, limit);
  const nowIso = new Date().toISOString();
  const { data: rows, error } = await admin
    .from('notification_deliveries')
    .select('id, recipient_id, recipient_email, attempts, payload_json')
    .eq('status', 'failed')
    .lt('attempts', MAX_DELIVERY_ATTEMPTS)
    .not('next_attempt_at', 'is', null)
    .lte('next_attempt_at', nowIso)
    .order('next_attempt_at', { ascending: true })
    .limit(limit);

  if (error || !rows || rows.length === 0) {
    return { checked: 0, retried: 0, sent: 0, failed: 0, ...recovery };
  }

  let sent = 0;
  let failed = 0;

  for (const row of rows as any[]) {
    const p = row.payload_json || {};
    if (!p.subject || !p.html) continue;

    const currentAttempt = Number(row.attempts || 0);
    const nextAttempt = currentAttempt + 1;
    const claimIso = new Date().toISOString();

    // Atomically transition to 'sending' and increment attempts BEFORE calling transport
    let claimRes = await admin
      .from('notification_deliveries')
      .update({ status: 'sending', attempts: nextAttempt, updated_at: claimIso })
      .eq('id', row.id)
      .eq('status', 'failed')
      .eq('attempts', currentAttempt)
      .select('id')
      .maybeSingle();

    if (isOlderSchemaError(claimRes.error)) {
      claimRes = await admin
        .from('notification_deliveries')
        .update({ attempts: nextAttempt })
        .eq('id', row.id)
        .eq('status', 'failed')
        .eq('attempts', currentAttempt)
        .select('id')
        .maybeSingle();
    }

    if (!claimRes.data?.id) {
      // Another worker already claimed this row
      continue;
    }

    const res = await sendMailDetailed({
      to: row.recipient_email,
      fromName: 'ScalePods',
      subject: p.subject,
      html: p.html,
      text: p.text,
      purpose: 'alert',
    });

    const finishIso = new Date().toISOString();
    const applyOutcomeUpdate = async (fields: Record<string, any>) => {
      const { error: uErr } = await admin
        .from('notification_deliveries')
        .update({ ...fields, updated_at: finishIso })
        .eq('id', row.id);
      if (isOlderSchemaError(uErr)) {
        await admin.from('notification_deliveries').update(fields).eq('id', row.id);
      }
    };

    if (res.ok) {
      sent++;
      await applyOutcomeUpdate({
        status: 'sent',
        attempts: nextAttempt,
        provider: res.provider,
        provider_message_id: res.messageId,
        last_error: null,
        next_attempt_at: null,
        sent_at: finishIso,
      });
      await recordRecipientDeliveryOutcome(admin, row.recipient_id, { ok: true });
    } else if (res.ambiguous) {
      await applyOutcomeUpdate({
        status: 'ambiguous',
        attempts: nextAttempt,
        provider: res.provider,
        provider_message_id: res.messageId,
        last_error: res.error || 'Ambiguous post-DATA timeout',
        next_attempt_at: null,
      });
    } else {
      failed++;
      const exhausted = nextAttempt >= MAX_DELIVERY_ATTEMPTS;
      await applyOutcomeUpdate({
        status: 'failed',
        attempts: nextAttempt,
        provider: res.provider,
        provider_message_id: res.messageId,
        last_error: res.error || 'Retry failed',
        next_attempt_at: exhausted ? null : new Date(Date.now() + 10 * 60_000).toISOString(),
      });
      await recordRecipientDeliveryOutcome(admin, row.recipient_id, {
        ok: false,
        hardFailure: res.hardFailure,
        error: res.error,
      });
    }
  }

  return { checked: rows.length, retried: rows.length, sent, failed, ...recovery };
}

const ACCOUNT_ERROR_COOLDOWN_MS = 24 * 3_600_000;

/**
 * Pure 24h rolling dedupe rule for disconnect alerts:
 * Max 1 alert per account per 24h UNLESS the account reconnected after the previous alert.
 */
export function shouldSuppressAccountErrorAlert(opts: {
  lastAlertSentAt: string | null;
  lastConnectedAt: string | null;
  nowMs?: number;
}): boolean {
  if (!opts.lastAlertSentAt) return false;
  const alertMs = Date.parse(opts.lastAlertSentAt);
  if (!Number.isFinite(alertMs)) return false;

  const nowMs = opts.nowMs ?? Date.now();
  if (nowMs - alertMs >= ACCOUNT_ERROR_COOLDOWN_MS) {
    return false;
  }

  if (opts.lastConnectedAt) {
    const connMs = Date.parse(opts.lastConnectedAt);
    if (Number.isFinite(connMs) && connMs > alertMs) {
      return false;
    }
  }

  return true;
}

/**
 * The timezone for the times in an alert: the campaign's, else the workspace owner's own, else
 * the newest campaign's. The workspace itself has no timezone setting.
 */
export async function resolveAlertTimezone(
  admin: ReturnType<typeof createAdminClient>,
  workspaceId: string,
  campaignTimezone?: string | null
): Promise<string> {
  if (campaignTimezone) return campaignTimezone;
  try {
    const { data: ws } = await admin.from('workspaces').select('owner_id').eq('id', workspaceId).maybeSingle();
    const ownerId = (ws as { owner_id?: string | null } | null)?.owner_id;
    if (ownerId) {
      const { data: profile } = await admin
        .from('user_profiles')
        .select('default_timezone')
        .eq('user_id', ownerId)
        .maybeSingle();
      const own = (profile as { default_timezone?: string | null } | null)?.default_timezone;
      if (own) return own;
    }
    const { data: camp } = await admin
      .from('campaigns')
      .select('timezone')
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    return (camp as { timezone?: string | null } | null)?.timezone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export async function evaluateAndNotifyAccountError(params: {
  workspaceId: string;
  accountId: string;
  accountEmail?: string | null;
  reason: string;
  previousConnectionStatus?: string | null;
  lastConnectedAt?: string | null;
}): Promise<{ triggered: boolean; notifiedCount: number; suppressed?: boolean }> {
  try {
    const admin = createAdminClient();
    const settings = await getWorkspaceNotificationSettings(params.workspaceId);
    const { recipients } = await resolveRecipients(
      params.workspaceId,
      null,
      'disconnect',
      settings
    );
    if (recipients.length === 0) {
      return { triggered: false, notifiedCount: 0 };
    }

    // Rolling 24h dedupe check unless account reconnected after last alert
    const since24hIso = new Date(Date.now() - ACCOUNT_ERROR_COOLDOWN_MS).toISOString();
    const { data: recentAlert } = await admin
      .from('notification_deliveries')
      .select('created_at')
      .eq('workspace_id', params.workspaceId)
      .eq('category', 'disconnect')
      .ilike('dedupe_key', `acct_err:${params.accountId}:%`)
      .neq('status', 'skipped')
      .gte('created_at', since24hIso)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const lastAlertSentAt = recentAlert?.created_at || null;
    const effectiveLastConnectedAt =
      params.previousConnectionStatus === 'connected' ? params.lastConnectedAt || null : null;

    if (
      shouldSuppressAccountErrorAlert({
        lastAlertSentAt,
        lastConnectedAt: effectiveLastConnectedAt,
      })
    ) {
      return { triggered: false, notifiedCount: 0, suppressed: true };
    }

    const timezone = await resolveAlertTimezone(admin, params.workspaceId);
    const appBaseUrl = resolveAlertAppBaseUrl();
    const pipelineDeps = defaultSupabasePipelineDeps(admin);
    const cycleMarker = effectiveLastConnectedAt
      ? `reconn_${Date.parse(effectiveLastConnectedAt)}`
      : `day_${new Date().toISOString().slice(0, 10)}`;
    const safeAcctEmail = params.accountEmail || params.accountId;

    const payloads: OutboxDispatchPayload[] = recipients.map((rec) => {
      const stopToken = createStopAlertsToken({
        recipientId: rec.id,
        workspaceId: params.workspaceId,
        email: rec.email,
      });
      const stopAlertsUrl = `${appBaseUrl}/api/email/notifications/unsubscribe?token=${encodeURIComponent(stopToken)}`;
      const rendered = renderReplyAlertEmail({
        workspaceId: params.workspaceId,
        category: 'disconnect',
        leadName: safeAcctEmail,
        leadEmail: safeAcctEmail,
        campaignName: 'Sending Inbox Health Alert',
        detectedIntent: 'needs_reconnect',
        aiSummary: `Inbox ${safeAcctEmail} disconnected or encountered an authentication error and was paused.`,
        receivedAt: new Date().toISOString(),
        timezone,
        replySubject: `Inbox error: ${safeAcctEmail} needs reconnect`,
        replyBodyText: `Sending account ${safeAcctEmail} paused automatically due to error:\n\n${params.reason}\n\nOpen Email Accounts in ScalePods to reconnect it cleanly.`,
        stopAlertsUrl,
      });

      return {
        workspaceId: params.workspaceId,
        campaignId: null,
        threadId: null,
        messageId: `acct_err_${params.accountId}_${cycleMarker}`,
        recipientId: rec.id,
        recipientEmail: rec.email,
        category: 'disconnect',
        purpose: 'alert',
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        leadEmail: safeAcctEmail,
        detectedIntent: 'needs_reconnect',
        dedupeKey: `acct_err:${params.accountId}:${cycleMarker}:${rec.email}`,
      };
    });

    scheduleBackgroundDelivery(async () => {
      for (const payload of payloads) {
        await runNotificationDeliveryPipeline(payload, pipelineDeps).catch(() => undefined);
      }
    });

    return { triggered: true, notifiedCount: payloads.length };
  } catch (err: any) {
    console.warn('[reply-notifications] evaluateAndNotifyAccountError non-fatal:', err?.message);
    return { triggered: false, notifiedCount: 0 };
  }
}

/**
 * Tells the workspace's alert recipients that a webhook was switched off after it kept failing.
 * Uses the same recipients as inbox disconnect alerts (workspace health). Never throws.
 */
export async function notifyWebhookAutoPaused(params: {
  workspaceId: string;
  webhookId: string;
  webhookName: string;
  webhookHost: string;
  failures: number;
  lastStatus: number | null;
}): Promise<{ triggered: boolean; notifiedCount: number }> {
  try {
    const admin = createAdminClient();
    const settings = await getWorkspaceNotificationSettings(params.workspaceId);
    const { recipients } = await resolveRecipients(params.workspaceId, null, 'disconnect', settings);
    if (recipients.length === 0) {
      return { triggered: false, notifiedCount: 0 };
    }

    const timezone = await resolveAlertTimezone(admin, params.workspaceId);
    const appBaseUrl = resolveAlertAppBaseUrl();
    const pipelineDeps = defaultSupabasePipelineDeps(admin);
    const dayMarker = new Date().toISOString().slice(0, 10);
    const name = sanitizeNotificationHeaderText(params.webhookName, 80) || 'Webhook';
    const host = sanitizeNotificationHeaderText(params.webhookHost, 120) || 'unknown host';
    const lastResult = params.lastStatus ? `HTTP ${params.lastStatus}` : 'no response';

    const payloads: OutboxDispatchPayload[] = recipients.map((rec) => {
      const stopToken = createStopAlertsToken({
        recipientId: rec.id,
        workspaceId: params.workspaceId,
        email: rec.email,
      });
      const stopAlertsUrl = `${appBaseUrl}/api/email/notifications/unsubscribe?token=${encodeURIComponent(stopToken)}`;
      const rendered = renderReplyAlertEmail({
        workspaceId: params.workspaceId,
        category: 'disconnect',
        leadName: name,
        leadEmail: host,
        campaignName: 'Webhook paused',
        detectedIntent: 'webhook_paused',
        aiSummary: `Webhook "${name}" (${host}) failed ${params.failures} times in a row over more than a day, so it was turned off.`,
        receivedAt: new Date().toISOString(),
        timezone,
        replySubject: `Webhook paused: ${name}`,
        replyBodyText: `Your webhook "${name}" sending to ${host} failed ${params.failures} times in a row (last result: ${lastResult}), so ScalePods turned it off and stopped sending events to it.\n\nFix the receiving end, then open Settings > Webhooks & API in ScalePods, press Test, and turn it back on.`,
        stopAlertsUrl,
      });

      return {
        workspaceId: params.workspaceId,
        campaignId: null,
        threadId: null,
        messageId: `webhook_paused_${params.webhookId}_${dayMarker}`,
        recipientId: rec.id,
        recipientEmail: rec.email,
        category: 'disconnect',
        purpose: 'alert',
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        leadEmail: host,
        detectedIntent: 'webhook_paused',
        dedupeKey: `webhook_paused:${params.webhookId}:${dayMarker}:${rec.email}`,
      };
    });

    scheduleBackgroundDelivery(async () => {
      for (const payload of payloads) {
        await runNotificationDeliveryPipeline(payload, pipelineDeps).catch(() => undefined);
      }
    });

    return { triggered: true, notifiedCount: payloads.length };
  } catch (err: any) {
    console.warn('[reply-notifications] notifyWebhookAutoPaused non-fatal:', err?.message);
    return { triggered: false, notifiedCount: 0 };
  }
}

export async function evaluateAndNotifyInboundReply(params: {
  workspaceId: string;
  messageKey: string;
  preferredAccountId?: string | null;
  campaignId?: string | null;
  campaignName?: string | null;
  prospectName?: string | null;
  prospectEmail: string;
  detectedIntent?: string | null;
  aiSummary?: string | null;
  snippet: string;
  subject?: string | null;
  headers?: Record<string, string | string[] | undefined> | null;
  threadKey: string;
}): Promise<{
  triggered: boolean;
  category: string | null;
  status: string;
  notifyEmail?: string;
  logId?: string;
}> {
  try {
    if (
      isSystemOrBounceInbound({
        fromEmail: params.prospectEmail,
        subject: params.subject,
        headers: params.headers,
      })
    ) {
      return { triggered: false, category: null, status: 'skipped_system_or_bounce' };
    }

    const admin = createAdminClient();
    const settings = await getWorkspaceNotificationSettings(params.workspaceId);
    const category = inferInboundNotificationCategory(params.detectedIntent);

    const { recipients } = await resolveRecipients(
      params.workspaceId,
      params.campaignId,
      category,
      settings
    );

    if (recipients.length === 0) {
      return { triggered: false, category: null, status: 'skipped_disabled' };
    }

    // Enrich template context non-fatally
    const [campRes, msgRes, leadRes] = await Promise.all([
      params.campaignId
        ? admin.from('campaigns').select('name, timezone').eq('id', params.campaignId).maybeSingle()
        : Promise.resolve({ data: null as any }),
      admin
        .from('messages')
        .select('id, subject, body_text, received_at, step_order')
        .eq('workspace_id', params.workspaceId)
        .eq('thread_key', params.threadKey)
        .eq('direction', 'inbound')
        .order('received_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      admin
        .from('leads')
        .select('first_name, last_name, company, job_title')
        .eq('workspace_id', params.workspaceId)
        .ilike('email', escapeLikePattern(params.prospectEmail.trim()))
        .limit(1)
        .maybeSingle(),
    ]);

    const timezone = await resolveAlertTimezone(admin, params.workspaceId, (campRes.data as any)?.timezone);

    const campaignName = params.campaignName || (campRes.data as any)?.name || 'Outreach Campaign';
    const leadName =
      params.prospectName ||
      [leadRes.data?.first_name, leadRes.data?.last_name].filter(Boolean).join(' ') ||
      null;

    const appBaseUrl = resolveAlertAppBaseUrl();
    const pipelineDeps = defaultSupabasePipelineDeps(admin);

    const payloads: OutboxDispatchPayload[] = recipients.map((rec: NotificationRecipientRecord) => {
      const stopToken = createStopAlertsToken({
        recipientId: rec.id,
        workspaceId: params.workspaceId,
        email: rec.email,
      });
      const stopAlertsUrl = `${appBaseUrl}/api/email/notifications/unsubscribe?token=${encodeURIComponent(stopToken)}`;

      const rendered = renderReplyAlertEmail({
        workspaceId: params.workspaceId,
        category,
        leadName,
        leadEmail: params.prospectEmail,
        company: leadRes.data?.company || null,
        jobTitle: leadRes.data?.job_title || null,
        campaignName,
        stepOrder: (msgRes.data as any)?.step_order || null,
        detectedIntent: params.detectedIntent || category,
        aiSummary: params.aiSummary || null,
        receivedAt: msgRes.data?.received_at || new Date().toISOString(),
        timezone,
        replySubject: params.subject || msgRes.data?.subject || null,
        replyBodyText: msgRes.data?.body_text || params.snippet || '',
        threadKey: params.threadKey,
        messageId: msgRes.data?.id || params.messageKey,
        stopAlertsUrl,
      });

      return {
        workspaceId: params.workspaceId,
        campaignId: params.campaignId || null,
        threadId: params.threadKey,
        messageId: params.messageKey,
        recipientId: rec.id,
        recipientEmail: rec.email,
        category,
        purpose: 'alert',
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        leadEmail: params.prospectEmail,
        detectedIntent: params.detectedIntent || category,
        preferredAccountId: params.preferredAccountId,
        dedupeKey: `${params.messageKey}:${category}:${rec.email}`,
      };
    });

    // Non-blocking enqueue + delivery execution isolated from IMAP sync latency
    scheduleBackgroundDelivery(async () => {
      for (const payload of payloads) {
        try {
          const outcome = await runNotificationDeliveryPipeline(payload, pipelineDeps);
          if (outcome.status !== 'duplicate') {
            await admin
              .from('reply_notification_logs')
              .upsert(
                {
                  workspace_id: payload.workspaceId,
                  message_key: `${payload.messageId}:${payload.recipientEmail}`,
                  campaign_id: payload.campaignId,
                  lead_email: payload.leadEmail,
                  notify_email: payload.recipientEmail,
                  category: payload.category === 'disconnect' ? 'all' : payload.category,
                  detected_intent: payload.detectedIntent,
                  status:
                    outcome.status === 'sent'
                      ? 'sent'
                      : outcome.status === 'throttled' || outcome.status === 'skipped'
                      ? 'skipped_no_inbox'
                      : 'failed',
                  error_message: outcome.error || null,
                },
                { onConflict: 'workspace_id,message_key' }
              )
              .then(() => undefined, () => undefined);
          }
        } catch (err: any) {
          console.warn('[reply-notifications] outbox item failed cleanly:', err?.message);
        }
      }
    });

    return {
      triggered: true,
      category,
      status: 'queued',
      notifyEmail: payloads.map((p) => p.recipientEmail).join(', '),
    };
  } catch (outerErr: any) {
    console.warn('[reply-notifications] evaluateAndNotifyInboundReply non-fatal:', outerErr?.message);
    return { triggered: false, category: null, status: 'failed' };
  }
}

export async function sendTestReplyNotification(params: {
  workspaceId: string;
  notifyEmail: string;
}): Promise<{ delivered: boolean; fromEmail?: string; error?: string; provider?: string }> {
  const admin = createAdminClient();
  const appBaseUrl = resolveAlertAppBaseUrl();
  const cleanEmail = normalizeRecipientEmail(params.notifyEmail);

  const timezone = await resolveAlertTimezone(admin, params.workspaceId);

  const stopToken = createStopAlertsToken({
    recipientId: `test_${params.workspaceId}`,
    workspaceId: params.workspaceId,
    email: cleanEmail,
  });

  const rendered = renderReplyAlertEmail({
    workspaceId: params.workspaceId,
    category: 'test',
    isTest: true,
    leadName: 'Alex Rivera',
    leadEmail: 'alex@acme-example.com',
    company: 'Acme Global',
    jobTitle: 'VP of Revenue',
    campaignName: 'ScalePods Test Notification',
    stepOrder: 2,
    detectedIntent: 'interested',
    aiSummary: 'Interested in a 15-minute walkthrough this Thursday.',
    receivedAt: new Date().toISOString(),
    timezone,
    replySubject: 'Re: Quick question about outbound automation',
    replyBodyText:
      'Hi Sam,\n\nThanks for reaching out — we are evaluating outbound automation right now and would love to book a quick 15-minute walkthrough this Thursday afternoon.\n\nBest,\nAlex',
    threadKey: null,
    messageId: null,
    stopAlertsUrl: `${appBaseUrl}/api/email/notifications/unsubscribe?token=${encodeURIComponent(stopToken)}`,
  });

  const sendRes = await sendViaWorkspaceInbox({
    workspaceId: params.workspaceId,
    toEmail: cleanEmail,
    subject: rendered.subject,
    htmlBody: rendered.html,
    textBody: rendered.text,
  });

  await admin.from('reply_notification_logs').insert({
    workspace_id: params.workspaceId,
    message_key: `test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    lead_email: 'alex@acme-example.com',
    notify_email: cleanEmail,
    category: 'test',
    detected_intent: 'interested',
    status: sendRes.delivered ? 'sent' : 'skipped_no_inbox',
    error_message: sendRes.error || null,
  });

  // Also record in notification_deliveries outbox if migration 048 is present
  const isSynthetic = cleanEmail.endsWith('.internal');
  const testDeliveryRow = {
    workspace_id: params.workspaceId,
    recipient_email: cleanEmail,
    category: 'test',
    purpose: 'alert',
    status: isSynthetic ? 'skipped' : sendRes.delivered ? 'sent' : 'failed',
    provider: sendRes.provider || null,
    attempts: isSynthetic ? 0 : 1,
    last_error: isSynthetic
      ? 'Suppressed synthetic .internal recipient'
      : sendRes.delivered
      ? null
      : sendRes.error || 'Delivery failed',
    payload_json: {
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      leadEmail: 'alex@acme-example.com',
    },
    dedupe_key: `test:${params.workspaceId}:${cleanEmail}:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
    sent_at: !isSynthetic && sendRes.delivered ? new Date().toISOString() : null,
  };
  const { error: tdErr } = await admin
    .from('notification_deliveries')
    .insert({ ...testDeliveryRow, updated_at: new Date().toISOString() });
  if (isMissingColumn(tdErr)) {
    await admin
      .from('notification_deliveries')
      .insert(testDeliveryRow)
      .then(() => {}, () => {});
  }

  return sendRes;
}
