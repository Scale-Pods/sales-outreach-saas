import { inWorkspaceFolder } from '@/lib/email/storage-paths';
import { NextRequest, after } from 'next/server';
import { z } from 'zod';
import { AdminAuthError } from '@/lib/email/admin/auth';
import { isValidUuid } from '@/lib/email/admin/mask';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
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

const AdminReplySchema = z.object({
  body: z.string().trim().max(8000).default(''),
  attachments: z.array(AttachmentInputSchema).max(6).optional(),
  nextStatus: z.enum(['open', 'in_progress', 'waiting_customer', 'resolved']).optional(),
});

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ ticketId: string }> }
) {
  const { ticketId } = await context.params;
  const validId = isValidUuid(ticketId);

  return withAdminAction(
    {
      perm: 'impersonate.write',
      action: 'admin.ticket.reply',
      ticketId: validId ? ticketId : null,
      reason: 'Developer reply on support ticket',
      req: request,
    },
    async (_opsDb, publicDb, adminCtx) => {
      if (!validId) {
        throw new AdminAuthError(400, 'INVALID_TICKET_ID', 'Invalid ticket ID format');
      }

      let rawBody: Record<string, any> = {};
      try {
        rawBody = await request.json();
      } catch {
        throw new AdminAuthError(400, 'INVALID_JSON', 'Invalid JSON payload');
      }

      const parsed = AdminReplySchema.safeParse(rawBody);
      if (!parsed.success) {
        throw new AdminAuthError(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message || 'Invalid reply payload'
        );
      }

      const { data: ticket } = await publicDb
        .from('support_tickets')
        .select('id, workspace_id, status, replies')
        .eq('id', ticketId)
        .maybeSingle();

      if (!ticket) {
        throw new AdminAuthError(404, 'TICKET_NOT_FOUND', 'Support ticket not found');
      }

      const attachments = (parsed.data.attachments || []).filter((att) =>
        inWorkspaceFolder(String(ticket.workspace_id || ''), att.storage_path, ticketId)
      );
      const bodyText = (parsed.data.body || '').trim();
      if (!bodyText && attachments.length === 0) {
        throw new AdminAuthError(400, 'EMPTY_MESSAGE', 'Reply body or attachment required');
      }

      const { data: msg, error: msgErr } = await publicDb
        .from('support_messages')
        .insert({
          ticket_id: ticketId,
          workspace_id: ticket.workspace_id,
          sender_type: 'admin',
          sender_id: adminCtx.userId,
          sender_label: adminCtx.email,
          body: bodyText,
          attachments,
        })
        .select('*')
        .single();

      if (msgErr || !msg) {
        throw new Error(`Failed posting admin reply: ${msgErr?.message || 'Unknown error'}`);
      }

      const nextStatus = parsed.data.nextStatus || 'waiting_customer';
      await publicDb
        .from('support_tickets')
        .update({
          status: nextStatus,
          assigned_admin_email: adminCtx.email,
          updated_at: new Date().toISOString(),
          // also on the ticket itself, so the customer sees it on Help & support (voice / help tickets)
          ...(bodyText
            ? {
                replies: [
                  ...(Array.isArray((ticket as { replies?: unknown[] }).replies) ? ((ticket as { replies?: unknown[] }).replies as unknown[]) : []),
                  { from: 'ScalePods support', by: adminCtx.email, text: bodyText.slice(0, 4000), at: new Date().toISOString() },
                ],
              }
            : {}),
        })
        .eq('id', ticketId);

      // the customer gets the reply by e-mail; the team gets a note that it was answered
      after(() =>
        notifyTicketUpdate(ticketId, { kind: 'team_reply', body: bodyText, by: adminCtx.email, status: nextStatus, files: attachments.length })
      );

      const [signedMsg] = await hydrateSignedSupportMessages([msg]);

      return {
        workspaceId: ticket.workspace_id || null,
        after: {
          message_id: msg.id,
          next_status: nextStatus,
        },
        result: {
          message: signedMsg,
          next_status: nextStatus,
        },
      };
    }
  );
}
