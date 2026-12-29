import { NextRequest, NextResponse, after } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { dispatchWebhookEvent } from '@/lib/email/supabase-webhooks';
import { evaluateAndEnrollSubsequences } from '@/lib/email/subsequences';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

const VALID_CRM_STATUSES = [
  'lead',
  'interested',
  'meeting_booked',
  'meeting_completed',
  'won',
  'out_of_office',
  'wrong_person',
  'not_interested',
  'unsubscribe',
  'lost',
];

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);
    const body = await request.json();
    const badInput = inputError(body);
    if (badInput) return badInput;

    const { crm_status, crm_notes } = body;

    if (crm_status && !VALID_CRM_STATUSES.includes(crm_status)) {
      return NextResponse.json(
        {
          success: false,
          error: `Invalid crm_status. Must be one of: ${VALID_CRM_STATUSES.join(', ')}`,
        },
        { status: 400 }
      );
    }

    const updatePayload: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };
    if (crm_status) updatePayload.crm_status = crm_status;
    if (crm_status === 'unsubscribe') {
      updatePayload.status = 'unsubscribed';
      updatePayload.unsubscribed_at = new Date().toISOString();
      updatePayload.next_send_at = null;
    }
    if (typeof crm_notes === 'string') updatePayload.crm_notes = crm_notes;

    const { data: updated, error: updErr } = await supabase
      .from('campaign_leads')
      .update(updatePayload)
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .select('*, leads(*), campaigns(*)')
      .single();

    if (updErr || !updated) {
      return NextResponse.json(
        { success: false, error: 'Campaign lead not found' },
        { status: 404 }
      );
    }

    if (crm_status === 'unsubscribe' && updated.leads?.email) {
      await supabase.from('global_blocklist').upsert(
        {
          workspace_id: workspace.id,
          value: String(updated.leads.email).toLowerCase(),
          type: 'email',
          reason: 'unsubscribed',
          resubscribed_at: null,
        },
        { onConflict: 'workspace_id,value' }
      );
    }

    // Fire webhook if status changed
    if (crm_status) {
      after(async () => {
        try {
          await dispatchWebhookEvent(workspace.id, 'lead.status_changed', {
            campaign_lead_id: updated.id,
            campaign_id: updated.campaign_id,
            lead_id: updated.lead_id,
            email: updated.leads?.email,
            crm_status: updated.crm_status,
            crm_notes: updated.crm_notes,
            timestamp: Date.now(),
          });
        } catch (e) {
          console.warn('Webhook dispatch failed for lead.status_changed:', e);
        }
      });

      await evaluateAndEnrollSubsequences({
        workspaceId: workspace.id,
        campaignId: updated.campaign_id,
        campaignLeadId: updated.id,
        crmStatus: updated.crm_status,
      });
    }

    return NextResponse.json({
      success: true,
      lead: updated,
    });
  } catch (err: any) {
    console.error('PATCH /api/campaign-leads/[id]/crm error:', err);
    return safeApiError(err, { service: 'campaign-leads:[id]:crm', action: 'handler_error', fallbackMessage: 'Failed to update CRM status', request });
  }
}
