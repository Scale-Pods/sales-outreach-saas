import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { isValidUuid } from '@/lib/email/admin/mask';
import { safeApiError } from '@/lib/email/security';
import { hydrateSignedSupportMessages } from '@/lib/email/support-attachments';

export const dynamic = 'force-dynamic';

export async function GET(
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

    const admin = createAdminClient();
    const { data: ticket, error: ticketErr } = await admin
      .from('support_tickets')
      .select(
        'id, ticket_number, workspace_id, created_by_user_id, subject, category, status, priority, assigned_admin_email, auto_context, created_at, updated_at'
      )
      .eq('id', ticketId)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (ticketErr) {
      return safeApiError(ticketErr, {
        service: 'support:tickets:[ticketId]',
        action: 'get_ticket',
        workspaceId: workspace.id,
        request,
      });
    }

    if (!ticket) {
      return NextResponse.json({ success: false, error: 'Support ticket not found' }, { status: 404 });
    }

    const { data: messages, error: msgErr } = await admin
      .from('support_messages')
      .select('*')
      .eq('ticket_id', ticketId)
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: true });

    if (msgErr) {
      return safeApiError(msgErr, {
        service: 'support:tickets:[ticketId]',
        action: 'list_messages',
        workspaceId: workspace.id,
        request,
      });
    }

    const signedMessages = await hydrateSignedSupportMessages(messages || []);

    return NextResponse.json({
      success: true,
      ticket,
      messages: signedMessages,
    });
  } catch (err) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'support:tickets:[ticketId]', action: 'get_error', request });
  }
}
