import { createAdminClient } from '@/lib/email/supabase/admin';
import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, requireWorkspaceRole } from '@/lib/email/workspace';
import { recordAuditLog } from '@/lib/email/audit-log';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ jobId: string }> }
) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const workspace = await getActiveWorkspace(supabase, user);
    const roleGuard = await requireWorkspaceRole(supabase, workspace, user.id, ['owner', 'admin'], 'Resolving verification results');
    if (!roleGuard.authorized) return roleGuard.response;
    const jobId = (await context.params).jobId;
    const body = await request.json();
    const badInput = inputError(body);
    if (badInput) return badInput;

    const action = ['keep_all', 'discard_from_campaign', 'discard_and_delete'].includes(body.action)
      ? body.action
      : null;

    if (!action) {
      return NextResponse.json(
        { success: false, error: 'action must be keep_all, discard_from_campaign, or discard_and_delete' },
        { status: 400 }
      );
    }

    const statusesToRemove: string[] = Array.isArray(body.statusesToRemove)
      ? body.statusesToRemove.filter((s: any) => typeof s === 'string' && s.trim())
      : ['invalid', 'disposable', 'spamtrap', 'disabled'];

    const { data: job } = await supabase
      .from('verification_jobs')
      .select('*')
      .eq('id', jobId)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (!job) {
      return NextResponse.json({ success: false, error: 'Verification job not found' }, { status: 404 });
    }

    let removedCount = 0;
    const jobLeadIds: string[] = Array.isArray(job.lead_ids) ? job.lead_ids : [];

    if (action !== 'keep_all' && statusesToRemove.length > 0 && jobLeadIds.length > 0) {
      const { data: matchingLeads } = await supabase
        .from('leads')
        .select('id')
        .eq('workspace_id', workspace.id)
        .in('id', jobLeadIds)
        .in('verification_status', statusesToRemove);

      const matchingIds = (matchingLeads || []).map((l: any) => l.id);

      if (matchingIds.length > 0) {
        if (action === 'discard_from_campaign') {
          let delQuery = supabase
            .from('campaign_leads')
            .delete()
            .eq('workspace_id', workspace.id)
            .in('lead_id', matchingIds);
          if (job.campaign_id) {
            delQuery = delQuery.eq('campaign_id', job.campaign_id);
          }
          await delQuery;
          removedCount = matchingIds.length;
        } else if (action === 'discard_and_delete') {
          await supabase
            .from('campaign_leads')
            .delete()
            .eq('workspace_id', workspace.id)
            .in('lead_id', matchingIds);
          await supabase
            .from('leads')
            .delete()
            .eq('workspace_id', workspace.id)
            .in('id', matchingIds);
          removedCount = matchingIds.length;
        }
      }
    }

    const keptCount = Math.max(0, jobLeadIds.length - removedCount);

    // With the service key: signed-in users can't change verification jobs themselves (migration 084).
    const { data: resolvedJob } = await createAdminClient()
      .from('verification_jobs')
      .update({ status: 'resolved' })
      .eq('id', job.id)
      .eq('workspace_id', workspace.id)
      .select('*')
      .single();

    await recordAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      actorEmail: user.email || null,
      action: `verification_job_${action}`,
      resourceType: 'verification_job',
      resourceId: job.id,
      affectedCount: removedCount,
      request,
      metadata: {
        triggered_by: 'reoon_verification',
        campaign_id: job.campaign_id,
        statuses_to_remove: statusesToRemove,
        removed_count: removedCount,
        kept_count: keptCount,
      },
    });

    return NextResponse.json({
      success: true,
      job: resolvedJob,
      removedCount,
      keptCount,
    });
  } catch (err: any) {
    console.error('POST /api/verification/jobs/[jobId]/resolve error:', err);
    return safeApiError(err, { service: 'verification:jobs:[jobId]:resolve', action: 'handler_error', fallbackMessage: 'Failed resolving verification job', request });
  }
}
