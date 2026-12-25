import { inWorkspaceFolder } from '@/lib/email/storage-paths';
import { NextRequest, NextResponse, after } from 'next/server';
import { z } from 'zod';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { isValidUuid } from '@/lib/email/admin/mask';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { hydrateSignedSupportMessages } from '@/lib/email/support-attachments';
import { notifyTicketUpdate } from '@/lib/support/ticket-updates';

export const dynamic = 'force-dynamic';

const AttachmentInputSchema = z.object({
  id: z.string().max(100),
  file_name: z.string().max(260),
  mime_type: z.string().max(100),
  file_size: z.number().finite().min(0).max(26_214_400),
  kind: z.enum(['image', 'video']),
  storage_path: z.string().max(500),
});

const PostMessageSchema = z.object({
  body: z.string().trim().max(8000).default(''),
  attachments: z.array(AttachmentInputSchema).max(6).optional(),
});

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
      namespace: 'support_ticket_message',
      limit: 30,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const parsed = await readBoundedJson(request, { input: { limits: { body: 8000 } },
      schema: PostMessageSchema,
      maxBytes: 64 * 1024,
    });
    if (!parsed.ok) return parsed.response;

    const attachments = (parsed.data.attachments || []).filter((att) =>
      inWorkspaceFolder(workspace.id, att.storage_path, ticketId)
    );
    const bodyText = (parsed.data.body || '').trim();
    if (!bodyText && attachments.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Message body or attachment is required' },
        { status: 400 }
      );
    }

    const admin = createAdminClient();
    const { data: ticket } = await admin
      .from('support_tickets')
      .select('id, workspace_id, status')
      .eq('id', ticketId)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (!ticket) {
      return NextResponse.json({ success: false, error: 'Support ticket not found' }, { status: 404 });
    }

    const senderLabel =
      typeof user.user_metadata?.full_name === 'string' && user.user_metadata.full_name.trim()
        ? user.user_metadata.full_name.trim()
        : user.email || 'Customer';

    const { data: msg, error: msgErr } = await admin
      .from('support_messages')
      .insert({
        ticket_id: ticketId,
        workspace_id: workspace.id,
        sender_type: 'customer',
        sender_id: user.id,
        sender_label: senderLabel,
        body: bodyText,
        attachments,
      })
      .select('*')
      .single();

    if (msgErr || !msg) {
      return safeApiError(msgErr, {
        service: 'support:tickets:[ticketId]:messages',
        action: 'insert_message',
        workspaceId: workspace.id,
        request,
      });
    }

    const nextStatus =
      ticket.status === 'waiting_customer' || ticket.status === 'waiting'
        ? 'open'
        : ticket.status;

    await admin
      .from('support_tickets')
      .update({
        status: nextStatus,
        updated_at: new Date().toISOString(),
      })
      .eq('id', ticketId)
      .eq('workspace_id', workspace.id);

    // the support team hears about the customer's reply without keeping the workbench open
    after(() => notifyTicketUpdate(ticketId, { kind: 'customer_reply', body: bodyText, files: attachments.length }));

    const [signedMsg] = await hydrateSignedSupportMessages([msg]);

    return NextResponse.json(
      {
        success: true,
        message: signedMsg,
      },
      { status: 201 }
    );
  } catch (err) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, {
      service: 'support:tickets:[ticketId]:messages',
      action: 'post_error',
      request,
    });
  }
}
