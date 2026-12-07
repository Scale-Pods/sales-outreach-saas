import { google } from 'googleapis';
import { InternalAccountRecord, InboxMessageSummary, ThreadDetail, ThreadMessageItem, MailboxProfile } from './types';
import { getGoogleRedirectUri } from './config';
import type { OriginRequestLike } from './app-url';

export const OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.labels',
  'https://www.googleapis.com/auth/gmail.settings.basic',
];

export function getOAuth2Client(req?: OriginRequestLike) {
  const clientId = process.env.GCP_CLIENT_ID;
  const clientSecret = process.env.GCP_CLIENT_SECRET;
  const redirectUri =
    process.env.GCP_redirect_uris ||
    process.env.GCP_REDIRECT_URIS ||
    getGoogleRedirectUri(req);

  if (!clientId || !clientSecret) {
    throw new Error('GCP_CLIENT_ID or GCP_CLIENT_SECRET is missing from environment variables.');
  }

  return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}

export function generateAuthUrl(state?: string, req?: OriginRequestLike): string {
  const oauth2Client = getOAuth2Client(req);
  return oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: OAUTH_SCOPES,
    include_granted_scopes: true,
    state: state || undefined,
  });
}

export async function exchangeCodeForTokens(code: string, req?: OriginRequestLike) {
  const oauth2Client = getOAuth2Client(req);
  const { tokens } = await oauth2Client.getToken(code);
  oauth2Client.setCredentials(tokens);

  const oauth2 = google.oauth2({ version: 'v2', auth: oauth2Client });
  const userInfo = await oauth2.userinfo.get();

  return {
    tokens,
    profile: userInfo.data,
  };
}

export function getAuthenticatedGmailClient(account: InternalAccountRecord) {
  const oauth2Client = getOAuth2Client();

  oauth2Client.setCredentials({
    refresh_token: account.refresh_token,
    access_token: account.access_token || undefined,
    expiry_date: account.token_expiry || undefined,
  });

  const gmail = google.gmail({ version: 'v1', auth: oauth2Client });
  return { gmail, oauth2Client };
}

