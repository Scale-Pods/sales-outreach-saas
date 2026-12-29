import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError, requireWorkspaceRole } from '@/lib/email/workspace';
import { recordAuditLog } from '@/lib/email/audit-log';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ recId: string }> }
) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const workspace = await getActiveWorkspace(supabase, user);
    const recId = (await context.params).recId;
    let body: any = {};
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, error: 'Invalid JSON body.' }, { status: 400 });
    }
    const badInput = inputError(body);
    if (badInput) return badInput;
    const decision = body.decision === 'dismiss' ? 'dismiss' : body.decision === 'approve' ? 'approve' : null;

    if (!decision) {
      return NextResponse.json(
        { success: false, error: 'decision must be "approve" or "dismiss"' },
        { status: 400 }
      );
    }

    const { data: existing } = await supabase
      .from('deliverability_recommendations')
      .select('*')
      .eq('id', recId)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (!existing) {
      return NextResponse.json({ success: false, error: 'Recommendation not found' }, { status: 404 });
    }

    if (existing.status !== 'open') {
      return NextResponse.json(
        { success: false, error: `Recommendation already ${existing.status}` },
        { status: 409 }
      );
    }

    // Pausing an inbox or campaign changes sending for everyone, so it needs owner/admin.
    if (decision === 'approve' && (existing.action_type === 'pause_inbox' || existing.action_type === 'pause_campaign')) {
      const roleGuard = await requireWorkspaceRole(supabase, workspace, user.id, ['owner', 'admin'], 'Pausing an inbox or campaign');
      if (!roleGuard.authorized) return roleGuard.response;
    }

    const nextStatus = decision === 'approve' ? 'approved' : 'dismissed';
    const nowIso = new Date().toISOString();

    const { data: claimed, error: claimErr } = await supabase
      .from('deliverability_recommendations')
      .update({ status: nextStatus, resolved_at: nowIso })
      .eq('id', recId)
      .eq('workspace_id', workspace.id)
      .eq('status', 'open')
      .select('*')
      .maybeSingle();

    if (claimErr) {
      return safeApiError(claimErr, { service: 'agents:recommendations:[recId]:resolve', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }
    if (!claimed) {
      return NextResponse.json(
        { success: false, error: 'Recommendation was already resolved' },
        { status: 409 }
      );
    }

    let actionSummary = `Recommendation ${nextStatus}`;

    if (decision === 'approve' && claimed.target_id && (claimed.action_type === 'pause_inbox' || claimed.action_type === 'pause_campaign')) {
      const isInbox = claimed.action_type === 'pause_inbox';
      const { data: paused, error: pauseErr } = isInbox
        ? await supabase
            .from('email_accounts')
            .update({ is_active: false, pause_reason: 'Paused via Deliverability Agent', updated_at: nowIso })
            .eq('id', claimed.target_id)
            .eq('workspace_id', workspace.id)
            .select('email')
            .maybeSingle()
        : await supabase
            .from('campaigns')
            .update({ status: 'paused', pause_reason: 'Paused via Deliverability Agent', updated_at: nowIso })
            .eq('id', claimed.target_id)
            .eq('workspace_id', workspace.id)
            .select('name')
            .maybeSingle();
      if (pauseErr || !paused) {
        // Put the recommendation back so the user can retry; nothing was paused.
        await supabase
          .from('deliverability_recommendations')
          .update({ status: 'open', resolved_at: null })
          .eq('id', recId)
          .eq('workspace_id', workspace.id);
        if (pauseErr) {
          return safeApiError(pauseErr, { service: 'agents:recommendations:[recId]:resolve', action: 'pause_failed', fallbackMessage: 'Could not pause it. Please try again.', request });
        }
        return NextResponse.json(
          { success: false, error: isInbox ? 'That inbox no longer exists.' : 'That campaign no longer exists.' },
          { status: 404 }
        );
      }
      actionSummary = isInbox ? `Paused inbox ${(paused as any).email}` : `Paused campaign "${(paused as any).name}"`;
    }

    await recordAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      actorEmail: user.email || null,
      action: `deliverability_recommendation_${nextStatus}`,
      resourceType:
        claimed.action_type === 'pause_inbox'
          ? 'email_account'
          : claimed.action_type === 'pause_campaign'
          ? 'campaign'
          : 'deliverability_recommendation',
      resourceId: claimed.target_id || claimed.id,
      request,
      metadata: {
        triggered_by: 'deliverability_agent',
        recommendation_id: claimed.id,
        action_type: claimed.action_type,
        title: claimed.title,
        summary: actionSummary,
      },
    });

    return NextResponse.json({
      success: true,
      recommendation: claimed,
      actionSummary,
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('POST /api/agents/recommendations/[recId]/resolve error:', err);
    return safeApiError(err, { service: 'agents:recommendations:[recId]:resolve', action: 'handler_error', fallbackMessage: 'Failed resolving recommendation', request });
  }
}
