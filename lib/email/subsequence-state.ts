/**
 * What happens to a lead around a subsequence (the follow-up that starts on a reply, a click
 * or a CRM change), beyond enrolling it:
 *  - has this subsequence's email already gone to the lead?
 *  - the lead is waiting for a subsequence that was paused or deleted: where does it go back to?
 */

type Db = { from: (table: string) => any };

export interface WaitingLead {
  id: string;
  sent_at?: string | null;
  replied_at?: string | null;
  current_step_order?: number | null;
}

/**
 * True when this subsequence was already emailed to this campaign lead. The dispatcher logs
 * each subsequence email with step_order empty and variant_id = the subsequence's id.
 * campaign_leads.subsequence_id can't answer this: it is cleared once the email goes out.
 */
export async function subsequenceAlreadySent(
  admin: Db,
  params: { workspaceId: string; campaignLeadId: string; subsequenceId: string }
): Promise<boolean> {
  const { data, error } = await admin
    .from('messages')
    .select('id')
    .eq('workspace_id', params.workspaceId)
    .eq('campaign_lead_id', params.campaignLeadId)
    .eq('direction', 'outbound')
    .eq('variant_id', params.subsequenceId)
    .limit(1);
  if (error) return false;
  return Array.isArray(data) && data.length > 0;
}

/**
 * The lead update that takes a lead off a paused or deleted subsequence, or null when the lead
 * simply goes on with the campaign step it was waiting for. Without this the lead would fall
 * back to its current step, which for a finished or replied lead was already sent.
 */
export async function leaveSubsequencePatch(
  admin: Db,
  lead: WaitingLead,
  nowIso: string
): Promise<Record<string, unknown> | null> {
  const stop = (status: 'replied' | 'sent') => ({
    status,
    subsequence_id: null,
    next_send_at: null,
    dispatch_lock_until: null,
    updated_at: nowIso,
  });
  if (lead.replied_at) return stop('replied');
  if (!lead.sent_at) return null;

  const { data, error } = await admin
    .from('messages')
    .select('id')
    .eq('campaign_lead_id', lead.id)
    .eq('direction', 'outbound')
    .eq('step_order', lead.current_step_order || 1)
    .limit(1);
  // When we can't tell, stopping is the safe side: a missed follow-up beats a repeated email.
  if (error || (Array.isArray(data) && data.length > 0)) return stop('sent');
  return null;
}

/** Before a subsequence is deleted: put the leads still waiting for it back where they were. */
export async function detachWaitingLeads(
  admin: Db,
  params: { workspaceId: string; campaignId: string; subsequenceId: string }
): Promise<number> {
  const nowIso = new Date().toISOString();
  let moved = 0;
  // Each round takes the leads it reads off the subsequence, so the next one reads the rest.
  for (let round = 0; round < 50; round++) {
    const { data, error } = await admin
      .from('campaign_leads')
      .select('id, sent_at, replied_at, current_step_order')
      .eq('workspace_id', params.workspaceId)
      .eq('campaign_id', params.campaignId)
      .eq('subsequence_id', params.subsequenceId)
      .eq('status', 'pending')
      .limit(200);
    if (error) throw new Error(error.message);
    const leads = (data || []) as WaitingLead[];
    if (leads.length === 0) break;
    for (const lead of leads) {
      const patch = (await leaveSubsequencePatch(admin, lead, nowIso)) ?? { subsequence_id: null, updated_at: nowIso };
      const { error: updErr } = await admin
        .from('campaign_leads')
        .update(patch)
        .eq('id', lead.id)
        .eq('subsequence_id', params.subsequenceId);
      if (updErr) throw new Error(updErr.message);
      moved++;
    }
  }
  return moved;
}
