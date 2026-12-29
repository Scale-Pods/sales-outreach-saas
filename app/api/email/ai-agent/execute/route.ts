import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { executePendingAction } from '@/lib/email/ai-ops-agent';
import { PendingAction, PendingActionSchema } from '@/lib/email/ai-ops-schemas';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

type CardStatus = 'pending' | 'executed' | 'cancelled' | 'failed';

function computeOverallStatus(statuses: CardStatus[]): CardStatus {
  if (statuses.some((s) => s === 'pending')) return 'pending';
  if (statuses.some((s) => s === 'executed')) return 'executed';
  if (statuses.every((s) => s === 'cancelled')) return 'cancelled';
  return 'failed';
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const body = await request.json();
    const badInput = inputError(body);
    if (badInput) return badInput;
    const messageId = typeof body.messageId === 'string' ? body.messageId : '';
    const decision = body.decision === 'cancel' ? 'cancel' : 'approve';
    const approveAll = body.approveAll === true;
    const requestedIndex =
      typeof body.actionIndex === 'number' && Number.isInteger(body.actionIndex) && body.actionIndex >= 0
        ? body.actionIndex
        : null;

    if (!messageId) {
      return NextResponse.json({ success: false, error: 'messageId is required' }, { status: 400 });
    }

    // Explicit ownership guard: verify parent session belongs to both active workspace and current user
    const { data: msgRow } = await supabase
      .from('ai_agent_messages')
      .select(
        'id, session_id, pending_action, pending_actions, action_status, action_statuses, ai_agent_sessions!inner(id, user_id, workspace_id)'
      )
      .eq('id', messageId)
      .eq('workspace_id', workspace.id)
      .eq('ai_agent_sessions.user_id', user.id)
      .maybeSingle();

    if (!msgRow) {
      return NextResponse.json(
        { success: false, error: 'Pending action not found or already resolved.' },
        { status: 409 }
      );
    }

    const actionsList: any[] =
      Array.isArray(msgRow.pending_actions) && msgRow.pending_actions.length > 0
        ? msgRow.pending_actions
        : msgRow.pending_action
        ? [msgRow.pending_action]
        : [];

    if (actionsList.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Pending action not found or already resolved.' },
        { status: 409 }
      );
    }

    const currentStatuses: CardStatus[] = actionsList.map((_, idx) => {
      const s = Array.isArray(msgRow.action_statuses) ? msgRow.action_statuses[idx] : undefined;
      if (s === 'executed' || s === 'cancelled' || s === 'failed' || s === 'pending') return s;
      if (
        msgRow.action_status === 'executed' ||
        msgRow.action_status === 'cancelled' ||
        msgRow.action_status === 'failed'
      ) {
        return msgRow.action_status;
      }
      return 'pending';
    });

    const targetIndices: number[] = approveAll
      ? currentStatuses.map((s, idx) => (s === 'pending' ? idx : -1)).filter((i) => i >= 0)
      : requestedIndex !== null
      ? [requestedIndex]
      : [currentStatuses.findIndex((s) => s === 'pending') >= 0 ? currentStatuses.findIndex((s) => s === 'pending') : 0];

    const validTargets = targetIndices.filter(
      (idx) => idx >= 0 && idx < actionsList.length && currentStatuses[idx] === 'pending'
    );

    if (validTargets.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Pending action already executed, cancelled, or not found.' },
        { status: 409 }
      );
    }

    if (decision === 'cancel') {
      const nextStatuses = [...currentStatuses];
      for (const idx of validTargets) {
        nextStatuses[idx] = 'cancelled';
      }
      const nextOverall = computeOverallStatus(nextStatuses);

      const { data: cancelled, error: cErr } = await supabase
        .from('ai_agent_messages')
        .update({
          action_statuses: nextStatuses,
          action_status: nextOverall,
        })
        .eq('id', messageId)
        .eq('workspace_id', workspace.id)
        .select('id, action_status, action_statuses')
        .maybeSingle();

      if (cErr || !cancelled) {
        return NextResponse.json(
          { success: false, error: 'Failed to cancel pending action.' },
          { status: 409 }
        );
      }

      return NextResponse.json({
        success: true,
        action_status: cancelled.action_status,
        action_statuses: cancelled.action_statuses,
      });
    }

    // Validate target actions BEFORE claiming/mutating DB
    const parsedTargets: Array<{ idx: number; action: PendingAction }> = [];
    for (const idx of validTargets) {
      const parsed = PendingActionSchema.safeParse(actionsList[idx]);
      if (!parsed.success) {
        const failedStatuses = [...currentStatuses];
        failedStatuses[idx] = 'failed';
        await supabase
          .from('ai_agent_messages')
          .update({
            action_statuses: failedStatuses,
            action_status: computeOverallStatus(failedStatuses),
          })
          .eq('id', messageId)
          .eq('workspace_id', workspace.id);
        return NextResponse.json(
          { success: false, error: `Invalid action payload at card #${idx + 1}: ${parsed.error.message}` },
          { status: 400 }
        );
      }
      parsedTargets.push({ idx, action: parsed.data });
    }

    // Atomic optimistic claim: mark target indices executed BEFORE running DB mutations
    const claimedStatuses = [...currentStatuses];
    for (const { idx } of parsedTargets) {
      claimedStatuses[idx] = 'executed';
    }
    const { data: claimedMsg, error: claimErr } = await supabase
      .from('ai_agent_messages')
      .update({
        action_statuses: claimedStatuses,
        action_status: computeOverallStatus(claimedStatuses),
      })
      .eq('id', messageId)
      .eq('workspace_id', workspace.id)
      .eq('action_status', 'pending')
      .select('id, session_id')
      .maybeSingle();

    if (claimErr || !claimedMsg) {
      return NextResponse.json(
        { success: false, error: 'Pending action already executed, cancelled, or not found.' },
        { status: 409 }
      );
    }

    const results: Array<{
      index: number;
      type: string;
      summary: string;
      scope: string;
      campaignId?: string;
      affected?: any;
    }> = [];
    const finalStatuses = [...claimedStatuses];
    let firstError: string | null = null;

    for (const { idx, action } of parsedTargets) {
      try {
        const execRes = await executePendingAction({
          workspaceId: workspace.id,
          userId: user.id,
          actorEmail: user.email,
          action,
          sessionId: claimedMsg.session_id,
          messageId: claimedMsg.id,
        });
        results.push({
          index: idx,
          type: action.type,
          summary: execRes.summary,
          scope: execRes.scope,
          campaignId: execRes.campaignId,
          affected: execRes.affected || {
            scope: execRes.scope,
            campaignId: execRes.campaignId,
          },
        });
      } catch (execErr: any) {
        finalStatuses[idx] = 'failed';
        if (!firstError) firstError = execErr?.message || 'Execution failed';
      }
    }

    if (firstError) {
      const nextOverall = computeOverallStatus(finalStatuses);
      await supabase
        .from('ai_agent_messages')
        .update({
          action_statuses: finalStatuses,
          action_status: nextOverall,
        })
        .eq('id', messageId)
        .eq('workspace_id', workspace.id);
      return NextResponse.json(
        {
          success: false,
          error: firstError,
          action_status: nextOverall,
          action_statuses: finalStatuses,
          results,
        },
        { status: 500 }
      );
    }

    const combinedSummary = results.map((r) => r.summary).join(' ');
    const lastRes = results[results.length - 1];

    return NextResponse.json({
      success: true,
      action_status: computeOverallStatus(finalStatuses),
      action_statuses: finalStatuses,
      summary: combinedSummary,
      scope: results.length > 1 ? 'all' : lastRes.scope,
      campaignId: lastRes.campaignId,
      affected: lastRes.affected,
      results,
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'ai-agent:execute', action: 'handler_error', fallbackMessage: 'Failed to execute AI action', request });
  }
}
