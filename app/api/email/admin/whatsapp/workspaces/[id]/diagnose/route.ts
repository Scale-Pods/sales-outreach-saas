import { NextRequest } from 'next/server';
import { AdminAuthError } from '@/lib/email/admin/auth';
import { isValidUuid } from '@/lib/email/admin/mask';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { diagnoseWhatsApp } from '@/lib/whatsapp/admin/diagnose';

export const dynamic = 'force-dynamic';

/** Read-only WhatsApp health check of one workspace, with plain-language findings for support. */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const validWs = isValidUuid(id);

  return withAdminAction(
    { perm: 'workspace.inspect', action: 'admin.whatsapp.diagnose', workspaceId: validWs ? id : null, req: request },
    async (opsDb, publicDb) => {
      if (!validWs) throw new AdminAuthError(400, 'INVALID_ID', 'Invalid workspace ID format');
      const diagnosis = await diagnoseWhatsApp(publicDb as any, opsDb as any, id);
      return {
        workspaceId: id,
        after: { summary: diagnosis.summary, findings: diagnosis.findings.map((f) => f.id) },
        result: { diagnosis: diagnosis as unknown as Record<string, unknown> },
      };
    }
  );
}
