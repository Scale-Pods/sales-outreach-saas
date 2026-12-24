import { createAdminClient } from '@/lib/email/supabase/admin';
import { scheduleForLead } from '@/lib/email/lead-timezone';
import { subsequenceAlreadySent } from '@/lib/email/subsequence-state';
import {
  DEFAULT_BUSINESS_DAYS,
  DEFAULT_WINDOW_END,
  DEFAULT_WINDOW_START,
  nextValidGlobalWindowStart,
  type CampaignScheduleConfig,
} from '@/lib/email/schedule-engine';

export interface SubsequenceEvalInput {
  workspaceId: string;
  campaignId: string;
  campaignLeadId: string;
  crmStatus?: string | null;
  inboundText?: string | null;
  isClick?: boolean;
  referenceTime?: Date;
}

export interface SubsequenceEvalResult {
  matched: boolean;
  subsequenceId?: string;
  subsequenceName?: string;
  triggerType?: string;
  nextSendAt?: string;
}

function computeDelayMs(sub: {
  delay_days?: number;
  delay_hours?: number;
  delay_minutes?: number;
}, defaultOooDays = 0): number {
  const d = Number(sub.delay_days || 0);
  const h = Number(sub.delay_hours || 0);
  const m = Number(sub.delay_minutes || 0);
  const totalMs = (d * 86400 + h * 3600 + m * 60) * 1000;
  if (totalMs <= 0 && defaultOooDays > 0) {
    return defaultOooDays * 86400 * 1000;
  }
  return Math.max(0, totalMs);
}

/**
 * Evaluates active subsequences on a campaign and enrolls the lead if a
 * CRM status, keyword phrase, or Out-of-Office (OOO) auto-resume rule matches.
 */
export async function evaluateAndEnrollSubsequences(
  input: SubsequenceEvalInput
): Promise<SubsequenceEvalResult> {
  const admin = createAdminClient();
  const { data: subs, error } = await admin
    .from('campaign_subsequences')
    .select('*')
    .eq('workspace_id', input.workspaceId)
    .eq('parent_campaign_id', input.campaignId)
    .eq('status', 'active')
    .order('created_at', { ascending: true });

  if (error || !subs || subs.length === 0) {
    return { matched: false };
  }

  const normalizedStatus = (input.crmStatus || '').trim().toLowerCase();
  const normalizedText = (input.inboundText || '').toLowerCase();

  let matchedSub: any = null;

  // Priority 0: Click-triggered subsequence (only when lead hasn't replied/unsubscribed/bounced and isn't already enrolled)
  if (input.isClick) {
    const clickSub = subs.find((s) => s.trigger_type === 'click') || null;
    if (clickSub) {
      const { data: clState } = await admin
        .from('campaign_leads')
        .select('id, status, subsequence_id')
        .eq('id', input.campaignLeadId)
        .eq('workspace_id', input.workspaceId)
        .maybeSingle();
      if (
        !clState ||
        ['replied', 'auto_replied', 'unsubscribed', 'bounced'].includes(clState.status) ||
        clState.subsequence_id === clickSub.id
      ) {
        return { matched: false };
      }
      matchedSub = clickSub;
    }
  }

  // Priority 1: OOO Auto-Resume
  if (!matchedSub && normalizedStatus === 'out_of_office') {
    matchedSub = subs.find((s) => s.trigger_type === 'ooo_resume') || null;
  }

  // Priority 2: CRM Status match
  if (!matchedSub && normalizedStatus) {
    matchedSub =
      subs.find(
        (s) =>
          s.trigger_type === 'crm_status' &&
          Array.isArray(s.trigger_crm_statuses) &&
          s.trigger_crm_statuses.map((v: string) => v.toLowerCase()).includes(normalizedStatus)
      ) || null;
  }

  // Priority 3: Keyword match (exact phrase substring, case-insensitive)
  if (!matchedSub && normalizedText) {
    matchedSub =
      subs.find((s) => {
        if (s.trigger_type !== 'keyword' || !Array.isArray(s.trigger_keywords)) return false;
        return s.trigger_keywords.some((kw: string) => {
          const clean = String(kw || '').trim().toLowerCase();
          return clean.length > 0 && normalizedText.includes(clean);
        });
      }) || null;
  }

  if (!matchedSub) {
    return { matched: false };
  }

  // Idempotency guard across ALL trigger types: never double-enroll a lead in the same subsequence
  const { data: existingLeadSub } = await admin
    .from('campaign_leads')
    .select('id, subsequence_id, status, lead_id')
    .eq('id', input.campaignLeadId)
    .eq('workspace_id', input.workspaceId)
    .maybeSingle();

  if (
    existingLeadSub?.subsequence_id === matchedSub.id ||
    existingLeadSub?.status === 'unsubscribed' ||
    existingLeadSub?.status === 'bounced'
  ) {
    return { matched: false };
  }

  // Once per lead: the enrollment mark above is cleared when the email goes out, so a second
  // click or another reply with the same status would otherwise send the same email again.
  if (
    await subsequenceAlreadySent(admin, {
      workspaceId: input.workspaceId,
      campaignLeadId: input.campaignLeadId,
      subsequenceId: matchedSub.id,
    })
  ) {
    return { matched: false };
  }

  const baseNow = input.referenceTime ? new Date(input.referenceTime) : new Date();
  const delayMs = computeDelayMs(
    matchedSub,
    matchedSub.trigger_type === 'ooo_resume' ? 3 : 0
  );
  const rawTarget = new Date(baseNow.getTime() + delayMs);

  const { data: parentCamp } = await admin
    .from('campaigns')
    .select('*')
    .eq('id', input.campaignId)
    .maybeSingle();

  let campaignSchedule: CampaignScheduleConfig = {
    timezone: parentCamp?.timezone || 'Asia/Kolkata',
    send_days:
      Array.isArray(parentCamp?.send_days) && parentCamp.send_days.length > 0
        ? parentCamp.send_days
        : [...DEFAULT_BUSINESS_DAYS],
    send_window_start: parentCamp?.send_window_start || DEFAULT_WINDOW_START,
    send_window_end: parentCamp?.send_window_end || DEFAULT_WINDOW_END,
  };
  // Lead-timezone campaigns: follow-ups land in the lead's own window too.
  if (parentCamp?.send_in_lead_timezone === true && existingLeadSub?.lead_id) {
    const { data: leadRow } = await admin.from('leads').select('*').eq('id', existingLeadSub.lead_id).maybeSingle();
    const { usesLeadTimezone: _uses, ...perLead } = scheduleForLead({ ...parentCamp, ...campaignSchedule }, leadRow);
    campaignSchedule = perLead;
  }

  const nextSendAt = nextValidGlobalWindowStart(rawTarget, campaignSchedule).toISOString();

  await admin
    .from('campaign_leads')
    .update({
      status: 'pending',
      dispatch_lock_until: null,
      subsequence_id: matchedSub.id,
      next_send_at: nextSendAt,
      updated_at: baseNow.toISOString(),
    })
    .eq('id', input.campaignLeadId)
    .eq('workspace_id', input.workspaceId);

  return {
    matched: true,
    subsequenceId: matchedSub.id,
    subsequenceName: matchedSub.name,
    triggerType: matchedSub.trigger_type,
    nextSendAt,
  };
}
