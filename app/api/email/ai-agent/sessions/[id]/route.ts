import { inWorkspaceFolder } from '@/lib/email/storage-paths';
import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';

export const dynamic = 'force-dynamic';

/**
 * Direct session lookup strictly scoped to the authenticated user & active workspace.
 * Never returns another user's private ScalePods AI session inside the same workspace.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const { data: session, error: sessErr } = await supabase
      .from('ai_agent_sessions')
      .select('id, title, created_at, updated_at, expires_at')
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .eq('user_id', user.id)
      .maybeSingle();

    if (sessErr || !session) {
      return NextResponse.json({ success: false, error: 'Session not found' }, { status: 404 });
    }

    const { data: msgRows } = await supabase
      .from('ai_agent_messages')
      .select('*')
      .eq('workspace_id', workspace.id)
      .eq('session_id', session.id)
      .order('created_at', { ascending: true });

    const admin = createAdminClient();
    const messages = await Promise.all(
      (msgRows || []).map(async (m: any) => {
        if (!Array.isArray(m.attachments) || m.attachments.length === 0) return m;
        const hydrated = await Promise.all(
          m.attachments.map(async (att: any) => {
            if (att.kind === 'image' && inWorkspaceFolder(workspace.id, att.storage_path)) {
              const { data: sData } = await admin.storage
                .from('ai-agent-uploads')
                .createSignedUrl(att.storage_path, 900);
              return { ...att, signed_url: sData?.signedUrl || att.signed_url || null };
            }
            return att;
          })
        );
        return { ...m, attachments: hydrated };
      })
    );

    return NextResponse.json({ success: true, session, messages });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'ai-agent:sessions:[id]', action: 'handler_error', fallbackMessage: 'Failed to load AI session', request });
  }
}
