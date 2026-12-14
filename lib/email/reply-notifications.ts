import { createAdminClient } from './supabase/admin';
import { getAppUrl } from './config';
import { buildInternalAccountRecord } from './supabase-dispatch';
import { ensureFreshGoogleAccessToken } from './google-auth';
import { sendEmailViaGmail } from './google';
import { sendEmailViaSmtp } from './smtp-imap';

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

function escapeHtml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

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
    notify_on_disconnect: row?.notify_on_disconnect ?? false,
    updated_at: row?.updated_at,
  };
}

export async function sendViaWorkspaceInbox(params: {
  workspaceId: string;
  preferredAccountId?: string | null;
  toEmail: string;
  subject: string;
  htmlBody: string;
}): Promise<{ delivered: boolean; fromEmail?: string; error?: string }> {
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
    // Prioritize real non-sandbox inboxes (e.g. Google OAuth / production SMTP) over @ethereal.email
    senderAccount =
      list.find(
        (a: any) =>
          !String(a.email || '').toLowerCase().endsWith('@ethereal.email') &&
          a.provider === 'google_oauth'
      ) ||
      list.find(
        (a: any) => !String(a.email || '').toLowerCase().endsWith('@ethereal.email')
      ) ||
      list[0] ||
      null;
  }

  if (!senderAccount) {
    return { delivered: false, error: 'No active connected email account available in workspace.' };
  }

  // Prevent test runs against reserved .internal synthetic domains from sending external bounces
  if (params.toEmail.toLowerCase().endsWith('.internal')) {
    return {
      delivered: true,
      fromEmail: senderAccount.email,
      error: 'Suppressed live SMTP/Gmail dispatch for .internal synthetic address.',
    };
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
  } else {
    await sendEmailViaSmtp({
      account: internalAccount,
      to: params.toEmail,
      subject: params.subject,
      body: params.htmlBody,
      isHtml: true,
    });
  }

  return { delivered: true, fromEmail: senderAccount.email };
}

