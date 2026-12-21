import { NextRequest } from 'next/server';
import { getPlatformAttention } from '@/lib/email/admin/attention';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';

export const dynamic = 'force-dynamic';

/** Every customer workspace that has something wrong right now, worst first. Read-only. */
export async function GET(request: NextRequest) {
  return withAdminAction(
    { perm: 'workspace.inspect', action: 'admin.platform.attention', req: request },
    async (opsDb, publicDb) => {
      const attention = await getPlatformAttention(publicDb as any, opsDb as any);
      return {
        after: {
          workspaces: attention.workspaces.length,
          engine_stale: attention.engine.stale,
          checks_failed: attention.checksFailed.length,
        },
        result: { attention: attention as unknown as Record<string, unknown> },
      };
    }
  );
}
