import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { executeReplyAgentForInbound, ReplyAgentRecord } from '@/lib/email/reply-agent-engine';
import { pickUnansweredReplies } from '@/lib/email/unanswered-replies';
import { mapWithConcurrency } from '@/lib/email/decision-engine';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * POST /api/agents/[id]/run-replies
 * Retroactively runs this active Reply Agent over recent unhandled inbound Unibox threads
 * matching its campaign_scope that have not yet been processed by this agent.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const agentId = (await context.params).id;
    const body = await request.json().catch(() => ({}));
    const badInput = inputError(body);
    if (badInput) return badInput;
    const limit = Math.min(Math.max(1, Number(body.limit || 20)), 25);

    const admin = createAdminClient();
    const { data: agent, error: agErr } = await admin
      .from('workspace_agents')
      .select('*')
      .eq('id', agentId)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (agErr || !agent) {
      return NextResponse.json({ success: false, error: 'Agent not found' }, { status: 404 });
    }

    if (agent.agent_type !== 'reply_agent') {
      return NextResponse.json(
        { success: false, error: 'Only Reply Agents support inbox reply processing' },
        { status: 400 }
      );
    }

    // Each run can make up to 25 AI calls and send replies on autopilot: shared by the whole workspace, held in the database across server instances.
    const limited = await enforcePersistentRateLimit({
      namespace: 'agent_run_replies',
      limit: 5,
      windowMs: 600_000,
      userId: `ws:${workspace.id}`,
      request,
    });
    if (limited) return limited;

    if (agent.status !== 'active') {
      return NextResponse.json(
        {
          success: false,
          error: 'Activate this Reply Agent first before running it on unhandled replies.',
        },
        { status: 400 }
      );
    }

    if (agent.audience !== 'lead_base' && agent.campaign_scope === 'selected' && !agent.campaign_ids?.length) {
      return NextResponse.json({
        success: true,
        processed: 0,
        drafted: 0,
        auto_replied: 0,
        skipped: 0,
        message: 'No campaigns selected in Campaign Scope. Switch to All Campaigns or select at least one campaign.',
      });
    }

    const targets = await pickUnansweredReplies(workspace.id, agent, limit);

    if (targets.length === 0) {
      return NextResponse.json({
        success: true,
        processed: 0,
        drafted: 0,
        auto_replied: 0,
        skipped: 0,
        message: 'No unanswered email from anyone this agent replies to.',
      });
    }

    const results = await mapWithConcurrency(targets, 3, async (msg) => {
      const campRaw = Array.isArray(msg.campaigns) ? msg.campaigns[0] : msg.campaigns;
      const leadRaw = Array.isArray(msg.leads) ? msg.leads[0] : msg.leads;
      const prospectName = leadRaw
        ? [leadRaw.first_name, leadRaw.last_name].filter(Boolean).join(' ') || null
        : null;

      return executeReplyAgentForInbound({
        workspaceId: workspace.id,
        campaignId: msg.campaign_id,
        campaignName: campRaw?.name || null,
        campaignLeadId: msg.campaign_lead_id,
        leadId: msg.lead_id,
        prospectEmail: leadRaw?.email || msg.from_email,
        prospectName,
        companyName: leadRaw?.company || null,
        threadKey: msg.thread_key,
        messageKey: msg.id || msg.message_id,
        preferredAccountId: msg.email_account_id || null,
        subject: msg.subject || '(no subject)',
        inboundBody: msg.body_text || msg.subject || '',
        headers: msg.headers_json || undefined,
        detectedIntent: msg.detected_intent || null,
        inboundReceivedAt: msg.received_at || null,
        overrideAgent: agent as ReplyAgentRecord,
        retryUnsent: msg.retry_unsent,
      });
    });

    const drafted = results.filter((r) => r.outcome === 'drafted').length;
    const autoReplied = results.filter((r) => r.outcome === 'auto_replied').length;
    const skipped = results.filter((r) => String(r.outcome || '').startsWith('skipped_')).length;
    // autopilot replies waiting out the agent's delay count as going by themselves
    const queued = results.filter((r) => r.delivery === 'later').length;
    const processed = results.filter((r) => r.handled).length;

    return NextResponse.json({
      success: true,
      processed,
      drafted,
      auto_replied: autoReplied,
      skipped,
      message: `Processed ${processed} unanswered conversation(s): ${drafted - queued} drafted in Unibox, ${autoReplied + queued} replying by itself, ${skipped} skipped.`,
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('POST /api/agents/[id]/run-replies error:', err);
    return safeApiError(err, { service: 'agents:[id]:run-replies', action: 'handler_error', fallbackMessage: 'Failed processing replies', request });
  }
}
