import { inWorkspaceFolder } from '@/lib/email/storage-paths';
import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const sessionId = request.nextUrl.searchParams.get('sessionId');

    const { data: sessions, error: sessErr } = await supabase
      .from('ai_agent_sessions')
      .select('id, title, created_at, updated_at, expires_at')
      .eq('workspace_id', workspace.id)
      .eq('user_id', user.id)
      .order('updated_at', { ascending: false })
      .limit(20);

    if (sessErr) {
      return safeApiError(sessErr, { service: 'ai-agent:sessions', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    const requestedValid = sessionId && (sessions || []).some((s: any) => s.id === sessionId);
    const activeSessionId = requestedValid ? sessionId : sessions?.[0]?.id || null;
    let messages: any[] = [];

    if (activeSessionId) {
      const { data: msgRows } = await supabase
        .from('ai_agent_messages')
        .select('*')
        .eq('workspace_id', workspace.id)
        .eq('session_id', activeSessionId)
        .order('created_at', { ascending: true });

      const admin = createAdminClient();
      messages = await Promise.all(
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
    }

    return NextResponse.json({
      success: true,
      sessions: sessions || [],
      activeSessionId,
      messages,
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'ai-agent:sessions', action: 'handler_error', fallbackMessage: 'Failed to load AI sessions', request });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const body = await request.json().catch(() => ({}));
    const badInput = inputError(body);
    if (badInput) return badInput;
    const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : 'New Operations Chat';

    const { data: session, error } = await supabase
      .from('ai_agent_sessions')
      .insert({
        workspace_id: workspace.id,
        user_id: user.id,
        title,
        expires_at: new Date(Date.now() + 30 * 86400_000).toISOString(),
      })
      .select('*')
      .single();

    if (error || !session) {
      return safeApiError(error, { service: 'ai-agent:sessions', action: 'handler_error', fallbackMessage: 'Failed to create session', request });
    }

    return NextResponse.json({ success: true, session }, { status: 201 });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'ai-agent:sessions', action: 'handler_error', fallbackMessage: 'Failed to create AI session', request });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const id = request.nextUrl.searchParams.get('id');
    if (!id) {
      return NextResponse.json({ success: false, error: 'Session ID is required' }, { status: 400 });
    }

    // Delete any attached files from private Storage first (strict workspace + user scoping)
    const { data: uploadRows } = await supabase
      .from('ai_agent_uploads')
      .select('storage_path')
      .eq('session_id', id)
      .eq('workspace_id', workspace.id)
      .eq('user_id', user.id);

    if (uploadRows && uploadRows.length > 0) {
      const admin = createAdminClient();
      await admin.storage
        .from('ai-agent-uploads')
        .remove(uploadRows.map((u: any) => u.storage_path).filter((path: unknown) => inWorkspaceFolder(workspace.id, path)));
    }

    await supabase
      .from('ai_agent_sessions')
      .delete()
      .eq('id', id)
      .eq('workspace_id', workspace.id)
      .eq('user_id', user.id);

    return NextResponse.json({ success: true });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'ai-agent:sessions', action: 'handler_error', fallbackMessage: 'Failed to delete session', request });
  }
}
