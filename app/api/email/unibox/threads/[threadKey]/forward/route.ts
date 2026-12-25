import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { safeApiError } from '@/lib/email/security';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { forwardUniboxMessage, ThreadNotFoundError } from '@/lib/email/supabase-unibox';
import { MailInputError, parseAttachments, requireAddresses } from '@/lib/email/mail-extras';
import { OriginalUnavailableError } from '@/lib/email/original-message';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: NextRequest, context: { params: Promise<{ threadKey: string }> }) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const workspace = await getActiveWorkspace(supabase, user, request);
    const limited = await enforcePersistentRateLimit({
      namespace: 'unibox_forward',
      limit: 10,
      windowMs: 60_000,
      userId: workspace.id,
      request,
    });
    if (limited) return limited;

    const body = await request.json().catch(() => ({}));
    const badInput = inputError(body);
    if (badInput) return badInput;
    const result = await forwardUniboxMessage({
      workspaceId: workspace.id,
      threadKey: decodeURIComponent(params.threadKey),
      messageId: String(body.messageId || ''),
      to: requireAddresses(body.to, 'To'),
      cc: requireAddresses(body.cc, 'CC'),
      bcc: requireAddresses(body.bcc, 'BCC'),
      note: String(body.note || '').slice(0, 20_000),
      includeOriginalFiles: body.includeOriginalFiles !== false,
      attachments: parseAttachments(body.attachments),
      sentByUserId: user.id,
      sentByName: String(user.user_metadata?.full_name || '').trim() || user.email || 'Teammate',
      sentByEmail: user.email,
    });
    return NextResponse.json(result);
  } catch (err: any) {
    if (err instanceof MailInputError || err instanceof OriginalUnavailableError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    if (err instanceof ThreadNotFoundError) {
      return NextResponse.json({ success: false, error: err.message }, { status: 404 });
    }
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, {
      service: 'unibox:forward',
      action: 'forward',
      fallbackMessage: "The email wasn't forwarded. Try again.",
      request,
    });
  }
}
