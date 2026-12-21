import { NextRequest } from 'next/server';
import { AdminAuthError } from '@/lib/email/admin/auth';
import { setErrorsResolved } from '@/lib/email/admin/error-resolution';
import { isValidUuid } from '@/lib/email/admin/mask';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { requireTicketAndReason } from '@/lib/email/support-attachments';

export const dynamic = 'force-dynamic';

/**
 * Marks error events in one workspace as resolved, or reopens them.
 * Body: { ids: string[], resolved: boolean, note?: string, ticketId?, reason? }
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const validWs = isValidUuid(id);

  return withAdminAction(
    {
      perm: 'support.fix',
      action: 'admin.error.resolve',
      workspaceId: validWs ? id : null,
      req: request,
    },
    async (opsDb, _publicDb, adminCtx) => {
      if (!validWs) throw new AdminAuthError(400, 'INVALID_ID', 'Invalid workspace ID format');
      let body: Record<string, any> = {};
      try {
        body = await request.json();
      } catch {
        throw new AdminAuthError(400, 'INVALID_JSON', 'Invalid JSON payload');
      }
      const ids: string[] = Array.isArray(body.ids) ? body.ids.filter((x: unknown) => typeof x === 'string' && isValidUuid(x)) : [];
      if (ids.length === 0) throw new AdminAuthError(400, 'NO_IDS', 'Pick at least one error');
      const resolved = body.resolved !== false;
      const { ticketId, reason } = requireTicketAndReason(body);
      const note = typeof body.note === 'string' ? body.note : undefined;

      const result = await setErrorsResolved(opsDb as any, id, ids, resolved, adminCtx.email, { note });
      return {
        workspaceId: id,
        ticketId,
        reason,
        before: { ids, resolved: !resolved },
        after: { resolved, changed: result.changed, unchanged: result.unchanged, missing: result.missing },
        result: { resolved, changed: result.changed.length, unchanged: result.unchanged.length, missing: result.missing.length },
      };
    }
  );
}
