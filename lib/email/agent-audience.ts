import { z } from 'zod';
import { createAdminClient } from './supabase/admin';
import { getAppUrl } from './config';
import {
  defaultSupabasePipelineDeps,
  runNotificationDeliveryPipeline,
} from './reply-notifications';
import { normalizeRecipientEmail } from './notification-recipients';

export type AgentAudienceType = 'campaign_leads' | 'lead_base';
export type AccountSyncScope = 'campaign_only' | 'all';

export function getNewAccountSyncScopeDefault(): AccountSyncScope {
  const raw = String(process.env.NEW_ACCOUNT_SYNC_SCOPE_DEFAULT || '')
    .trim()
    .toLowerCase();
  return raw === 'all' ? 'all' : 'campaign_only';
}

export type AudienceBlockReason =
  | 'outside_audience:not_campaign_lead'
  | 'outside_audience:not_in_lead_base'
  | 'outside_audience:not_our_thread'
  | 'outside_audience:domain_excluded'
  | 'outside_audience:status_excluded'
  | 'outside_audience:daily_cap_reached';

export const DEFAULT_SKIP_CRM_STATUSES = [
  'not_interested',
  'unsubscribed',
  'wrong_person',
] as const;

export const DEFAULT_AGENT_AUDIENCE_SETTINGS = {
  audience: 'campaign_leads' as AgentAudienceType,
  reply_only_in_our_threads: true,
  excluded_domains: [] as string[],
  skip_crm_statuses: [...DEFAULT_SKIP_CRM_STATUSES] as string[],
  daily_ai_run_cap: 200,
};

const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export function normalizeAndValidateExcludedDomains(
  domains: unknown
): { ok: true; value: string[] } | { ok: false; error: string } {
  if (!Array.isArray(domains)) {
    return { ok: false, error: 'excluded_domains must be an array of domain strings' };
  }
  const out = new Set<string>();
  for (const raw of domains) {
    if (typeof raw !== 'string') {
      return { ok: false, error: 'Each excluded domain must be a string' };
    }
    const cleaned = raw.trim().toLowerCase().replace(/^@+/, '');
    if (!cleaned) continue;
    if (cleaned.includes('*') || cleaned.includes('/')) {
      return {
        ok: false,
        error: `Invalid domain "${raw}": wildcards and paths are not allowed (use e.g. competitor.com)`,
      };
    }
    if (!DOMAIN_RE.test(cleaned)) {
      return { ok: false, error: `Invalid domain "${raw}"` };
    }
    out.add(cleaned);
  }
  return { ok: true, value: Array.from(out) };
}

export const AgentAudiencePatchSchema = z.object({
  audience: z.enum(['campaign_leads', 'lead_base']).optional(),
  reply_only_in_our_threads: z.boolean().optional(),
  excluded_domains: z.array(z.string()).optional(),
  skip_crm_statuses: z.array(z.string().min(1)).optional(),
  daily_ai_run_cap: z.number().int().min(1).max(10000).optional(),
  signature: z.string().max(200).nullable().optional(),
  low_info_replies: z.enum(['review', 'skip']).optional(),
});

export interface AgentAudienceConfig {
  id?: string;
  workspace_id?: string;
  name?: string | null;
  audience?: AgentAudienceType | null;
  reply_only_in_our_threads?: boolean | null;
  excluded_domains?: string[] | null;
  skip_crm_statuses?: string[] | null;
  daily_ai_run_cap?: number | null;
  escalation_email?: string | null;
}

export interface AudienceMatchedLead {
  id?: string;
  campaign_id?: string | null;
  lead_id?: string | null;
  status?: string | null;
  crm_status?: string | null;
}

export interface AudienceLeadBaseRecord {
  id: string;
  email?: string | null;
  crm_status?: string | null;
}

export interface AudienceThreadInfo {
  hasWorkspaceOutbound: boolean;
}

export function resolveEffectiveAudience(agent: AgentAudienceConfig | null | undefined) {
  const audience: AgentAudienceType =
    agent?.audience === 'lead_base' ? 'lead_base' : 'campaign_leads';
  const replyOnlyInOurThreads =
    typeof agent?.reply_only_in_our_threads === 'boolean'
      ? agent.reply_only_in_our_threads
      : true;
  const excludedDomains = Array.isArray(agent?.excluded_domains)
    ? agent!.excluded_domains.map((d) => String(d || '').toLowerCase().trim().replace(/^@+/, '')).filter(Boolean)
    : [];
  const skipCrmStatuses = Array.isArray(agent?.skip_crm_statuses)
    ? agent!.skip_crm_statuses.map((s) => String(s || '').toLowerCase().trim()).filter(Boolean)
    : [...DEFAULT_SKIP_CRM_STATUSES];
  const dailyCap =
    typeof agent?.daily_ai_run_cap === 'number' && Number.isFinite(agent.daily_ai_run_cap) && agent.daily_ai_run_cap >= 1
      ? Math.floor(agent.daily_ai_run_cap)
      : 200;

  return {
    audience,
    replyOnlyInOurThreads,
    excludedDomains,
    skipCrmStatuses,
    dailyCap,
  };
}

