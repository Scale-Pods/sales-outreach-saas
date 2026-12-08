import { createAdminClient } from './supabase/admin';
import { dispatchWebhookNonBlocking } from './supabase-webhooks';

export const AUTO_SUPPRESSABLE_CRM_STATUSES = [
  'unsubscribe',
  'wrong_person',
  'not_interested',
  'lost',
] as const;

const FREE_WEBMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.co.uk',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
]);

/**
 * Shared RFC header & OOO/auto-reply detector used across reply sync,
 * auto-suppression, and AI Reply Agent.
 */
export function detectRfcAutoReply(params: {
  fromEmail?: string | null;
  subject?: string | null;
  body?: string | null;
  headers?: Record<string, string | undefined>;
}): boolean {
  const from = String(params.fromEmail || '').toLowerCase();
  if (/^(no-?reply|donotreply|mailer-daemon|postmaster|auto-?reply)@/i.test(from)) {
    return true;
  }

  const hdrs = params.headers || {};
  for (const [rawKey, rawVal] of Object.entries(hdrs)) {
    const k = rawKey.toLowerCase();
    const v = String(rawVal || '').toLowerCase();
    if (k === 'auto-submitted' && v !== 'no') return true;
    if (k === 'x-autoreply' && (v === 'yes' || v === 'true' || v === '1')) return true;
    if (k === 'precedence' && /\b(bulk|auto_reply|junk|list)\b/.test(v)) return true;
    if (k === 'x-auto-response-suppress' && v.length > 0) return true;
  }

  const text = `${params.subject || ''}\n${params.body || ''}`.toLowerCase();
  return /\b(automatic reply|auto-?reply|automated response|do not reply to this email|this is an automated message)\b/i.test(
    text
  );
}

export function detectOooText(params: {
  subject?: string | null;
  body?: string | null;
  detectedIntent?: string | null;
}): boolean {
  if (params.detectedIntent === 'out_of_office') return true;
  const text = `${params.subject || ''}\n${params.body || ''}`.toLowerCase();
  return /\b(out of office|ooo|away from (?:my )?desk|on vacation|on leave|returning on|back in the office|limited access to email)\b/i.test(
    text
  );
}

export interface AutoSuppressionResult {
  suppressed: boolean;
  blocklisted: boolean;
  autoReplyStopped: boolean;
  companyStoppedCount: number;
  matchedStatus?: string;
}

/**
 * Shared enforcement helper for campaign-level Auto-Suppression & Reply Rules
 * driven by `gemini-decision-1` inbound triage across reply sync & AI Reply Agent.
 */
