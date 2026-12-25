/**
 * Supabase Unibox Engine for Scalepods
 *
 * Handles thread dispatch with optimistic concurrency collision guards (409 THREAD_CONFLICT),
 * validated teammate thread assignment, RFC 2822 threading headers, and read state updates.
 */

import { createAdminClient } from './supabase/admin';
import { buildInternalAccountRecord } from './supabase-dispatch';
import { sendEmailViaGmail } from './google';
import {
  ensureFreshGoogleAccessToken,
  isInvalidGrantError,
  markAccountNeedsReconnect,
} from './google-auth';
import { sendEmailViaSmtp } from './smtp-imap';
import { sendEmailViaMicrosoft } from './microsoft';
import { recordAuditLog } from './audit-log';
import { isEmailSuppressed } from './suppression';

export interface ConflictLatestMessage {
  id: string;
  direction: string;
  from_email: string;
  body_preview: string;
  sent_at: string;
  sent_by_name: string | null;
}

export class ThreadNotFoundError extends Error {
  constructor(message = 'Thread not found') {
    super(message);
    this.name = 'ThreadNotFoundError';
  }
}

export class ThreadConflictError extends Error {
  status = 409;
  code = 'THREAD_CONFLICT';
  latestMessage: ConflictLatestMessage;

  constructor(latestMessage: ConflictLatestMessage) {
    super('New activity arrived in this thread before your reply was sent.');
    this.name = 'ThreadConflictError';
    this.latestMessage = latestMessage;
  }
}

export interface SendUniboxReplyParams {
  workspaceId: string;
  threadKey: string;
  bodyText?: string;
  bodyHtml?: string;
  subject?: string;
  expectedLastMessageId?: string | null;
  expectedMessageCount?: number | null;
  forceSend?: boolean;
  sentByUserId?: string | null;
  sentByName?: string | null;
}

