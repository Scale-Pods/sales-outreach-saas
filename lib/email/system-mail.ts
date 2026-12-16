/**
 * Detects inbound mail that was written by a machine rather than by the
 * prospect: delivery failures, account/security notices (e.g. Google's
 * "recovery email" or "security alert" mails), and no-reply notifications.
 *
 * Such mail must never be classified as a prospect intent (it was being
 * marked "unsubscribe" or "interested" because of footer text), never get an
 * AI draft or autopilot reply, never suppress a lead and never cost an LLM
 * call. Out-of-office auto-replies are NOT system mail: they come from a real
 * person's mailbox and keep their own category.
 */

export type SystemMailKind = 'bounce' | 'account_notice' | 'automated_notification';

export interface SystemMailVerdict {
  isSystem: boolean;
  kind: SystemMailKind | null;
  reason: string | null;
}

const NOT_SYSTEM: SystemMailVerdict = { isSystem: false, kind: null, reason: null };

const BOUNCE_LOCALPART = /^(mailer-?daemon|postmaster|mail-?daemon|delivery-?subsystem|bounces?|mdaemon)([+.@-]|$)/i;
const BOUNCE_SUBJECT =
  /\b(delivery status notification|undeliver(?:ed|able)( mail| message)?|failure notice|returned mail|mail delivery (?:failed|failure|subsystem)|message not delivered|delivery has failed|address not found|delivery incomplete|could not be delivered|non-?delivery report)\b/i;

// Addresses that by name cannot take a reply.
const NOREPLY_LOCALPART = /^(no-?reply|noreply|do-?not-?reply|donotreply|account-security-noreply|accounts?-noreply)([+._-][^@]*)?$/i;
// Role mailboxes that only send notifications (exact names only).
const NOTIFIER_LOCALPART = /^(notifications?|alerts?|mailer|automated)$/i;
// A security@ mailbox can belong to a real prospect; only count it with account wording.
const SECURITY_LOCALPART = /^security$/i;

// Providers whose account mail is never a prospect writing back.
const ACCOUNT_SENDER_DOMAINS = [
  'accounts.google.com',
  'accountprotection.microsoft.com',
  'account.microsoft.com',
  'id.apple.com',
  'email.apple.com',
  'security.yahoo.com',
  'zoho.com',
];

const ACCOUNT_SUBJECT =
  /\b(security alert|recovery (?:email|phone)|verify your (?:email|account|recovery)|sign-?in attempt|new sign-?in|signed in to|suspicious (?:sign-?in|activity)|password (?:reset|changed|was changed)|2-?step verification|two-?factor|verification code|app password|critical security|your account (?:has been|was) (?:accessed|locked|suspended))\b/i;

function splitAddress(email: string | null | undefined): { local: string; domain: string } {
  const raw = String(email || '').trim().toLowerCase();
  const m = raw.match(/<([^>]+)>/);
  const addr = (m ? m[1] : raw).trim();
  const at = addr.lastIndexOf('@');
  if (at < 0) return { local: addr, domain: '' };
  return { local: addr.slice(0, at), domain: addr.slice(at + 1) };
}

function domainMatches(domain: string, list: string[]): boolean {
  return list.some((d) => domain === d || domain.endsWith(`.${d}`));
}

export function detectSystemMail(input: {
  fromEmail?: string | null;
  subject?: string | null;
  body?: string | null;
}): SystemMailVerdict {
  const { local, domain } = splitAddress(input.fromEmail);
  const subject = String(input.subject || '').replace(/^\s*((re|fwd?|aw)\s*:\s*)+/i, '');
  const head = String(input.body || '').slice(0, 1500);

  if (local && BOUNCE_LOCALPART.test(local)) {
    return { isSystem: true, kind: 'bounce', reason: 'Delivery failure notice from the mail server' };
  }
  if (BOUNCE_SUBJECT.test(subject)) {
    return { isSystem: true, kind: 'bounce', reason: 'Delivery failure notice' };
  }

  const fromAccountProvider = domain ? domainMatches(domain, ACCOUNT_SENDER_DOMAINS) : false;
  const accountWording = ACCOUNT_SUBJECT.test(subject) || ACCOUNT_SUBJECT.test(head.slice(0, 400));
  const machineSender = Boolean(local) && (NOREPLY_LOCALPART.test(local) || NOTIFIER_LOCALPART.test(local));
  if (fromAccountProvider || ((machineSender || SECURITY_LOCALPART.test(local)) && accountWording)) {
    return { isSystem: true, kind: 'account_notice', reason: 'Account or security notice from an email provider' };
  }

  if (machineSender) {
    return { isSystem: true, kind: 'automated_notification', reason: 'Automated notification from a no-reply address' };
  }

  return NOT_SYSTEM;
}

/** Phrases that mean the contact has left the company (not just "wrong person"). */
export const NO_LONGER_AT_COMPANY_RE =
  /\b(no longer (?:with|at) (?:the company|the firm|[A-Z][\w&.\-]*)|no longer (?:works?|working|employed) (?:at|for|here|with)|(?:has|have) left (?:the company|the firm|the organi[sz]ation|the business)|(?:he|she|they) (?:has|have) left\b|left the company|(?:is|are) not with (?:us|the company) any ?more|(?:my|her|his|their) last day (?:was|at)|this (?:mailbox|email address|inbox) is no longer (?:monitored|active|in use))/i;

export function isNoLongerAtCompany(text: string | null | undefined): boolean {
  return NO_LONGER_AT_COMPANY_RE.test(String(text || ''));
}
