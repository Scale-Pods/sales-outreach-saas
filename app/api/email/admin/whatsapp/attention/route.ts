import { NextRequest } from 'next/server';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { getWhatsAppAttention } from '@/lib/whatsapp/admin/attention';

export const dynamic = 'force-dynamic';

/** Every workspace with something wrong on WhatsApp right now, worst first. Read-only. */
export async function GET(request: NextRequest) {
  return withAdminAction({ perm: 'workspace.inspect', action: 'admin.whatsapp.attention', req: request }, async (opsDb, publicDb) => {
    const attention = await getWhatsAppAttention(publicDb as any, opsDb as any);
    return {
      after: { workspaces: attention.workspaces.length, engine_stale: attention.engine.stale, checks_failed: attention.checksFailed.length },
      result: { attention: attention as unknown as Record<string, unknown> },
    };
  });
}
