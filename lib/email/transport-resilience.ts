import { createAdminClient } from './supabase/admin';
import { recordAuditLog } from './audit-log';
import { dispatchWebhookNonBlocking } from './supabase-webhooks';
import {
  CampaignScheduleConfig,
  isWithinCampaignWindow,
  nextValidGlobalWindowStart,
} from './schedule-engine';
import { evaluateAndEnforceCampaignBounceGuard, evaluateAndEnforceInboxBounceGuard } from './bounce-guard';

export type TransportErrorCategory =
  | 'auth_permanent'
  | 'oauth_unauthorized_401'
  | 'transient'
  | 'hard_bounce_5xx'
  | 'other_permanent';

export function sanitizeTransportError(errOrMsg: any): string {
  const raw =
    typeof errOrMsg === 'string'
      ? errOrMsg
      : [
          errOrMsg?.code ? `[${errOrMsg.code}]` : '',
          errOrMsg?.responseCode ? `(${errOrMsg.responseCode})` : '',
          errOrMsg?.message || errOrMsg?.response || '',
        ]
          .filter(Boolean)
          .join(' ');

  return (
    raw
      .replace(/ya29\.[A-Za-z0-9._-]+/g, '[REDACTED_OAUTH_TOKEN]')
      .replace(/1\/\/[A-Za-z0-9._-]+/g, '[REDACTED_REFRESH_TOKEN]')
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
      .replace(/(refresh_token|access_token|client_secret|password|pass)=([^&\s]+)/gi, '$1=[REDACTED]')
      .trim()
      .slice(0, 360) || 'Unknown transport error'
  );
}

const GOOGLE_RATE_LIMIT_REASONS = new Set([
  'ratelimitexceeded',
  'userratelimitexceeded',
  'dailylimitexceeded',
  'quotaexceeded',
  'resource_exhausted',
]);

function collectGoogleErrorReasons(err: any): string[] {
  const out: string[] = [];
  const data = err?.response?.data?.error;
  const lists = [err?.errors, data?.errors, data?.details];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (item?.reason) out.push(String(item.reason).toLowerCase());
    }
  }
  if (data?.status) out.push(String(data.status).toLowerCase());
  return out;
}