function statusMatchesSkipList(
  skipSet: Set<string>,
  crmStatus: string | null | undefined,
  leadStatus?: string | null
): boolean {
  const crm = String(crmStatus || '').toLowerCase().trim();
  const st = String(leadStatus || '').toLowerCase().trim();

  if (st === 'unsubscribed' && (skipSet.has('unsubscribed') || skipSet.has('unsubscribe'))) {
    return true;
  }
  if (!crm) return false;
  if (skipSet.has(crm)) return true;
  if ((crm === 'unsubscribe' || crm === 'unsubscribed') && (skipSet.has('unsubscribed') || skipSet.has('unsubscribe'))) {
    return true;
  }
  return false;
}

/**
 * Single canonical audience gate evaluated BEFORE any agent LLM call.
 */
export function evaluateAgentAudience(
  agent: AgentAudienceConfig | null | undefined,
  message: { fromEmail?: string | null },
  matchedLead: AudienceMatchedLead | null | undefined,
  thread: AudienceThreadInfo,
  leadBaseRecord: AudienceLeadBaseRecord | null | undefined,
  dailyRunCount = 0
): { allowed: true } | { allowed: false; reason: AudienceBlockReason } {
  const cfg = resolveEffectiveAudience(agent);
  const fromEmail = String(message.fromEmail || '').toLowerCase().trim();
  const fromDomain = fromEmail.includes('@') ? fromEmail.split('@')[1] : '';

  if (fromDomain && cfg.excludedDomains.includes(fromDomain)) {
    return { allowed: false, reason: 'outside_audience:domain_excluded' };
  }

  if (cfg.audience === 'campaign_leads') {
    if (!matchedLead) {
      return { allowed: false, reason: 'outside_audience:not_campaign_lead' };
    }
  } else {
    if (!matchedLead && !leadBaseRecord) {
      return { allowed: false, reason: 'outside_audience:not_in_lead_base' };
    }
  }

  if (cfg.replyOnlyInOurThreads && !thread.hasWorkspaceOutbound && !matchedLead) {
    return { allowed: false, reason: 'outside_audience:not_our_thread' };
  }

  const skipSet = new Set(cfg.skipCrmStatuses);
  if (
    statusMatchesSkipList(
      skipSet,
      matchedLead?.crm_status ?? leadBaseRecord?.crm_status,
      matchedLead?.status
    )
  ) {
    return { allowed: false, reason: 'outside_audience:status_excluded' };
  }

  if (dailyRunCount >= cfg.dailyCap) {
    return { allowed: false, reason: 'outside_audience:daily_cap_reached' };
  }

  return { allowed: true };
}

export async function getAgentDailyAiRunCount(
  workspaceId: string,
  agentId: string
): Promise<number> {
  const admin = createAdminClient();
  const utcDayStart = new Date();
  utcDayStart.setUTCHours(0, 0, 0, 0);

  const { count, error } = await admin
    .from('ai_agent_runs')
    .select('id', { count: 'exact', head: true })
    .eq('workspace_id', workspaceId)
    .eq('agent_id', agentId)
    .in('outcome', [
      'drafted',
      'auto_replied',
      'scheduled',
      'skipped_ooo',
      'skipped_auto_reply',
      'skipped_negative',
      'skipped_cap',
    ])
    .gte('created_at', utcDayStart.toISOString());

  if (error) return 0;
  return count || 0;
}

/**
 * Handles daily_cap_reached: marks message `needs_review`, writes at most 1 `skipped_daily_cap`
 * run row per UTC day, and sends at most 1 alert per agent per UTC day via the notification outbox.
 */
