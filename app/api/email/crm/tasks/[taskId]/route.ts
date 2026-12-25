import { parseDueAt } from '@/lib/email/crm-staleness';
import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { requirePlanFeature } from '@/lib/email/billing/quotas';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ taskId: string }> }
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

    const { data: existing, error: findErr } = await admin
      .from('crm_tasks')
      .select('*')
      .eq('id', params.taskId)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (findErr || !existing) {
      return NextResponse.json({ success: false, error: 'Task not found' }, { status: 404 });
    }

    const nowIso = new Date().toISOString();
    const updatePayload: Record<string, any> = { updated_at: nowIso };
    if (typeof body.completed === 'boolean') {
      updatePayload.completed = body.completed;
      updatePayload.completed_at = body.completed ? nowIso : null;
    }
    if (typeof body.title === 'string' && body.title.trim()) {
      updatePayload.title = body.title.trim().slice(0, 240);
    }
    const dueAt = parseDueAt(body.due_at);
    if (dueAt === 'invalid') {
      return NextResponse.json({ success: false, error: 'Due date is not a valid date' }, { status: 400 });
    }
    if (dueAt !== undefined) {
      updatePayload.due_at = dueAt;
    }

    const { data: task, error: updErr } = await admin
      .from('crm_tasks')
      .update(updatePayload)
      .eq('id', existing.id)
      .eq('workspace_id', workspace.id)
      .select()
      .single();

    if (updErr || !task) {
      return safeApiError(updErr, { service: 'crm:tasks:[taskId]', action: 'handler_error', fallbackMessage: 'Failed to update task', request });
    }

    if (typeof body.completed === 'boolean' && body.completed !== existing.completed) {
      await admin.from('crm_activities').insert({
        workspace_id: workspace.id,
        deal_id: existing.deal_id,
        actor_user_id: user.id,
        activity_type: 'task_completed',
        summary: body.completed
          ? `Completed task: "${task.title}"`
          : `Reopened task: "${task.title}"`,
      });
      if (existing.deal_id) {
        // Finishing or reopening a task counts as activity on the deal.
        await admin
          .from('crm_deals')
          .update({ updated_at: nowIso })
          .eq('id', existing.deal_id)
          .eq('workspace_id', workspace.id);
      }
    }

    return NextResponse.json({ success: true, task });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'crm:tasks:[taskId]', action: 'handler_error', fallbackMessage: 'Failed to update task', request });
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ taskId: string }> }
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
      .from('crm_tasks')
      .delete()
      .eq('id', params.taskId)
      .eq('workspace_id', workspace.id)
      .select('id');

    if (error) {
      return safeApiError(error, { service: 'crm:tasks:[taskId]', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }
    if (!deletedRows || deletedRows.length === 0) {
      return NextResponse.json({ success: false, error: 'Task not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'crm:tasks:[taskId]', action: 'handler_error', fallbackMessage: 'Failed to delete task', request });
  }
}