export function classifyTransportError(err: any): TransportErrorCategory {
  if (!err) return 'other_permanent';

  const status = Number(err?.status || err?.response?.status || err?.code || 0);
  const responseCode = Number(err?.responseCode || 0);
  const codeStr = String(err?.code || '').toUpperCase();
  const dataErr = String(err?.response?.data?.error || '').toLowerCase();
  const dataDesc = String(err?.response?.data?.error_description || '').toLowerCase();
  const msg = `${err?.message || ''} ${err?.response?.data?.error?.message || ''} ${err?.response || ''}`.toLowerCase();
  const combined = `${codeStr.toLowerCase()} ${status} ${responseCode} ${dataErr} ${dataDesc} ${msg}`;

  const reasons = collectGoogleErrorReasons(err);
  const isSmtpReply = responseCode >= 400;

  // 0. Gmail API answers quota / rate-limit problems with HTTP 403. These are
  // temporary and must never be treated as a revoked mailbox (which pauses the inbox).
  if (
    reasons.some((r) => GOOGLE_RATE_LIMIT_REASONS.has(r)) ||
    (status === 403 &&
      /rate ?limit|quota exceeded|daily limit|sending limit|too many requests/.test(combined))
  ) {
    return 'transient';
  }

  // 0b. Microsoft (Outlook.com / Microsoft 365) daily sending limit reached: the mailbox
  // is fine and the lead is fine, so retry later. Without this, "5.2.0" would read as a
  // hard bounce and wrongly mark the lead.
  if (
    combined.includes('submissionquotaexceeded') ||
    combined.includes('erroroutboundsubmissionquota') ||
    combined.includes('exceeded the sending limit') ||
    combined.includes('messagesubmissionquota') ||
    combined.includes('errorexceededmessagelimit')
  ) {
    return 'transient';
  }

  // 0c. Microsoft has blocked the mailbox from sending (flagged as spam, or the account
  // needs to be verified on outlook.com). This is about the inbox, not the recipient:
  // pause the inbox instead of marking the lead as bounced.
  if (
    combined.includes('outboundspamexception') ||
    combined.includes('5.7.520') ||
    combined.includes('erroraccountsuspend') ||
    combined.includes('mailboxnotenabledforrestapi')
  ) {
    return 'auth_permanent';
  }

  // 1. Permanent OAuth / SMTP / IMAP auth failures (must reconnect)
  if (
    err?.code === 'MAIL_HOST_BLOCKED' ||
    err?.name === 'GoogleReconnectRequiredError' ||
    err?.name === 'MicrosoftReconnectRequiredError' ||
    err?.code === 'needs_reconnect' ||
    dataErr === 'invalid_grant' ||
    dataErr === 'invalid_client' ||
    dataErr === 'unauthorized_client' ||
    combined.includes('invalid_grant') ||
    combined.includes('token has been expired or revoked') ||
    combined.includes('insufficient permission') ||
    combined.includes('insufficient authentication scopes') ||
    combined.includes('insufficient_scope') ||
    combined.includes('access_denied') ||
    codeStr === 'EAUTH' ||
    responseCode === 535 ||
    responseCode === 534 ||
    /\b535\b|\b5\.7\.8\b|\b534\b/.test(combined) ||
    combined.includes('authenticationfailed') ||
    combined.includes('authentication failed') ||
    combined.includes('invalid credentials') && status === 403 ||
    combined.includes('username and password not accepted') ||
    status === 403
  ) {
    return 'auth_permanent';
  }

  // 2. Unexpected 401 from Gmail API (triggers single forced token refresh before failing).
  // Text matches only count when this is not an SMTP reply: a recipient server saying
  // "550 5.7.1 unauthorized sender" is about that message, not about our mailbox login.
  if (
    status === 401 ||
    /\b401\b/.test(String(err?.status || '')) ||
    (!isSmtpReply && (combined.includes('unauthorized') || combined.includes('invalid credentials')))
  ) {
    return 'oauth_unauthorized_401';
  }

  // 3. Transient transport & throttling errors (retry with window-safe exponential backoff)
  if (
    [421, 429, 450, 451, 452, 502, 503, 504].includes(status) ||
    [421, 450, 451, 452].includes(responseCode) ||
    ['ETIMEDOUT', 'ECONNRESET', 'ESOCKET', 'EAI_AGAIN', 'ENOTFOUND', 'ECONNREFUSED', 'EPIPE'].includes(codeStr) ||
    /\b(421|429|450|451|502|503|504)\b/.test(combined) ||
    /\b4\.[0-7]\.\d+\b/.test(combined) ||
    /etimedout|econnreset|esocket|eai_again|enotfound|econnrefused|rate limit|ratelimit|too many requests|quota exceeded|user-rate limit|temporarily unavailable|try again later|socket hang up|connection timeout|timed out/.test(
      combined
    )
  ) {
    return 'transient';
  }

  // 4a. Recipient mailbox full (552 / 5.2.2) is not a bad address: fail this send
  // without marking the lead as hard-bounced.
  if (responseCode === 552 || /\b5\.2\.2\b/.test(combined) || /mailbox (is )?full|over quota|exceeded storage/.test(combined)) {
    return 'other_permanent';
  }

  // 4. Permanent SMTP 5xx hard recipient rejections (550/551/553/554 or 5.x.x)
  if (
    [550, 551, 553, 554].includes(responseCode) ||
    /\b55[0134]\b|\b5\.[0-7]\.\d+\b/.test(combined) ||
    /user unknown|mailbox unavailable|no such user|does not exist|recipient address rejected|address not found/.test(
      combined
    )
  ) {
    return 'hard_bounce_5xx';
  }

  return 'other_permanent';
}

const BACKOFF_MINUTES_BY_ATTEMPT = [5, 15, 45];
export const MAX_TRANSIENT_DISPATCH_ATTEMPTS = 4;

export function computeWindowSafeBackoff(params: {
  nextRetryCount: number;
  now: Date;
  campaign: CampaignScheduleConfig;
}): {
  exhausted: boolean;
  delayMinutes: number;
  nextSendAt: Date | null;
} {
  if (params.nextRetryCount >= MAX_TRANSIENT_DISPATCH_ATTEMPTS) {
    return {
      exhausted: true,
      delayMinutes: 0,
      nextSendAt: null,
    };
  }

  const idx = Math.max(0, Math.min(BACKOFF_MINUTES_BY_ATTEMPT.length - 1, params.nextRetryCount - 1));
  const delayMinutes = BACKOFF_MINUTES_BY_ATTEMPT[idx];
  const candidate = new Date(params.now.getTime() + delayMinutes * 60_000);
  const nextSendAt = isWithinCampaignWindow(params.campaign, candidate)
    ? candidate
    : nextValidGlobalWindowStart(candidate, params.campaign);

  return {
    exhausted: false,
    delayMinutes,
    nextSendAt,
  };
}