export async function sendUniboxReply(params: SendUniboxReplyParams) {
  const {
    workspaceId,
    threadKey,
    bodyText,
    bodyHtml,
    subject: customSubject,
    expectedLastMessageId,
    expectedMessageCount,
    forceSend,
    sentByUserId,
    sentByName,
  } = params;
  const admin = createAdminClient();

  if (!bodyText && !bodyHtml) {
    throw new Error('Reply body is required');
  }

  // 1. Fetch latest message & total count in this thread
  const { data: threadMessages, count: totalMessagesCount, error: threadErr } = await admin
    .from('messages')
    .select('*, email_accounts(*)', { count: 'exact' })
    .eq('workspace_id', workspaceId)
    .eq('thread_key', threadKey)
    .order('received_at', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(10);

  if (threadErr || !threadMessages || threadMessages.length === 0) {
    throw new ThreadNotFoundError('Thread not found');
  }

  const latestMsg = threadMessages[0];

  // 1b. Optimistic concurrency check (Reply Collision Guard)
  const effectiveCount =
    typeof totalMessagesCount === 'number' ? totalMessagesCount : threadMessages.length;
  const hasIdMismatch = Boolean(expectedLastMessageId && latestMsg.id !== expectedLastMessageId);
  const hasCountMismatch =
    typeof expectedMessageCount === 'number' &&
    Number.isFinite(expectedMessageCount) &&
    effectiveCount > expectedMessageCount;

  if (!forceSend && (hasIdMismatch || hasCountMismatch)) {
    throw new ThreadConflictError({
      id: latestMsg.id,
      direction: latestMsg.direction,
      from_email: latestMsg.from_email,
      body_preview: String(latestMsg.body_text || '').replace(/\s+/g, ' ').trim().slice(0, 180),
      sent_at: latestMsg.received_at || latestMsg.created_at,
      sent_by_name:
        latestMsg.sent_by_name ||
        (latestMsg.direction === 'inbound'
          ? latestMsg.from_email
          : latestMsg.email_accounts?.display_name || 'Teammate / AI Agent'),
    });
  }

  const emailAccount = latestMsg.email_accounts;

  if (!emailAccount) {
    throw new Error('Connected email account for this thread no longer exists');
  }

  // Determine recipient
  let recipient = '';
  if (latestMsg.direction === 'inbound') {
    recipient = latestMsg.from_email;
  } else {
    recipient = latestMsg.to_email;
  }

  // Final pre-send suppression check across Unibox / AI Reply Agent sends
  if (recipient) {
    const suppressionHit = await isEmailSuppressed(admin, workspaceId, recipient, { strict: true });
    if (suppressionHit) {
      throw new Error(
        `Recipient ${recipient} is suppressed (${suppressionHit.source || suppressionHit.reason || 'unsubscribed'}) in Global Blocklist.`
      );
    }
  }

  // Format Subject
  let replySubject = customSubject || latestMsg.subject || 'Re: Follow up';
  if (!replySubject.toLowerCase().startsWith('re:')) {
    replySubject = `Re: ${replySubject}`;
  }

  // Construct RFC 2822 In-Reply-To and References
  const inReplyTo = latestMsg.message_id;
  let references = inReplyTo;
  if (latestMsg.in_reply_to && latestMsg.in_reply_to !== inReplyTo) {
    references = `${latestMsg.in_reply_to} ${inReplyTo}`;
  }

  const internalAccount = buildInternalAccountRecord(emailAccount);

  const escapedText = (bodyText || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
  const finalHtml = bodyHtml || `<p>${escapedText.replace(/\n/g, '<br/>')}</p>`;
  const finalText = bodyText || bodyHtml?.replace(/<[^>]+>/g, ' ') || '';

  let messageId: string | null = null;
  let returnedThreadId: string | null = null;

  // Look up true Gmail thread_id on campaign_leads if linked
  let resolvedGmailThreadId: string | null = null;
  if (latestMsg.campaign_lead_id) {
    const { data: campLeadRow } = await admin
      .from('campaign_leads')
      .select('thread_id')
      .eq('id', latestMsg.campaign_lead_id)
      .maybeSingle();
    if (campLeadRow?.thread_id) {
      resolvedGmailThreadId = campLeadRow.thread_id;
    }
  }
  if (!resolvedGmailThreadId && !latestMsg.thread_key.startsWith('<')) {
    resolvedGmailThreadId = latestMsg.thread_key;
  }

  if (internalAccount.auth_type === 'oauth') {
    try {
      const freshTokens = await ensureFreshGoogleAccessToken(emailAccount);
      internalAccount.access_token = freshTokens.accessToken;
      internalAccount.refresh_token = freshTokens.refreshToken;
      internalAccount.token_expiry = freshTokens.expiryDate;

      const gmailRes = await sendEmailViaGmail({
        account: internalAccount,
        to: recipient,
        subject: replySubject,
        body: finalHtml,
        isHtml: true,
        inReplyTo: inReplyTo || null,
        references: references || null,
        threadId: resolvedGmailThreadId,
      });
      messageId = gmailRes.messageId || null;
      returnedThreadId = gmailRes.threadId || null;
    } catch (oauthErr: any) {
      if (isInvalidGrantError(oauthErr)) {
        await markAccountNeedsReconnect(
          emailAccount.id,
          'Google OAuth access revoked or expired (invalid_grant). Please reconnect.'
        );
        throw new Error(
          `Mailbox ${emailAccount.email} needs reconnection (Google access revoked or expired).`
        );
      }
      throw oauthErr;
    }
  } else if (internalAccount.auth_type === 'microsoft_oauth') {
    const msRes = await sendEmailViaMicrosoft(emailAccount, internalAccount, {
      to: recipient,
      subject: replySubject,
      body: finalHtml,
      isHtml: true,
      inReplyTo: inReplyTo || null,
      references: references || null,
    });
    messageId = msRes.messageId || null;
    returnedThreadId = msRes.threadId || null;
  } else {
    // google_app_password or custom_smtp
    const smtpRes = await sendEmailViaSmtp({
      account: internalAccount,
      to: recipient,
      subject: replySubject,
      body: finalHtml,
      isHtml: true,
      inReplyTo,
      references,
    });
    messageId = smtpRes.messageId || null;
    returnedThreadId = smtpRes.threadId || null;
  }

  if (!messageId) {
    throw new Error('Failed to dispatch reply via mailbox');
  }

  const nowIso = new Date().toISOString();

  // 2. Insert outbound message with actor attribution
  const { data: newOutboundMsg, error: insertErr } = await admin
    .from('messages')
    .insert({
      workspace_id: workspaceId,
      email_account_id: emailAccount.id,
      campaign_id: latestMsg.campaign_id || null,
      campaign_lead_id: latestMsg.campaign_lead_id || null,
      lead_id: latestMsg.lead_id || null,
      thread_key: threadKey,
      direction: 'outbound',
      from_email: emailAccount.email,
      to_email: recipient,
      subject: replySubject,
      body_html: finalHtml,
      body_text: finalText,
      message_id: messageId,
      in_reply_to: inReplyTo,
      is_read: true,
      received_at: nowIso,
      sent_by_user_id: sentByUserId || null,
      sent_by_name: sentByName || null,
    })
    .select('*')
    .single();

  if (insertErr) {
    console.error('Failed to insert outbound message row:', insertErr);
  }

  // 3. Mark inbound messages in this thread as read
  await admin
    .from('messages')
    .update({ is_read: true })
    .eq('workspace_id', workspaceId)
    .eq('thread_key', threadKey)
    .eq('direction', 'inbound');

  return {
    success: true,
    messageId,
    threadId: returnedThreadId,
    message: newOutboundMsg,
  };
}

/**
 * Validates assignee belongs to active workspace members and assigns the thread's campaign_lead,
 * recording an audit_logs entry.
 */
export async function assignUniboxThread(params: {
  workspaceId: string;
  workspaceOwnerId: string;
  threadKey: string;
  assignedToUserId: string | null;
  actorUserId: string;
  actorEmail?: string | null;
  request?: Request;
}): Promise<{ status: number; body: Record<string, any> }> {
  const {
    workspaceId,
    workspaceOwnerId,
    threadKey,
    assignedToUserId,
    actorUserId,
    actorEmail,
    request,
  } = params;

  const admin = createAdminClient();

  if (assignedToUserId) {
    if (assignedToUserId !== workspaceOwnerId) {
      const { data: member } = await admin
        .from('workspace_members')
        .select('user_id')
        .eq('workspace_id', workspaceId)
        .eq('user_id', assignedToUserId)
        .maybeSingle();

      if (!member) {
        return {
          status: 400,
          body: {
            success: false,
            error: 'Assignee must be an active member of this workspace.',
          },
        };
      }
    }
  }

  const { data: msg } = await admin
    .from('messages')
    .select('campaign_lead_id')
    .eq('workspace_id', workspaceId)
    .eq('thread_key', threadKey)
    .not('campaign_lead_id', 'is', null)
    .limit(1)
    .maybeSingle();

  if (!msg?.campaign_lead_id) {
    return {
      status: 404,
      body: { success: false, error: 'Thread campaign lead not found' },
    };
  }

  const { data: updated, error } = await admin
    .from('campaign_leads')
    .update({
      assigned_to_user_id: assignedToUserId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', msg.campaign_lead_id)
    .eq('workspace_id', workspaceId)
    .select('id, assigned_to_user_id')
    .single();

  if (error || !updated) {
    return {
      status: 500,
      body: { success: false, error: error?.message || 'Failed to assign thread' },
    };
  }

  await recordAuditLog({
    workspaceId,
    actorUserId,
    actorEmail,
    action: 'unibox.thread_assigned',
    resourceType: 'campaign_lead',
    resourceId: msg.campaign_lead_id,
    request,
    metadata: {
      thread_key: threadKey,
      assigned_to_user_id: assignedToUserId,
    },
  });

  return {
    status: 200,
    body: {
      success: true,
      assigned_to_user_id: updated.assigned_to_user_id,
    },
  };
}
