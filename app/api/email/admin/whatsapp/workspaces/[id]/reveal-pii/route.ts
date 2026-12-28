import { NextRequest } from 'next/server';
import { AdminAuthError } from '@/lib/email/admin/auth';
import { isValidUuid } from '@/lib/email/admin/mask';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { workspaceLeads } from '@/lib/whatsapp/admin/inspect';

export const dynamic = 'force-dynamic';

/** Shows lead phone numbers in full, and records who looked and why. */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const validId = isValidUuid(id);

  let body: { ticketId?: string; reason?: string } = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const ticketId = typeof body.ticketId === 'string' ? body.ticketId.trim().slice(0, 80) : null;
  const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 300) : 'Support inspection PII reveal';

  return withAdminAction(
    { perm: 'workspace.inspect', action: 'admin.whatsapp.reveal_pii', workspaceId: validId ? id : null, ticketId, reason, req: request },
    async (_opsDb, publicDb) => {
      if (!validId) throw new AdminAuthError(400, 'INVALID_WORKSPACE_ID', 'Invalid workspace ID format');
      const { data: workspace } = await publicDb.from('workspaces').select('id').eq('id', id).maybeSingle();
      if (!workspace) throw new AdminAuthError(404, 'WORKSPACE_NOT_FOUND', 'Workspace not found');
      const leads = await workspaceLeads(publicDb as any, id, { reveal: true });
      return { workspaceId: id, after: { revealed_lead_count: leads.length }, result: { leads, revealed_at: new Date().toISOString() } };
    }
  );
}