export type BounceType = 'hard' | 'soft' | 'unknown';
export type BounceReasonCategory =
  | 'invalid_recipient'
  | 'mailbox_disabled'
  | 'policy_blocked'
  | 'bad_domain'
  | 'routing_error'
  | 'other';

export interface BounceClassificationDetails {
  bounceType: BounceType;
  bounceReason: BounceReasonCategory;
  smtpCode: string | null;
}

/**
 * Classifies SMTP / DSN enhanced status codes and error text into structured
 * bounce type (`hard` | `soft` | `unknown`) and reason category.
 */
export function classifyBounceDetails(params: {
  statusCode?: string | null;
  reasonText?: string | null;
  defaultType?: BounceType;
}): BounceClassificationDetails {
  const rawText = String(params.reasonText || '');
  const lower = rawText.toLowerCase();
  const codeFromText =
    rawText.match(/\b([45]\.\d+\.\d+)\b/)?.[1] ||
    rawText.match(/\b(55[0-4]|421|45[0-2])\b/)?.[1] ||
    null;
  const smtpCode = (params.statusCode ? String(params.statusCode).trim() : null) || codeFromText;
  const codeLower = (smtpCode || '').toLowerCase();

  // 1. Policy / Spam / Auth-alignment blocks (5.7.* hard, 4.7.* soft)
  if (/^5\.7\.\d+$/.test(codeLower) || /\b5\.7\.\d+\b/.test(lower)) {
    return { bounceType: 'hard', bounceReason: 'policy_blocked', smtpCode };
  }
  if (/^4\.7\.\d+$/.test(codeLower) || /\b4\.7\.\d+\b/.test(lower)) {
    return { bounceType: 'soft', bounceReason: 'policy_blocked', smtpCode };
  }

  // 2. Bad domain / DNS / Unrouteable domain (5.1.2, 5.4.4)
  if (
    codeLower === '5.1.2' ||
    codeLower === '5.4.4' ||
    /\b5\.(1\.2|4\.4)\b/.test(lower) ||
    /bad destination mailbox address|bad domain|domain not found|no mx|host unknown|nxdomain|unrouteable address/.test(
      lower
    )
  ) {
    return { bounceType: 'hard', bounceReason: 'bad_domain', smtpCode };
  }

  // 3. Routing / Relay / Network errors (5.4.3 hard, 4.4.* soft)
  if (codeLower === '5.4.3' || /^5\.4\.\d+$/.test(codeLower) || /\b5\.4\.3\b/.test(lower)) {
    return { bounceType: 'hard', bounceReason: 'routing_error', smtpCode };
  }
  if (/^4\.4\.\d+$/.test(codeLower) || /\b4\.4\.\d+\b/.test(lower) || /routing error|hop count|unable to route/.test(lower)) {
    return { bounceType: 'soft', bounceReason: 'routing_error', smtpCode };
  }

  // 4. Mailbox disabled / Mailbox full (5.2.1 hard, 5.2.2/4.2.2 soft)
  if (
    codeLower === '5.2.1' ||
    /\b5\.2\.1\b/.test(lower) ||
    /mailbox disabled|account disabled|mailbox inactive|user disabled/.test(lower)
  ) {
    return { bounceType: 'hard', bounceReason: 'mailbox_disabled', smtpCode };
  }
  if (
    codeLower === '5.2.2' ||
    codeLower === '4.2.2' ||
    /\b[45]\.2\.2\b/.test(lower) ||
    /mailbox full|over quota|quota exceeded for mailbox|insufficient system storage/.test(lower)
  ) {
    return { bounceType: 'soft', bounceReason: 'mailbox_disabled', smtpCode };
  }

  // 5. Invalid recipient (5.1.1, 5.1.3, 550 user unknown)
  if (
    codeLower === '5.1.1' ||
    codeLower === '5.1.3' ||
    /\b5\.1\.[13]\b/.test(lower) ||
    /user unknown|no such user|address not found|does not exist|invalid recipient|recipient address rejected|mailbox not found|mailbox unavailable/.test(
      lower
    )
  ) {
    return { bounceType: 'hard', bounceReason: 'invalid_recipient', smtpCode };
  }

  if (/policy|blocked|spam|blacklist|dmarc|spf|dkim/.test(lower)) {
    return {
      bounceType: codeLower.startsWith('4') ? 'soft' : params.defaultType || 'hard',
      bounceReason: 'policy_blocked',
      smtpCode,
    };
  }

  const inferredType: BounceType = codeLower.startsWith('4')
    ? 'soft'
    : codeLower.startsWith('5')
    ? 'hard'
    : params.defaultType || 'unknown';

  return { bounceType: inferredType, bounceReason: 'other', smtpCode };
}

