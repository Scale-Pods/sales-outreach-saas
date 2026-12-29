/**
 * Inbox placement test on inboxes you own: send one email from a sending inbox to your other
 * connected inboxes, then look in each to see which folder it landed in. It only says what those
 * particular inboxes did; it is not a panel of strangers' inboxes.
 */
import crypto from 'crypto';
import { buildInternalAccountRecord, recordAccountSend } from './supabase-dispatch';
import { sendEmailViaGmail } from './google';
import { ensureFreshGoogleAccessToken, getFreshGmailClientForAccount } from './google-auth';
import { sendEmailViaMicrosoft } from './microsoft';
import { sendEmailViaSmtp } from './smtp-imap';
import { computeEffectiveDailyLimit } from './send-ramp';
import { openImapForAccount } from './original-message';
import { MailInputError } from './mail-extras';

export const MAX_TEST_INBOXES = 5;

export type Placement = 'waiting' | 'inbox' | 'promotions' | 'spam' | 'other' | 'send_failed' | 'check_failed';

export type PlacementResult = {
  account_id: string;
  email: string;
  message_id: string | null;
  folder: Placement;
  /** False where the mailbox can't show Gmail's Promotions tab (read over IMAP, or not Gmail). */
  sees_tabs: boolean;
  same_domain: boolean;
  checked_at: string | null;
  error?: string;
};

export function canReadInbox(account: any): boolean {
  return account.provider === 'google_oauth' || account.provider === 'microsoft_oauth' || account.imap_enabled !== false;
}

export function isUsableInbox(account: any): boolean {
  return account.is_active !== false && account.connection_status !== 'needs_reconnect';
}

const domainOf = (email: string) => String(email).split('@')[1]?.toLowerCase() || '';

export function gmailPlacement(labelIds: string[]): Placement {
  if (labelIds.includes('SPAM')) return 'spam';
  if (labelIds.includes('TRASH')) return 'other';
  if (labelIds.includes('CATEGORY_PROMOTIONS')) return 'promotions';
  if (labelIds.includes('INBOX')) return 'inbox';
  return 'other';
}

/** Checks the sender and test inboxes before anything is sent. */
export function planPlacementTest(sender: any, seeds: any[], nowMs: number = Date.now()) {
  if (!sender || !isUsableInbox(sender)) throw new MailInputError('Pick a connected inbox to send from.');
  const usable = seeds.filter((s) => s.id !== sender.id && isUsableInbox(s) && canReadInbox(s));
  if (usable.length === 0) {
    throw new MailInputError('Pick at least one other connected inbox that can receive mail here.');
  }
  if (usable.length > MAX_TEST_INBOXES) throw new MailInputError(`Pick at most ${MAX_TEST_INBOXES} test inboxes.`);
  const limit = computeEffectiveDailyLimit(sender, nowMs);
  const used = sender.emails_sent_today || 0;
  if (used + usable.length > limit) {
    throw new MailInputError(
      `${sender.email} has ${Math.max(0, limit - used)} sends left today, and this test needs ${usable.length}.`
    );
  }
  return usable;
}

async function sendOne(sender: any, to: string, subject: string, body: string, isHtml: boolean): Promise<string> {
  const internal = buildInternalAccountRecord(sender);
  const replyTo = sender.reply_to_email || null;
  let messageId: string | null = null;
  if (internal.auth_type === 'oauth') {
    const tokens = await ensureFreshGoogleAccessToken(sender);
    internal.access_token = tokens.accessToken;
    internal.refresh_token = tokens.refreshToken;
    internal.token_expiry = tokens.expiryDate;
    messageId = (await sendEmailViaGmail({ account: internal, to, subject, body, isHtml, replyTo })).messageId || null;
  } else if (internal.auth_type === 'microsoft_oauth') {
    messageId = (await sendEmailViaMicrosoft(sender, internal, { to, subject, body, isHtml, replyTo })).messageId || null;
  } else {
    messageId = (await sendEmailViaSmtp({ account: internal, to, subject, body, isHtml, replyTo })).messageId || null;
  }
  return messageId || `<placement-${crypto.randomUUID()}@unknown>`;
}

