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
import { isMissingColumnError } from './supabase-dispatch';
import {
  buildForwardBody,
  forwardSubject,
  MailInputError,
  safeFileName,
  type OutgoingAttachment,
} from './mail-extras';
import { fetchOriginalMessage, realAttachments } from './original-message';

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
  /** a holding email: their message still waits for someone, so it stays unread */
  keepUnread?: boolean;
  sentByUserId?: string | null;
  sentByName?: string | null;
  cc?: string[];
  bcc?: string[];
  attachments?: OutgoingAttachment[];
}

/** Sends one hand-written email from a connected inbox, whatever kind of inbox it is. */
async function sendFromInbox(
  emailAccount: any,
  mail: {
    to: string;
    subject: string;
    body: string;
    inReplyTo?: string | null;
    references?: string | null;
    threadId?: string | null;
    cc?: string[];
    bcc?: string[];
    attachments?: OutgoingAttachment[];
  }
): Promise<{ messageId: string | null; threadId: string | null }> {
  const internalAccount = buildInternalAccountRecord(emailAccount);
  const extras = { cc: mail.cc, bcc: mail.bcc, attachments: mail.attachments };

  if (internalAccount.auth_type === 'oauth') {
    try {
      const freshTokens = await ensureFreshGoogleAccessToken(emailAccount);
      internalAccount.access_token = freshTokens.accessToken;
      internalAccount.refresh_token = freshTokens.refreshToken;
      internalAccount.token_expiry = freshTokens.expiryDate;

      const gmailRes = await sendEmailViaGmail({
        account: internalAccount,
        to: mail.to,
        subject: mail.subject,
        body: mail.body,
        isHtml: true,
        inReplyTo: mail.inReplyTo || null,
        references: mail.references || null,
        threadId: mail.threadId || null,
        ...extras,
      });
      return { messageId: gmailRes.messageId || null, threadId: gmailRes.threadId || null };
    } catch (oauthErr: any) {
      if (isInvalidGrantError(oauthErr)) {
        await markAccountNeedsReconnect(
          emailAccount.id,
          'Google OAuth access revoked or expired (invalid_grant). Please reconnect.'
        );
        throw new Error(`Mailbox ${emailAccount.email} needs reconnection (Google access revoked or expired).`);
      }
      throw oauthErr;
    }
  }
  if (internalAccount.auth_type === 'microsoft_oauth') {
    const msRes = await sendEmailViaMicrosoft(emailAccount, internalAccount, {
      to: mail.to,
      subject: mail.subject,
      body: mail.body,
      isHtml: true,
      inReplyTo: mail.inReplyTo || null,
      references: mail.references || null,
      ...extras,
    });
    return { messageId: msRes.messageId || null, threadId: msRes.threadId || null };
  }
  // google_app_password or custom_smtp
  const smtpRes = await sendEmailViaSmtp({
    account: internalAccount,
    to: mail.to,
    subject: mail.subject,
    body: mail.body,
    isHtml: true,
    inReplyTo: mail.inReplyTo || undefined,
    references: mail.references || undefined,
    ...extras,
  });
  return { messageId: smtpRes.messageId || null, threadId: smtpRes.threadId || null };
}

async function assertNotSuppressed(admin: any, workspaceId: string, addresses: string[]) {
  for (const address of addresses) {
    const hit = await isEmailSuppressed(admin, workspaceId, address, { strict: true });
    if (hit) {
      throw new Error(
        `Recipient ${address} is suppressed (${hit.source || hit.reason || 'unsubscribed'}) in Global Blocklist.`
      );
    }
  }
}

/** Saves a sent email; on a database without migration 082 it is saved without the CC / file columns. */
async function insertOutbound(admin: any, row: Record<string, unknown>, extras: Record<string, unknown>) {
  let res = await admin.from('messages').insert({ ...row, ...extras }).select('*').single();
  if (res.error && isMissingColumnError(res.error, Object.keys(extras))) {
    res = await admin.from('messages').insert(row).select('*').single();
  }
  if (res.error) console.error('Failed to insert outbound message row:', res.error);
  return res.data;
}