function buildNotificationHtml(params: {
  categoryLabel: string;
  badgeColor: string;
  prospectName: string;
  prospectEmail: string;
  campaignName: string;
  detectedIntent: string;
  snippet: string;
  uniboxUrl: string;
}): string {
  return `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background:#09090b; color:#f4f4f5; padding:24px; border-radius:12px; border:1px solid #27272a; max-width:600px;">
  <div style="margin-bottom:16px;">
    <span style="display:inline-block; padding:4px 10px; border-radius:999px; font-size:11px; font-weight:600; background:${params.badgeColor}; color:#fff;">
      ${escapeHtml(params.categoryLabel)}
    </span>
  </div>
  <h2 style="margin:0 0 8px 0; font-size:18px; color:#ffffff;">New Reply Alert in ScalePods</h2>
  <p style="margin:0 0 16px 0; font-size:13px; color:#a1a1aa;">
    Campaign: <strong style="color:#ffffff;">${escapeHtml(params.campaignName || 'Outreach Campaign')}</strong> &middot;
    Intent: <strong style="color:#ffffff;">${escapeHtml(params.detectedIntent || 'unclassified')}</strong>
  </p>
  <div style="background:#111113; border:1px solid #27272a; border-radius:8px; padding:14px; margin-bottom:16px;">
    <div style="font-size:12px; color:#a1a1aa; margin-bottom:6px;">
      From: <strong style="color:#f4f4f5;">${escapeHtml(params.prospectName || params.prospectEmail)}</strong> (${escapeHtml(params.prospectEmail)})
    </div>
    <div style="font-size:13px; color:#e4e4e7; line-height:1.5; white-space:pre-wrap;">${escapeHtml(params.snippet)}</div>
  </div>
  <a href="${escapeHtml(params.uniboxUrl)}" style="display:inline-block; background:#2563eb; color:#ffffff; text-decoration:none; padding:10px 18px; border-radius:8px; font-size:13px; font-weight:600;">
    Open Thread in Unibox &rarr;
  </a>
</div>`.trim();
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
  snippet: string;
  threadKey: string;
}): Promise<{
  triggered: boolean;
  category: string | null;
  status: 'sent' | 'skipped_disabled' | 'skipped_no_email' | 'skipped_duplicate' | 'skipped_no_inbox' | 'failed';
  notifyEmail?: string;
  logId?: string;
}> {
  const admin = createAdminClient();
  const settings = await getWorkspaceNotificationSettings(params.workspaceId);

  const notifyEmail = (settings.notify_email || '').trim();
  if (!notifyEmail || !notifyEmail.includes('@')) {
    return { triggered: false, category: null, status: 'skipped_no_email' };
  }

  const category = resolveNotificationCategory(settings, params.detectedIntent);
  if (!category) {
    return { triggered: false, category: null, status: 'skipped_disabled', notifyEmail };
  }

  // Deduplication check before sending
  const { data: existingLog } = await admin
    .from('reply_notification_logs')
    .select('id')
    .eq('workspace_id', params.workspaceId)
    .eq('message_key', params.messageKey)
    .maybeSingle();

  if (existingLog) {
    return { triggered: false, category, status: 'skipped_duplicate', notifyEmail, logId: existingLog.id };
  }

  const categoryLabels: Record<string, { label: string; color: string }> = {
    positive: { label: 'Positive Reply Alert', color: '#059669' },
    negative: { label: 'Negative Reply Alert', color: '#e11d48' },
    ooo: { label: 'Out of Office Alert', color: '#d97706' },
    all: { label: 'New Reply Alert', color: '#2563eb' },
  };
  const badge = categoryLabels[category] || categoryLabels.all;
  const uniboxUrl = `${getAppUrl()}/dashboard/email?tab=unibox&thread=${encodeURIComponent(params.threadKey)}`;
  const subject = `[ScalePods] ${badge.label}: ${params.prospectName || params.prospectEmail}`;
  const htmlBody = buildNotificationHtml({
    categoryLabel: badge.label,
    badgeColor: badge.color,
    prospectName: params.prospectName || '',
    prospectEmail: params.prospectEmail,
    campaignName: params.campaignName || 'Outreach Campaign',
    detectedIntent: params.detectedIntent || category,
    snippet: (params.snippet || '').slice(0, 600),
    uniboxUrl,
  });

  let dispatchStatus: 'sent' | 'skipped_no_inbox' | 'failed' = 'sent';
  let errorMsg: string | null = null;

  try {
    const sendRes = await sendViaWorkspaceInbox({
      workspaceId: params.workspaceId,
      preferredAccountId: params.preferredAccountId,
      toEmail: notifyEmail,
      subject,
      htmlBody,
    });
    if (!sendRes.delivered) {
      dispatchStatus = 'skipped_no_inbox';
      errorMsg = sendRes.error || 'No connected active inbox found.';
    } else if (sendRes.error) {
      errorMsg = sendRes.error;
    }
  } catch (err: any) {
    dispatchStatus = 'failed';
    errorMsg = err?.message || 'Notification delivery failed';
  }

  const { data: insertedLog } = await admin
    .from('reply_notification_logs')
    .upsert(
      {
        workspace_id: params.workspaceId,
        message_key: params.messageKey,
        campaign_id: params.campaignId || null,
        lead_email: params.prospectEmail,
        notify_email: notifyEmail,
        category,
        detected_intent: params.detectedIntent || null,
        status: dispatchStatus,
        error_message: errorMsg,
      },
      { onConflict: 'workspace_id,message_key' }
    )
    .select('id')
    .maybeSingle();

  return {
    triggered: dispatchStatus === 'sent' || dispatchStatus === 'skipped_no_inbox',
    category,
    status: dispatchStatus,
    notifyEmail,
    logId: insertedLog?.id,
  };
}

export async function sendTestReplyNotification(params: {
  workspaceId: string;
  notifyEmail: string;
}): Promise<{ delivered: boolean; fromEmail?: string; error?: string }> {
  const uniboxUrl = `${getAppUrl()}/dashboard/email?tab=unibox`;
  const htmlBody = buildNotificationHtml({
    categoryLabel: 'Test Reply Alert',
    badgeColor: '#2563eb',
    prospectName: 'Alex Rivera (Test Lead)',
    prospectEmail: 'alex@acme-example.com',
    campaignName: 'ScalePods Test Notification',
    detectedIntent: 'interested',
    snippet:
      'Hi! Thanks for reaching out — we are evaluating outbound automation right now and would love to book a quick 15-minute walkthrough this Thursday.',
    uniboxUrl,
  });

  const sendRes = await sendViaWorkspaceInbox({
    workspaceId: params.workspaceId,
    toEmail: params.notifyEmail,
    subject: '[ScalePods] Test Reply Notification Alert',
    htmlBody,
  });

  const admin = createAdminClient();
  await admin.from('reply_notification_logs').insert({
    workspace_id: params.workspaceId,
    message_key: `test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    lead_email: 'alex@acme-example.com',
    notify_email: params.notifyEmail,
    category: 'test',
    detected_intent: 'interested',
    status: sendRes.delivered ? 'sent' : 'skipped_no_inbox',
    error_message: sendRes.error || null,
  });

  return sendRes;
}
