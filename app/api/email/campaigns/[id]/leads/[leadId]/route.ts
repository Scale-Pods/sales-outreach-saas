import { shownPhone } from '@/lib/leads/shown-phone';
import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

const VALID_CAMPAIGN_LEAD_STATUSES = [
  'pending',
  'queued',
  'sent',
  'replied',
  'bounced',
  'unsubscribed',
  'completed',
  'paused',
  'failed',
];

const VALID_CRM_STATUSES = [
  'lead',
  'interested',
  'meeting_booked',
  'won',
  'out_of_office',
  'wrong_person',
  'not_interested',
];

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string; leadId: string }> }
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

    // Fetch existing campaign_lead + lead relationship scoped to workspace & campaign
    const { data: existingCampLead, error: fetchErr } = await supabase
      .from('campaign_leads')
      .select('id, lead_id, status, crm_status, crm_notes, current_step_order')
      .eq('id', params.leadId)
      .eq('campaign_id', params.id)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (fetchErr || !existingCampLead) {
      return NextResponse.json({ success: false, error: 'Campaign lead not found' }, { status: 404 });
    }

    // 1. Update core customer/lead fields on `leads` if provided
    const leadUpdate: Record<string, any> = {};
    if (body.email !== undefined) {
      const normalizedEmail = String(body.email || '').trim().toLowerCase();
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(normalizedEmail)) {
        return NextResponse.json({ success: false, error: 'Invalid email address format' }, { status: 400 });
      }
      leadUpdate.email = normalizedEmail;
    }
    if (body.first_name !== undefined) leadUpdate.first_name = body.first_name?.trim() || null;
    if (body.last_name !== undefined) leadUpdate.last_name = body.last_name?.trim() || null;
    if (body.company !== undefined) leadUpdate.company = body.company?.trim() || null;
    if (body.phone !== undefined) leadUpdate.phone = body.phone?.trim() || null;
    if (body.job_title !== undefined) leadUpdate.job_title = body.job_title?.trim() || null;
    if (body.website !== undefined) leadUpdate.website = body.website?.trim() || null;

    if (Object.keys(leadUpdate).length > 0) {
      const { error: leadUpdErr } = await supabase
        .from('leads')
        .update(leadUpdate)
        .eq('id', existingCampLead.lead_id)
        .eq('workspace_id', workspace.id);

      if (leadUpdErr) {
        const isUniqueViolation =
          leadUpdErr.code === '23505' || leadUpdErr.message?.toLowerCase().includes('duplicate');
        return NextResponse.json(
          {
            success: false,
            error: isUniqueViolation
              ? 'Another lead in this workspace already uses that email address.'
              : leadUpdErr.message,
          },
          { status: isUniqueViolation ? 409 : 500 }
        );
      }
    }

    // 2. Update enrollment / CRM fields on `campaign_leads` if provided
    const campLeadUpdate: Record<string, any> = {};
    if (body.status !== undefined) {
      if (!VALID_CAMPAIGN_LEAD_STATUSES.includes(body.status)) {
        return NextResponse.json({ success: false, error: 'Invalid lead delivery status' }, { status: 400 });
      }
      campLeadUpdate.status = body.status;
    }
    if (body.crm_status !== undefined) {
      if (!VALID_CRM_STATUSES.includes(body.crm_status)) {
        return NextResponse.json({ success: false, error: 'Invalid CRM status' }, { status: 400 });
      }
      campLeadUpdate.crm_status = body.crm_status;
    }
    if (body.crm_notes !== undefined) {
      campLeadUpdate.crm_notes = body.crm_notes === '' ? null : String(body.crm_notes);
    }
    if (body.current_step_order !== undefined) {
      campLeadUpdate.current_step_order = Math.max(1, Number(body.current_step_order) || 1);
    }

    if (Object.keys(campLeadUpdate).length > 0) {
      const { error: clUpdErr } = await supabase
        .from('campaign_leads')
        .update(campLeadUpdate)
        .eq('id', params.leadId)
        .eq('campaign_id', params.id)
        .eq('workspace_id', workspace.id);

      if (clUpdErr) {
        return safeApiError(clUpdErr, { service: 'campaigns:[id]:leads:[leadId]', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
      }
    }

    // Fetch updated joined lead record to return
    const { data: updated } = await supabase
      .from('campaign_leads')
      .select(
        '*, leads!inner(id, email, first_name, last_name, company, phone, job_title, website, esp_type, verification_status, verified_at)'
      )
      .eq('id', params.leadId)
      .single();

    return NextResponse.json({
      success: true,
      lead: updated
        ? {
            id: updated.id,
            lead_id: updated.lead_id,
            email: updated.leads?.email || '',
            first_name: updated.leads?.first_name || '',
            last_name: updated.leads?.last_name || '',
            company: updated.leads?.company || '',
            phone: shownPhone(updated.leads?.phone) || '',
            job_title: updated.leads?.job_title || '',
            website: updated.leads?.website || '',
            status: updated.status,
            crm_status: updated.crm_status || 'lead',
            crm_notes: updated.crm_notes || '',
            current_step_order: updated.current_step_order,
            next_send_at: updated.next_send_at,
            assigned_account_id: updated.assigned_account_id,
            esp_type: updated.leads?.esp_type || null,
            verification_status: updated.leads?.verification_status || 'unverified',
            verified_at: updated.leads?.verified_at || null,
          }
        : null,
    });
  } catch (err: any) {
    console.error('PATCH /api/campaigns/[id]/leads/[leadId] error:', err);
    return safeApiError(err, { service: 'campaigns:[id]:leads:[leadId]', action: 'handler_error', fallbackMessage: 'Failed to update lead', request });
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string; leadId: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);

    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);

    const { data: deletedRows, error: delErr } = await supabase
      .from('campaign_leads')
      .delete()
      .eq('id', params.leadId)
      .eq('campaign_id', params.id)
      .eq('workspace_id', workspace.id)
      .select('id');

    if (delErr) {
      return safeApiError(delErr, { service: 'campaigns:[id]:leads:[leadId]', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }
    if (!deletedRows || deletedRows.length === 0) {
      return NextResponse.json({ success: false, error: 'Campaign lead not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, message: 'Lead removed from campaign' });
  } catch (err: any) {
    console.error('DELETE /api/campaigns/[id]/leads/[leadId] error:', err);
    return safeApiError(err, { service: 'campaigns:[id]:leads:[leadId]', action: 'handler_error', fallbackMessage: 'Failed to delete lead', request });
  }
}