export interface DsnBounceClassification {
  isBounce: boolean;
  severity: 'hard' | 'soft' | null;
  statusCode: string | null;
  bounceReason: BounceReasonCategory | null;
  recipientEmail: string | null;
  reason: string | null;
}

export function parseDsnBounceClassification(params: {
  from?: string | null;
  subject?: string | null;
  headers?: Record<string, string | undefined>;
  snippet?: string | null;
  bodyText?: string | null;
  bodyHtml?: string | null;
}): DsnBounceClassification {
  const fromLower = String(params.from || '').toLowerCase();
  const subLower = String(params.subject || '').toLowerCase();
  const hdrs: Record<string, string> = {};
  for (const [k, v] of Object.entries(params.headers || {})) {
    if (v) hdrs[k.toLowerCase()] = String(v);
  }

  const plainHtml = String(params.bodyHtml || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');
  const combinedBody = `${params.bodyText || ''}\n${plainHtml}\n${params.snippet || ''}`;
  const lowerBody = combinedBody.toLowerCase();

  const isBounceSender =
    fromLower.includes('mailer-daemon') ||
    fromLower.includes('postmaster') ||
    fromLower.includes('mail-daemon') ||
    fromLower.includes('delivery-subsystem');

  const isReportHeader =
    (hdrs['content-type'] || '').toLowerCase().includes('report-type=delivery-status') ||
    ((hdrs['auto-submitted'] || '').toLowerCase().includes('auto-replied') && isBounceSender);

  const isBounceSubject =
    subLower.includes('delivery status notification') ||
    subLower.includes('undelivered mail') ||
    subLower.includes('failure notice') ||
    subLower.includes('returned mail') ||
    subLower.includes('mail delivery failed') ||
    subLower.includes('message not delivered') ||
    subLower.includes('address not found') ||
    subLower.includes('delivery incomplete') ||
    subLower.includes('delayed mail');

  // Extract Final-Recipient / Original-Recipient / X-Failed-Recipients
  let recipientEmail: string | null = null;
  const failedHeader = hdrs['x-failed-recipients'] || '';
  const failedMatch = failedHeader.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  if (failedMatch) {
    recipientEmail = failedMatch[0].toLowerCase().trim();
  }
  if (!recipientEmail) {
    const dsnRecipMatch = combinedBody.match(
      /(?:final-recipient|original-recipient)\s*:\s*(?:rfc822\s*;\s*)?([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i
    );
    if (dsnRecipMatch) {
      recipientEmail = dsnRecipMatch[1].toLowerCase().trim();
    }
  }

  const statusFieldMatch = combinedBody.match(/\bStatus\s*:\s*([45]\.\d+\.\d+)\b/i);
  const enhanced5Match = combinedBody.match(/\b(5\.\d+\.\d+)\b/);
  const enhanced4Match = combinedBody.match(/\b(4\.\d+\.\d+)\b/);
  const smtp5Match = combinedBody.match(/\b(55[0-4])\b/);
  const smtp4Match = combinedBody.match(/\b(421|450|451|452)\b/);

  const statusCode =
    statusFieldMatch?.[1] ||
    enhanced4Match?.[1] ||
    enhanced5Match?.[1] ||
    smtp5Match?.[1] ||
    smtp4Match?.[1] ||
    null;

  const hasSoftIndicators =
    (statusFieldMatch && statusFieldMatch[1].startsWith('4.')) ||
    Boolean(enhanced4Match && !enhanced5Match && !smtp5Match) ||
    Boolean(smtp4Match && !enhanced5Match && !smtp5Match) ||
    /mailbox full|over quota|temporarily deferred|temporarily unavailable|try again later|quota exceeded for mailbox|insufficient system storage/.test(
      lowerBody
    );

  const hasHardIndicators =
    (statusFieldMatch && statusFieldMatch[1].startsWith('5.')) ||
    Boolean(enhanced5Match) ||
    Boolean(smtp5Match) ||
    /user unknown|no such user|address not found|does not exist|mailbox not found|mailbox unavailable|recipient address rejected|account disabled|invalid recipient/.test(
      lowerBody
    );

  const isBounce =
    isBounceSender ||
    isReportHeader ||
    isBounceSubject ||
    Boolean((statusFieldMatch || enhanced5Match || enhanced4Match) && recipientEmail);

  if (!isBounce) {
    return {
      isBounce: false,
      severity: null,
      statusCode: null,
      bounceReason: null,
      recipientEmail: null,
      reason: null,
    };
  }

  // Classify Soft vs Hard explicitly: explicit 4.x.x / mailbox-full stays soft unless an explicit 5.x.x hard code is present
  const baseSeverity: 'hard' | 'soft' =
    statusFieldMatch?.[1]?.startsWith('4.')
      ? 'soft'
      : statusFieldMatch?.[1]?.startsWith('5.')
      ? 'hard'
      : hasSoftIndicators && !enhanced5Match && !smtp5Match
      ? 'soft'
      : hasHardIndicators
      ? 'hard'
      : 'hard';

  const details = classifyBounceDetails({
    statusCode,
    reasonText: `${params.subject || ''} ${combinedBody.slice(0, 1200)}`,
    defaultType: baseSeverity,
  });
  const severity: 'hard' | 'soft' =
    details.bounceType === 'soft' ? 'soft' : details.bounceType === 'hard' ? 'hard' : baseSeverity;

  const snippetFirstLine = String(params.snippet || params.subject || 'Delivery Status Notification')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);

  return {
    isBounce: true,
    severity,
    statusCode: details.smtpCode || statusCode,
    bounceReason: details.bounceReason,
    recipientEmail,
    reason:
      severity === 'soft'
        ? `Soft bounce (${details.smtpCode || statusCode || '4.x.x'}): ${snippetFirstLine}`
        : `Hard bounce (${details.smtpCode || statusCode || '5.x.x'}): ${snippetFirstLine}`,
  };
}

export async function recordCampaignBounceEvent(params: {
  workspaceId: string;
  campaignId: string;
  campaignLeadId?: string | null;
  leadId?: string | null;
  emailAccountId?: string | null;
  leadEmail: string;
  senderEmail?: string | null;
  stepOrder?: number | null;
  bounceType: BounceType;
  bounceReason: BounceReasonCategory;
  smtpCode?: string | null;
  detail?: string | null;
  occurredAt?: string;
}): Promise<void> {
  try {
    const admin = createAdminClient();
    await admin.from('campaign_bounce_events').insert({
      workspace_id: params.workspaceId,
      campaign_id: params.campaignId,
      campaign_lead_id: params.campaignLeadId || null,
      lead_id: params.leadId || null,
      email_account_id: params.emailAccountId || null,
      lead_email: params.leadEmail.toLowerCase().trim(),
      sender_email: params.senderEmail || null,
      step_order: params.stepOrder || 1,
      bounce_type: params.bounceType,
      bounce_reason: params.bounceReason,
      smtp_code: params.smtpCode || null,
      detail: params.detail ? sanitizeTransportError(params.detail).slice(0, 360) : null,
      occurred_at: params.occurredAt || new Date().toISOString(),
    });
  } catch (err) {
    console.warn('[bounce-events] insert skipped:', (err as any)?.message || err);
  }
}

export async function recordHardBounceAndEnforceKillSwitch(params: {
  workspaceId: string;
  campaignId: string;
  campaignLeadId: string;
  leadId: string;
  leadEmail: string;
  emailAccountId?: string | null;
  senderEmail?: string | null;
  stepOrder?: number | null;
  smtpCode?: string | null;
  bounceReason?: BounceReasonCategory | null;
  bounceType?: BounceType | null;
  reason: string;
  nowIso?: string;
}): Promise<{
  inboxPaused: boolean;
  campaignPaused: boolean;
  consecutiveHardBounces: number;
}> {
  const admin = createAdminClient();
  const nowIso = params.nowIso || new Date().toISOString();
  const cleanEmail = params.leadEmail.toLowerCase().trim();
  const cleanReason = sanitizeTransportError(params.reason);
  const classified = classifyBounceDetails({
    statusCode: params.smtpCode,
    reasonText: params.reason,
    defaultType: 'hard',
  });
  const finalBounceType: BounceType = params.bounceType || classified.bounceType || 'hard';
  const finalBounceReason: BounceReasonCategory = params.bounceReason || classified.bounceReason;
  const finalSmtpCode = params.smtpCode || classified.smtpCode;

  // 1. Mark campaign_leads bounced & cancel pending follow-ups
  await admin
    .from('campaign_leads')
    .update({
      status: 'bounced',
      bounced_at: nowIso,
      next_send_at: null,
      dispatch_lock_until: null,
      last_error: cleanReason,
      last_dispatch_error: cleanReason,
      bounce_type: finalBounceType,
      bounce_reason: finalBounceReason,
      smtp_code: finalSmtpCode,
      updated_at: nowIso,
    })
    .eq('id', params.campaignLeadId)
    .eq('workspace_id', params.workspaceId);

  await recordCampaignBounceEvent({
    workspaceId: params.workspaceId,
    campaignId: params.campaignId,
    campaignLeadId: params.campaignLeadId,
    leadId: params.leadId,
    emailAccountId: params.emailAccountId,
    leadEmail: cleanEmail,
    senderEmail: params.senderEmail,
    stepOrder: params.stepOrder || 1,
    bounceType: finalBounceType,
    bounceReason: finalBounceReason,
    smtpCode: finalSmtpCode,
    detail: cleanReason,
    occurredAt: nowIso,
  });

  // 2. Mark underlying lead invalid workspace-wide so we never email dead address again
  if (params.leadId) {
    await admin
      .from('leads')
      .update({
        verification_status: 'invalid',
        verified_at: nowIso,
      })
      .eq('id', params.leadId)
      .eq('workspace_id', params.workspaceId);
  }

  // 3. Add recipient to workspace Global DNC Blocklist
  if (cleanEmail) {
    await admin.from('global_blocklist').upsert(
      {
        workspace_id: params.workspaceId,
        value: cleanEmail,
        type: 'email',
        reason: 'hard_bounce',
        resubscribed_at: null,
      },
      { onConflict: 'workspace_id,value' }
    );
  }

  dispatchWebhookNonBlocking(params.workspaceId, 'email.bounced', {
    lead_id: params.campaignLeadId,
    campaign_id: params.campaignId,
    email: cleanEmail,
    reason: cleanReason,
    timestamp: Date.now(),
  });

  let consecutiveHardBounces = 0;
  let inboxPaused = false;

  // 4. Increment inbox consecutive_hard_bounces & check Inbox Kill Switch (>= 3 consecutive OR >= 5% with >= 10 sends)
  if (params.emailAccountId) {
    const { data: acc } = await admin
      .from('email_accounts')
      .select('id, email, workspace_id, is_active, consecutive_hard_bounces')
      .eq('id', params.emailAccountId)
      .maybeSingle();

    if (acc) {
      consecutiveHardBounces = (acc.consecutive_hard_bounces || 0) + 1;
      await admin
        .from('email_accounts')
        .update({
          consecutive_hard_bounces: consecutiveHardBounces,
          updated_at: nowIso,
        })
        .eq('id', acc.id);

      if (consecutiveHardBounces >= 3 && acc.is_active) {
        const pauseReason = 'Auto-paused: hard bounce threshold exceeded';
        await admin
          .from('email_accounts')
          .update({
            is_active: false,
            status: 'paused',
            connection_status: 'paused',
            pause_reason: pauseReason,
            last_error: pauseReason,
            updated_at: nowIso,
          })
          .eq('id', acc.id);

        await recordAuditLog({
          workspaceId: params.workspaceId,
          action: 'email_account.auto_paused_hard_bounce',
          resourceType: 'email_account',
          resourceId: acc.id,
          metadata: {
            email: acc.email,
            consecutive_hard_bounces: consecutiveHardBounces,
            pause_reason: pauseReason,
          },
        });
        inboxPaused = true;
      } else {
        const inboxCheck = await evaluateAndEnforceInboxBounceGuard(acc.id, 5.0, 10);
        inboxPaused = inboxCheck.inboxPaused;
      }
    }
  }

  // 5. Check Campaign Bounce Kill Switch
  const campCheck = await evaluateAndEnforceCampaignBounceGuard(params.campaignId);

  return {
    inboxPaused,
    campaignPaused: campCheck.campaignPaused,
    consecutiveHardBounces,
  };
}
