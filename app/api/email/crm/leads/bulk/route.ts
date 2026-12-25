import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { requirePlanFeature } from '@/lib/email/billing/quotas';
import { readBoundedJson, safeApiError } from '@/lib/email/security';

export const dynamic = 'force-dynamic';

const VALID_STAGES = new Set([
  'lead',
  'interested',
  'meeting_booked',
  'meeting_completed',
  'proposal_sent',
  'won',
  'lost',
  'not_interested',
  'unsubscribe',
]);

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const featureGate = await requirePlanFeature(workspace.id, 'sales_crm');
    if (featureGate) return featureGate;

    const parsedBody = await readBoundedJson<Record<string, any>>(request, { input: {} });
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;

    const action = String(body.action || '').trim();
    const leadIds = Array.isArray(body.leadIds)
      ? body.leadIds.map((id: any) => String(id || '').trim()).filter(Boolean).slice(0, 200)
      : [];

    if (leadIds.length === 0) {
      return NextResponse.json({ success: false, error: 'Select at least one contact.' }, { status: 400 });
    }

    const admin = createAdminClient();
    const uuidLeadIds = leadIds.filter((id: string) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
    );
    if (uuidLeadIds.length === 0) {
      return NextResponse.json({ success: false, error: 'No matching workspace contacts found.' }, { status: 404 });
    }

    const { data: leads, error: leadsErr } = await admin
      .from('leads')
      .select('id, email, first_name, last_name, company')
      .eq('workspace_id', workspace.id)
      .in('id', uuidLeadIds);

    if (leadsErr) {
      return safeApiError(leadsErr, {
        service: 'crm:leads:bulk',
        action: 'query_leads',
        fallbackMessage: 'Failed verifying workspace contacts.',
        request,
        workspaceId: workspace.id,
      });
    }

    const validLeadIds = (leads || []).map((l: any) => l.id);
    if (validLeadIds.length === 0) {
      return NextResponse.json({ success: false, error: 'No matching workspace contacts found.' }, { status: 404 });
    }

    const nowIso = new Date().toISOString();

    if (action === 'update_stage') {
      const stage = String(body.stage || '').trim().toLowerCase();
      if (!VALID_STAGES.has(stage)) {
        return NextResponse.json({ success: false, error: 'Invalid target stage.' }, { status: 400 });
      }

      const clPatch: Record<string, any> = { crm_status: stage, updated_at: nowIso };
      if (stage === 'unsubscribe') {
        clPatch.status = 'unsubscribed';
        clPatch.unsubscribed_at = nowIso;
        clPatch.next_send_at = null;
      }

      const { error: clErr } = await admin
        .from('campaign_leads')
        .update(clPatch)
        .eq('workspace_id', workspace.id)
        .in('lead_id', validLeadIds);

      if (clErr) {
        return safeApiError(clErr, {
          service: 'crm:leads:bulk',
          action: 'bulk_update_stage',
          fallbackMessage: 'Failed updating contact stages.',
          request,
          workspaceId: workspace.id,
        });
      }

      if (['lead', 'interested', 'meeting_booked', 'meeting_completed', 'proposal_sent', 'won', 'lost'].includes(stage)) {
        const { error: dealErr } = await admin
          .from('crm_deals')
          .update({ stage, updated_at: nowIso })
          .eq('workspace_id', workspace.id)
          .in('lead_id', validLeadIds);
        if (dealErr) {
          return safeApiError(dealErr, {
            service: 'crm:leads:bulk',
            action: 'bulk_sync_deal_stage',
            fallbackMessage: 'Failed syncing linked deal stages.',
            request,
            workspaceId: workspace.id,
          });
        }
      }

      return NextResponse.json({ success: true, updated: validLeadIds.length });
    }

    if (action === 'assign_owner') {
      const rawOwner = body.owner_user_id ?? body.assignedToUserId ?? null;
      const ownerId = rawOwner ? String(rawOwner).trim() : null;
      if (ownerId) {
        const { data: memberRow } = await admin
          .from('workspace_members')
          .select('user_id')
          .eq('workspace_id', workspace.id)
          .eq('user_id', ownerId)
          .maybeSingle();
        if (!memberRow) {
          return NextResponse.json(
            { success: false, error: 'Assignee must belong to the active workspace.' },
            { status: 400 }
          );
        }
      }

      const [clAssign, dealAssign] = await Promise.all([
        admin
          .from('campaign_leads')
          .update({ assigned_to_user_id: ownerId, updated_at: nowIso })
          .eq('workspace_id', workspace.id)
          .in('lead_id', validLeadIds),
        admin
          .from('crm_deals')
          .update({ owner_user_id: ownerId, updated_at: nowIso })
          .eq('workspace_id', workspace.id)
          .in('lead_id', validLeadIds),
      ]);
      if (clAssign.error || dealAssign.error) {
        return safeApiError(clAssign.error || dealAssign.error, {
          service: 'crm:leads:bulk',
          action: 'bulk_assign_owner',
          fallbackMessage: 'Failed assigning owner.',
          request,
          workspaceId: workspace.id,
        });
      }
      return NextResponse.json({ success: true, updated: validLeadIds.length });
    }

    if (action === 'create_deals') {
      const { data: existingDeals } = await admin
        .from('crm_deals')
        .select('lead_id')
        .eq('workspace_id', workspace.id)
        .in('lead_id', validLeadIds);
      const existingLeadSet = new Set((existingDeals || []).map((d: any) => d.lead_id));

      const toInsert = (leads || [])
        .filter((l: any) => !existingLeadSet.has(l.id))
        .map((l: any) => {
          const fullName = [l.first_name, l.last_name].filter(Boolean).join(' ').trim();
          const title = l.company
            ? `${l.company}${fullName ? ` — ${fullName}` : ''}`
            : fullName || l.email;
          return {
            workspace_id: workspace.id,
            lead_id: l.id,
            title: String(title).slice(0, 180),
            company: l.company || null,
            contact_name: fullName || null,
            contact_email: String(l.email).toLowerCase(),
            stage: 'interested',
            value_cents: 0,
            owner_user_id: user.id,
          };
        });

      if (toInsert.length > 0) {
        const { error: insErr } = await admin.from('crm_deals').insert(toInsert);
        if (insErr) {
          return safeApiError(insErr, {
            service: 'crm:leads:bulk',
            action: 'bulk_create_deals',
            fallbackMessage: 'Failed creating deals.',
            request,
            workspaceId: workspace.id,
          });
        }
      }

      return NextResponse.json({ success: true, created: toInsert.length });
    }

    if (action === 'add_to_blocklist') {
      // WhatsApp-only leads have no email to block here.
      const dncRows = (leads || []).filter((l: any) => l.email).map((l: any) => ({
        workspace_id: workspace.id,
        value: String(l.email).toLowerCase().trim(),
        type: 'email',
        reason: 'manual',
        resubscribed_at: null,
      }));
      const [dncUpsert, clDnc] = await Promise.all([
        admin
          .from('global_blocklist')
          .upsert(dncRows, { onConflict: 'workspace_id,value' }),
        admin
          .from('campaign_leads')
          .update({ status: 'unsubscribed', crm_status: 'unsubscribe', next_send_at: null, updated_at: nowIso })
          .eq('workspace_id', workspace.id)
          .in('lead_id', validLeadIds),
      ]);
      if (dncUpsert.error || clDnc.error) {
        return safeApiError(dncUpsert.error || clDnc.error, {
          service: 'crm:leads:bulk',
          action: 'bulk_blocklist',
          fallbackMessage: 'Failed adding contacts to blocklist.',
          request,
          workspaceId: workspace.id,
        });
      }

      return NextResponse.json({ success: true, blocked: dncRows.length });
    }

    return NextResponse.json({ success: false, error: 'Unsupported bulk action.' }, { status: 400 });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, {
      service: 'crm:leads:bulk',
      action: 'handler_error',
      fallbackMessage: 'Bulk CRM action failed.',
      request,
    });
  }
}
