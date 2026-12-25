import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { safeApiError } from '@/lib/email/security';
import { RemindersUnavailableError, saveReminder } from '@/lib/email/reminders';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

/** Sets ({ remindAt, note }) or clears ({ remindAt: null }) the reminder on a conversation. */
export async function PUT(request: NextRequest, context: { params: Promise<{ threadKey: string }> }) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const workspace = await getActiveWorkspace(supabase, user, request);
    const threadKey = decodeURIComponent(params.threadKey);
    const body = await request.json().catch(() => ({}));
    const badInput = inputError(body);
    if (badInput) return badInput;

    let remindAt: string | null = null;
    if (body.remindAt !== null && body.remindAt !== undefined && body.remindAt !== '') {
      const ms = Date.parse(String(body.remindAt));
      if (!Number.isFinite(ms) || ms < Date.now() - 60_000 || ms > Date.now() + 366 * 86_400_000) {
        return NextResponse.json({ success: false, error: 'Pick a time within the next year.' }, { status: 400 });
      }
      remindAt = new Date(ms).toISOString();
    }

    const admin = createAdminClient();
    const { data: exists } = await admin
      .from('messages')
      .select('id')
      .eq('workspace_id', workspace.id)
      .eq('thread_key', threadKey)
      .limit(1)
      .maybeSingle();
    if (!exists) return NextResponse.json({ success: false, error: 'Conversation not found' }, { status: 404 });

    await saveReminder(admin, {
      workspaceId: workspace.id,
      threadKey,
      remindAt,
      note: typeof body.note === 'string' ? body.note : '',
      userId: user.id,
    });
    return NextResponse.json({ success: true, remindAt });
  } catch (err: any) {
    if (err instanceof RemindersUnavailableError) {
      return NextResponse.json({ success: false, error: err.message }, { status: 400 });
    }
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'unibox:reminder', action: 'save', fallbackMessage: 'Failed to save the reminder', request });
  }
}
