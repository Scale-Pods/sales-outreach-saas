import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

export async function PATCH(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);
    const body = await request.json();
    const badInput = inputError(body);
    if (badInput) return badInput;
    const messageId = typeof body.messageId === 'string' ? body.messageId : '';
    const feedback = body.feedback === 'up' || body.feedback === 'down' ? body.feedback : null;

    if (!messageId || !feedback) {
      return NextResponse.json({ success: false, error: 'messageId and up/down feedback required' }, { status: 400 });
    }

    // Ownership check (strict workspace + user isolation)
    const { data: ownedMsg } = await supabase
      .from('ai_agent_messages')
      .select('id, ai_agent_sessions!inner(user_id)')
      .eq('id', messageId)
      .eq('workspace_id', workspace.id)
      .eq('ai_agent_sessions.user_id', user.id)
      .maybeSingle();

    if (!ownedMsg) {
      return NextResponse.json({ success: false, error: 'Message not found' }, { status: 404 });
    }

    const { error } = await supabase
      .from('ai_agent_messages')
      .update({ feedback })
      .eq('id', messageId)
      .eq('workspace_id', workspace.id);

    if (error) {
      return safeApiError(error, { service: 'ai-agent:feedback', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    return NextResponse.json({ success: true, feedback });
  } catch (err: any) {
    return safeApiError(err, { service: 'ai-agent:feedback', action: 'handler_error', fallbackMessage: 'Failed updating feedback', request });
  }
}
