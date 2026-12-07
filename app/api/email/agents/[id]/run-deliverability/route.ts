import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { runDeliverabilityCycle } from '@/lib/email/deliverability-agent';

export const dynamic = 'force-dynamic';

export async function POST(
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

    const { data: agent } = await supabase
      .from('workspace_agents')
      .select('id, agent_type')
      .eq('id', agentId)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (!agent || agent.agent_type !== 'deliverability_agent') {
      return NextResponse.json(
        { success: false, error: 'Deliverability agent not found' },
        { status: 404 }
      );
    }

    const result = await runDeliverabilityCycle(workspace.id, agentId);
    return NextResponse.json({
      success: true,
      cycle: result.cycle,
      recommendations: result.recommendations,
    });
  } catch (err: any) {
    console.error('POST /api/agents/[id]/run-deliverability error:', err);
    return safeApiError(err, { service: 'agents:[id]:run-deliverability', action: 'handler_error', fallbackMessage: 'Failed running deliverability check', request });
  }
}
