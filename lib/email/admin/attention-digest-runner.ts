/**
 * Server wiring for the daily attention digest (./attention-digest.ts): database lock,
 * platform checks, ticket count and the system mailer. Recipients are the fixed
 * engineering alert list in lib/platform/recipients.ts.
 */
import { createAdminClient } from '@/lib/email/supabase/admin';
import { sendMail } from '@/lib/platform/mailer';
import { EMAIL_ERROR_EMAILS } from '@/lib/platform/recipients';
import { logger } from '@/lib/email/logger';
import { getPlatformAttention } from './attention';
import {
  buildAttentionDigest,
  DigestMail,
  DigestRunResult,
  loadDigestTickets,
  maybeSendAttentionDigest,
} from './attention-digest';

const appUrl = () => (process.env.APP_PUBLIC_URL || process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/$/, '');

const sendDigest = (mail: DigestMail & { to: string[] }) =>
  sendMail({ purpose: 'alert', to: mail.to, subject: mail.subject, text: mail.text, html: mail.html }).catch(() => false);

/** From the background tick: sends today's digest once, after 9:00 India time. Never throws. */
export async function runDailyAttentionDigest(admin = createAdminClient()): Promise<DigestRunResult> {
  const result = await maybeSendAttentionDigest({
    acquireLock: async (key, ttl) => {
      const { data, error } = await admin.rpc('try_acquire_worker_lock', { p_lock_key: key, p_ttl_seconds: ttl });
      if (error) throw new Error(error.message || 'lock_error');
      return Boolean(data);
    },
    loadAttention: () => getPlatformAttention(admin as any, admin.schema('ops') as any),
    loadTickets: () => loadDigestTickets(admin as any),
    send: sendDigest,
    recipients: EMAIL_ERROR_EMAILS,
    appUrl: appUrl(),
  });
  if (result.sent || (result.reason !== 'too_early' && result.reason !== 'already_done')) {
    logger.info({ service: 'admin_digest', action: result.sent ? 'sent' : result.reason, date: result.date });
  }
  return result;
}

/** For the admin "Email me this now" button: builds today's digest and sends it even on a quiet day. */
export async function sendAttentionDigestNow(
  publicDb: any,
  opsDb: any,
  opts: { preview?: boolean } = {}
): Promise<{ sent: boolean; preview: DigestMail; recipients: string[] }> {
  const [attention, tickets] = await Promise.all([
    getPlatformAttention(publicDb, opsDb),
    loadDigestTickets(publicDb),
  ]);
  const mail = buildAttentionDigest(attention, tickets, { appUrl: appUrl(), force: true })!;
  if (opts.preview) return { sent: false, preview: mail, recipients: EMAIL_ERROR_EMAILS };
  const sent = await sendDigest({ ...mail, to: EMAIL_ERROR_EMAILS });
  return { sent, preview: mail, recipients: EMAIL_ERROR_EMAILS };
}