function recordedExtras(cc?: string[], bcc?: string[], attachments?: OutgoingAttachment[]) {
  return {
    ...(cc?.length ? { cc_emails: cc.join(', ') } : {}),
    ...(bcc?.length ? { bcc_emails: bcc.join(', ') } : {}),
    ...(attachments?.length ? { attachment_names: attachments.map((a) => a.filename).join(', ') } : {}),
  };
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
    cc,
    bcc,
    attachments,
    keepUnread,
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
  const copyTo = (cc || []).filter((x) => x !== recipient.toLowerCase());
  const hiddenTo = (bcc || []).filter((x) => x !== recipient.toLowerCase() && !copyTo.includes(x));
  await assertNotSuppressed(admin, workspaceId, [recipient, ...copyTo, ...hiddenTo].filter(Boolean));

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

  const escapedText = (bodyText || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    // [words](https://…), typed or written by the AI, arrives as linked words
    .replace(/\[([^\[\]\n]+)\]\((https?:\/\/[^\s()<>]+|mailto:[^\s()<>]+)\)/g, '<a href="$2">$1</a>');
  const finalHtml = bodyHtml || `<p>${escapedText.replace(/\n/g, '<br/>')}</p>`;
  const finalText = bodyText || bodyHtml?.replace(/<[^>]+>/g, ' ') || '';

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

  const { messageId, threadId: returnedThreadId } = await sendFromInbox(emailAccount, {
    to: recipient,
    subject: replySubject,
    body: finalHtml,
    inReplyTo: inReplyTo || null,
    references: references || null,
    threadId: resolvedGmailThreadId,
    cc: copyTo,
    bcc: hiddenTo,
    attachments,
  });

  if (!messageId) {
    throw new Error('Failed to dispatch reply via mailbox');
  }

  const nowIso = new Date().toISOString();

  // 2. Insert outbound message with actor attribution
  const newOutboundMsg = await insertOutbound(
    admin,
    {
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
    },
    recordedExtras(copyTo, hiddenTo, attachments)
  );

  // 3. Mark inbound messages in this thread as read
  if (!keepUnread) {
    await admin
      .from('messages')
      .update({ is_read: true })
      .eq('workspace_id', workspaceId)
      .eq('thread_key', threadKey)
      .eq('direction', 'inbound');
  }

  return {
    success: true,
    messageId,
    threadId: returnedThreadId,
    message: newOutboundMsg,
  };
}

export interface ForwardUniboxParams {
  workspaceId: string;
  threadKey: string;
  /** The message in that conversation to pass on. */
  messageId: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  note?: string;
  includeOriginalFiles?: boolean;
  attachments?: OutgoingAttachment[];
  sentByUserId: string;
  sentByName?: string | null;
  sentByEmail?: string | null;
}

/** Files carried over from the original may be bigger than an upload, but mail providers stop here. */
const MAX_FORWARD_BYTES = 20 * 1024 * 1024;

/**
 * Forwards one email to someone new. It starts its own conversation, so the lead's conversation
 * (and its campaign numbers) stays about the lead; a note on the original records who got it.
 */
export async function forwardUniboxMessage(params: ForwardUniboxParams) {
  const { workspaceId, threadKey, messageId, to, cc = [], bcc = [], note = '' } = params;
  if (to.length === 0) throw new MailInputError('Add who to forward this to.');
  const admin = createAdminClient();

  const { data: original } = await admin
    .from('messages')
    .select('*, email_accounts(*)')
    .eq('workspace_id', workspaceId)
    .eq('thread_key', threadKey)
    .eq('id', messageId)
    .maybeSingle();
  if (!original) throw new ThreadNotFoundError('Email not found');
  const emailAccount = original.email_accounts;
  if (!emailAccount) throw new Error('Connected email account for this thread no longer exists');

  await assertNotSuppressed(admin, workspaceId, [...to, ...cc, ...bcc]);

  // an older plain email was kept without tags: its line breaks would run together if quoted as HTML
  let html: string | null = /<\/?[a-z][a-z0-9]*[\s/>]/i.test(original.body_html || '') ? original.body_html : null;
  const plainText: string | null = html ? original.body_text : original.body_html || original.body_text;
  const files: OutgoingAttachment[] = [...(params.attachments || [])];
  // Only mail we received is read back from the mailbox; what we sent is already stored whole.
  if (original.direction === 'inbound' && params.includeOriginalFiles !== false) {
    const mail = await fetchOriginalMessage(emailAccount, original.message_id);
    for (const a of realAttachments(mail)) {
      files.push({ filename: safeFileName(a.filename), content: a.content, contentType: a.contentType });
    }
    if (typeof mail.html === 'string' && mail.html) html = mail.html;
  }
  if (files.reduce((n, f) => n + f.content.length, 0) > MAX_FORWARD_BYTES) {
    throw new MailInputError('The files on this email are too large to forward. Send it without them.');
  }

  const subject = forwardSubject(original.subject);
  const body = buildForwardBody({
    note,
    original: {
      from: original.from_email,
      to: original.to_email,
      cc: original.cc_emails || undefined,
      date: new Date(original.received_at).toUTCString(),
      subject: original.subject || '(no subject)',
      html,
      text: plainText,
    },
  });

  const sent = await sendFromInbox(emailAccount, {
    to: to.join(', '),
    subject,
    body,
    cc,
    bcc,
    attachments: files,
  });
  if (!sent.messageId) throw new Error('Failed to forward via mailbox');

  const isGmail = emailAccount.provider === 'google_oauth';
  const nowIso = new Date().toISOString();
  const newThreadKey = (isGmail && sent.threadId) || sent.messageId;
  await insertOutbound(
    admin,
    {
      workspace_id: workspaceId,
      email_account_id: emailAccount.id,
      campaign_id: null,
      campaign_lead_id: null,
      lead_id: null,
      thread_key: newThreadKey,
      direction: 'outbound',
      from_email: emailAccount.email,
      to_email: to.join(', '),
      subject,
      body_html: body,
      body_text: body.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ').trim(),
      message_id: sent.messageId,
      in_reply_to: null,
      is_read: true,
      received_at: nowIso,
      sent_by_user_id: params.sentByUserId,
      sent_by_name: params.sentByName || null,
    },
    recordedExtras(cc, bcc, files)
  );

  const { error: noteErr } = await admin.from('unibox_internal_notes').insert({
    workspace_id: workspaceId,
    thread_key: threadKey,
    author_user_id: params.sentByUserId,
    author_email: params.sentByEmail || 'team-member',
    body: `Forwarded "${original.subject || '(no subject)'}" to ${[...to, ...cc].join(', ')}`,
  });
  if (noteErr) console.warn('[unibox] could not add the forward note:', noteErr.message);

  return { success: true, messageId: sent.messageId, threadKey: newThreadKey };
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
