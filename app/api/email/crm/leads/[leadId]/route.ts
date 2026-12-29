import { shownPhone } from '@/lib/leads/shown-phone';
import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { resolveWorkspaceUsers } from '@/lib/email/workspace-users';
import { getWorkspaceEntitlements, requirePlanFeature } from '@/lib/email/billing/quotas';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { isEmailSuppressed } from '@/lib/email/suppression';
import {
  isMissingColumnError,
  normalizeCountry,
  normalizeTimezoneInput,
  resolveLeadTimezone,
} from '@/lib/email/lead-timezone';
import { ilikeExact } from '@/lib/email/postgrest-filter';
import { crmSettings } from '@/lib/crm/auto-deal';
import { contactPerson, ownPhones, whatsappMessages } from '@/lib/crm/server';
import { campaignChannel, contactLabel } from '@/lib/crm/shared';
import { clientStore } from '@/lib/outreach/store';

export const dynamic = 'force-dynamic';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const VALID_CRM_STATUSES = new Set([
  'lead',
  'interested',
  'meeting_booked',
  'meeting_completed',
  'proposal_sent',
  'won',
  'lost',
  'out_of_office',
  'wrong_person',
  'not_interested',
  'unsubscribe',
]);

const DEAL_STAGE_MAP = new Set([
  'lead',
  'interested',
  'meeting_booked',
  'meeting_completed',
  'proposal_sent',
  'won',
  'lost',
]);

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ leadId: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    if (!UUID_REGEX.test(params.leadId || '')) {
      return NextResponse.json({ success: false, error: 'Contact not found' }, { status: 404 });
    }

    const admin = createAdminClient();

    const [entitlements, { data: lead, error: leadErr }, { data: locRow, error: locErr }] = await Promise.all([
      getWorkspaceEntitlements(workspace.id),
      admin
        .from('leads')
        .select(`
          id,
          workspace_id,
          email,
          first_name,
          last_name,
          company,
          job_title,
          phone,
          phone_e164,
          website,
          esp_type,
          verification_status,
          buyer_role,
          icp_fit_score,
          scored_at,
          custom_variables,
          custom_fields,
          created_at
        `)
        .eq('id', params.leadId)
        .eq('workspace_id', workspace.id)
        .maybeSingle(),
      // Location columns come from migration 064; read them separately so the
      // contact still loads on a database that doesn't have them yet.
      admin
        .from('leads')
        .select('country, state, city, timezone, timezone_source')
        .eq('id', params.leadId)
        .eq('workspace_id', workspace.id)
        .maybeSingle(),
    ]);
    const hasSalesCrm = Boolean(entitlements.features.sales_crm);

    if (leadErr || !lead) {
      return NextResponse.json({ success: false, error: 'Contact not found' }, { status: 404 });
    }

    let location: Record<string, any> = {};
    let locationSupported = true;
    if (locErr) {
      locationSupported = !isMissingColumnError(locErr);
    } else if (locRow) {
      location = locRow;
    }
    const resolvedTimezone = resolveLeadTimezone({ ...lead, ...location });

    const leadEmail = String(lead.email || '').toLowerCase().trim();
    // one person: their email-only and phone-only records count as the same contact
    const [person, settings] = await Promise.all([
      contactPerson(admin, workspace.id, { leadId: lead.id, email: lead.email }),
      crmSettings(clientStore(admin), workspace.id),
    ]);
    const ownIds = person.ownLeadIds.length ? person.ownLeadIds : [lead.id];
    const phones = ownPhones(person);
    const emailMatches = (column: string) => person.emails.map((e) => `${column}.ilike.${ilikeExact(e)}`);
    const inList = (values: string[]) => values.map((v) => `"${v}"`).join(',');

    const [clRes, msgRes, dealsRes, blockRes, phoneBlockRes, whatsapp, membersRes] = await Promise.all([
      admin
        .from('campaign_leads')
        .select(`
          id,
          lead_id,
          campaign_id,
          status,
          crm_status,
          crm_notes,
          assigned_to_user_id,
          sent_at,
          replied_at,
          bounced_at,
          updated_at,
          campaigns ( * )
        `)
        .eq('workspace_id', workspace.id)
        .in('lead_id', ownIds)
        .order('updated_at', { ascending: false }),
      admin
        .from('messages')
        .select('id, thread_key, direction, from_email, to_email, subject, body_text, received_at, detected_intent, campaign_id')
        .eq('workspace_id', workspace.id)
        .or([`lead_id.in.(${ownIds.join(',')})`, ...emailMatches('from_email'), ...emailMatches('to_email')].join(','))
        .order('received_at', { ascending: false })
        .limit(60),
      admin
        .from('crm_deals')
        .select('*')
        .eq('workspace_id', workspace.id)
        .or(
          [
            `lead_id.in.(${ownIds.join(',')})`,
            ...emailMatches('contact_email'),
            ...(settings.ready && phones.length ? [`contact_phone.in.(${inList(phones)})`] : []),
          ].join(',')
        )
        .order('updated_at', { ascending: false }),
      leadEmail
        ? isEmailSuppressed(admin, workspace.id, leadEmail).then((hit) => ({ data: hit ? [hit] : [] }))
        : Promise.resolve({ data: [] as any[] }),
      phones.length
        ? admin
            .from('global_blocklist')
            .select('value')
            .eq('workspace_id', workspace.id)
            .eq('type', 'phone')
            .in('value', phones)
            .is('resubscribed_at', null)
        : Promise.resolve({ data: [] as any[] }),
      whatsappMessages(admin, workspace.id, person, 60),
      admin
        .from('workspace_members')
        .select('user_id, role')
        .eq('workspace_id', workspace.id),
    ]);

    const campLeadIds = (clRes.data || []).map((c: any) => c.id).filter(Boolean);
    const dealIds = (dealsRes.data || []).map((d: any) => d.id).filter(Boolean);

    const [trackingRes, tasksRes, activitiesRes] = await Promise.all([
      campLeadIds.length > 0
        ? admin
            .from('email_tracking_events')
            .select('id, campaign_id, campaign_lead_id, event_type, is_bot, occurred_at')
            .eq('workspace_id', workspace.id)
            .in('campaign_lead_id', campLeadIds)
            .eq('is_bot', false)
            .order('occurred_at', { ascending: false })
            .limit(40)
        : Promise.resolve({ data: [] as any[] }),
      dealIds.length > 0
        ? admin
            .from('crm_tasks')
            .select('id, deal_id, title, due_at, completed, completed_at, created_at')
            .eq('workspace_id', workspace.id)
            .in('deal_id', dealIds)
            .order('completed', { ascending: true })
            .order('created_at', { ascending: false })
        : Promise.resolve({ data: [] as any[] }),
      dealIds.length > 0
        ? admin
            .from('crm_activities')
            .select('id, deal_id, activity_type, summary, created_at')
            .eq('workspace_id', workspace.id)
            .in('deal_id', dealIds)
            .order('created_at', { ascending: false })
            .limit(50)
        : Promise.resolve({ data: [] as any[] }),
    ]);

    // Resolve team member display emails via cached profile resolver
    const memberIds = Array.from(
      new Set((membersRes.data || []).map((m: any) => m.user_id).filter(Boolean))
    );
    const resolvedUsersMap = await resolveWorkspaceUsers(memberIds);
    const teamMembers = (membersRes.data || []).map((m: any) => {
      const info = resolvedUsersMap.get(m.user_id);
      return {
        user_id: m.user_id,
        role: m.role,
        full_name: info?.full_name || '',
        email: info?.email || m.user_id.slice(0, 8),
      };
    });

    const primaryCl = (clRes.data || []).find((c: any) => c.lead_id === lead.id) || (clRes.data || [])[0] || null;
    const primaryDeal = (dealsRes.data || [])[0] || null;
    const customVars =
      lead.custom_variables && typeof lead.custom_variables === 'object'
        ? (lead.custom_variables as Record<string, any>)
        : {};

    // Unified chronological omnichannel timeline (ready for WhatsApp & Voice slots later)
    const timeline: Array<{
      id: string;
      channel: 'email' | 'crm' | 'task' | 'note' | 'whatsapp' | 'voice';
      kind: string;
      title: string;
      body?: string | null;
      timestamp: string;
      direction?: 'inbound' | 'outbound';
      thread_key?: string | null;
      meta?: Record<string, any>;
    }> = [];

    for (const msg of msgRes.data || []) {
      timeline.push({
        id: `msg_${msg.id}`,
        channel: 'email',
        kind: msg.direction === 'inbound' ? 'reply_received' : 'email_sent',
        title: msg.subject || (msg.direction === 'inbound' ? 'Inbound Reply' : 'Outbound Campaign Email'),
        body: msg.body_text ? String(msg.body_text).slice(0, 320) : null,
        timestamp: msg.received_at,
        direction: msg.direction,
        thread_key: msg.thread_key || null,
        meta: {
          from: msg.from_email,
          to: msg.to_email,
          detected_intent: msg.detected_intent,
        },
      });
    }

    for (const msg of whatsapp) {
      timeline.push({
        id: `wa_${msg.id}`,
        channel: 'whatsapp',
        kind: msg.direction === 'inbound' ? 'reply_received' : 'message_sent',
        title: msg.direction === 'inbound' ? 'WhatsApp from them' : msg.status === 'failed' ? 'WhatsApp that could not be sent' : 'WhatsApp you sent',
        body: msg.body ? msg.body.slice(0, 320) : null,
        timestamp: msg.sent_at,
        direction: msg.direction,
      });
    }

    for (const ev of trackingRes.data || []) {
      timeline.push({
        id: `trk_${ev.id}`,
        channel: 'email',
        kind: ev.event_type === 'click' ? 'link_clicked' : 'email_opened',
        title: ev.event_type === 'click' ? 'Prospect clicked a link' : 'Prospect opened outreach email',
        timestamp: ev.occurred_at,
      });
    }

    for (const cl of clRes.data || []) {
      if (cl.sent_at && !(msgRes.data || []).some((m: any) => m.direction === 'outbound' && m.campaign_id === cl.campaign_id)) {
        const campaign: any = Array.isArray(cl.campaigns) ? cl.campaigns[0] : cl.campaigns;
        const campName = campaign?.name;
        const channel = campaignChannel(campaign);
        timeline.push({
          id: `cl_sent_${cl.id}`,
          channel,
          kind: channel === 'email' ? 'email_sent' : 'message_sent',
          title: `Outreach sent${campName ? ` via ${campName}` : ''}`,
          timestamp: cl.sent_at,
          direction: 'outbound',
        });
      }
    }

    for (const act of activitiesRes.data || []) {
      const isNote = act.activity_type === 'note_added' || act.activity_type === 'note';
      timeline.push({
        id: `act_${act.id}`,
        channel: isNote ? 'note' : 'crm',
        kind: act.activity_type,
        title: act.summary,
        timestamp: act.created_at,
      });
    }

    for (const task of tasksRes.data || []) {
      timeline.push({
        id: `task_${task.id}`,
        channel: 'task',
        kind: task.completed ? 'task_completed' : 'task_created',
        title: `${task.completed ? 'Completed task' : 'Task scheduled'}: ${task.title}`,
        timestamp: task.completed_at || task.created_at,
        meta: { due_at: task.due_at, completed: task.completed },
      });
    }

    timeline.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    return NextResponse.json({
      success: true,
      contact: {
        ...lead,
        country: location.country ?? null,
        state: location.state ?? null,
        city: location.city ?? null,
        timezone: location.timezone ?? null,
        timezone_source: location.timezone_source ?? null,
        effective_timezone: resolvedTimezone?.timezone || null,
        effective_timezone_source: resolvedTimezone?.source || null,
        location_supported: locationSupported,
        linkedin_url: customVars.linkedin_url || null,
        tags: Array.isArray(customVars.tags) ? customVars.tags : [],
        crm_status: primaryCl?.crm_status || primaryDeal?.stage || 'lead',
        crm_notes: primaryCl?.crm_notes || primaryDeal?.notes || '',
        assigned_to_user_id: primaryCl?.assigned_to_user_id || primaryDeal?.owner_user_id || null,
        primary_campaign_lead_id: primaryCl?.id || null,
        display_name: contactLabel(lead),
        phone: shownPhone(lead.phone) ?? shownPhone(lead.phone_e164),
        is_dnc: (blockRes.data || []).length > 0 || (phoneBlockRes.data || []).length > 0,
        email_blocked: (blockRes.data || []).length > 0,
        phone_blocked: (phoneBlockRes.data || []).length > 0,
        whatsapp_contact: whatsapp[0]?.contact || phones[0] || lead.phone_e164 || null,
        thread_key: (msgRes.data || []).find((m: any) => m.thread_key)?.thread_key || null,
      },
      deals: dealsRes.data || [],
      tasks: tasksRes.data || [],
      campaigns: (clRes.data || []).map((c: any) => ({
        campaign_lead_id: c.id,
        campaign_id: c.campaign_id,
        campaign_name: Array.isArray(c.campaigns) ? c.campaigns[0]?.name : c.campaigns?.name || 'Campaign',
        status: c.status,
        crm_status: c.crm_status,
      })),
      team_members: teamMembers,
      timeline,
      has_sales_crm: hasSalesCrm,
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, {
      service: 'crm:leads:[leadId]',
      action: 'get_contact_360',
      fallbackMessage: 'Failed to load contact profile.',
      request,
    });
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ leadId: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);

    if (!UUID_REGEX.test(params.leadId || '')) {
      return NextResponse.json({ success: false, error: 'Contact not found' }, { status: 404 });
    }

    const parsedBody = await readBoundedJson<Record<string, any>>(request, { input: { names: { first_name: 'First name', last_name: 'Last name' }, limits: { first_name: 200, last_name: 200 } }, allowEmpty: true });
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;

    if (body.deal_value_dollars !== undefined) {
      const featureGate = await requirePlanFeature(workspace.id, 'sales_crm');
      if (featureGate) return featureGate;
    }

    const admin = createAdminClient();
    const { data: existingLead, error: findErr } = await admin
      .from('leads')
      .select('id, email, custom_variables')
      .eq('id', params.leadId)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (findErr || !existingLead) {
      return NextResponse.json({ success: false, error: 'Contact not found' }, { status: 404 });
    }

    const leadUpdate: Record<string, any> = {};
    if (typeof body.first_name === 'string') leadUpdate.first_name = body.first_name.trim().slice(0, 120) || null;
    if (typeof body.last_name === 'string') leadUpdate.last_name = body.last_name.trim().slice(0, 120) || null;
    if (typeof body.company === 'string') leadUpdate.company = body.company.trim().slice(0, 160) || null;
    if (typeof body.job_title === 'string') leadUpdate.job_title = body.job_title.trim().slice(0, 160) || null;
    if (typeof body.phone === 'string') leadUpdate.phone = body.phone.trim().slice(0, 50) || null;
    if (typeof body.website === 'string') leadUpdate.website = body.website.trim().slice(0, 240) || null;

    // Location and timezone (migration 064). A timezone typed here is the
    // user's own choice, so it is marked 'manual' and wins over inference.
    const locationUpdate: Record<string, any> = {};
    for (const [key, max] of [['state', 120], ['city', 120]] as const) {
      if (typeof body[key] === 'string') locationUpdate[key] = body[key].trim().slice(0, max) || null;
    }
    if (typeof body.country === 'string') {
      const raw = body.country.trim();
      locationUpdate.country = raw ? normalizeCountry(raw) || raw.slice(0, 80) : null;
    }
    if (body.timezone !== undefined) {
      const raw = typeof body.timezone === 'string' ? body.timezone.trim() : '';
      if (!raw) {
        locationUpdate.timezone = null;
        locationUpdate.timezone_source = null;
      } else {
        const tz = normalizeTimezoneInput(raw);
        if (!tz) {
          return NextResponse.json(
            { success: false, error: 'Unknown timezone. Use a name like America/New_York.' },
            { status: 400 }
          );
        }
        locationUpdate.timezone = tz;
        locationUpdate.timezone_source = 'manual';
      }
    }

    if (Object.keys(locationUpdate).length > 0) {
      // A changed country/state/city drops a timezone that was only inferred,
      // so the next send works it out again from the new location.
      if (locationUpdate.timezone === undefined) {
        const { data: cur } = await admin
          .from('leads')
          .select('timezone_source')
          .eq('id', existingLead.id)
          .eq('workspace_id', workspace.id)
          .maybeSingle();
        const src = (cur as any)?.timezone_source;
        if (src && src !== 'manual' && src !== 'explicit') {
          locationUpdate.timezone = null;
          locationUpdate.timezone_source = null;
        }
      }
      const { error: locErr } = await admin
        .from('leads')
        .update(locationUpdate)
        .eq('id', existingLead.id)
        .eq('workspace_id', workspace.id);
      if (locErr) {
        if (isMissingColumnError(locErr)) {
          return NextResponse.json(
            { success: false, error: 'Lead location fields are not available yet. The database update for them has not been applied.' },
            { status: 409 }
          );
        }
        return safeApiError(locErr, {
          service: 'crm:leads:[leadId]',
          action: 'update_lead_location',
          fallbackMessage: 'Failed updating contact location.',
          request,
          workspaceId: workspace.id,
        });
      }
    }

    if (body.linkedin_url !== undefined || Array.isArray(body.tags)) {
      const nextCustom = {
        ...(existingLead.custom_variables && typeof existingLead.custom_variables === 'object'
          ? existingLead.custom_variables
          : {}),
      };
      if (typeof body.linkedin_url === 'string') {
        nextCustom.linkedin_url = body.linkedin_url.trim().slice(0, 240) || null;
      }
      if (Array.isArray(body.tags)) {
        nextCustom.tags = body.tags
          .map((t: any) => String(t || '').trim().slice(0, 40))
          .filter(Boolean)
          .slice(0, 15);
      }
      leadUpdate.custom_variables = nextCustom;
    }

    if (Object.keys(leadUpdate).length > 0) {
      const { error: uErr } = await admin
        .from('leads')
        .update(leadUpdate)
        .eq('id', existingLead.id)
        .eq('workspace_id', workspace.id);
      if (uErr) {
        return safeApiError(uErr, {
          service: 'crm:leads:[leadId]',
          action: 'update_lead',
          fallbackMessage: 'Failed updating contact details.',
          request,
          workspaceId: workspace.id,
        });
      }
    }

    const clUpdate: Record<string, any> = {};
    if (typeof body.crm_status === 'string') {
      const cleanStage = body.crm_status.trim().toLowerCase();
      if (!VALID_CRM_STATUSES.has(cleanStage)) {
        return NextResponse.json({ success: false, error: 'Invalid CRM status' }, { status: 400 });
      }
      clUpdate.crm_status = cleanStage;
      if (cleanStage === 'unsubscribe') {
        clUpdate.status = 'unsubscribed';
        clUpdate.unsubscribed_at = new Date().toISOString();
        clUpdate.next_send_at = null;
      }
    }
    if (body.assigned_to_user_id !== undefined) {
      const nextAssignee = body.assigned_to_user_id ? String(body.assigned_to_user_id).trim() : null;
      if (nextAssignee) {
        const { data: memberRow } = await admin
          .from('workspace_members')
          .select('user_id')
          .eq('workspace_id', workspace.id)
          .eq('user_id', nextAssignee)
          .maybeSingle();
        if (!memberRow) {
          return NextResponse.json(
            { success: false, error: 'Assignee must belong to the active workspace.' },
            { status: 400 }
          );
        }
      }
      clUpdate.assigned_to_user_id = nextAssignee;
    }
    if (typeof body.crm_notes === 'string') {
      clUpdate.crm_notes = body.crm_notes.slice(0, 4000);
    }

    if (Object.keys(clUpdate).length > 0) {
      clUpdate.updated_at = new Date().toISOString();
      await admin
        .from('campaign_leads')
        .update(clUpdate)
        .eq('workspace_id', workspace.id)
        .eq('lead_id', existingLead.id);
    }

    // Sync linked CRM deals (stage, owner, value, notes)
    const dealPatch: Record<string, any> = {};
    if (clUpdate.crm_status && DEAL_STAGE_MAP.has(clUpdate.crm_status)) {
      dealPatch.stage = clUpdate.crm_status;
    }
    if (clUpdate.assigned_to_user_id !== undefined) {
      dealPatch.owner_user_id = clUpdate.assigned_to_user_id;
    }
    if (typeof body.crm_notes === 'string') {
      dealPatch.notes = body.crm_notes.slice(0, 4000);
    }
    if (body.deal_value_dollars !== undefined && Number.isFinite(Number(body.deal_value_dollars))) {
      dealPatch.value_cents = Math.max(0, Math.round(Number(body.deal_value_dollars) * 100));
    }

    if (Object.keys(dealPatch).length > 0) {
      dealPatch.updated_at = new Date().toISOString();
      const patchEmail = String(existingLead.email || '').toLowerCase();
      await admin
        .from('crm_deals')
        .update(dealPatch)
        .eq('workspace_id', workspace.id)
        .or(patchEmail ? `lead_id.eq.${existingLead.id},contact_email.ilike.${ilikeExact(patchEmail)}` : `lead_id.eq.${existingLead.id}`);
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, {
      service: 'crm:leads:[leadId]',
      action: 'patch_contact',
      fallbackMessage: 'Failed saving contact updates.',
      request,
    });
  }
}
