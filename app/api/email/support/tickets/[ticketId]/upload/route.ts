import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { isValidUuid } from '@/lib/email/admin/mask';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { prepareSupportUpload } from '@/lib/email/support-attachments';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ ticketId: string }> }
) {
  try {
    const { ticketId } = await context.params;
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    if (!isValidUuid(ticketId)) {
      return NextResponse.json({ success: false, error: 'Support ticket not found' }, { status: 404 });
    }

    const rateLimited = await enforcePersistentRateLimit({
      namespace: 'support_ticket_upload',
      limit: 15,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const admin = createAdminClient();
    const { data: ticket } = await admin
      .from('support_tickets')
      .select('id, workspace_id')
      .eq('id', ticketId)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (!ticket) {
      return NextResponse.json({ success: false, error: 'Support ticket not found' }, { status: 404 });
    }

    const parsed = await readBoundedJson(request, { maxBytes: 4 * 1024 });
    if (!parsed.ok) return parsed.response;

    const prepared = await prepareSupportUpload(admin, workspace.id, ticketId, parsed.data);
    if ('error' in prepared) {
      return NextResponse.json({ success: false, error: prepared.error }, { status: 400 });
    }

    return NextResponse.json({ success: true, ...prepared });
  } catch (err) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, {
      service: 'support:tickets:[ticketId]:upload',
      action: 'upload_error',
      request,
    });
  }
}