export async function sendPlacementEmails(
  admin: any,
  sender: any,
  seeds: any[],
  mail: { subject: string; body: string; isHtml: boolean }
): Promise<PlacementResult[]> {
  const results: PlacementResult[] = [];
  let sentToday = sender.emails_sent_today || 0;
  for (const seed of seeds) {
    const base: PlacementResult = {
      account_id: seed.id,
      email: seed.email,
      message_id: null,
      folder: 'waiting',
      sees_tabs: seed.provider === 'google_oauth',
      same_domain: domainOf(seed.email) === domainOf(sender.email),
      checked_at: null,
    };
    try {
      base.message_id = await sendOne(sender, seed.email, mail.subject, mail.body, mail.isHtml);
      sentToday = await recordAccountSend(admin, sender.id, sentToday, new Date().toISOString());
    } catch (err: any) {
      base.folder = 'send_failed';
      base.error = String(err?.message || 'Send failed').slice(0, 200);
    }
    results.push(base);
  }
  return results;
}

type Sought = { messageId: string; subject: string; from: string; sentAtMs: number };

async function findInGmail(seed: any, sought: Sought): Promise<Placement> {
  const { gmail } = await getFreshGmailClientForAccount(seed);
  const bare = sought.messageId.replace(/^<|>$/g, '');
  // Some providers replace the Message-ID on the way out, so fall back to sender and subject.
  const queries = [
    `rfc822msgid:${bare}`,
    `from:${sought.from} subject:"${sought.subject.replace(/"/g, ' ')}" after:${Math.floor(sought.sentAtMs / 1000) - 60}`,
  ];
  for (const q of queries) {
    const list = await gmail.users.messages.list({ userId: 'me', q, includeSpamTrash: true, maxResults: 1 });
    const id = list.data.messages?.[0]?.id;
    if (!id) continue;
    const msg = await gmail.users.messages.get({ userId: 'me', id, format: 'minimal' });
    return gmailPlacement(msg.data.labelIds || []);
  }
  return 'waiting';
}

async function findInImap(seed: any, sought: Sought): Promise<Placement> {
  const client = await openImapForAccount(seed);
  try {
    const boxes: any[] = await client.list();
    const spam = boxes.filter((b) => b.specialUse === '\\Junk' || /(^|[/.])(spam|junk)/i.test(b.path)).map((b) => b.path);
    const searches: Array<[string, Placement]> = [['INBOX', 'inbox'], ...spam.map((p): [string, Placement] => [p, 'spam'])];
    for (const [path, placement] of searches) {
      const lock = await client.getMailboxLock(path);
      try {
        let uids = await client.search({ header: { 'message-id': sought.messageId } }, { uid: true });
        if (!Array.isArray(uids) || uids.length === 0) {
          uids = await client.search(
            { from: sought.from, subject: sought.subject, since: new Date(sought.sentAtMs - 86_400_000) },
            { uid: true }
          );
        }
        if (Array.isArray(uids) && uids.length > 0) return placement;
      } finally {
        lock.release();
      }
    }
    return 'waiting';
  } finally {
    try {
      await client.logout();
    } catch {
      // already closed
    }
  }
}

/** Looks in each test inbox that hasn't answered yet. Returns the updated results. */
export async function checkPlacement(
  admin: any,
  workspaceId: string,
  test: { sender_email: string; subject: string; created_at: string; results: PlacementResult[] }
): Promise<PlacementResult[]> {
  return Promise.all(
    test.results.map(async (r) => {
      if (!['waiting', 'check_failed'].includes(r.folder) || !r.message_id) return r;
      const now = new Date().toISOString();
      try {
        const { data: seed } = await admin
          .from('email_accounts')
          .select('*')
          .eq('id', r.account_id)
          .eq('workspace_id', workspaceId)
          .maybeSingle();
        if (!seed) return { ...r, folder: 'check_failed' as const, error: 'That inbox was removed.', checked_at: now };
        const sought = {
          messageId: r.message_id,
          subject: test.subject,
          from: test.sender_email,
          sentAtMs: Date.parse(test.created_at),
        };
        const folder = seed.provider === 'google_oauth' ? await findInGmail(seed, sought) : await findInImap(seed, sought);
        const { error: _old, ...rest } = r;
        return { ...rest, folder, checked_at: now };
      } catch (err: any) {
        return { ...r, folder: 'check_failed' as const, error: String(err?.message || 'Could not read the inbox').slice(0, 200), checked_at: now };
      }
    })
  );
}
