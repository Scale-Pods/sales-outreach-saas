/**
 * Reply-notification recipients: types, limits and pure rules (no database).
 * Kept apart from the server code so pages can use it without downloading the database library.
 */
export const MAX_WORKSPACE_RECIPIENTS = 10;
export const MAX_CAMPAIGN_RECIPIENTS = 5;
export const VERIFICATION_RESEND_COOLDOWN_MS = 60_000;
export const ALERT_HOURLY_LIMIT_PER_RECIPIENT = 20;
export const MAX_CONSECUTIVE_HARD_FAILS = 3;

export type NotificationScope = 'workspace' | 'campaign';
export type NotificationRoutingMode = 'inherit' | 'add' | 'override';
export type NotificationRecipientStatus = 'pending' | 'verified' | 'disabled' | 'bouncing';
export type NotificationCategoryKey = 'positive' | 'negative' | 'ooo' | 'all' | 'disconnect';

export const VALID_NOTIFICATION_CATEGORIES: readonly NotificationCategoryKey[] = [
  'positive',
  'negative',
  'ooo',
  'all',
  'disconnect',
] as const;

export interface NotificationRecipientRecord {
  id: string;
  workspace_id: string;
  scope: NotificationScope;
  campaign_id: string | null;
  email: string;
  display_name: string | null;
  categories: NotificationCategoryKey[];
  status: NotificationRecipientStatus;
  verification_sent_at?: string | null;
  verified_at?: string | null;
  unsubscribed_at?: string | null;
  consecutive_failures?: number;
  last_error?: string | null;
  created_at?: string;
}

const SIMPLE_EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/;

export function normalizeRecipientEmail(raw: string): string {
  return String(raw || '').trim().toLowerCase();
}

export function isValidRecipientEmail(email: string): boolean {
  return SIMPLE_EMAIL_RE.test(normalizeRecipientEmail(email));
}

/**
 * Parses a comma-, semicolon-, or newline-separated recipient list (supporting `Name <email>` or plain emails),
 * returning unique lowercase entries preserving insertion order.
 */
export function parsePastedRecipientEmails(
  rawInput: string | string[]
): Array<{ email: string; display_name: string | null }> {
  const chunks = Array.isArray(rawInput)
    ? rawInput
    : String(rawInput || '').split(/[\n,;]+/);

  const seen = new Set<string>();
  const out: Array<{ email: string; display_name: string | null }> = [];

  for (const chunk of chunks) {
    const trimmed = String(chunk || '').trim();
    if (!trimmed) continue;

    let name: string | null = null;
    let emailCandidate = trimmed;

    const angleMatch = trimmed.match(/^(?:"?([^"<]+)"?\s*)?<([^<>@\s]+@[^<>@\s]+)>$/);
    if (angleMatch) {
      name = (angleMatch[1] || '').trim() || null;
      emailCandidate = angleMatch[2];
    }

    const email = normalizeRecipientEmail(emailCandidate);
    if (!isValidRecipientEmail(email) || seen.has(email)) continue;

    seen.add(email);
    out.push({ email, display_name: name });
  }

  return out;
}

export function recipientMatchesCategory(
  recipientCategories: readonly string[] | null | undefined,
  category: NotificationCategoryKey
): boolean {
  const list = Array.isArray(recipientCategories) ? recipientCategories : [];
  if (list.includes(category)) return true;
  if (category !== 'disconnect' && list.includes('all')) return true;
  return false;
}

/**
 * Pure recipient resolver implementing inherit/add/override routing, category filtering,
 * verified-only & unsubscribed exclusions, and lowercase email deduplication.
 */
export function resolveRecipientsFromList(params: {
  routingMode: NotificationRoutingMode;
  category: NotificationCategoryKey;
  workspaceRecipients: NotificationRecipientRecord[];
  campaignRecipients: NotificationRecipientRecord[];
}): NotificationRecipientRecord[] {
  const mode: NotificationRoutingMode =
    params.routingMode === 'add' || params.routingMode === 'override'
      ? params.routingMode
      : 'inherit';

  let candidates: NotificationRecipientRecord[];
  if (mode === 'inherit') {
    candidates = params.workspaceRecipients;
  } else if (mode === 'override') {
    candidates = params.campaignRecipients;
  } else {
    // 'add': campaign overrides same email metadata while keeping union without duplicates
    candidates = [...params.campaignRecipients, ...params.workspaceRecipients];
  }

  const deduped = new Map<string, NotificationRecipientRecord>();
  for (const r of candidates) {
    const email = normalizeRecipientEmail(r.email);
    if (!email || deduped.has(email)) continue;
    if (r.status !== 'verified') continue;
    if (r.unsubscribed_at) continue;
    if (!recipientMatchesCategory(r.categories, params.category)) continue;
    deduped.set(email, { ...r, email });
  }

  return Array.from(deduped.values());
}
