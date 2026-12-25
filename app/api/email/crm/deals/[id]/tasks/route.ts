import { parseDueAt } from '@/lib/email/crm-staleness';
import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { requirePlanFeature } from '@/lib/email/billing/quotas';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

export async function POST(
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
    const body = await request.json().catch(() => ({}));
    const badInput = inputError(body);
    if (badInput) return badInput;

    const title = String(body.title || '').trim();
    if (!title) {
      return NextResponse.json({ success: false, error: 'Task title is required' }, { status: 400 });
    }

    const { data: deal } = await admin
      .from('crm_deals')
      .select('id, lead_id')
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (!deal) {
      return NextResponse.json({ success: false, error: 'Deal not found' }, { status: 404 });
    }

    const dueAt = parseDueAt(body.due_at);
    if (dueAt === 'invalid') {
      return NextResponse.json({ success: false, error: 'Due date is not a valid date' }, { status: 400 });
    }

    const { data: task, error: insErr } = await admin
      .from('crm_tasks')
      .insert({
        workspace_id: workspace.id,
        deal_id: deal.id,
        lead_id: deal.lead_id || null,
        title: title.slice(0, 240),
        due_at: dueAt ?? null,
        assigned_to_user_id: body.assigned_to_user_id || user.id,
        created_by_user_id: user.id,
      })
      .select()
      .single();

    if (insErr || !task) {
      return safeApiError(insErr, { service: 'crm:deals:[id]:tasks', action: 'handler_error', fallbackMessage: 'Failed to create task', request });
    }

    await admin.from('crm_activities').insert({
      workspace_id: workspace.id,
      deal_id: deal.id,
      actor_user_id: user.id,
      activity_type: 'task_created',
      summary: `Added follow-up task: "${task.title}"`,
    });
    // Adding a task counts as activity, so the deal is no longer stale.
    await admin
      .from('crm_deals')
      .update({ updated_at: new Date().toISOString() })
      .eq('id', deal.id)
      .eq('workspace_id', workspace.id);

    return NextResponse.json({ success: true, task }, { status: 201 });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'crm:deals:[id]:tasks', action: 'handler_error', fallbackMessage: 'Failed to create task', request });
  }
}
