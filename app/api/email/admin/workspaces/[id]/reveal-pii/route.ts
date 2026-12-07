import { NextRequest } from 'next/server';
import { AdminAuthError } from '@/lib/email/admin/auth';
import { isValidUuid } from '@/lib/email/admin/mask';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const validId = isValidUuid(id);

  let body: { ticketId?: string; reason?: string } = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const ticketId = typeof body.ticketId === 'string' ? body.ticketId.trim().slice(0, 80) : null;
  const reason =
    typeof body.reason === 'string' && body.reason.trim()
      ? body.reason.trim().slice(0, 300)
      : 'Support inspection PII reveal';

  return withAdminAction(
    {
      perm: 'workspace.inspect',
      action: 'workspace.reveal_pii',
      workspaceId: validId ? id : null,
      ticketId,
      reason,
      req: request,
    },
    async (_opsDb, publicDb) => {
      if (!validId) {
        throw new AdminAuthError(400, 'INVALID_WORKSPACE_ID', 'Invalid workspace ID format');
      }
      const { data: workspace } = await publicDb
        .from('workspaces')
        .select('id')
        .eq('id', id)
        .maybeSingle();

      if (!workspace) {
        throw new AdminAuthError(404, 'WORKSPACE_NOT_FOUND', 'Workspace not found');
      }

      const { data: leads, error: leadsErr } = await publicDb
        .from('leads')
        .select('id, email, first_name, last_name, company, job_title, verification_status, created_at')
        .eq('workspace_id', id)
        .order('created_at', { ascending: false })
        .limit(100);

      if (leadsErr) {
        throw new Error(`Failed to load leads: ${leadsErr.message}`);
      }

      const unmaskedLeads = ((leads || []) as any[]).map((lead) => ({
        ...lead,
        pii_masked: false,
      }));

      return {
        workspaceId: id,
        after: {
          revealed_lead_count: unmaskedLeads.length,
        },
        result: {
          leads: unmaskedLeads,
          revealed_at: new Date().toISOString(),
        },
      };
    }
  );
}