export async function recordDailyCapReachedOnce(params: {
  workspaceId: string;
  agent: { id: string; name?: string | null; daily_ai_run_cap?: number | null };
  messageId?: string | null;
  rawMessageId?: string | null;
  threadKey?: string | null;
}): Promise<{ loggedRun: boolean; alerted: boolean }> {
  const admin = createAdminClient();
  const utcDay = new Date().toISOString().slice(0, 10);
  const utcDayStart = `${utcDay}T00:00:00.000Z`;
  const cap = resolveEffectiveAudience(params.agent).dailyCap;

  if (params.messageId) {
    await admin
      .from('messages')
      .update({
        ai_triage_status: 'needs_review',
        ai_triage_reason: 'outside_audience:daily_cap_reached',
      })
      .eq('id', params.messageId);
  } else if (params.rawMessageId) {
    await admin
      .from('messages')
      .update({
        ai_triage_status: 'needs_review',
        ai_triage_reason: 'outside_audience:daily_cap_reached',
      })
      .eq('workspace_id', params.workspaceId)
      .eq('message_id', params.rawMessageId);
  }

  // Write at most 1 skipped_daily_cap run row per UTC day
  const { count: existingDailyCapRun } = await admin
    .from('ai_agent_runs')
    .select('id', { count: 'exact', head: true })
    .eq('workspace_id', params.workspaceId)
    .eq('agent_id', params.agent.id)
    .ilike('summary', '%skipped_daily_cap%')
    .gte('created_at', utcDayStart);

  let loggedRun = false;
  if ((existingDailyCapRun || 0) === 0) {
    const runPayload = {
      workspace_id: params.workspaceId,
      agent_id: params.agent.id,
      campaign_id: null,
      lead_id: null,
      thread_key: params.threadKey || `daily-cap-${utcDay}`,
      outcome: 'skipped_daily_cap',
      tokens_used: 0,
      model_used: 'daily_cap_guard',
      summary: `skipped_daily_cap: Daily AI run cap (${cap}) reached on ${utcDay}`,
    };
    const { error: runErr } = await admin.from('ai_agent_runs').insert(runPayload);
    if (runErr && runErr.code === '23514') {
      await admin.from('ai_agent_runs').insert({
        ...runPayload,
        outcome: 'skipped_cap',
      });
    }
    loggedRun = true;
  }

  // Send at most 1 owner/verified recipient alert per agent per UTC day via notification outbox
  let alerted = false;
  const dedupeKey = `agent-daily-cap:${params.agent.id}:${utcDay}`;
  const { data: wsRow } = await admin
    .from('workspaces')
    .select('owner_id')
    .eq('id', params.workspaceId)
    .maybeSingle();

  let targetEmail: string | null = null;
  if (wsRow?.owner_id) {
    try {
      const { data: ownerUser } = await admin.auth.admin.getUserById(wsRow.owner_id);
      const em = normalizeRecipientEmail(ownerUser?.user?.email || '');
      if (em) targetEmail = em;
    } catch {
      // ignore
    }
  }

  if (targetEmail) {
    const appBase = getAppUrl();
    const subject = `[Agent Daily Cap] ${params.agent.name || 'Reply Agent'} reached ${cap} AI runs today`;
    const html = `<div style="font-family:Inter,Arial,sans-serif;padding:20px;"><h3>Daily AI Reply Limit Reached</h3><p>Agent <strong>${params.agent.name || params.agent.id}</strong> reached its daily limit of <strong>${cap}</strong> AI runs on ${utcDay}. New eligible replies are marked <code>needs_review</code> in Unibox.</p><p><a href="${appBase}/dashboard/email?tab=agents">Review Agent Settings</a></p></div>`;
    const res = await runNotificationDeliveryPipeline(
      {
        workspaceId: params.workspaceId,
        campaignId: null,
        threadId: params.threadKey || `daily-cap-${utcDay}`,
        messageId: params.messageId || `daily-cap-${utcDay}`,
        recipientId: null,
        recipientEmail: targetEmail,
        category: 'positive',
        purpose: 'alert',
        subject,
        html,
        text: `Agent ${params.agent.name || params.agent.id} reached its daily AI run cap (${cap}) on ${utcDay}.`,
        leadEmail: targetEmail,
        detectedIntent: 'daily_cap',
        preferredAccountId: null,
        dedupeKey,
      },
      defaultSupabasePipelineDeps(admin)
    );
    alerted = res.status === 'sent';
  }

  return { loggedRun, alerted };
}

export interface AudienceGateStats {
  passed: number;
  daily_cap_hits: number;
  blocked_by_reason: Record<string, number>;
}

export function createAudienceGateStats(): AudienceGateStats {
  return { passed: 0, daily_cap_hits: 0, blocked_by_reason: {} };
}

export function recordAudienceGateStat(
  stats: AudienceGateStats | undefined,
  result: { allowed: boolean; reason?: string }
) {
  if (!stats) return;
  if (result.allowed) {
    stats.passed++;
    return;
  }
  const r = result.reason || 'outside_audience:unknown';
  stats.blocked_by_reason[r] = (stats.blocked_by_reason[r] || 0) + 1;
  if (r === 'outside_audience:daily_cap_reached') {
    stats.daily_cap_hits++;
  }
}
