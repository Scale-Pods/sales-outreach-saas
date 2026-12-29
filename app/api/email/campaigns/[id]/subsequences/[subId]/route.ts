import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { detachWaitingLeads } from '@/lib/email/subsequence-state';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string; subId: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);
    const body = await request.json();
    const badInput = inputError(body, { names: { name: 'Follow-up name' } });
    if (badInput) return badInput;

    const updatePayload: Record<string, any> = {};
    if (typeof body.name === 'string' && body.name.trim()) updatePayload.name = body.name.trim();
    if (['draft', 'active', 'paused'].includes(body.status)) updatePayload.status = body.status;
    if (['crm_status', 'keyword', 'ooo_resume', 'click'].includes(body.trigger_type)) {
      updatePayload.trigger_type = body.trigger_type;
    }
    if (Array.isArray(body.trigger_crm_statuses)) {
      updatePayload.trigger_crm_statuses = body.trigger_crm_statuses
        .map((s: any) => String(s).trim())
        .filter(Boolean);
    }
    if (Array.isArray(body.trigger_keywords)) {
      updatePayload.trigger_keywords = body.trigger_keywords
        .map((s: any) => String(s).trim())
        .filter(Boolean);
    }
    if (typeof body.subject === 'string') updatePayload.subject = body.subject.trim() || null;
    if (typeof body.body === 'string' && body.body.trim()) updatePayload.body = body.body.trim();
    if (body.delay_days !== undefined) updatePayload.delay_days = Math.max(0, parseInt(String(body.delay_days), 10) || 0);
    if (body.delay_hours !== undefined) updatePayload.delay_hours = Math.max(0, parseInt(String(body.delay_hours), 10) || 0);
    if (body.delay_minutes !== undefined) updatePayload.delay_minutes = Math.max(0, parseInt(String(body.delay_minutes), 10) || 0);

    const { data: updated, error } = await supabase
      .from('campaign_subsequences')
      .update(updatePayload)
      .eq('id', params.subId)
      .eq('parent_campaign_id', params.id)
      .eq('workspace_id', workspace.id)
      .select('*')
      .single();

    if (error || !updated) {
      return NextResponse.json(
        { success: false, error: 'Subsequence not found' },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true, subsequence: updated });
  } catch (err: any) {
    return safeApiError(err, { service: 'campaigns:[id]:subsequences:[subId]', action: 'handler_error', fallbackMessage: 'Failed to update subsequence', request });
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string; subId: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);

    // Leads still waiting for it go back to where they were, instead of getting an old step again.
    await detachWaitingLeads(supabase, {
      workspaceId: workspace.id,
      campaignId: params.id,
      subsequenceId: params.subId,
    });

    const { error } = await supabase
      .from('campaign_subsequences')
      .delete()
      .eq('id', params.subId)
      .eq('parent_campaign_id', params.id)
      .eq('workspace_id', workspace.id);

    if (error) {
      return safeApiError(error, { service: 'campaigns:[id]:subsequences:[subId]', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return safeApiError(err, { service: 'campaigns:[id]:subsequences:[subId]', action: 'handler_error', fallbackMessage: 'Failed to delete subsequence', request });
  }
}
