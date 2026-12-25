import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { executeReplyAgentForInbound, ReplyAgentRecord } from '@/lib/email/reply-agent-engine';
import { isPlatformSystemMailer } from '@/lib/email/reply-suppression';
import { parseDsnBounceClassification } from '@/lib/email/transport-resilience';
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

    const scopedIds: string[] = Array.isArray(agent.campaign_ids) ? agent.campaign_ids : [];
    if (agent.campaign_scope === 'selected' && scopedIds.length === 0) {
      return NextResponse.json({
        success: true,
        processed: 0,
        drafted: 0,
        auto_replied: 0,
        skipped: 0,
        message: 'No campaigns selected in Campaign Scope. Switch to All Campaigns or select at least one campaign.',
      });
    }

    // Find threads already processed by this agent
    const { data: priorRuns } = await admin
      .from('ai_agent_runs')
      .select('thread_key')
      .eq('workspace_id', workspace.id)
      .eq('agent_id', agentId)
      .not('thread_key', 'is', null);

    const handledThreadKeys = new Set(
      (priorRuns || []).map((r: any) => r.thread_key).filter(Boolean)
    );

    // Query recent inbound messages in workspace
    let msgQuery = admin
      .from('messages')
      .select(`
        id,
        thread_key,
        message_id,
        campaign_id,
        campaign_lead_id,
        lead_id,
        email_account_id,
        from_email,
        subject,
        body_text,
        detected_intent,
        received_at,
        campaigns ( id, name ),
        leads ( id, email, first_name, last_name, company )
      `)
      .eq('workspace_id', workspace.id)
      .eq('direction', 'inbound')
      .order('received_at', { ascending: false })
      .limit(limit * 5);

    if (agent.campaign_scope === 'selected' && agent.audience !== 'lead_base') {
      msgQuery = msgQuery.in('campaign_id', scopedIds);
    }

    const { data: candidates, error: mErr } = await msgQuery;
    if (mErr) {
      return safeApiError(mErr, { service: 'agents:[id]:run-replies', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    const { data: wsAccts } = await admin
      .from('email_accounts')
      .select('email, reply_to_email')
      .eq('workspace_id', workspace.id);
    const internalEmails = new Set<string>();
    for (const a of wsAccts || []) {
      if (a.email) internalEmails.add(String(a.email).toLowerCase().trim());
      if (a.reply_to_email) internalEmails.add(String(a.reply_to_email).toLowerCase().trim());
    }

    // Pick latest unhandled inbound thread per unique thread_key (requiring campaign & lead links cleanly)
    const seenThreads = new Set<string>();
    const targets: any[] = [];
    for (const row of candidates || []) {
      if (!row.thread_key || seenThreads.has(row.thread_key)) continue;
      seenThreads.add(row.thread_key);
      if (handledThreadKeys.has(row.thread_key)) continue;
      if (!row.lead_id) continue;
      if (agent.audience !== 'lead_base' && (!row.campaign_id || !row.campaign_lead_id)) continue;
      const fromLower = String(row.from_email || '').toLowerCase().trim();
      if (internalEmails.has(fromLower) || isPlatformSystemMailer(fromLower)) continue;
      const dsn = parseDsnBounceClassification({
        from: row.from_email,
        subject: row.subject || '',
        bodyText: row.body_text || '',
      });
      if (dsn.isBounce) continue;
      targets.push(row);
      if (targets.length >= limit) break;
    }

    if (targets.length === 0) {
      return NextResponse.json({
        success: true,
        processed: 0,
        drafted: 0,
        auto_replied: 0,
        skipped: 0,
        message: 'No unhandled campaign reply threads found in Unibox for this Reply Agent scope.',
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
        detectedIntent: msg.detected_intent || null,
        inboundReceivedAt: msg.received_at || null,
        overrideAgent: agent as ReplyAgentRecord,
      });
    });

    const drafted = results.filter((r) => r.outcome === 'drafted').length;
    const autoReplied = results.filter((r) => r.outcome === 'auto_replied').length;
    const skipped = results.filter((r) => String(r.outcome || '').startsWith('skipped_')).length;
    const processed = results.filter((r) => r.handled).length;

    return NextResponse.json({
      success: true,
      processed,
      drafted,
      auto_replied: autoReplied,
      skipped,
      message: `Processed ${processed} unhandled thread(s): ${drafted} drafted in Unibox, ${autoReplied} auto-replied, ${skipped} skipped.`,
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('POST /api/agents/[id]/run-replies error:', err);
    return safeApiError(err, { service: 'agents:[id]:run-replies', action: 'handler_error', fallbackMessage: 'Failed processing replies', request });
  }
}
