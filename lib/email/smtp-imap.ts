import { htmlToPlainText } from './html-to-text';
import nodemailer, { SendMailOptions } from 'nodemailer';
import { ImapFlow } from 'imapflow';
import { InternalAccountRecord, InboxMessageSummary, ThreadDetail } from './types';
import {
  formatTransportError,
  resolveImapTransportSecurity,
  resolveSmtpTransportSecurity,
} from './provider-presets';
import { assertSafeMailServerHost, mailTlsRejectUnauthorized, validateMailServerHost } from './ssrf';

export {
  formatTransportError,
  resolveImapTransportSecurity,
  resolveSmtpTransportSecurity,
} from './provider-presets';

/**
 * Instantiates an ImapFlow client with bounded timeouts and a permanent error handler
 * so transient socket ETIMEDOUT / ECONNRESET events never crash the worker process.
 */
export function createSafeImapClient(opts: {
  host: string;
  port: number;
  secure?: boolean;
  user: string;
  pass: string;
  label?: string;
  connectionTimeout?: number;
  greetingTimeout?: number;
  socketTimeout?: number;
}): ImapFlow {
  const imapSec = resolveImapTransportSecurity(opts.port);
  const client = new ImapFlow({
    host: opts.host.trim(),
    port: opts.port,
    secure: opts.secure !== undefined ? opts.secure : imapSec.secure,
    auth: {
      user: opts.user.trim(),
      pass: opts.pass.trim(),
    },
    tls: {
      rejectUnauthorized: mailTlsRejectUnauthorized(),
    },
    clientInfo: {
      name: 'ScalePods-Outreach',
      version: '1.0.0',
    },
    connectionTimeout: opts.connectionTimeout ?? 15_000,
    greetingTimeout: opts.greetingTimeout ?? 15_000,
    socketTimeout: opts.socketTimeout ?? 25_000,
    logger: false,
  });

  client.on('error', (err: any) => {
    console.warn(`[IMAP socket error] ${opts.label || opts.user}:`, err?.code || err?.message || err);
  });

  return client;
}

export async function verifySmtpCredentials({
  email,
  appPassword,
  host = 'smtp.gmail.com',
  port = 465,
}: {
  email: string;
  appPassword: string;
  host?: string;
  port?: number;
}): Promise<{ valid: boolean; error?: string }> {
  const cleanPassword = appPassword.trim();
  const cleanHost = host.trim();
  const { secure, requireTLS } = resolveSmtpTransportSecurity(port);

  const hostCheck = await validateMailServerHost(cleanHost, port);
  if (!hostCheck.safe) {
    return { valid: false, error: hostCheck.error };
  }

  const transporter = nodemailer.createTransport({
    host: cleanHost,
    port,
    secure,
    requireTLS,
    auth: {
      user: email.trim(),
      pass: cleanPassword,
    },
    tls: {
      rejectUnauthorized: mailTlsRejectUnauthorized(),
    },
    connectionTimeout: 10_000,
    greetingTimeout: 12_000,
    socketTimeout: 12_000,
  });

  try {
    await transporter.verify();
    return { valid: true };
  } catch (err: any) {
    console.error(`SMTP verification failed on ${cleanHost}:${port}:`, err);
    return {
      valid: false,
      error: formatTransportError('SMTP', cleanHost, port, err),
    };
  }
}

export async function verifyImapCredentials({
  host = 'imap.gmail.com',
  port = 993,
  user,
  pass,
  secure,
}: {
  host?: string;
  port?: number;
  user: string;
  pass: string;
  secure?: boolean;
}): Promise<{ valid: boolean; error?: string }> {
  const cleanPassword = pass.trim();
  const cleanHost = host.trim();
  const resolvedSecure =
    secure !== undefined ? secure : resolveImapTransportSecurity(port).secure;

  const hostCheck = await validateMailServerHost(cleanHost, port);
  if (!hostCheck.safe) {
    return { valid: false, error: hostCheck.error };
  }

  const client = createSafeImapClient({
    host: cleanHost,
    port,
    secure: resolvedSecure,
    user,
    pass: cleanPassword,
    label: `verify:${user}`,
    connectionTimeout: 10_000,
    greetingTimeout: 12_000,
    socketTimeout: 12_000,
  });

  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');
    lock.release();
    await client.logout();
    return { valid: true };
  } catch (err: any) {
    console.error(`IMAP verification failed on ${cleanHost}:${port}:`, err);
    try {
      await client.logout();
    } catch (_) {}
    return {
      valid: false,
      error: formatTransportError('IMAP', cleanHost, port, err),
    };
  }
}

