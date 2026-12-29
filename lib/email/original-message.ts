/**
 * Reads one email back from the mailbox it arrived in, to get what we don't store: who else was on
 * it (To / CC) and its files. Used by Reply all, Forward and attachment downloads.
 */
import { simpleParser, type ParsedMail } from 'mailparser';
import { buildInternalAccountRecord } from './supabase-dispatch';
import { getFreshGmailClientForAccount } from './google-auth';
import { ensureFreshMicrosoftToken } from './microsoft';
import { createSafeImapClient } from './smtp-imap';
import { assertSafeMailServerHost } from './ssrf';
import { parseAddressList } from './mail-extras';

const MAX_RAW_BYTES = 30 * 1024 * 1024;

export class OriginalUnavailableError extends Error {
  status = 404;
  constructor(message: string) {
    super(message);
    this.name = 'OriginalUnavailableError';
  }
}

/** Opens an IMAP connection for any connected inbox (app password, custom mail server or Microsoft). */
export async function openImapForAccount(accountRow: any) {
  const internal = buildInternalAccountRecord(accountRow);
  if (internal.auth_type !== 'microsoft_oauth' && accountRow.imap_enabled === false) {
    throw new OriginalUnavailableError(`${accountRow.email} is set up for sending only, so its mail can't be read.`);
  }
  const host = internal.imap_host || 'imap.gmail.com';
  const port = internal.imap_port || 993;
  const accessToken =
    internal.auth_type === 'microsoft_oauth'
      ? (await ensureFreshMicrosoftToken(accountRow, 'outlook')).accessToken
      : null;
  const pass = accessToken ? '' : internal.imap_password || internal.app_password || '';
  if (!accessToken && !pass) {
    throw new OriginalUnavailableError(`${accountRow.email} has no password saved for reading mail.`);
  }
  await assertSafeMailServerHost(host, port);
  const client = createSafeImapClient({
    host,
    port,
    user: internal.imap_user || accountRow.email,
    ...(accessToken ? { accessToken } : { pass }),
    label: accountRow.email,
  });
  await client.connect();
  return client;
}

/** The id inside "<…>". */
export const bareMessageId = (id: string) => String(id || '').trim().replace(/^<+|>+$/g, '');
/**
 * A Message-ID comes from the sender and goes into a Gmail search, so one that could read as
 * extra search words (spaces, quotes, brackets) is not searched for.
 */
export const isSearchableId = (id: string) => /^[^\s"()<>]{1,900}$/.test(bareMessageId(id));

async function rawFromGmail(accountRow: any, messageId: string): Promise<Buffer | null> {
  const { gmail } = await getFreshGmailClientForAccount(accountRow);
  const bare = bareMessageId(messageId);
  let gmailId: string | null = null;
  if (bare.includes('@')) {
    if (!isSearchableId(bare)) return null;
    const list = await gmail.users.messages.list({
      userId: 'me',
      q: `rfc822msgid:${bare}`,
      includeSpamTrash: true,
      maxResults: 1,
    });
    gmailId = list.data.messages?.[0]?.id || null;
  } else {
    gmailId = bare; // some rows hold Gmail's own id
  }
  if (!gmailId) return null;
  const res = await gmail.users.messages.get({ userId: 'me', id: gmailId, format: 'raw' });
  return res.data.raw ? Buffer.from(res.data.raw, 'base64url') : null;
}

async function rawFromImap(accountRow: any, messageId: string): Promise<Buffer | null> {
  const client = await openImapForAccount(accountRow);
  try {
    const boxes = await client.list();
    const others = boxes
      .filter((b: any) => ['\\Junk', '\\All', '\\Archive', '\\Trash'].includes(b.specialUse))
      .map((b: any) => b.path);
    for (const path of ['INBOX', ...others]) {
      const lock = await client.getMailboxLock(path);
      try {
        const uids = await client.search({ header: { 'message-id': messageId } }, { uid: true });
        const uid = Array.isArray(uids) ? uids[uids.length - 1] : null;
        if (!uid) continue;
        const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
        if (msg && msg.source) return msg.source;
      } finally {
        lock.release();
      }
    }
    return null;
  } finally {
    try {
      await client.logout();
    } catch {
      // already closed
    }
  }
}

export async function fetchOriginalMessage(accountRow: any, messageId: string | null): Promise<ParsedMail> {
  if (!messageId) throw new OriginalUnavailableError('This email has no id to look it up by.');
  const raw =
    accountRow.provider === 'google_oauth'
      ? await rawFromGmail(accountRow, messageId)
      : await rawFromImap(accountRow, messageId);
  if (!raw) throw new OriginalUnavailableError(`This email is no longer in ${accountRow.email}.`);
  if (raw.length > MAX_RAW_BYTES) throw new OriginalUnavailableError('This email is too large to open here.');
  const mail = await simpleParser(raw);
  // A search can match more than the id asked for (IMAP matches part of a header): check it is that email.
  const sameId = (a: string, b: string) => bareMessageId(a).toLowerCase() === bareMessageId(b).toLowerCase();
  if (messageId.includes('@') && mail.messageId && !sameId(mail.messageId, messageId)) {
    throw new OriginalUnavailableError(`This email is no longer in ${accountRow.email}.`);
  }
  return mail;
}

function addressesOf(field: any): string[] {
  const groups = Array.isArray(field) ? field : field ? [field] : [];
  return parseAddressList(
    groups.flatMap((g: any) => (g.value || []).map((v: any) => v.address).filter(Boolean))
  );
}

export function summarizeOriginal(mail: ParsedMail) {
  return {
    from: addressesOf(mail.from),
    to: addressesOf(mail.to),
    cc: addressesOf(mail.cc),
    attachments: realAttachments(mail).map((a, index) => ({
      index,
      name: a.filename || `attachment-${index + 1}`,
      type: a.contentType || 'application/octet-stream',
      size: a.size || a.content?.length || 0,
    })),
  };
}

/** Files someone attached, without the pictures that are only part of the message's layout. */
export function realAttachments(mail: ParsedMail) {
  return (mail.attachments || []).filter((a: any) => !(a.related || (a.contentDisposition === 'inline' && a.cid)));
}
