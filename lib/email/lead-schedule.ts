/**
 * Per-lead scheduling for campaigns that send in each lead's local timezone.
 *
 * Campaigns without `send_in_lead_timezone` keep the old behaviour exactly:
 * one next_send_at for all pending Step 1 leads, in the campaign timezone.
 */

import {
  computeStepOneInitialNextSendAt,
  nextValidGlobalWindowStart,
  type CampaignScheduleConfig,
  type StepScheduleConfig,
} from './schedule-engine';
import { scheduleForLead } from './lead-timezone';
import { fetchAllRows, writeInChunks } from './chunked-supabase';

export interface CampaignForSchedule {
  id?: string;
  timezone?: string | null;
  send_days?: string[] | null;
  send_window_start?: string | null;
  send_window_end?: string | null;
  send_in_lead_timezone?: boolean | null;
}

export function campaignSchedule(campaign: CampaignForSchedule): CampaignScheduleConfig {
  const { usesLeadTimezone: _ignored, ...base } = scheduleForLead({ ...campaign, send_in_lead_timezone: false }, null);
  return base;
}

/**
 * Initial next_send_at for a lead entering Step 1.
 * Campaign-timezone mode: same as before (null = send as soon as the window allows).
 * Lead-timezone mode: the first moment inside the window in the lead's own clock,
 * so a lead in New York isn't picked up at 09:00 India time.
 */
export function stepOneNextSendAtForLead(
  step1: StepScheduleConfig | null | undefined,
  campaign: CampaignForSchedule,
  lead: Record<string, any> | null | undefined,
  now: Date = new Date()
): string | null {
  if (!step1) return null;
  const schedule = scheduleForLead(campaign, lead);
  const computed = computeStepOneInitialNextSendAt(step1, schedule, now);
  if (computed || !schedule.usesLeadTimezone) return computed;
  return nextValidGlobalWindowStart(now, schedule).toISOString();
}

/**
 * Re-sets next_send_at for every pending lead still on Step 1 (nothing sent yet).
 * Used after launch, a Step 1 schedule change, or a campaign schedule change.
 */
export async function rescheduleStepOnePendingLeads(
  supabase: any,
  params: {
    campaign: CampaignForSchedule & { id: string };
    workspaceId: string;
    step1: StepScheduleConfig | null | undefined;
    now?: Date;
  }
): Promise<{ updated: number }> {
  const { campaign, workspaceId, step1 } = params;
  if (!step1) return { updated: 0 };
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();

  if (campaign.send_in_lead_timezone !== true) {
    const nextAt = computeStepOneInitialNextSendAt(step1, campaignSchedule(campaign), now);
    const { error } = await supabase
      .from('campaign_leads')
      .update({ next_send_at: nextAt, updated_at: nowIso })
      .eq('campaign_id', campaign.id)
      .eq('workspace_id', workspaceId)
      .eq('status', 'pending')
      .eq('current_step_order', 1)
      // Only leads that got nothing yet. A lead waiting for a subsequence is also "pending"
      // on step 1; without this, resuming a campaign dropped its wait and emailed it at once.
      .is('sent_at', null)
      .is('subsequence_id', null);
    if (error) throw new Error(error.message);
    return { updated: -1 };
  }

  const { rows } = await fetchAllRows<any>(
    () =>
      supabase
        .from('campaign_leads')
        .select('id, next_send_at, sent_at, subsequence_id, leads(*)')
        .eq('campaign_id', campaign.id)
        .eq('workspace_id', workspaceId)
        .eq('status', 'pending')
        .eq('current_step_order', 1),
    { maxRows: 200_000 }
  );

  const byIso = new Map<string | null, string[]>();
  for (const row of rows) {
    if (row.sent_at || row.subsequence_id) continue;
    const lead = Array.isArray(row.leads) ? row.leads[0] : row.leads;
    const iso = stepOneNextSendAtForLead(step1, campaign, lead, now);
    const current = row.next_send_at ? new Date(row.next_send_at).toISOString() : null;
    if (iso === current) continue;
    const bucket = byIso.get(iso) || [];
    bucket.push(row.id);
    byIso.set(iso, bucket);
  }
  return { updated: await applyNextSendAtBuckets(supabase, campaign.id, workspaceId, byIso, nowIso) };
}

/** Writes next_send_at in groups: one update per (time, up to 200 ids), 4 at a time. */
export async function applyNextSendAtBuckets(
  supabase: any,
  campaignId: string,
  workspaceId: string,
  byIso: Map<string | null, string[]>,
  nowIso: string
): Promise<number> {
  const tasks: Array<{ iso: string | null; ids: string[] }> = [];
  for (const [iso, ids] of byIso) {
    for (let i = 0; i < ids.length; i += 200) tasks.push({ iso, ids: ids.slice(i, i + 200) });
  }
  let updated = 0;
  await writeInChunks(
    tasks,
    async ([task]) => {
      const { error } = await supabase
        .from('campaign_leads')
        .update({ next_send_at: task.iso, dispatch_lock_until: null, updated_at: nowIso })
        .in('id', task.ids)
        .eq('campaign_id', campaignId)
        .eq('workspace_id', workspaceId)
        .eq('status', 'pending');
      if (error) throw new Error(error.message);
      updated += task.ids.length;
    },
    { chunkSize: 1, concurrency: 4 }
  );
  return updated;
}
