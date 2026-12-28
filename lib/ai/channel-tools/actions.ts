/**
 * Runs what was approved on a WhatsApp, CRM or Outreach card. Everything is read and checked again
 * from the workspace's own data. No path here starts, resumes or sends anything.
 */
import { db, eq } from '@/lib/supabase/admin';
import { recordAuditLog } from '@/lib/email/audit-log';
import { CRM_DEAL_STAGES, STAGE_LABELS, type CrmDealStage } from '@/lib/email/crm-pipeline';
import { crmSettings, stableId } from '@/lib/crm/auto-deal';
import { CAMPAIGN_STATUS_OF_STAGE, contactLabel, dealTitle } from '@/lib/crm/shared';
import { restStore } from '@/lib/outreach/store';
import { OutreachInput, createOutreach } from '@/lib/outreach/outreach';
import { enrolSummary } from '@/lib/outreach/enrol';
import { CampaignInput, enrolLeads } from '@/lib/whatsapp/campaign-admin';
import { createCampaignDraft } from '@/lib/whatsapp/campaign-create';
import { resolveAudience } from './audience';
import { NO_CRM, dealsOfLead, hasSalesCrm } from './crm';

export type ChannelActionInput = {
  workspaceId: string;
  userId: string;
  actorEmail?: string | null;
  sessionId: string;
  messageId: string;
  action: { channel: string; action_name: string; payload: Record<string, any> };
};
export type ChannelActionResult = { summary: string; scope: 'campaigns' | 'leads' | 'all'; campaignId?: string };

async function audienceOf(workspaceId: string, spec: unknown) {
  const audience = await resolveAudience(workspaceId, spec);
  if ('error' in audience) throw new Error(audience.error);
  return audience;
}

export async function executeChannelAction(params: ChannelActionInput): Promise<ChannelActionResult> {
  const { workspaceId, userId, actorEmail, action } = params;
  const p = action.payload ?? {};
  const log = (name: string, resourceType: string, resourceId: string, count = 1) =>
    recordAuditLog({ workspaceId, actorUserId: userId, actorEmail, action: name, resourceType, resourceId, affectedCount: count, metadata: { triggered_by: 'scalepods_ai', session_id: params.sessionId, message_id: params.messageId } });

  if (action.channel === 'whatsapp' && action.action_name === 'create_campaign_draft') {
    const input = CampaignInput.parse(p.input);
    const audience = await audienceOf(workspaceId, p.audience);
    const campaign = await createCampaignDraft(workspaceId, userId, input);
    await log('ai.campaign_created', 'campaign', campaign.id);
    try {
      const out = await enrolLeads(workspaceId, campaign.id, { lead_ids: audience.ids });
      const note = enrolSummary({ added: out.added, already_in: out.already_in, no_address: out.no_whatsapp_number, opted_out: out.opted_out, already_replied: out.already_replied, in_other_campaign: 0, same_number: out.same_number, no_opt_in: out.no_opt_in }, 'whatsapp');
      return { summary: `Saved "${input.name}" as a draft with ${out.added} people. ${note} Press Start on the campaign when you're ready.`.replace(/\s+/g, ' '), scope: 'campaigns', campaignId: campaign.id };
    } catch (e) {
      console.error('[ai] adding leads to the draft:', (e as Error)?.message);
      return { summary: `Saved "${input.name}" as a draft, but the leads couldn't be added. Add them on the campaign.`, scope: 'campaigns', campaignId: campaign.id };
    }
  }

  if (action.channel === 'outreach' && action.action_name === 'create_outreach_draft') {
    const audience = await audienceOf(workspaceId, p.audience);
    const input = OutreachInput.parse({ ...p.input, lead_ids: audience.ids });
    const made = await createOutreach({ workspaceId, userId }, input);
    await log('ai.outreach_created', 'outreach', made.outreach.id, audience.ids.length);
    const added = made.added.map((x) => `${x.added} on ${x.channel === 'email' ? 'email' : 'WhatsApp'}. ${x.message}`).join(' ');
    return { summary: `Saved "${input.name}" as a draft. Added ${added} Press Start on the outreach when you're ready.`.replace(/\s+/g, ' '), scope: 'campaigns' };
  }

  if (action.channel === 'crm' && action.action_name === 'set_deal_stage') {
    const stage = p.stage as CrmDealStage;
    if (!CRM_DEAL_STAGES.includes(stage)) throw new Error('That stage does not exist.');
    if (!(await hasSalesCrm(workspaceId))) throw new Error(NO_CRM);
    const [lead] = await db.get<any[]>(`leads?workspace_id=${eq(workspaceId)}&id=${eq(String(p.lead_id))}&select=id,email,first_name,last_name,company,phone_e164&limit=1`);
    if (!lead) throw new Error('That person is no longer in your leads.');
    const name = contactLabel(lead);
    const now = new Date().toISOString();
    const activity = (dealId: string, type: string, summary: string) =>
      db.insert('crm_activities', [{ workspace_id: workspaceId, deal_id: dealId, actor_user_id: userId, activity_type: type, summary }]);

    if (p.deal_id) {
      const [deal] = await db.get<any[]>(`crm_deals?workspace_id=${eq(workspaceId)}&id=${eq(String(p.deal_id))}&select=*&limit=1`);
      if (!deal) throw new Error('That deal no longer exists.');
      if (deal.stage === stage) return { summary: `${name}'s deal is already at ${STAGE_LABELS[stage]}.`, scope: 'leads' };
      await db.update(`crm_deals?id=${eq(deal.id)}&workspace_id=${eq(workspaceId)}`, { stage, updated_at: now });
      await activity(deal.id, 'stage_change', `Moved stage from "${deal.stage}" to "${stage}"`);
      // the campaign's copy of the status follows, as it does when the deal is moved by hand
      const status = CAMPAIGN_STATUS_OF_STAGE[stage];
      if (deal.campaign_lead_id && status) {
        await db.update(`campaign_leads?id=${eq(deal.campaign_lead_id)}&workspace_id=${eq(workspaceId)}`, { crm_status: status, updated_at: now });
      }
      await log('ai.deal_stage_changed', 'crm_deal', deal.id);
      return { summary: `Moved ${name} to ${STAGE_LABELS[stage]}.`, scope: 'leads' };
    }

    if ((await dealsOfLead(workspaceId, lead.id)).length) throw new Error(`${name} has a deal now. Ask again to move it.`);
    const columns = (await crmSettings(restStore, workspaceId)).ready;
    // the same id if Approve arrives twice
    const id = stableId('crm-ai-deal', workspaceId, lead.id);
    const contactName = [lead.first_name, lead.last_name].filter(Boolean).join(' ').trim();
    await db.insert('crm_deals', [
      {
        id,
        workspace_id: workspaceId,
        lead_id: lead.id,
        title: dealTitle(lead),
        company: lead.company || null,
        contact_name: contactName || null,
        contact_email: lead.email?.toLowerCase() || null,
        ...(columns ? { contact_phone: lead.phone_e164 || null } : {}),
        stage,
        value_cents: 0,
        owner_user_id: userId,
      },
    ]);
    await activity(id, 'deal_created', `Created deal in stage "${stage}"`);
    await log('ai.deal_created', 'crm_deal', id);
    return { summary: `Created a deal for ${name} at ${STAGE_LABELS[stage]}.`, scope: 'leads' };
  }

  throw new Error('Unsupported pending action type.');
}
