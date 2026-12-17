/**
 * "[Sample]" copies of every e-mail ScalePods sends, for the team to see how each one looks.
 * Each sample is built by the same builder the real send uses, filled with made-up data, and
 * marked "[Sample]" in the subject. They are only ever sent to the signed-in admin's own address.
 *
 * The campaign sample's unsubscribe link carries the test flag, so clicking it only shows the
 * preview page: nobody is suppressed or added to the blocklist.
 */
import { renderReplyAlertEmail, renderRecipientVerificationEmail } from '@/lib/email/notification-template';
import { buildAttentionDigest } from '@/lib/email/admin/attention-digest';
import { buildHeartbeatDownAlert } from '@/lib/email/health';
import { buildCustomerTicketMail, buildTeamTicketMail, type TicketForMail } from '@/lib/support/ticket-updates';
import { ticketHtml } from '@/lib/support/server';
import { buildUnsubscribeUrl } from '@/lib/email/unsubscribe';

export interface SampleEmail {
  key: string;
  label: string;
  subject: string;
  html: string;
  text: string;
}

export const SAMPLE_PREFIX = '[Sample] ';

const markSubject = (s: string) => (s.startsWith(SAMPLE_PREFIX) ? s : `${SAMPLE_PREFIX}${s}`);

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function buildCampaignSample(params: { appUrl: string; workspaceId: string; toEmail: string }): SampleEmail {
  const unsubscribeUrl = buildUnsubscribeUrl(params.appUrl, {
    workspaceId: params.workspaceId,
    email: params.toEmail,
    isTest: true,
  });
  const bodyText = [
    'Hi Priya,',
    '',
    'I noticed Northwind is hiring three SDRs this quarter. Teams at that stage often lose replies in shared inboxes.',
    '',
    'Would a 15 minute call next week be useful?',
    '',
    'Best,',
    'Alex',
  ].join('\n');
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#111827">${bodyText
    .split('\n')
    .map((l) => (l ? `<p style="margin:0 0 10px">${esc(l)}</p>` : ''))
    .join('')}<p style="margin:24px 0 0;font-size:12px;color:#6B7280">Not interested? <a href="${esc(unsubscribeUrl)}" style="color:#6B7280">Unsubscribe</a></p></div>`;
  return {
    key: 'campaign',
    label: 'Campaign email with unsubscribe link',
    subject: markSubject('Quick idea for Northwind'),
    html,
    text: `${bodyText}\n\nNot interested? Unsubscribe: ${unsubscribeUrl}`,
  };
}

export function buildSampleEmails(params: {
  appUrl: string;
  workspaceId: string;
  workspaceName: string;
  toEmail: string;
  timezone?: string;
}): SampleEmail[] {
  const appUrl = params.appUrl.replace(/\/+$/, '');
  const now = new Date();
  const out: SampleEmail[] = [];
  const add = (key: string, label: string, m: { subject: string; html: string; text?: string } | null) => {
    if (!m) return;
    out.push({ key, label, subject: markSubject(m.subject), html: m.html, text: m.text || '' });
  };

  add('campaign', 'Campaign email with unsubscribe link', buildCampaignSample({ appUrl, workspaceId: params.workspaceId, toEmail: params.toEmail }));

  const ticket: TicketForMail = {
    id: '00000000-0000-0000-0000-000000000000',
    ticket_number: 42,
    global_number: 1042,
    subject: 'Replies are not showing in the Unibox',
    status: 'in_progress',
    priority: 'normal',
    user_email: params.toEmail,
    workspaces: { name: params.workspaceName || 'Sample workspace' },
  };
  add('ticket_new_team', 'New ticket (to the support team)', {
    subject: `[${params.workspaceName || 'Workspace'} · Ticket #42] Replies are not showing in the Unibox (SP-1042)`,
    html: ticketHtml({
      ticket_number: 42,
      ref: 'SP-1042',
      subject: ticket.subject,
      message: 'Since this morning, replies from two leads are not showing in the Unibox. They are in Gmail.',
      category: 'bug',
      priority: 'normal',
      source: 'help_page',
      page: '/dashboard/email?tab=unibox',
      guide_step: null,
      user_email: params.toEmail,
      workspace_id: params.workspaceId,
      workspace_name: params.workspaceName,
      created_at: now.toISOString(),
      context: { inboxes: 2, active_campaigns: 1 },
      diagnosis_html: '',
      admin_url: `${appUrl}/admin/support`,
      workbench_url: `${appUrl}/admin/email/tickets`,
    }),
    text: 'A new support ticket was raised.',
  });
  add('ticket_received', 'Ticket received (to the customer)', buildCustomerTicketMail(ticket, { kind: 'received' }, appUrl));
  add('ticket_status_customer', 'Ticket status change (to the customer)', buildCustomerTicketMail(ticket, { kind: 'status', status: 'in_progress', previousStatus: 'open' }, appUrl));
  add('ticket_reply_customer', 'Team reply on a ticket (to the customer)', buildCustomerTicketMail(ticket, { kind: 'team_reply', body: 'Thanks for flagging this. We found the sync was paused for one inbox and turned it back on. Replies should appear within a few minutes.', status: 'resolved' }, appUrl));
  add('ticket_status_team', 'Ticket status change (team note)', buildTeamTicketMail(ticket, { kind: 'status', status: 'in_progress', previousStatus: 'open', by: 'Naveen' }, appUrl));
  add('ticket_reply_team', 'Ticket answered (team note)', buildTeamTicketMail(ticket, { kind: 'team_reply', body: 'Sync was paused for one inbox; turned it back on.', by: 'Naveen' }, appUrl));
  add('ticket_customer_reply_team', 'Customer replied (team note)', buildTeamTicketMail(ticket, { kind: 'customer_reply', body: 'Thanks, I can see the replies now.' }, appUrl));

  const stopAlertsUrl = `${appUrl}/dashboard/email?tab=settings`;
  const replyBase = {
    workspaceId: params.workspaceId,
    leadEmail: 'priya@northwind.example',
    leadName: 'Priya Sharma',
    company: 'Northwind',
    jobTitle: 'Head of Sales',
    campaignName: 'Q1 SDR teams',
    stepOrder: 2,
    receivedAt: now.toISOString(),
    timezone: params.timezone || 'Asia/Kolkata',
    stopAlertsUrl,
    baseUrl: appUrl,
  };
  add('reply_positive', 'Positive reply alert', renderReplyAlertEmail({
    ...replyBase,
    category: 'positive',
    detectedIntent: 'interested',
    aiSummary: 'Interested and asks for a call next Tuesday afternoon.',
    replySubject: 'Re: Quick idea for Northwind',
    replyBodyText: 'Hi Alex, this is timely. Could we talk Tuesday afternoon?\n\nPriya',
  }));
  add('reply_negative', 'Negative reply alert', renderReplyAlertEmail({
    ...replyBase,
    category: 'negative',
    detectedIntent: 'not_interested',
    aiSummary: 'Not interested right now.',
    replySubject: 'Re: Quick idea for Northwind',
    replyBodyText: 'Thanks, but we are not looking at this right now.',
  }));
  add('reply_ooo', 'Out-of-office alert', renderReplyAlertEmail({
    ...replyBase,
    category: 'ooo',
    detectedIntent: 'out_of_office',
    aiSummary: 'Away until Monday.',
    replySubject: 'Automatic reply: Quick idea for Northwind',
    replyBodyText: 'I am out of the office until Monday with limited access to email.',
  }));
  add('inbox_disconnected', 'Inbox disconnected alert', renderReplyAlertEmail({
    ...replyBase,
    category: 'disconnect',
    leadName: 'alex@yourdomain.example',
    leadEmail: 'alex@yourdomain.example',
    company: null,
    jobTitle: null,
    stepOrder: null,
    campaignName: 'Sending Inbox Health Alert',
    detectedIntent: 'needs_reconnect',
    aiSummary: 'Inbox alex@yourdomain.example disconnected or encountered an authentication error and was paused.',
    replySubject: 'Inbox error: alex@yourdomain.example needs reconnect',
    replyBodyText: 'Sending account alex@yourdomain.example paused automatically due to error:\n\nToken has been expired or revoked.\n\nOpen Email Accounts in ScalePods to reconnect it cleanly.',
  }));
  add('webhook_paused', 'Webhook auto-paused alert', renderReplyAlertEmail({
    ...replyBase,
    category: 'disconnect',
    leadName: 'CRM sync',
    leadEmail: 'hooks.example.com',
    company: null,
    jobTitle: null,
    stepOrder: null,
    campaignName: 'Webhook paused',
    detectedIntent: 'webhook_paused',
    aiSummary: 'Webhook "CRM sync" (hooks.example.com) failed 25 times in a row over more than a day, so it was turned off.',
    replySubject: 'Webhook paused: CRM sync',
    replyBodyText: 'Your webhook "CRM sync" sending to hooks.example.com failed 25 times in a row (last result: HTTP 500), so ScalePods turned it off and stopped sending events to it.\n\nFix the receiving end, then open Settings > Webhooks & API in ScalePods, press Test, and turn it back on.',
  }));
  add('recipient_verify', 'Confirm notification alerts', renderRecipientVerificationEmail({
    recipientEmail: params.toEmail,
    workspaceName: params.workspaceName || 'Sample workspace',
    verifyUrl: `${appUrl}/dashboard/email?tab=settings`,
  }));
  add('daily_digest', 'Daily check digest (admin)', buildAttentionDigest(
    {
      checkedAt: now.toISOString(),
      engine: { lastTickAt: now.toISOString(), stale: false },
      workspaces: [
        {
          workspaceId: params.workspaceId,
          name: params.workspaceName || 'Sample workspace',
          critical: 1,
          warning: 1,
          info: 0,
          issues: [
            { kind: 'inbox_reconnect', severity: 'critical', count: 1, label: '1 inbox to reconnect' },
            { kind: 'webhook_failing', severity: 'warning', count: 1, label: '1 webhook failing' },
          ],
        },
      ],
      truncated: [],
      checksFailed: [],
    },
    { waitingOnTeam: 2, oldestWaitingAt: new Date(now.getTime() - 5 * 3600_000).toISOString() },
    { appUrl, now, force: true }
  ));
  add('heartbeat_down', 'Email engine heartbeat alert (admin)', buildHeartbeatDownAlert(new Date(now.getTime() - 42 * 60_000).toISOString(), 42 * 60));

  return out;
}
