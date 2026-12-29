import { NextRequest } from 'next/server';
import { AdminAuthError } from '@/lib/email/admin/auth';
import { isValidUuid } from '@/lib/email/admin/mask';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { prepareSupportUpload } from '@/lib/email/support-attachments';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ ticketId: string }> }
) {
  const { ticketId } = await context.params;
  const validId = isValidUuid(ticketId);

  return withAdminAction(
    {
      perm: 'impersonate.write',
      action: 'admin.ticket.upload_attachment',
      ticketId: validId ? ticketId : null,
      reason: 'Upload support ticket attachment',
      req: request,
    },
    async (_opsDb, publicDb) => {
      if (!validId) {
        throw new AdminAuthError(400, 'INVALID_TICKET_ID', 'Invalid ticket ID format');
      }

      const { data: ticket } = await publicDb
        .from('support_tickets')
        .select('id, workspace_id')
        .eq('id', ticketId)
        .maybeSingle();

      if (!ticket || !ticket.workspace_id) {
        throw new AdminAuthError(404, 'TICKET_NOT_FOUND', 'Support ticket not found');
      }

      const input = await request.json().catch(() => null);
      const prepared = await prepareSupportUpload(publicDb, ticket.workspace_id, ticketId, input);
      if ('error' in prepared) {
        throw new AdminAuthError(400, 'INVALID_FILE', prepared.error);
      }

      return { workspaceId: ticket.workspace_id, result: prepared };
    }
  );
}
