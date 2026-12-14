import { createAdminClient } from './supabase/admin';
import type { WorkspaceNotificationSettings } from './reply-notifications';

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

export function buildLegacyCategories(settings: WorkspaceNotificationSettings): NotificationCategoryKey[] {
  const out: NotificationCategoryKey[] = [];
  if (settings.notify_on_positive) out.push('positive');
  if (settings.notify_on_negative) out.push('negative');
  if (settings.notify_on_ooo) out.push('ooo');
  if (settings.notify_on_all_replies) out.push('all');
  if (settings.notify_on_disconnect) out.push('disconnect');
  return out;
}

/**
 * Pure resolution gate enforcing Item A:
 * Legacy `workspace_notification_settings` fallback runs ONLY when:
 * - `tableMissing` is true (`notification_recipients` / migration 048 not applied yet), OR
 * - Workspace has NEVER migrated (`migratedAt` is null/empty AND zero rows exist).
 * Once migrated (`migratedAt` set), deleting, disabling, or unsubscribing all recipients yields `[]`.
 */
export function resolveRecipientsWithMigrationState(params: {
  workspaceId: string;
  tableMissing: boolean;
  migratedAt: string | null | undefined;
  routingMode: NotificationRoutingMode;
  category: NotificationCategoryKey;
  workspaceRecipients: NotificationRecipientRecord[];
  campaignRecipients: NotificationRecipientRecord[];
  legacySettings?: WorkspaceNotificationSettings | null;
}): NotificationRecipientRecord[] {
  const neverMigrated =
    !params.migratedAt &&
    params.workspaceRecipients.length === 0 &&
    params.campaignRecipients.length === 0;

  if (params.tableMissing || neverMigrated) {
    const legacyEmail = normalizeRecipientEmail(params.legacySettings?.notify_email || '');
    if (legacyEmail && isValidRecipientEmail(legacyEmail) && params.legacySettings) {
      const legacyCats = buildLegacyCategories(params.legacySettings);
      const fallbackRow: NotificationRecipientRecord = {
        id: `legacy_${params.workspaceId}`,
        workspace_id: params.workspaceId,
        scope: 'workspace',
        campaign_id: null,
        email: legacyEmail,
        display_name: null,
        categories: legacyCats,
        status: 'verified',
      };
      return recipientMatchesCategory(legacyCats, params.category) ? [fallbackRow] : [];
    }
    return [];
  }

  return resolveRecipientsFromList({
    routingMode: params.routingMode,
    category: params.category,
    workspaceRecipients: params.workspaceRecipients,
    campaignRecipients: params.campaignRecipients,
  });
}

/**
 * Resolves eligible verified notification recipients for a workspace / campaign / category.
 * Uses `workspaces.migrated_to_recipients_at` so migrated workspaces never resurrect legacy alerts.
 */
export async function resolveRecipients(
  workspaceId: string,
  campaignId: string | null | undefined,
  category: NotificationCategoryKey,
  legacySettings?: WorkspaceNotificationSettings | null
): Promise<{
  routingMode: NotificationRoutingMode;
  recipients: NotificationRecipientRecord[];
  tableMissing: boolean;
}> {
  const admin = createAdminClient();
  let routingMode: NotificationRoutingMode = 'inherit';

  if (campaignId) {
    const { data: camp } = await admin
      .from('campaigns')
      .select('notification_routing')
      .eq('id', campaignId)
      .eq('workspace_id', workspaceId)
      .maybeSingle();
    const rawRouting = String(camp?.notification_routing || 'inherit').toLowerCase();
    if (rawRouting === 'add' || rawRouting === 'override') {
      routingMode = rawRouting;
    }
  }

  const [{ data: rows, error }, wsRes] = await Promise.all([
    admin
      .from('notification_recipients')
      .select(
        'id, workspace_id, scope, campaign_id, email, display_name, categories, status, verification_sent_at, verified_at, unsubscribed_at, consecutive_failures, last_error, created_at'
      )
      .eq('workspace_id', workspaceId),
    admin
      .from('workspaces')
      .select('migrated_to_recipients_at')
      .eq('id', workspaceId)
      .maybeSingle(),
  ]);

  if (error) {
    return {
      routingMode,
      recipients: resolveRecipientsWithMigrationState({
        workspaceId,
        tableMissing: true,
        migratedAt: null,
        routingMode,
        category,
        workspaceRecipients: [],
        campaignRecipients: [],
        legacySettings,
      }),
      tableMissing: true,
    };
  }

  const allRows = (rows || []) as NotificationRecipientRecord[];
  const workspaceRecipients = allRows.filter((r) => r.scope === 'workspace');
  const campaignRecipients = campaignId
    ? allRows.filter((r) => r.scope === 'campaign' && r.campaign_id === campaignId)
    : [];
  const migratedAt = (wsRes.data as { migrated_to_recipients_at?: string | null } | null)
    ?.migrated_to_recipients_at ?? null;

  return {
    routingMode,
    recipients: resolveRecipientsWithMigrationState({
      workspaceId,
      tableMissing: false,
      migratedAt,
      routingMode,
      category,
      workspaceRecipients,
      campaignRecipients,
      legacySettings,
    }),
    tableMissing: false,
  };
}

export async function recordRecipientDeliveryOutcome(
  admin: ReturnType<typeof createAdminClient>,
  recipientId: string | null | undefined,
  outcome: { ok: boolean; hardFailure?: boolean; error?: string }
): Promise<void> {
  if (!recipientId || recipientId.startsWith('legacy_')) return;
  try {
    if (outcome.ok) {
      await admin
        .from('notification_recipients')
        .update({ consecutive_failures: 0, last_error: null })
        .eq('id', recipientId)
        .gt('consecutive_failures', 0);
      return;
    }

    if (!outcome.hardFailure) return;

    const { data: cur } = await admin
      .from('notification_recipients')
      .select('consecutive_failures')
      .eq('id', recipientId)
      .maybeSingle();

    const nextFails = Number(cur?.consecutive_failures || 0) + 1;
    await admin
      .from('notification_recipients')
      .update({
        consecutive_failures: nextFails,
        last_error: (outcome.error || 'Delivery failed').slice(0, 320),
        ...(nextFails >= MAX_CONSECUTIVE_HARD_FAILS ? { status: 'bouncing' } : {}),
      })
      .eq('id', recipientId);
  } catch {
    // Non-fatal bookkeeping
  }
}
