import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, requireWorkspaceRole } from '@/lib/email/workspace';
import { ensureDefaultDeliverabilityAgent } from '@/lib/email/deliverability-agent';
import { findOverlappingActiveReplyAgent } from '@/lib/email/reply-agent-engine';
import {
  AgentAudiencePatchSchema,
  DEFAULT_AGENT_AUDIENCE_SETTINGS,
  normalizeAndValidateExcludedDomains,
} from '@/lib/email/agent-audience';
import { checkLegacyGuidanceLength, parseReplyAgentSettingsPatch } from '@/lib/email/reply-agent-settings';
import { publicAgentRow } from '@/lib/email/slack-alerts';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const workspace = await getActiveWorkspace(supabase, user);

    // Ensure every workspace has a default Deliverability Agent
    await ensureDefaultDeliverabilityAgent(workspace.id);

    const { data: agents, error } = await supabase
      .from('workspace_agents')
      .select('*')
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: false });

    if (error) {
      return safeApiError(error, { service: 'agents', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    const agentIds = (agents || []).map((a: any) => a.id);
    const sinceIso = new Date(Date.now() - 14 * 86400_000).toISOString();

    let runs: any[] = [];
    let kbFiles: any[] = [];
    let delivCycles: any[] = [];
    let openDelivRecs: any[] = [];

    if (agentIds.length > 0) {
      const [{ data: runRows }, { data: kbRows }, { data: cycRows }, { data: recRows }] =
        await Promise.all([
          supabase
            .from('ai_agent_runs')
            .select('id, agent_id, outcome, thread_key, tokens_used, created_at')
            .eq('workspace_id', workspace.id)
            .in('agent_id', agentIds)
            .gte('created_at', sinceIso)
            .order('created_at', { ascending: true }),
          supabase
            .from('agent_knowledge_files')
            .select('id, agent_id, filename, size_bytes')
            .eq('workspace_id', workspace.id)
            .in('agent_id', agentIds),
          supabase
            .from('deliverability_cycles')
            .select('id, agent_id, health_score, signals_checked, created_at')
            .eq('workspace_id', workspace.id)
            .in('agent_id', agentIds)
            .gte('created_at', sinceIso)
            .order('created_at', { ascending: true }),
          supabase
            .from('deliverability_recommendations')
            .select('id, cycle_id, status')
            .eq('workspace_id', workspace.id)
            .eq('status', 'open'),
        ]);
      runs = runRows || [];
      kbFiles = kbRows || [];
      delivCycles = cycRows || [];
      openDelivRecs = recRows || [];
    }

    // Build 14-day UTC date buckets
    const days: string[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400_000);
      days.push(d.toISOString().slice(0, 10));
    }

    const enriched = (agents || []).map((agent: any) => {
      if (agent.agent_type === 'deliverability_agent') {
        const cycles = delivCycles.filter((c) => c.agent_id === agent.id);
        const latestCycle = cycles[cycles.length - 1] || null;
        const totalSignals = cycles.reduce((sum, c) => sum + (c.signals_checked || 0), 0);
        const daySignals = new Map<string, number>();
        for (const day of days) daySignals.set(day, 0);
        for (const c of cycles) {
          const key = String(c.created_at || '').slice(0, 10);
          if (daySignals.has(key)) {
            daySignals.set(key, (daySignals.get(key) || 0) + (c.signals_checked || 1));
          }
        }
        return {
          ...agent,
          knowledge_count: 0,
          replies_count: 0,
          conversations_count: 0,
          signals_checked: totalSignals,
          open_actions_count: openDelivRecs.length,
          health_score: latestCycle ? latestCycle.health_score : 100,
          sparkline: days.map((day) => ({
            day: day.slice(5),
            runs: daySignals.get(day) || 0,
          })),
        };
      }

      const agentRuns = runs.filter((r) => r.agent_id === agent.id);
      const repliesCount = agentRuns.filter(
        (r) => r.outcome === 'auto_replied' || r.outcome === 'drafted'
      ).length;
      const distinctThreads = new Set(agentRuns.map((r) => r.thread_key).filter(Boolean));
      const kbCount = kbFiles.filter((k) => k.agent_id === agent.id).length;

      const dayCounts = new Map<string, number>();
      for (const day of days) dayCounts.set(day, 0);
      for (const r of agentRuns) {
        const key = String(r.created_at || '').slice(0, 10);
        if (dayCounts.has(key)) {
          dayCounts.set(key, (dayCounts.get(key) || 0) + 1);
        }
      }

      const sparkline = days.map((day) => ({
        day: day.slice(5),
        runs: dayCounts.get(day) || 0,
      }));

      return {
        ...publicAgentRow(agent),
        knowledge_count: kbCount,
        replies_count: repliesCount,
        conversations_count: distinctThreads.size,
        sparkline,
      };
    });

    return NextResponse.json({ success: true, agents: enriched });
  } catch (err: any) {
    console.error('GET /api/agents error:', err);
    return safeApiError(err, { service: 'agents', action: 'handler_error', fallbackMessage: 'Failed loading agents', request });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const workspace = await getActiveWorkspace(supabase, user);
    const body = await request.json();
    const badInput = inputError(body, { names: { name: 'Agent name' } });
    if (badInput) return badInput;

    const name = typeof body.name === 'string' && body.name.trim()
      ? body.name.trim()
      : 'AI Reply Agent';
    const agentType = body.agent_type === 'deliverability_agent' ? 'deliverability_agent' : 'reply_agent';
    const status = ['draft', 'active', 'paused'].includes(body.status) ? body.status : 'draft';
    const mode = body.mode === 'autopilot' ? 'autopilot' : 'review';
    if (mode === 'autopilot') {
      // Autopilot sends without a human check: owners and admins only.
      const guard = await requireWorkspaceRole(
        supabase,
        workspace,
        user.id,
        ['owner', 'admin'],
        'Turning on autopilot replies'
      );
      if (!guard.authorized) return guard.response;
    }
    const campaignScope = body.campaign_scope === 'all' ? 'all' : 'selected';
    const campaignIds = Array.isArray(body.campaign_ids)
      ? body.campaign_ids.filter((id: any) => typeof id === 'string' && id.trim())
      : [];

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

    const legacyLengthError = checkLegacyGuidanceLength(body);
    if (legacyLengthError) {
      return NextResponse.json({ success: false, error: legacyLengthError }, { status: 400 });
    }
    const settingsParsed = parseReplyAgentSettingsPatch(body);
    if (!settingsParsed.ok) {
      return NextResponse.json({ success: false, error: settingsParsed.error }, { status: 400 });
    }

    const conflict = await findOverlappingActiveReplyAgent(supabase as any, {
      workspaceId: workspace.id,
      agentType,
      status,
      campaignScope,
      campaignIds,
      audience: audienceParsed.data.audience ?? DEFAULT_AGENT_AUDIENCE_SETTINGS.audience,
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

    let normalizedExcludedDomains = DEFAULT_AGENT_AUDIENCE_SETTINGS.excluded_domains;
    if (audienceParsed.data.excluded_domains !== undefined) {
      const domRes = normalizeAndValidateExcludedDomains(audienceParsed.data.excluded_domains);
      if (!domRes.ok) {
        return NextResponse.json({ success: false, error: domRes.error }, { status: 400 });
      }
      normalizedExcludedDomains = domRes.value;
    }

    const baseInsert = {
      workspace_id: workspace.id,
      name,
      agent_type: agentType,
      status,
      mode,
      campaign_scope: campaignScope,
      campaign_ids: campaignIds,
      skip_ooo: body.skip_ooo !== false,
      skip_auto_replies: body.skip_auto_replies !== false,
      skip_not_interested: body.skip_not_interested !== false,
      max_auto_replies_per_lead: Math.max(1, Math.min(20, Number(body.max_auto_replies_per_lead) || 2)),
      reply_delay_minutes: Math.max(0, Math.min(120, Number.isFinite(Number(body.reply_delay_minutes ?? undefined)) ? Number(body.reply_delay_minutes) : 2)),
      calendar_link: typeof body.calendar_link === 'string' ? body.calendar_link.trim() || null : null,
      tone_instructions: typeof body.tone_instructions === 'string' ? body.tone_instructions.trim() || null : null,
      custom_constraints: typeof body.custom_constraints === 'string' ? body.custom_constraints.trim() || null : null,
      escalation_email: typeof body.escalation_email === 'string' ? body.escalation_email.trim() || null : null,
      escalation_triggers: Array.isArray(body.escalation_triggers)
        ? body.escalation_triggers
        : ['interested', 'meeting_booked', 'human_handoff'],
    };

    const audienceFields = {
      audience: audienceParsed.data.audience ?? DEFAULT_AGENT_AUDIENCE_SETTINGS.audience,
      reply_only_in_our_threads:
        audienceParsed.data.reply_only_in_our_threads ??
        DEFAULT_AGENT_AUDIENCE_SETTINGS.reply_only_in_our_threads,
      excluded_domains: normalizedExcludedDomains,
      skip_crm_statuses:
        audienceParsed.data.skip_crm_statuses?.map((s) => s.toLowerCase().trim()).filter(Boolean) ??
        DEFAULT_AGENT_AUDIENCE_SETTINGS.skip_crm_statuses,
      daily_ai_run_cap:
        audienceParsed.data.daily_ai_run_cap ?? DEFAULT_AGENT_AUDIENCE_SETTINGS.daily_ai_run_cap,
      ...(audienceParsed.data.signature !== undefined ? { signature: audienceParsed.data.signature } : {}),
      ...(audienceParsed.data.low_info_replies !== undefined
        ? { low_info_replies: audienceParsed.data.low_info_replies }
        : {}),
    };

    let { data: created, error } = await supabase
      .from('workspace_agents')
      .insert({ ...baseInsert, ...audienceFields, ...settingsParsed.value })
      .select('*')
      .single();

    if (
      Object.keys(settingsParsed.value).length > 0 &&
      error &&
      (error.code === '42703' || error.code === 'PGRST204' || /column/i.test(error.message || ''))
    ) {
      // Writing settings columns not there yet (066 not applied): create with the rest.
      const retry = await supabase
        .from('workspace_agents')
        .insert({ ...baseInsert, ...audienceFields })
        .select('*')
        .single();
      created = retry.data;
      error = retry.error;
    }

    if (error && (error.code === '42703' || error.code === 'PGRST204' || /column/i.test(error.message || ''))) {
      const retry = await supabase.from('workspace_agents').insert(baseInsert).select('*').single();
      created = retry.data
        ? { ...retry.data, ...DEFAULT_AGENT_AUDIENCE_SETTINGS }
        : retry.data;
      error = retry.error;
    }

    if (error) {
      return safeApiError(error, { service: 'agents', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    return NextResponse.json({ success: true, agent: publicAgentRow(created) }, { status: 201 });
  } catch (err: any) {
    console.error('POST /api/agents error:', err);
    return safeApiError(err, { service: 'agents', action: 'handler_error', fallbackMessage: 'Failed creating agent', request });
  }
}
