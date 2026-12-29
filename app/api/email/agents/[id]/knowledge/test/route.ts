import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { safeApiError } from '@/lib/email/security';
import { selectKnowledgeBase } from '@/lib/email/kb-retrieval';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Shows which knowledge-base passages the Reply Agent would send to the AI for a
 * sample prospect message. No AI call is made, so this costs no credits.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const limited = await enforcePersistentRateLimit({ namespace: 'kb-test', limit: 30, windowMs: 60_000, userId: user.id, request });
    if (limited) return limited;

    const workspace = await getActiveWorkspace(supabase, user, request);
    const agentId = (await context.params).id;

    let body: any = {};
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, error: 'Invalid JSON body.' }, { status: 400 });
    }
    const badInput = inputError(body);
    if (badInput) return badInput;
    const question = typeof body?.question === 'string' ? body.question.trim().slice(0, 2000) : '';
    if (!question) {
      return NextResponse.json({ success: false, error: 'Type a sample prospect message to test.' }, { status: 400 });
    }

    const { data: agent } = await supabase
      .from('workspace_agents')
      .select('id')
      .eq('id', agentId)
      .eq('workspace_id', workspace.id)
      .maybeSingle();
    if (!agent) {
      return NextResponse.json({ success: false, error: 'Agent not found' }, { status: 404 });
    }

    const { data: files, error } = await supabase
      .from('agent_knowledge_files')
      .select('filename, extracted_text')
      .eq('workspace_id', workspace.id)
      .eq('agent_id', agentId)
      .order('created_at', { ascending: true });
    if (error) {
      return safeApiError(error, { service: 'agents:[id]:knowledge:test', action: 'db_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    const selection = selectKnowledgeBase(files as any[], { latest: question });
    return NextResponse.json({
      success: true,
      mode: selection.mode,
      chars: selection.text.length,
      approx_tokens: Math.ceil(selection.text.length / 4),
      sections: selection.chunks,
      text: selection.text,
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'agents:[id]:knowledge:test', action: 'handler_error', fallbackMessage: 'Could not run the test.', request });
  }
}
