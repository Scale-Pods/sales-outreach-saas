import { NextRequest, NextResponse } from 'next/server';
import { escapeLikePattern, ilikeExact, quotePostgrestValue } from '@/lib/email/postgrest-filter';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { requirePlanFeature } from '@/lib/email/billing/quotas';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { CRM_DEAL_STAGES, type CrmDealStage, MAX_DEAL_VALUE_CENTS } from '@/lib/email/crm-pipeline';
import { contactPerson, ownPhones, whatsappMessages, withDealFacts } from '@/lib/crm/server';

export const dynamic = 'force-dynamic';

const DEAL_STAGE_TO_CAMPAIGN_CRM: Record<string, string> = {
  lead: 'lead',
  interested: 'interested',
  meeting_booked: 'meeting_booked',
  meeting_completed: 'meeting_completed',
  proposal_sent: 'interested',
  won: 'won',
  lost: 'lost',
};

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = await context.params;
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const featureGate = await requirePlanFeature(workspace.id, 'sales_crm');
    if (featureGate) return featureGate;

    const admin = createAdminClient();

    const { data: deal, error } = await admin
      .from('crm_deals')
      .select('*')
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (error || !deal) {
      return NextResponse.json({ success: false, error: 'Deal not found' }, { status: 404 });
    }

    const emailDomain =
      deal.contact_email && deal.contact_email.includes('@')
        ? deal.contact_email.split('@')[1].toLowerCase()
        : null;

    // one person, whichever record or channel: their emails and their WhatsApp messages
    const [[facts], person] = await Promise.all([
      withDealFacts(admin, workspace.id, [deal]),
      contactPerson(admin, workspace.id, { leadId: deal.lead_id, email: deal.contact_email, phone: deal.contact_phone }),
    ]);
    const emailFilter = [
      deal.thread_key ? `thread_key.eq.${quotePostgrestValue(deal.thread_key)}` : '',
      person.ownLeadIds.length ? `lead_id.in.(${person.ownLeadIds.join(',')})` : '',
      ...person.emails.flatMap((e) => [`from_email.ilike.${ilikeExact(e)}`, `to_email.ilike.${ilikeExact(e)}`]),
    ].filter(Boolean);

    const [tasksRes, activitiesRes, messagesRes, companyPeopleRes, whatsapp] = await Promise.all([
      admin
        .from('crm_tasks')
        .select('*')
        .eq('workspace_id', workspace.id)
        .eq('deal_id', deal.id)
        .order('completed', { ascending: true })
        .order('due_at', { ascending: true, nullsFirst: false })
        .order('created_at', { ascending: false }),
      admin
        .from('crm_activities')
        .select('*')
        .eq('workspace_id', workspace.id)
        .eq('deal_id', deal.id)
        .order('created_at', { ascending: false })
        .limit(50),
      emailFilter.length
        ? admin
            .from('messages')
            .select('id, direction, thread_key, from_email, to_email, subject, body_text, received_at, detected_intent')
            .eq('workspace_id', workspace.id)
            .or(emailFilter.join(','))
            .order('received_at', { ascending: false })
            .limit(20)
        : Promise.resolve({ data: [] as any[] }),
      emailDomain && !['gmail.com', 'outlook.com', 'yahoo.com', 'icloud.com', 'hotmail.com'].includes(emailDomain)
        ? admin
            .from('leads')
            .select('id, email, first_name, last_name, job_title')
            .eq('workspace_id', workspace.id)
            .ilike('email', `%@${escapeLikePattern(emailDomain)}`)
            .limit(12)
        : Promise.resolve({ data: [] as any[] }),
      whatsappMessages(admin, workspace.id, person, 40),
    ]);

    return NextResponse.json({
      success: true,
      deal: {
        ...facts,
        value_cents: Number(deal.value_cents || 0),
      },
      whatsapp,
      // the number to open the chat on: the one they last wrote from or were written to
      whatsapp_contact: whatsapp[0]?.contact || ownPhones(person)[0] || facts.contact_phone,
      email_thread_key: deal.thread_key || (messagesRes.data || []).find((m: any) => m.thread_key)?.thread_key || null,
      tasks: tasksRes.data || [],
      activities: activitiesRes.data || [],
      messages: messagesRes.data || [],
      company_people: companyPeopleRes.data || [],
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'crm:deals:[id]', action: 'handler_error', fallbackMessage: 'Failed to load deal details', request });
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = await context.params;
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const featureGate = await requirePlanFeature(workspace.id, 'sales_crm');
    if (featureGate) return featureGate;

    const admin = createAdminClient();
    const parsedBody = await readBoundedJson<Record<string, any>>(request, { input: {}, allowEmpty: true });
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;

    const { data: existing, error: findErr } = await admin
      .from('crm_deals')
      .select('*')
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (findErr || !existing) {
      return NextResponse.json({ success: false, error: 'Deal not found' }, { status: 404 });
    }

    const updatePayload: Record<string, any> = { updated_at: new Date().toISOString() };
    const activitiesToInsert: any[] = [];

    if (body.stage !== undefined) {
      if (!CRM_DEAL_STAGES.includes(body.stage as CrmDealStage)) {
        return NextResponse.json(
          { success: false, error: `Invalid stage. Must be one of: ${CRM_DEAL_STAGES.join(', ')}` },
          { status: 400 }
        );
      }
      if (body.stage !== existing.stage) {
        updatePayload.stage = body.stage;
        activitiesToInsert.push({
          workspace_id: workspace.id,
          deal_id: existing.id,
          actor_user_id: user.id,
          activity_type: 'stage_change',
          summary: `Moved stage from "${existing.stage}" to "${body.stage}"`,
          metadata: { from: existing.stage, to: body.stage },
        });
      }
    }

    if (body.value_cents !== undefined || body.value_dollars !== undefined) {
      const nextCents =
        body.value_cents !== undefined
          ? Math.round(Number(body.value_cents))
          : Math.round(Number(body.value_dollars) * 100);
      if (!Number.isFinite(nextCents) || nextCents < 0 || nextCents > MAX_DEAL_VALUE_CENTS) {
        return NextResponse.json(
          { success: false, error: 'Deal value must be a number between 0 and 10,000,000,000' },
          { status: 400 }
        );
      }
      if (nextCents !== Number(existing.value_cents || 0)) {
        updatePayload.value_cents = nextCents;
        activitiesToInsert.push({
          workspace_id: workspace.id,
          deal_id: existing.id,
          actor_user_id: user.id,
          activity_type: 'value_updated',
          summary: `Updated deal value to $${(nextCents / 100).toLocaleString()}`,
          metadata: { from_cents: Number(existing.value_cents || 0), to_cents: nextCents },
        });
      }
    }

    const clip = (v: unknown, max: number) => String(v).trim().slice(0, max);
    if (typeof body.title === 'string' && body.title.trim()) updatePayload.title = clip(body.title, 180);
    if (body.company !== undefined) updatePayload.company = body.company ? clip(body.company, 200) : null;
    if (body.contact_name !== undefined) {
      updatePayload.contact_name = body.contact_name ? clip(body.contact_name, 200) : null;
    }
    if (body.contact_email !== undefined) {
      updatePayload.contact_email = body.contact_email ? clip(body.contact_email, 320).toLowerCase() : null;
    }
    if (body.expected_close_date !== undefined) {
      const raw = body.expected_close_date ? String(body.expected_close_date).trim() : '';
      if (raw && (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00Z`)))) {
        return NextResponse.json(
          { success: false, error: 'Expected close date must look like 2027-01-31' },
          { status: 400 }
        );
      }
      updatePayload.expected_close_date = raw || null;
    }
    if (typeof body.notes === 'string') updatePayload.notes = body.notes.slice(0, 10_000);
    if (body.lost_reason !== undefined) {
      updatePayload.lost_reason = body.lost_reason ? clip(body.lost_reason, 500) : null;
    }

    if (typeof body.activity_note === 'string' && body.activity_note.trim()) {
      body.activity_note = body.activity_note.slice(0, 2000);
      activitiesToInsert.push({
        workspace_id: workspace.id,
        deal_id: existing.id,
        actor_user_id: user.id,
        activity_type: 'note',
        summary: body.activity_note.trim().slice(0, 1000),
        metadata: {},
      });
    }

    const { data: updated, error: updErr } = await admin
      .from('crm_deals')
      .update(updatePayload)
      .eq('id', existing.id)
      .eq('workspace_id', workspace.id)
      .select()
      .single();

    if (updErr || !updated) {
      return safeApiError(updErr, { service: 'crm:deals:[id]', action: 'handler_error', fallbackMessage: 'Failed to update deal', request });
    }

    if (activitiesToInsert.length > 0) {
      await admin.from('crm_activities').insert(activitiesToInsert);
    }

    // Keep linked campaign_lead.crm_status in sync on stage changes
    if (updatePayload.stage && existing.campaign_lead_id) {
      const mappedCrm = DEAL_STAGE_TO_CAMPAIGN_CRM[updatePayload.stage];
      if (mappedCrm) {
        await admin
          .from('campaign_leads')
          .update({ crm_status: mappedCrm, updated_at: new Date().toISOString() })
          .eq('id', existing.campaign_lead_id)
          .eq('workspace_id', workspace.id);
      }
    }

    return NextResponse.json({
      success: true,
      deal: {
        ...updated,
        value_cents: Number(updated.value_cents || 0),
      },
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'crm:deals:[id]', action: 'handler_error', fallbackMessage: 'Failed to update deal', request });
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = await context.params;
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const featureGate = await requirePlanFeature(workspace.id, 'sales_crm');
    if (featureGate) return featureGate;

    const admin = createAdminClient();

    const { data: deletedRows, error } = await admin
      .from('crm_deals')
      .delete()
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .select('id');

    if (error) {
      return safeApiError(error, { service: 'crm:deals:[id]', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }
    if (!deletedRows || deletedRows.length === 0) {
      return NextResponse.json({ success: false, error: 'Deal not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'crm:deals:[id]', action: 'handler_error', fallbackMessage: 'Failed to delete deal', request });
  }
}
