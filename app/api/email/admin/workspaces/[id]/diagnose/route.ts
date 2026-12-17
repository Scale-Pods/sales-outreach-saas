import { NextRequest } from 'next/server';
import { AdminAuthError } from '@/lib/email/admin/auth';
import { diagnoseWorkspace } from '@/lib/email/admin/diagnose';
import { isValidUuid } from '@/lib/email/admin/mask';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';

export const dynamic = 'force-dynamic';

/** Read-only health check of one customer workspace, with plain-language findings for support. */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const validWs = isValidUuid(id);

  return withAdminAction(
    {
      perm: 'workspace.inspect',
      action: 'admin.workspace.diagnose',
      workspaceId: validWs ? id : null,
      req: request,
    },
    async (opsDb, publicDb) => {
      if (!validWs) {
        throw new AdminAuthError(400, 'INVALID_ID', 'Invalid workspace ID format');
      }
      const diagnosis = await diagnoseWorkspace(publicDb as any, opsDb as any, id);
      return {
        workspaceId: id,
        after: { summary: diagnosis.summary, findings: diagnosis.findings.map((f) => f.id) },
        result: { diagnosis: diagnosis as unknown as Record<string, unknown> },
      };
    }
  );
}
