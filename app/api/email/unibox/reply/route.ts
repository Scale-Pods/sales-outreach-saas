import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { sendUniboxReply, ThreadConflictError, ThreadNotFoundError } from '@/lib/email/supabase-unibox';
import { MailInputError, parseAttachments, requireAddresses } from '@/lib/email/mail-extras';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

/**
 * POST /api/unibox/reply
 * Alternate flat endpoint for dispatching an optimistic-concurrency-guarded Unibox reply.
 */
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
    const rawThreadKey = body.threadKey || body.thread_key || '';
    const threadKey = typeof rawThreadKey === 'string' ? decodeURIComponent(rawThreadKey).trim() : '';

    if (!threadKey) {
      return NextResponse.json(
        { success: false, error: 'threadKey (or thread_key) is required' },
        { status: 400 }
      );
    }

    if (!body.bodyHtml && !body.bodyText && !body.body) {
      return NextResponse.json(
        { success: false, error: 'Reply body is required' },
        { status: 400 }
      );
    }

    // Plain typed text is turned into HTML (and escaped) by the sender; only pass real HTML through.
    const text = String(body.bodyText || body.body || String(body.bodyHtml || '').replace(/<[^>]*>/g, '')).trim();
    const cc = requireAddresses(body.cc, 'CC');
    const bcc = requireAddresses(body.bcc, 'BCC');
    const attachments = parseAttachments(body.attachments);
    const sentByName =
      String(user.user_metadata?.full_name || '').trim() ||
      user.email ||
      'Teammate';

    const result = await sendUniboxReply({
      workspaceId: workspace.id,
      threadKey,
      bodyHtml: body.bodyHtml || undefined,
      bodyText: text,
      cc,
      bcc,
      attachments,
      subject: body.subject,
      expectedLastMessageId:
        typeof body.expected_last_message_id === 'string'
          ? body.expected_last_message_id
          : null,
      expectedMessageCount:
        typeof body.expected_message_count === 'number'
          ? body.expected_message_count
          : null,
      forceSend: body.force_send === true,
      sentByUserId: user.id,
      sentByName,
    });

    return NextResponse.json(result);
  } catch (err: any) {
    if (err instanceof MailInputError) {
      return NextResponse.json({ success: false, error: err.message }, { status: 400 });
    }
    if (err instanceof ThreadNotFoundError) {
      return NextResponse.json({ success: false, error: 'Thread not found' }, { status: 404 });
    }
    if (err instanceof ThreadConflictError) {
      return NextResponse.json(
        {
          success: false,
          error: err.message,
          code: err.code,
          latest_message: err.latestMessage,
        },
        { status: 409 }
      );
    }
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('POST /api/unibox/reply error:', err);
    return safeApiError(err, { service: 'unibox:reply', action: 'handler_error', fallbackMessage: 'Failed to dispatch reply', request });
  }
}
