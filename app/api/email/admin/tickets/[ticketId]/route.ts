import { NextRequest, after } from 'next/server';
import { z } from 'zod';
import { AdminAuthError } from '@/lib/email/admin/auth';
import { isValidUuid } from '@/lib/email/admin/mask';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { hydrateSignedSupportMessages } from '@/lib/email/support-attachments';
import { notifyTicketUpdate } from '@/lib/support/ticket-updates';

export const dynamic = 'force-dynamic';

const PatchTicketSchema = z.object({
  status: z.enum(['open', 'in_progress', 'waiting_customer', 'resolved']).optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  assigned_admin_email: z.string().trim().max(200).nullable().optional(),
});

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ ticketId: string }> }
) {
  const { ticketId } = await context.params;
  const validId = isValidUuid(ticketId);

  return withAdminAction(
    {
      perm: 'workspace.inspect',
      action: 'admin.ticket.inspect',
      ticketId: validId ? ticketId : null,
      reason: 'Inspect support ticket thread',
      req: request,
    },
    async (_opsDb, publicDb) => {
      if (!validId) {
        throw new AdminAuthError(400, 'INVALID_TICKET_ID', 'Invalid ticket ID format');
      }

      const { data: ticket, error: ticketErr } = await publicDb
        .from('support_tickets')
        .select('*')
        .eq('id', ticketId)
        .maybeSingle();

      if (ticketErr) {
        throw new Error(`Failed loading ticket: ${ticketErr.message}`);
      }
      if (!ticket) {
        throw new AdminAuthError(404, 'TICKET_NOT_FOUND', 'Support ticket not found');
      }

      const { data: messages, error: msgErr } = await publicDb
        .from('support_messages')
        .select('*')
        .eq('ticket_id', ticketId)
        .order('created_at', { ascending: true });

      if (msgErr) {
        throw new Error(`Failed loading ticket messages: ${msgErr.message}`);
      }

      let signedMessages = await hydrateSignedSupportMessages(messages || []);

      // Backfill legacy voice tickets created before support_messages dual-write
      if (signedMessages.length === 0 && typeof ticket.message === 'string' && ticket.message.trim()) {
        const legacyMsgs: any[] = [
          {
            id: `legacy-init-${ticket.id}`,
            ticket_id: ticket.id,
            workspace_id: ticket.workspace_id,
            sender_type: 'customer',
            sender_id: ticket.user_id || ticket.created_by_user_id || null,
            sender_label: ticket.user_email || 'Customer',
            body: ticket.message,
            attachments: [],
            created_at: ticket.created_at,
          },
        ];
        if (Array.isArray(ticket.replies)) {
          ticket.replies.forEach((rep: any, idx: number) => {
            if (!rep || typeof rep.text !== 'string' || !rep.text.trim()) return;
            legacyMsgs.push({
              id: `legacy-reply-${ticket.id}-${idx}`,
              ticket_id: ticket.id,
              workspace_id: ticket.workspace_id,
              sender_type: rep.from === 'customer' ? 'customer' : 'admin',
              sender_id: null,
              sender_label: rep.by || rep.from || 'ScalePods Support',
              body: rep.text,
              attachments: [],
              created_at: rep.at || ticket.updated_at,
            });
          });
        }
        signedMessages = legacyMsgs;
      }

      return {
        workspaceId: ticket.workspace_id || null,
        result: {
          ticket,
          messages: signedMessages,
        },
      };
    }
  );
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ ticketId: string }> }
) {
  const { ticketId } = await context.params;
  const validId = isValidUuid(ticketId);

  return withAdminAction(
    {
      perm: 'impersonate.write',
      action: 'admin.ticket.update_status',
      ticketId: validId ? ticketId : null,
      reason: 'Update support ticket status/assignment',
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

      const parsed = PatchTicketSchema.safeParse(rawBody);
      if (!parsed.success) {
        throw new AdminAuthError(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message || 'Invalid ticket update'
        );
      }

      const { data: existing } = await publicDb
        .from('support_tickets')
        .select('*')
        .eq('id', ticketId)
        .maybeSingle();

      if (!existing) {
        throw new AdminAuthError(404, 'TICKET_NOT_FOUND', 'Support ticket not found');
      }

      const updateFields: Record<string, any> = {
        updated_at: new Date().toISOString(),
      };
      if (parsed.data.status !== undefined) updateFields.status = parsed.data.status;
      if (parsed.data.priority !== undefined) updateFields.priority = parsed.data.priority;
      if (parsed.data.assigned_admin_email !== undefined) {
        updateFields.assigned_admin_email = parsed.data.assigned_admin_email;
      }

      const { data: updated, error: updErr } = await publicDb
        .from('support_tickets')
        .update(updateFields)
        .eq('id', ticketId)
        .select('*')
        .single();

      if (updErr || !updated) {
        throw new Error(`Failed updating ticket: ${updErr?.message || 'Unknown error'}`);
      }

      // a real status change e-mails the customer and leaves the team a note (priority/assignment alone stay quiet)
      if (parsed.data.status !== undefined && parsed.data.status !== existing.status) {
        const status = parsed.data.status;
        after(() =>
          notifyTicketUpdate(ticketId, { kind: 'status', status, previousStatus: existing.status ?? null, by: adminCtx.email })
        );
      }

      return {
        workspaceId: existing.workspace_id || null,
        before: {
          status: existing.status,
          priority: existing.priority,
          assigned_admin_email: existing.assigned_admin_email,
        },
        after: {
          status: updated.status,
          priority: updated.priority,
          assigned_admin_email: updated.assigned_admin_email,
        },
        result: {
          ticket: updated,
        },
      };
    }
  );
}