export async function sendEmailViaSmtp({
  account,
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
  account: InternalAccountRecord;
  to: string;
  subject: string;
  body: string;
  isHtml?: boolean;
  inReplyTo?: string;
  references?: string;
  listUnsubscribe?: string | null;
  listUnsubscribePost?: string | null;
  replyTo?: string | null;
}) {
  const user = account.smtp_user || account.email;
  const pass = (account.smtp_password || account.app_password || '').trim();
  const host = account.smtp_host || 'smtp.gmail.com';
  const port = account.smtp_port || 465;
  await assertSafeMailServerHost(host, port);

  if (!pass) {
    throw new Error('No SMTP password configured for this account.');
  }

  const smtpSec = resolveSmtpTransportSecurity(port);
  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: smtpSec.secure,
    requireTLS: smtpSec.requireTLS,
    auth: {
      user,
      pass,
    },
    tls: {
      rejectUnauthorized: mailTlsRejectUnauthorized(),
    },
    connectionTimeout: 10_000,
    greetingTimeout: 12_000,
    socketTimeout: 15_000,
  });

  const fromHeader = account.name
    ? `"${account.name.replace(/["\r\n]/g, '')}" <${account.email}>`
    : account.email;

  const headers: Record<string, string> = {};
  if (listUnsubscribe) {
    headers['List-Unsubscribe'] = listUnsubscribe;
  }
  if (listUnsubscribePost) {
    headers['List-Unsubscribe-Post'] = listUnsubscribePost;
  }

  const mailOptions: SendMailOptions = {
    from: fromHeader,
    to: to.trim(),
    replyTo: replyTo ? replyTo.trim() : undefined,
    subject: subject.trim(),
    html: isHtml ? body : undefined,
    text: isHtml ? htmlToPlainText(body) : body,
    inReplyTo,
    references,
    headers: Object.keys(headers).length > 0 ? headers : undefined,
  };

  const info = await transporter.sendMail(mailOptions);

  return {
    messageId: info.messageId,
    threadId: inReplyTo || info.messageId,
    accepted: info.accepted,
  };
}

export async function listInboxViaImap({
  account,
  limit = 20,
}: {
  account: InternalAccountRecord;
  limit?: number;
}): Promise<InboxMessageSummary[]> {
  const user = account.imap_user || account.email;
  const pass = (account.imap_password || account.app_password || '').trim();
  const host = account.imap_host || 'imap.gmail.com';
  const port = account.imap_port || 993;

  if (!pass) {
    throw new Error('No IMAP password configured for this account.');
  }
  await assertSafeMailServerHost(host, port);

  const client = createSafeImapClient({
    host,
    port,
    user,
    pass,
    label: account.email,
  });

  const summaries: InboxMessageSummary[] = [];

  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');

    try {
      const mailbox = client.mailbox;
      if (!mailbox || mailbox.exists === 0) {
        return [];
      }

      const total = mailbox.exists;
      const startSeq = Math.max(1, total - limit + 1);
      const range = `${startSeq}:${total}`;

      for await (const msg of client.fetch(range, {
        envelope: true,
        flags: true,
        internalDate: true,
      })) {
        const envelope = msg.envelope;
        if (!envelope) continue;

        const sender = envelope.from?.[0]
          ? `${envelope.from[0].name || ''} <${envelope.from[0].address || ''}>`.trim()
          : 'Unknown';
        const recipient = envelope.to?.[0]?.address || account.email;
        const flags = Array.from(msg.flags || []);
        const unread = !flags.includes('\\Seen');
        const starred = flags.includes('\\Flagged');
        const timestamp = msg.internalDate ? new Date(msg.internalDate).getTime() : Date.now();

        summaries.push({
          id: String(msg.uid),
          threadId: envelope.messageId || String(msg.uid),
          accountId: account.id,
          accountEmail: account.email,
          subject: envelope.subject || '(No Subject)',
          from: sender,
          to: recipient,
          date: msg.internalDate ? new Date(msg.internalDate).toISOString() : new Date().toISOString(),
          timestamp,
          snippet: envelope.subject || '',
          labelIds: unread ? ['UNREAD', 'INBOX'] : ['INBOX'],
          unread,
          starred,
        });
      }
    } finally {
      lock.release();
    }

    await client.logout();
  } catch (err) {
    console.error(`IMAP list error for ${account.email}:`, err);
  }

  return summaries.reverse();
}

export async function getMessageDetailsViaImap({
  account,
  uid,
}: {
  account: InternalAccountRecord;
  uid: string;
}): Promise<ThreadDetail | null> {
  const user = account.imap_user || account.email;
  const pass = (account.imap_password || account.app_password || '').trim();
  const host = account.imap_host || 'imap.gmail.com';
  const port = account.imap_port || 993;

  if (!pass) return null;
  await assertSafeMailServerHost(host, port);

  const client = createSafeImapClient({
    host,
    port,
    user,
    pass,
    label: account.email,
  });

  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');

    try {
      const msg = await client.fetchOne(uid, {
        envelope: true,
        source: true,
        internalDate: true,
        flags: true,
      }, { uid: true });

      if (!msg || !msg.envelope) return null;

      const envelope = msg.envelope;
      const rawSource = msg.source ? msg.source.toString('utf-8') : '';
      const timestamp = msg.internalDate ? new Date(msg.internalDate).getTime() : Date.now();

      return {
        id: uid,
        messages: [
          {
            id: uid,
            threadId: envelope.messageId || uid,
            subject: envelope.subject || '(No Subject)',
            from: envelope.from?.[0]
              ? `${envelope.from[0].name || ''} <${envelope.from[0].address || ''}>`.trim()
              : 'Unknown',
            to: envelope.to?.[0]?.address || account.email,
            date: msg.internalDate ? new Date(msg.internalDate).toISOString() : new Date().toISOString(),
            timestamp,
            snippet: envelope.subject || '',
            bodyHtml: rawSource ? `<pre style="font-family: inherit; white-space: pre-wrap;">${rawSource.substring(0, 3000)}</pre>` : '',
            bodyPlain: rawSource ? rawSource.substring(0, 3000) : '',
            labelIds: ['INBOX'],
            messageIdHeader: envelope.messageId,
          },
        ],
      };
    } finally {
      lock.release();
    }
  } catch (err) {
    console.error('IMAP fetchOne error:', err);
    return null;
  } finally {
    try {
      await client.logout();
    } catch (_) {}
  }
}