export async function enforceCampaignAutoSuppression(params: {
  workspaceId: string;
  campaignId: string;
  campaignLeadId: string;
  prospectEmail: string;
  crmIntent: string;
  isUnsubscribeIntent?: boolean;
  isAutoReplyProb?: number;
  isHeaderAutoReply?: boolean;
  nowIso?: string;
}): Promise<AutoSuppressionResult> {
  const admin = createAdminClient();
  const nowIso = params.nowIso || new Date().toISOString();
  const cleanEmail = (params.prospectEmail || '').toLowerCase().trim();
  const normalizedIntent = String(params.crmIntent || 'lead').toLowerCase().trim();

  const { data: campaign } = await admin
    .from('campaigns')
    .select(
      'id, name, auto_suppress_crm_statuses, auto_blocklist_on_suppress, stop_on_auto_reply, stop_company_on_reply'
    )
    .eq('id', params.campaignId)
    .eq('workspace_id', params.workspaceId)
    .maybeSingle();

  const suppressStatuses: string[] = Array.isArray(campaign?.auto_suppress_crm_statuses)
    ? campaign.auto_suppress_crm_statuses.map((s: string) => String(s).toLowerCase().trim())
    : ['unsubscribe'];

  const effectiveIntent =
    params.isUnsubscribeIntent && !suppressStatuses.includes(normalizedIntent)
      ? 'unsubscribe'
      : normalizedIntent;

  const isHardUnsub = effectiveIntent === 'unsubscribe' || Boolean(params.isUnsubscribeIntent);
  const matchesSuppressRule = isHardUnsub || suppressStatuses.includes(effectiveIntent);

  let suppressed = false;
  let blocklisted = false;
  let autoReplyStopped = false;
  let companyStoppedCount = 0;

  // 1. Suppress matching lead in campaign + optional global_blocklist insert
  if (matchesSuppressRule) {
    suppressed = true;
    const targetCrmStatus =
      effectiveIntent === 'wrong_person' ||
      effectiveIntent === 'not_interested' ||
      effectiveIntent === 'lost' ||
      effectiveIntent === 'unsubscribe'
        ? effectiveIntent
        : 'unsubscribe';

    await admin
      .from('campaign_leads')
      .update({
        crm_status: targetCrmStatus,
        status: 'unsubscribed',
        unsubscribed_at: nowIso,
        next_send_at: null,
        dispatch_lock_until: null,
        updated_at: nowIso,
      })
      .eq('id', params.campaignLeadId)
      .eq('workspace_id', params.workspaceId);

    const shouldBlocklist = campaign ? campaign.auto_blocklist_on_suppress !== false : true;
    if (shouldBlocklist && cleanEmail) {
      const reason =
        isHardUnsub && !suppressStatuses.includes(effectiveIntent)
          ? 'unsubscribed'
          : `auto_suppressed_by_gemini_decision_1:${targetCrmStatus}`;

      const { error: blkErr } = await admin.from('global_blocklist').upsert(
        {
          workspace_id: params.workspaceId,
          value: cleanEmail,
          type: 'email',
          reason,
        },
        { onConflict: 'workspace_id,value' }
      );
      if (!blkErr) {
        blocklisted = true;
      } else {
        // Fallback reason if older DB check constraint hasn't migrated
        await admin
          .from('global_blocklist')
          .upsert(
            {
              workspace_id: params.workspaceId,
              value: cleanEmail,
              type: 'email',
              reason: 'unsubscribed',
            },
            { onConflict: 'workspace_id,value' }
          );
        blocklisted = true;
      }
    }

    dispatchWebhookNonBlocking(params.workspaceId, 'email.unsubscribed', {
      lead_id: params.campaignLeadId,
      campaign_id: params.campaignId,
      email: cleanEmail,
      reason: `auto_suppressed_by_gemini_decision_1:${targetCrmStatus}`,
    });
  }

  // 2. Stop on OOO / Auto-Reply if enabled
  const isAutoReply =
    Boolean(params.isHeaderAutoReply) ||
    (params.isAutoReplyProb ?? 0) >= 0.75 ||
    normalizedIntent === 'out_of_office';
  if (!suppressed && campaign?.stop_on_auto_reply === true && isAutoReply) {
    autoReplyStopped = true;
    await admin
      .from('campaign_leads')
      .update({
        status: 'auto_replied',
        next_send_at: null,
        dispatch_lock_until: null,
        updated_at: nowIso,
      })
      .eq('id', params.campaignLeadId)
      .eq('workspace_id', params.workspaceId);
  }

  // 3. Stop entire company domain in this campaign if enabled and domain is corporate
  if (campaign?.stop_company_on_reply === true && cleanEmail.includes('@')) {
    const domain = cleanEmail.split('@')[1];
    if (domain && !FREE_WEBMAIL_DOMAINS.has(domain)) {
      const { data: sameDomainLeads } = await admin
        .from('campaign_leads')
        .select('id, leads!inner(email)')
        .eq('workspace_id', params.workspaceId)
        .eq('campaign_id', params.campaignId)
        .neq('id', params.campaignLeadId)
        .eq('status', 'pending')
        .ilike('leads.email', `%@${domain}`);

      const idsToStop = (sameDomainLeads || []).map((row: any) => row.id);
      if (idsToStop.length > 0) {
        await admin
          .from('campaign_leads')
          .update({
            status: 'unsubscribed',
            next_send_at: null,
            dispatch_lock_until: null,
            updated_at: nowIso,
          })
          .in('id', idsToStop)
          .eq('workspace_id', params.workspaceId);
        companyStoppedCount = idsToStop.length;
      }
    }
  }

  return {
    suppressed,
    blocklisted,
    autoReplyStopped,
    companyStoppedCount,
    matchedStatus: suppressed ? effectiveIntent : undefined,
  };
}