export function encodeMimeEmail({
  fromName,
  fromEmail,
  to,
  subject,
  body,
  isHtml = true,
  inReplyTo,
  references,
  listUnsubscribe,
  listUnsubscribePost,
  replyTo,
}: {
  fromName?: string | null;
  fromEmail: string;
  to: string;
  subject: string;
  body: string;
  isHtml?: boolean;
  inReplyTo?: string;
  references?: string;
  listUnsubscribe?: string;
  listUnsubscribePost?: string;
  replyTo?: string;
}): string {
  const cleanSubject = subject.replace(/[\r\n]+/g, ' ');
  const cleanTo = to.trim();
  const fromHeader = fromName
    ? `"${fromName.replace(/["\r\n]/g, '')}" <${fromEmail}>`
    : fromEmail;
  const contentType = isHtml ? 'text/html; charset="UTF-8"' : 'text/plain; charset="UTF-8"';

  const messageLines = [
    `From: ${fromHeader}`,
    `To: ${cleanTo}`,
    `Subject: =?UTF-8?B?${Buffer.from(cleanSubject, 'utf-8').toString('base64')}?=`,
    `Date: ${new Date().toUTCString()}`,
    `MIME-Version: 1.0`,
    `Content-Type: ${contentType}`,
    `Content-Transfer-Encoding: 7bit`,
  ];

  if (replyTo && replyTo.trim()) {
    messageLines.push(`Reply-To: ${replyTo.replace(/[\r\n]/g, '').trim()}`);
  }
  if (inReplyTo) {
    messageLines.push(`In-Reply-To: ${inReplyTo}`);
  }
  if (references) {
    messageLines.push(`References: ${references}`);
  }
  if (listUnsubscribe) {
    messageLines.push(`List-Unsubscribe: ${listUnsubscribe}`);
  }
  if (listUnsubscribePost) {
    messageLines.push(`List-Unsubscribe-Post: ${listUnsubscribePost}`);
  }

  messageLines.push(``);
  messageLines.push(body);

  const raw = messageLines.join('\r\n');
  return Buffer.from(raw)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export async function sendEmailViaGmail({
  account,
  to,
  subject,
  body,
  isHtml = true,
  threadId,
  inReplyTo,
  references,
  listUnsubscribe,
  listUnsubscribePost,
  replyTo,
}: {
  account: InternalAccountRecord;
  to: string;
  subject: string;
  body: string;
  isHtml?: boolean;
  threadId?: string | null;
  inReplyTo?: string | null;
  references?: string | null;
  listUnsubscribe?: string | null;
  listUnsubscribePost?: string | null;
  replyTo?: string | null;
}) {
  const { gmail } = getAuthenticatedGmailClient(account);
  const rawMessage = encodeMimeEmail({
    fromName: account.name,
    fromEmail: account.email,
    to,
    subject,
    body,
    isHtml,
    inReplyTo: inReplyTo || undefined,
    references: references || undefined,
    listUnsubscribe: listUnsubscribe || undefined,
    listUnsubscribePost: listUnsubscribePost || undefined,
    replyTo: replyTo || undefined,
  });

  const response = await gmail.users.messages.send({
    userId: 'me',
    requestBody: {
      raw: rawMessage,
      threadId: threadId || undefined,
    },
  });

  // Fetch genuine RFC 2822 Message-ID header so subsequent In-Reply-To & References match Gmail threading
  let rfcMessageId: string | null = null;
  if (response.data.id) {
    try {
      const meta = await gmail.users.messages.get({
        userId: 'me',
        id: response.data.id,
        format: 'metadata',
        metadataHeaders: ['Message-ID'],
      });
      const msgIdHeader = meta.data.payload?.headers?.find(
        (h) => h.name?.toLowerCase() === 'message-id'
      )?.value;
      if (msgIdHeader) {
        rfcMessageId = msgIdHeader.trim();
      }
    } catch (_) {}
  }

  return {
    messageId: rfcMessageId || response.data.id || null,
    gmailMessageId: response.data.id || null,
    threadId: response.data.threadId || threadId || null,
    labelIds: response.data.labelIds || [],
  };
}

export function decodeBase64Url(data: string): string {
  try {
    const base64 = data.replace(/-/g, '+').replace(/_/g, '/');
    return Buffer.from(base64, 'base64').toString('utf-8');
  } catch (err) {
    console.error('Failed to decode base64url content', err);
    return '';
  }
}

export function extractBodyFromPayload(payload: any): { html: string; text: string } {
  let html = '';
  let text = '';

  function traverse(part: any) {
    if (!part) return;

    if (part.mimeType === 'text/plain' && part.body?.data) {
      text += decodeBase64Url(part.body.data);
    } else if (part.mimeType === 'text/html' && part.body?.data) {
      html += decodeBase64Url(part.body.data);
    }

    if (part.parts && Array.isArray(part.parts)) {
      for (const subPart of part.parts) {
        traverse(subPart);
      }
    }
  }

  if (payload?.body?.data) {
    if (payload.mimeType === 'text/html') {
      html = decodeBase64Url(payload.body.data);
    } else {
      text = decodeBase64Url(payload.body.data);
    }
  }

  if (payload?.parts && Array.isArray(payload.parts)) {
    for (const part of payload.parts) {
      traverse(part);
    }
  }

  return {
    html: html || (text ? `<pre style="font-family: inherit; white-space: pre-wrap;">${text}</pre>` : ''),
    text: text || html.replace(/<[^>]*>/g, ''),
  };
}

function getHeaderValue(headers: any[] | undefined, name: string): string {
  if (!headers || !Array.isArray(headers)) return '';
  const found = headers.find((h) => h.name?.toLowerCase() === name.toLowerCase());
  return found?.value || '';
}

export async function listInboxMessages({
  account,
  q = 'in:inbox',
  maxResults = 20,
  pageToken,
}: {
  account: InternalAccountRecord;
  q?: string;
  maxResults?: number;
  pageToken?: string;
}): Promise<{ messages: InboxMessageSummary[]; nextPageToken?: string }> {
  const { gmail } = getAuthenticatedGmailClient(account);

  const res = await gmail.users.messages.list({
    userId: 'me',
    q,
    maxResults,
    pageToken,
  });

  const messageSummaries: InboxMessageSummary[] = [];

  if (res.data.messages && Array.isArray(res.data.messages)) {
    // Fetch metadata for each message in parallel batches of 5 to remain performant and rate-friendly
    const fetchPromises = res.data.messages.map(async (item) => {
      if (!item.id) return null;
      try {
        const detail = await gmail.users.messages.get({
          userId: 'me',
          id: item.id,
          format: 'metadata',
          metadataHeaders: ['Subject', 'From', 'To', 'Date', 'Message-ID'],
        });

        const headers = detail.data.payload?.headers;
        const labels = detail.data.labelIds || [];
        const timestamp = parseInt(detail.data.internalDate || '0', 10) || Date.now();

        return {
          id: detail.data.id || item.id,
          threadId: detail.data.threadId || item.threadId || item.id,
          accountId: account.id,
          accountEmail: account.email,
          subject: getHeaderValue(headers, 'Subject') || '(No Subject)',
          from: getHeaderValue(headers, 'From') || 'Unknown Sender',
          to: getHeaderValue(headers, 'To') || account.email,
          date: getHeaderValue(headers, 'Date') || new Date(timestamp).toISOString(),
          timestamp,
          snippet: detail.data.snippet || '',
          labelIds: labels,
          unread: labels.includes('UNREAD'),
          starred: labels.includes('STARRED'),
        } as InboxMessageSummary;
      } catch (e) {
        console.error(`Failed to fetch metadata for message ${item.id}:`, e);
        return null;
      }
    });

    const results = await Promise.all(fetchPromises);
    for (const r of results) {
      if (r) messageSummaries.push(r);
    }
  }

  return {
    messages: messageSummaries,
    nextPageToken: res.data.nextPageToken || undefined,
  };
}

export async function getThreadDetails({
  account,
  threadId,
}: {
  account: InternalAccountRecord;
  threadId: string;
}): Promise<ThreadDetail> {
  const { gmail } = getAuthenticatedGmailClient(account);

  const res = await gmail.users.threads.get({
    userId: 'me',
    id: threadId,
    format: 'full',
  });

  const parsedMessages: ThreadMessageItem[] = [];

  if (res.data.messages && Array.isArray(res.data.messages)) {
    for (const msg of res.data.messages) {
      const headers = msg.payload?.headers;
      const timestamp = parseInt(msg.internalDate || '0', 10) || Date.now();
      const body = extractBodyFromPayload(msg.payload);

      parsedMessages.push({
        id: msg.id || '',
        threadId: msg.threadId || threadId,
        subject: getHeaderValue(headers, 'Subject') || '(No Subject)',
        from: getHeaderValue(headers, 'From') || 'Unknown Sender',
        to: getHeaderValue(headers, 'To') || account.email,
        date: getHeaderValue(headers, 'Date') || new Date(timestamp).toISOString(),
        timestamp,
        snippet: msg.snippet || '',
        bodyHtml: body.html,
        bodyPlain: body.text,
        labelIds: msg.labelIds || [],
        messageIdHeader: getHeaderValue(headers, 'Message-ID') || undefined,
      });
    }
  }

  return {
    id: res.data.id || threadId,
    historyId: res.data.historyId || undefined,
    messages: parsedMessages,
  };
}

export async function sendThreadReply({
  account,
  threadId,
  inReplyToMessageId,
  to,
  subject,
  body,
  isHtml = true,
}: {
  account: InternalAccountRecord;
  threadId: string;
  inReplyToMessageId?: string;
  to: string;
  subject: string;
  body: string;
  isHtml?: boolean;
}) {
  const { gmail } = getAuthenticatedGmailClient(account);

  const normalizedSubject = subject.toLowerCase().startsWith('re:') ? subject : `Re: ${subject}`;

  const rawMessage = encodeMimeEmail({
    fromName: account.name,
    fromEmail: account.email,
    to,
    subject: normalizedSubject,
    body,
    isHtml,
    inReplyTo: inReplyToMessageId,
    references: inReplyToMessageId,
  });

  const response = await gmail.users.messages.send({
    userId: 'me',
    requestBody: {
      raw: rawMessage,
      threadId,
    },
  });

  return {
    messageId: response.data.id || null,
    threadId: response.data.threadId || threadId,
    labelIds: response.data.labelIds || [],
  };
}

export async function modifyMessageLabels({
  account,
  messageId,
  addLabelIds = [],
  removeLabelIds = [],
}: {
  account: InternalAccountRecord;
  messageId: string;
  addLabelIds?: string[];
  removeLabelIds?: string[];
}) {
  const { gmail } = getAuthenticatedGmailClient(account);
  const response = await gmail.users.messages.modify({
    userId: 'me',
    id: messageId,
    requestBody: {
      addLabelIds,
      removeLabelIds,
    },
  });
  return response.data;
}

export async function getMailboxProfile({
  account,
}: {
  account: InternalAccountRecord;
}): Promise<MailboxProfile> {
  const { gmail } = getAuthenticatedGmailClient(account);

  const profileRes = await gmail.users.getProfile({ userId: 'me' });
  let aliases: any[] = [];

  try {
    const sendAsRes = await gmail.users.settings.sendAs.list({ userId: 'me' });
    aliases = sendAsRes.data.sendAs || [];
  } catch (err) {
    // sendAs.list might require additional permissions or may not be permitted in some accounts
    console.warn('Could not retrieve sendAs list:', err);
  }

  return {
    emailAddress: profileRes.data.emailAddress || account.email,
    messagesTotal: profileRes.data.messagesTotal || 0,
    threadsTotal: profileRes.data.threadsTotal || 0,
    historyId: profileRes.data.historyId || undefined,
    aliases: aliases.map((a) => ({
      sendAsEmail: a.sendAsEmail,
      displayName: a.displayName,
      isDefault: a.isDefault,
      signature: a.signature,
    })),
  };
}
