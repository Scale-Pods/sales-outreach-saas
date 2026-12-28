import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { safeApiError } from '@/lib/email/security';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { AgentTestInput, runAgentTest } from '@/lib/email/agent-test';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

/** POST /api/email/agents/[id]/test: what the agent would reply. Sends and saves nothing. */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const workspace = await getActiveWorkspace(supabase, user, request);
    const agentId = (await context.params).id;

    const body = await request.json().catch(() => null);
    if (body === null) return NextResponse.json({ success: false, error: 'Invalid JSON body.' }, { status: 400 });
    const badInput = inputError(body);
    if (badInput) return badInput;
    const parsed = AgentTestInput.safeParse(body);
    if (!parsed.success) return NextResponse.json({ success: false, error: 'That test conversation is too long. Start over.' }, { status: 400 });

    // each test is a paid model call: 40 a day per workspace, like the WhatsApp test
    const limited = await enforcePersistentRateLimit({ namespace: 'agent_test', limit: 40, windowMs: 86_400_000, userId: `ws:${workspace.id}`, request });
    if (limited) return limited;

    const { data: agent } = await createAdminClient()
      .from('workspace_agents')
      .select('*')
      .eq('id', agentId)
      .eq('workspace_id', workspace.id)
      .eq('agent_type', 'reply_agent')
      .maybeSingle();
    if (!agent) return NextResponse.json({ success: false, error: 'Agent not found' }, { status: 404 });

    const result = await runAgentTest(workspace.id, agent as any, parsed.data);
    return NextResponse.json({ success: true, ...result });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'agents:[id]:test', action: 'handler_error', fallbackMessage: 'Could not run the test. Try again.', request });
  }
}
