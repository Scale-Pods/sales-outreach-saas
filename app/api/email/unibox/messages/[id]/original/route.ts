import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { safeApiError } from '@/lib/email/security';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { fetchOriginalMessage, OriginalUnavailableError, summarizeOriginal } from '@/lib/email/original-message';
import { loadWorkspaceMessage, workspaceOwnAddresses } from '@/lib/email/unibox-message';
import { replyAllRecipients } from '@/lib/email/mail-extras';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Who else was on a received email, and which files came with it (read from the mailbox). */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const workspace = await getActiveWorkspace(supabase, user, request);
    const limited = await enforcePersistentRateLimit({
      namespace: 'unibox_original',
      limit: 60,
      windowMs: 60_000,
      userId: workspace.id,
      request,
    });
    if (limited) return limited;

    const found = await loadWorkspaceMessage(workspace.id, id);
    if (!found?.account) return NextResponse.json({ success: false, error: 'Email not found' }, { status: 404 });

    const info = summarizeOriginal(await fetchOriginalMessage(found.account, found.message.message_id));
    const to = found.message.direction === 'inbound' ? found.message.from_email : found.message.to_email;
    const replyAll = replyAllRecipients({
      to,
      originalFrom: info.from,
      originalTo: info.to,
      originalCc: info.cc,
      ownAddresses: await workspaceOwnAddresses(workspace.id),
    });
    return NextResponse.json({ success: true, ...info, replyAll });
  } catch (err: any) {
    if (err instanceof OriginalUnavailableError) {
      return NextResponse.json({ success: false, error: err.message }, { status: 404 });
    }
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, {
      service: 'unibox:original',
      action: 'read_original',
      fallbackMessage: "Couldn't read this email from the mailbox. Try again.",
      request,
    });
  }
}
