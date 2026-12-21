import { NextRequest } from 'next/server';
import { AdminAuthError } from '@/lib/email/admin/auth';
import { normalizeTraceEmail, traceLead } from '@/lib/email/admin/lead-trace';
import { isValidUuid, maskEmail } from '@/lib/email/admin/mask';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';

export const dynamic = 'force-dynamic';

/**
 * Read-only: why one lead did or didn't get its email. POST so the lead's address stays out of URLs
 * and access logs; the audit row keeps only a masked address.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const validWs = isValidUuid(id);

  let body: { email?: unknown; ticketId?: unknown; reason?: unknown } = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const email = normalizeTraceEmail(body.email);
  const ticketId = typeof body.ticketId === 'string' && body.ticketId.trim() ? body.ticketId.trim().slice(0, 80) : null;
  const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 300) : 'Support lead trace';

  return withAdminAction(
    {
      perm: 'workspace.inspect',
      action: 'admin.workspace.lead_trace',
      workspaceId: validWs ? id : null,
      ticketId,
      reason,
      req: request,
    },
    async (opsDb, publicDb) => {
      if (!validWs) throw new AdminAuthError(400, 'INVALID_ID', 'Invalid workspace ID format');
      if (!email) throw new AdminAuthError(400, 'INVALID_EMAIL', 'Enter the lead email address to trace');
      const { data: ws } = await publicDb.from('workspaces').select('id').eq('id', id).maybeSingle();
      if (!ws) throw new AdminAuthError(404, 'WORKSPACE_NOT_FOUND', 'Workspace not found');

      const trace = await traceLead(publicDb as any, opsDb as any, id, email);
      return {
        workspaceId: id,
        after: {
          email: maskEmail(email),
          leadFound: trace.leadFound,
          states: trace.enrollments.map((e) => e.state),
        },
        result: { trace: trace as unknown as Record<string, unknown> },
      };
    }
  );
}
