import { NextRequest, NextResponse, after } from 'next/server';
import { attachDiagnosisToTicket, notifySupportTeam } from '@/lib/support/server';
import { notifyTicketUpdate } from '@/lib/support/ticket-updates';
import { z } from 'zod';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { hydrateSignedSupportMessages } from '@/lib/email/support-attachments';

export const dynamic = 'force-dynamic';

const CreateTicketSchema = z.object({
  subject: z.string().trim().min(2).max(200),
  message: z.string().trim().min(1).max(8000),
  category: z.string().trim().min(1).max(60).optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  auto_context: z.record(z.string(), z.unknown()).optional(),
});

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const admin = createAdminClient();

    const { data: tickets, error } = await admin
      .from('support_tickets')
      .select(
        'id, ticket_number, workspace_id, created_by_user_id, subject, category, status, priority, assigned_admin_email, auto_context, created_at, updated_at'
      )
      .eq('workspace_id', workspace.id)
      .order('updated_at', { ascending: false })
      .limit(50);

    if (error) {
      return safeApiError(error, {
        service: 'support:tickets',
        action: 'list_tickets',
        workspaceId: workspace.id,
        request,
      });
    }

    const rows = tickets || [];
    const activeTicketId = request.nextUrl.searchParams.get('ticketId');
    let messages: any[] = [];
    if (activeTicketId && rows.some((t: any) => t.id === activeTicketId)) {
      const { data: msgRows } = await admin
        .from('support_messages')
        .select('*')
        .eq('ticket_id', activeTicketId)
        .eq('workspace_id', workspace.id)
        .order('created_at', { ascending: true });
      messages = await hydrateSignedSupportMessages(msgRows || []);
    }

    return NextResponse.json({
      success: true,
      tickets: rows,
      messages,
    });
  } catch (err) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'support:tickets', action: 'get_error', request });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const rateLimited = await enforcePersistentRateLimit({
      namespace: 'support_ticket_create',
      limit: 12,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const parsed = await readBoundedJson(request, { input: { limits: { subject: 200, message: 8000 } },
      schema: CreateTicketSchema,
      maxBytes: 64 * 1024,
    });
    if (!parsed.ok) return parsed.response;

    const body = parsed.data;
    const autoContext = body.auto_context || {};
    const admin = createAdminClient();

    const { data: ticket, error: ticketErr } = await admin
      .from('support_tickets')
      .insert({
        workspace_id: workspace.id,
        user_id: user.id,
        created_by_user_id: user.id,
        user_email: user.email || null,
        subject: body.subject,
        message: body.message,
        category: body.category || 'general',
        priority: body.priority || 'normal',
        status: 'open',
        source: 'app',
        page: typeof autoContext.activeTab === 'string' ? autoContext.activeTab : null,
        context: autoContext,
        auto_context: autoContext,
      })
      .select(
        'id, ticket_number, workspace_id, created_by_user_id, subject, category, status, priority, auto_context, created_at, updated_at'
      )
      .single();

    if (ticketErr || !ticket) {
      return safeApiError(ticketErr, {
        service: 'support:tickets',
        action: 'create_ticket',
        workspaceId: workspace.id,
        request,
      });
    }

    const senderLabel =
      typeof user.user_metadata?.full_name === 'string' && user.user_metadata.full_name.trim()
        ? user.user_metadata.full_name.trim()
        : user.email || 'Customer';

    const { data: initialMessage, error: msgErr } = await admin
      .from('support_messages')
      .insert({
        ticket_id: ticket.id,
        workspace_id: workspace.id,
        sender_type: 'customer',
        sender_id: user.id,
        sender_label: senderLabel,
        body: body.message,
        attachments: [],
      })
      .select('*')
      .single();

    if (msgErr) {
      return safeApiError(msgErr, {
        service: 'support:tickets',
        action: 'create_initial_message',
        workspaceId: workspace.id,
        request,
      });
    }

    // after the response is sent: save a health check of the workspace on the ticket, then e-mail the
    // developer team (same notifier as every other ticket) so the e-mail includes what the check found
    after(async () => {
      await attachDiagnosisToTicket(ticket.id, workspace.id);
      await notifySupportTeam(ticket.id, { context: autoContext as Record<string, unknown> });
    });
    // and tell the customer we have it (they hear again as it is worked on and resolved)
    after(() => notifyTicketUpdate(ticket.id, { kind: 'received' }));

    return NextResponse.json(
      {
        success: true,
        ticket,
        message: initialMessage,
      },
      { status: 201 }
    );
  } catch (err) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'support:tickets', action: 'post_error', request });
  }
}
