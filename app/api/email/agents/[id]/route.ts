import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';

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

    const [{ data: kbFiles }, { data: runs }, { data: delivCycles }, { data: delivRecs }] =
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
      agent,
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
    const body = await request.json();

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
      updates.reply_delay_minutes = Math.max(0, Math.min(120, Number(body.reply_delay_minutes) || 2));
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

    const { data: updated, error } = await supabase
      .from('workspace_agents')
      .update(updates)
      .eq('id', agentId)
      .eq('workspace_id', workspace.id)
      .select('*')
      .maybeSingle();

    if (error) {
      return safeApiError(error, { service: 'agents:[id]', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }
    if (!updated) {
      return NextResponse.json({ success: false, error: 'Agent not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, agent: updated });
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
