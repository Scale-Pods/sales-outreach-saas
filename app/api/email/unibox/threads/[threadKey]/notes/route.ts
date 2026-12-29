import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ threadKey: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const threadKey = decodeURIComponent(params.threadKey);

    const { data: threadExists } = await supabase
      .from('messages')
      .select('id')
      .eq('workspace_id', workspace.id)
      .eq('thread_key', threadKey)
      .limit(1)
      .maybeSingle();

    if (!threadExists) {
      return NextResponse.json({ success: false, error: 'Thread not found' }, { status: 404 });
    }

    const { data: notes, error } = await supabase
      .from('unibox_internal_notes')
      .select('id, author_user_id, author_email, body, created_at')
      .eq('workspace_id', workspace.id)
      .eq('thread_key', threadKey)
      .order('created_at', { ascending: true });

    if (error) {
      return safeApiError(error, { service: 'unibox:threads:[threadKey]:notes', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    return NextResponse.json({ success: true, notes: notes || [] });
  } catch (err: any) {
    return safeApiError(err, { service: 'unibox:threads:[threadKey]:notes', action: 'handler_error', fallbackMessage: 'Failed to load internal notes', request });
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ threadKey: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const threadKey = decodeURIComponent(params.threadKey);
    const body = await request.json();
    const badInput = inputError(body);
    if (badInput) return badInput;

    const { data: threadExists } = await supabase
      .from('messages')
      .select('id')
      .eq('workspace_id', workspace.id)
      .eq('thread_key', threadKey)
      .limit(1)
      .maybeSingle();

    if (!threadExists) {
      return NextResponse.json({ success: false, error: 'Thread not found' }, { status: 404 });
    }
    const noteBody = typeof body.body === 'string' ? body.body.trim() : '';

    if (!noteBody) {
      return NextResponse.json({ success: false, error: 'Note body is required' }, { status: 400 });
    }

    const { data: created, error } = await supabase
      .from('unibox_internal_notes')
      .insert({
        workspace_id: workspace.id,
        thread_key: threadKey,
        author_user_id: user.id,
        author_email: user.email || 'team-member',
        body: noteBody,
      })
      .select('id, author_user_id, author_email, body, created_at')
      .single();

    if (error || !created) {
      return safeApiError(error, { service: 'unibox:threads:[threadKey]:notes', action: 'handler_error', fallbackMessage: 'Failed to save internal note', request });
    }

    return NextResponse.json({ success: true, note: created }, { status: 201 });
  } catch (err: any) {
    return safeApiError(err, { service: 'unibox:threads:[threadKey]:notes', action: 'handler_error', fallbackMessage: 'Failed to save internal note', request });
  }
}
