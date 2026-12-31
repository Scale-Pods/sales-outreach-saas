import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { safeApiError } from '@/lib/email/security';
import { emailPause, pauseEmailContact, resumeEmailContact } from '@/lib/email/contact-pause';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ threadKey: string }> };

/**
 * "Pause AI" for the person in one conversation.
 *   GET                         -> { paused }
 *   POST   { days: 1-365|null } -> pause the AI and campaign messages for that many days, or until turned back on
 *   DELETE                      -> turn them back on
 */
async function handle(request: NextRequest, context: Context, action: 'read' | 'pause' | 'resume') {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const workspace = await getActiveWorkspace(supabase, user, request);
    const threadKey = decodeURIComponent(params.threadKey);
    const admin = createAdminClient();

    // the person is whoever they are writing with: the newest incoming sender, else who we wrote to
    const { data: rows } = await admin
      .from('messages')
      .select('direction, from_email, to_email, lead_id')
      .eq('workspace_id', workspace.id)
      .eq('thread_key', threadKey)
      .order('received_at', { ascending: false })
      .limit(50);
    const incoming = (rows || []).find((m: any) => m.direction === 'inbound');
    const person = incoming?.from_email || (rows || [])[0]?.to_email;
    if (!person) return NextResponse.json({ success: false, error: 'Conversation not found' }, { status: 404 });

    if (action === 'resume') {
      await resumeEmailContact(admin, workspace.id, person);
      return NextResponse.json({ success: true, person, paused: null });
    }
    if (action === 'pause') {
      const body = await request.json().catch(() => ({}));
      const badInput = inputError(body);
      if (badInput) return badInput;
      const days = body.days === null ? null : Number(body.days);
      if (days !== null && !(Number.isInteger(days) && days >= 1 && days <= 365)) {
        return NextResponse.json({ success: false, error: 'Pause for 1 to 365 days.' }, { status: 400 });
      }
      const paused = await pauseEmailContact(admin, {
        workspaceId: workspace.id, email: person, days, userId: user.id, userEmail: user.email ?? null, leadId: incoming?.lead_id ?? null,
      });
      return NextResponse.json({ success: true, person, paused });
    }
    return NextResponse.json({ success: true, person, paused: await emailPause(admin, workspace.id, person) });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'unibox:pause', action, fallbackMessage: "Couldn't update the pause", request });
  }
}

export const GET = (request: NextRequest, context: Context) => handle(request, context, 'read');
export const POST = (request: NextRequest, context: Context) => handle(request, context, 'pause');
export const DELETE = (request: NextRequest, context: Context) => handle(request, context, 'resume');
