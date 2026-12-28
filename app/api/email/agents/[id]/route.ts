import { NextRequest, NextResponse } from 'next/server';
import { mailboxDeliverabilityRows, healthScoreTrend } from '@/lib/email/deliverability-mailboxes';
import { BOUNCE_WINDOW_DAYS } from '@/lib/email/deliverability-agent';
import { fetchAllRows } from '@/lib/email/chunked-supabase';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, requireWorkspaceRole } from '@/lib/email/workspace';
import { findOverlappingActiveReplyAgent } from '@/lib/email/reply-agent-engine';
import {
  AgentAudiencePatchSchema,
  normalizeAndValidateExcludedDomains,
} from '@/lib/email/agent-audience';
import { checkLegacyGuidanceLength, parseReplyAgentSettingsPatch } from '@/lib/email/reply-agent-settings';
import { parseSlackWebhookPatch, publicAgentRow } from '@/lib/email/slack-alerts';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const workspace = await getActiveWorkspace(supabase, user);
    const agentId = (await context.params).id;

    const { data: agent, error } = await supabase
      .from('workspace_agents')
      .select('*')
      .eq('id', agentId)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (error || !agent) {
      return NextResponse.json({ success: false, error: 'Agent not found' }, { status: 404 });
    }

    const isDeliv = agent.agent_type === 'deliverability_agent';
    const bounceSince = new Date(Date.now() - BOUNCE_WINDOW_DAYS * 86_400_000).toISOString();
    const [{ data: kbFiles }, { data: runs }, { data: delivCycles }, { data: delivRecs }, { data: mailAccounts }, contactedRes] =
      await Promise.all([
        supabase
          .from('agent_knowledge_files')
          .select('id, filename, mime_type, size_bytes, extracted_text, created_at')
          .eq('agent_id', agentId)
          .eq('workspace_id', workspace.id)
          .order('created_at', { ascending: false }),
        supabase
          .from('ai_agent_runs')
          .select('*')
          .eq('agent_id', agentId)
          .eq('workspace_id', workspace.id)
          .order('created_at', { ascending: false })
          .limit(20),
        agent.agent_type === 'deliverability_agent'
          ? supabase
              .from('deliverability_cycles')
              .select('*')
              .eq('agent_id', agentId)
              .eq('workspace_id', workspace.id)
              .order('created_at', { ascending: false })
              .limit(10)
          : Promise.resolve({ data: [] as any[] }),
        agent.agent_type === 'deliverability_agent'
          ? supabase
              .from('deliverability_recommendations')
              .select('*')
              .eq('workspace_id', workspace.id)
              .order('created_at', { ascending: false })
              .limit(30)
          : Promise.resolve({ data: [] as any[] }),
        isDeliv
          ? supabase
              .from('email_accounts')
              .select('id, email, is_active')
              .eq('workspace_id', workspace.id)
              .order('email', { ascending: true })
              .limit(500)
          : Promise.resolve({ data: [] as any[] }),
        isDeliv
          ? fetchAllRows(
              () =>
                supabase
                  .from('campaign_leads')
                  .select('assigned_account_id, status, bounced_at')
                  .eq('workspace_id', workspace.id)
                  .not('assigned_account_id', 'is', null)
                  .or(`sent_at.gte.${bounceSince},bounced_at.gte.${bounceSince}`),
              { maxRows: 100_000 }
            ).catch(() => ({ rows: [] as any[] }))
          : Promise.resolve({ rows: [] as any[] }),
      ]);

    const leadIds = Array.from(
      new Set((runs || []).map((r: any) => r.lead_id).filter(Boolean))
    );
    const leadEmailMap = new Map<string, string>();
    if (leadIds.length > 0) {
      const { data: leadRows } = await supabase
        .from('leads')
        .select('id, email')
        .eq('workspace_id', workspace.id)
        .in('id', leadIds);
      for (const l of leadRows || []) {
        leadEmailMap.set(l.id, l.email);
      }
    }

    return NextResponse.json({
      success: true,
      agent: publicAgentRow(agent),
      knowledge_files: (kbFiles || []).map((f: any) => ({
        id: f.id,
        filename: f.filename,
        mime_type: f.mime_type,
        size_bytes: f.size_bytes,
        char_count: (f.extracted_text || '').length,
        preview: (f.extracted_text || '').slice(0, 180),
        created_at: f.created_at,
      })),
      runs: (runs || []).map((r: any) => ({
        ...r,
        lead_email: r.lead_id ? leadEmailMap.get(r.lead_id) || null : null,
      })),
      deliverability_cycles: delivCycles || [],
      deliverability_recommendations: delivRecs || [],
      deliverability_mailboxes: isDeliv ? mailboxDeliverabilityRows(contactedRes.rows || [], mailAccounts || []) : [],
      deliverability_trend: isDeliv ? healthScoreTrend(delivCycles || []) : null,
    });
  } catch (err: any) {
    console.error('GET /api/agents/[id] error:', err);
    return safeApiError(err, { service: 'agents:[id]', action: 'handler_error', fallbackMessage: 'Failed fetching agent', request });
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const workspace = await getActiveWorkspace(supabase, user);
    const agentId = (await context.params).id;
    const body = await request.json().catch(() => null);
    const badInput = inputError(body, { names: { name: 'Agent name' } });
    if (badInput) return badInput;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ success: false, error: 'Invalid request body' }, { status: 400 });
    }

    const legacyLengthError = checkLegacyGuidanceLength(body);
    if (legacyLengthError) {
      return NextResponse.json({ success: false, error: legacyLengthError }, { status: 400 });
    }
    const settingsParsed = parseReplyAgentSettingsPatch(body);
    if (!settingsParsed.ok) {
      return NextResponse.json({ success: false, error: settingsParsed.error }, { status: 400 });
    }
    // Tone, length, guidance and business days (migration 066). Saved separately so an
    // older database without those columns still saves everything else.
    const settingsUpdates = settingsParsed.value;
    // Slack alert link (migration 067), stored encrypted.
    const slackParsed = parseSlackWebhookPatch(body);
    if (!slackParsed.ok) {
      return NextResponse.json({ success: false, error: slackParsed.error }, { status: 400 });
    }
    const slackUpdates = slackParsed.value;

    const updates: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };

    if (typeof body.name === 'string' && body.name.trim()) updates.name = body.name.trim();
    if (['draft', 'active', 'paused'].includes(body.status)) updates.status = body.status;
    if (['review', 'autopilot'].includes(body.mode)) updates.mode = body.mode;
    if (['all', 'selected'].includes(body.campaign_scope)) updates.campaign_scope = body.campaign_scope;
    if (Array.isArray(body.campaign_ids)) {
      updates.campaign_ids = body.campaign_ids.filter((x: any) => typeof x === 'string' && x.trim());
    }
    if (typeof body.skip_ooo === 'boolean') updates.skip_ooo = body.skip_ooo;
    if (typeof body.skip_auto_replies === 'boolean') updates.skip_auto_replies = body.skip_auto_replies;
    if (typeof body.skip_not_interested === 'boolean') updates.skip_not_interested = body.skip_not_interested;
    if (body.max_auto_replies_per_lead !== undefined) {
      updates.max_auto_replies_per_lead = Math.max(1, Math.min(20, Number(body.max_auto_replies_per_lead) || 2));
    }
    if (body.reply_delay_minutes !== undefined) {
      updates.reply_delay_minutes = Math.max(0, Math.min(120, Number.isFinite(Number(body.reply_delay_minutes ?? undefined)) ? Number(body.reply_delay_minutes) : 2));
    }
    if (body.calendar_link !== undefined) {
      updates.calendar_link = typeof body.calendar_link === 'string' ? body.calendar_link.trim() || null : null;
    }
    if (body.tone_instructions !== undefined) {
      updates.tone_instructions = typeof body.tone_instructions === 'string' ? body.tone_instructions.trim() || null : null;
    }
    if (body.custom_constraints !== undefined) {
      updates.custom_constraints = typeof body.custom_constraints === 'string' ? body.custom_constraints.trim() || null : null;
    }
    if (body.escalation_email !== undefined) {
      updates.escalation_email = typeof body.escalation_email === 'string' ? body.escalation_email.trim() || null : null;
    }
    if (Array.isArray(body.escalation_triggers)) {
      updates.escalation_triggers = body.escalation_triggers.filter((t: any) => typeof t === 'string');
    }

    const audienceParsed = AgentAudiencePatchSchema.safeParse({
      ...(body.audience !== undefined ? { audience: body.audience } : {}),
      ...(body.reply_only_in_our_threads !== undefined
        ? { reply_only_in_our_threads: body.reply_only_in_our_threads }
        : {}),
      ...(body.excluded_domains !== undefined ? { excluded_domains: body.excluded_domains } : {}),
      ...(body.skip_crm_statuses !== undefined ? { skip_crm_statuses: body.skip_crm_statuses } : {}),
      ...(body.daily_ai_run_cap !== undefined ? { daily_ai_run_cap: body.daily_ai_run_cap } : {}),
      ...(body.signature !== undefined ? { signature: body.signature } : {}),
      ...(body.low_info_replies !== undefined ? { low_info_replies: body.low_info_replies } : {}),
    });
    if (!audienceParsed.success) {
      return NextResponse.json(
        { success: false, error: audienceParsed.error.issues[0]?.message || 'Invalid audience settings' },
        { status: 400 }
      );
    }

    const audienceUpdates: Record<string, any> = {};
    if (audienceParsed.data.audience !== undefined) {
      audienceUpdates.audience = audienceParsed.data.audience;
    }
    if (audienceParsed.data.reply_only_in_our_threads !== undefined) {
      audienceUpdates.reply_only_in_our_threads = audienceParsed.data.reply_only_in_our_threads;
    }
    if (audienceParsed.data.excluded_domains !== undefined) {
      const domRes = normalizeAndValidateExcludedDomains(audienceParsed.data.excluded_domains);
      if (!domRes.ok) {
        return NextResponse.json({ success: false, error: domRes.error }, { status: 400 });
      }
      audienceUpdates.excluded_domains = domRes.value;
    }
    if (audienceParsed.data.skip_crm_statuses !== undefined) {
      audienceUpdates.skip_crm_statuses = audienceParsed.data.skip_crm_statuses
        .map((s) => s.toLowerCase().trim())
        .filter(Boolean);
    }
    if (audienceParsed.data.daily_ai_run_cap !== undefined) {
      audienceUpdates.daily_ai_run_cap = audienceParsed.data.daily_ai_run_cap;
    }
    if (audienceParsed.data.signature !== undefined) {
      audienceUpdates.signature = audienceParsed.data.signature;
    }
    if (audienceParsed.data.low_info_replies !== undefined) {
      audienceUpdates.low_info_replies = audienceParsed.data.low_info_replies;
    }

    let { data: existingAgent, error: existingErr } = await supabase
      .from('workspace_agents')
      .select('id, agent_type, status, mode, campaign_scope, campaign_ids, audience')
      .eq('id', agentId)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (existingErr && (existingErr.code === '42703' || existingErr.code === 'PGRST204' || /column/i.test(existingErr.message || ''))) {
      const fallback = await supabase
        .from('workspace_agents')
        .select('id, agent_type, status, mode, campaign_scope, campaign_ids')
        .eq('id', agentId)
        .eq('workspace_id', workspace.id)
        .maybeSingle();
      existingAgent = fallback.data as any;
    }

    if (!existingAgent) {
      return NextResponse.json({ success: false, error: 'Agent not found' }, { status: 404 });
    }

    // Autopilot sends emails in the customer's name with no human check, so only
    // owners and admins may switch an agent to it (same rule as AI settings).
    if (updates.mode === 'autopilot' && (existingAgent as any).mode !== 'autopilot') {
      const guard = await requireWorkspaceRole(
        supabase,
        workspace,
        user.id,
        ['owner', 'admin'],
        'Turning on autopilot replies'
      );
      if (!guard.authorized) return guard.response;
    }

    const nextStatus = updates.status ?? existingAgent.status;
    const nextScope = updates.campaign_scope ?? existingAgent.campaign_scope;
    const nextIds = updates.campaign_ids ?? existingAgent.campaign_ids ?? [];
    const nextAudience = audienceUpdates.audience ?? (existingAgent as any).audience ?? 'campaign_leads';
    const conflict = await findOverlappingActiveReplyAgent(supabase as any, {
      workspaceId: workspace.id,
      excludeAgentId: agentId,
      agentType: existingAgent.agent_type,
      status: nextStatus,
      campaignScope: nextScope,
      campaignIds: Array.isArray(nextIds) ? nextIds : [],
      audience: nextAudience,
    });
    if (conflict) {
      return NextResponse.json(
        {
          success: false,
          error: `Active reply agent "${conflict.name}" already covers this campaign scope. Pause it or narrow campaign selection first.`,
        },
        { status: 409 }
      );
    }

    const isColumnError = (e: any) =>
      Boolean(e && (e.code === '42703' || e.code === 'PGRST204' || /column/i.test(e.message || '')));
    const hasSettings = Object.keys(settingsUpdates).length > 0;
    const hasSlack = Object.keys(slackUpdates).length > 0;
    // Newest columns first; on an older database drop them one migration at a time.
    const attempts: Array<{ payload: Record<string, any>; settings: boolean; slack: boolean }> = [
      { payload: { ...updates, ...audienceUpdates, ...settingsUpdates, ...slackUpdates }, settings: hasSettings, slack: hasSlack },
    ];
    if (hasSlack) attempts.push({ payload: { ...updates, ...audienceUpdates, ...settingsUpdates }, settings: hasSettings, slack: false });
    if (hasSettings) attempts.push({ payload: { ...updates, ...audienceUpdates }, settings: false, slack: false });
    attempts.push({ payload: updates, settings: false, slack: false });

    let updated: any = null;
    let error: any = null;
    let settingsSaved = hasSettings;
    let slackSaved = hasSlack;
    for (let i = 0; i < attempts.length; i++) {
      const res = await supabase
        .from('workspace_agents')
        .update(attempts[i].payload)
        .eq('id', agentId)
        .eq('workspace_id', workspace.id)
        .select('*')
        .maybeSingle();
      updated = res.data;
      error = res.error;
      settingsSaved = attempts[i].settings;
      slackSaved = attempts[i].slack;
      if (!isColumnError(error)) break;
    }

    if (error) {
      return safeApiError(error, { service: 'agents:[id]', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }
    if (!updated) {
      return NextResponse.json({ success: false, error: 'Agent not found' }, { status: 404 });
    }

    const notSaved = [
      ...(hasSettings && !settingsSaved ? ['tone, length, guidance and business days'] : []),
      ...(hasSlack && !slackSaved ? ['the Slack alert link'] : []),
    ];
    return NextResponse.json({
      success: true,
      agent: publicAgentRow(updated),
      ...(notSaved.length
        ? { warning: `Saved, except ${notSaved.join(' and ')}: ${notSaved.length > 1 || (hasSettings && !settingsSaved) ? 'those need' : 'that needs'} a database update first.` }
        : {}),
    });
  } catch (err: any) {
    console.error('PATCH /api/agents/[id] error:', err);
    return safeApiError(err, { service: 'agents:[id]', action: 'handler_error', fallbackMessage: 'Failed updating agent', request });
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const workspace = await getActiveWorkspace(supabase, user);
    const agentId = (await context.params).id;

    const { data: deletedRows, error } = await supabase
      .from('workspace_agents')
      .delete()
      .eq('id', agentId)
      .eq('workspace_id', workspace.id)
      .select('id');

    if (error) {
      return safeApiError(error, { service: 'agents:[id]', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }
    if (!deletedRows || deletedRows.length === 0) {
      return NextResponse.json({ success: false, error: 'Agent not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('DELETE /api/agents/[id] error:', err);
    return safeApiError(err, { service: 'agents:[id]', action: 'handler_error', fallbackMessage: 'Failed deleting agent', request });
  }
}
