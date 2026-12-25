import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { safeApiError } from '@/lib/email/security';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { fetchOriginalMessage, OriginalUnavailableError, realAttachments } from '@/lib/email/original-message';
import { loadWorkspaceMessage } from '@/lib/email/unibox-message';
import { safeFileName } from '@/lib/email/mail-extras';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Downloads one file from a received email. */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string; index: string }> }
) {
  const { id, index } = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const workspace = await getActiveWorkspace(supabase, user, request);
    const limited = await enforcePersistentRateLimit({
      namespace: 'unibox_attachment',
      limit: 30,
      windowMs: 60_000,
      userId: workspace.id,
      request,
    });
    if (limited) return limited;

    const found = await loadWorkspaceMessage(workspace.id, id);
    if (!found?.account) return NextResponse.json({ success: false, error: 'Email not found' }, { status: 404 });
    const mail = await fetchOriginalMessage(found.account, found.message.message_id);
    const file = /^\d+$/.test(index) ? realAttachments(mail)[Number(index)] : undefined;
    if (!file) return NextResponse.json({ success: false, error: 'File not found' }, { status: 404 });

    const name = safeFileName(file.filename);
    // Always a download, never shown in the page: a file from a stranger must not run here.
    return new NextResponse(new Uint8Array(file.content), {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err: any) {
    if (err instanceof OriginalUnavailableError) {
      return NextResponse.json({ success: false, error: err.message }, { status: 404 });
    }
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, {
      service: 'unibox:attachment',
      action: 'download',
      fallbackMessage: "Couldn't download this file. Try again.",
      request,
    });
  }
}
