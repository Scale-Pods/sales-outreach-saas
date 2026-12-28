import { NextRequest } from 'next/server';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { resolveWorkspaceUsers } from '@/lib/email/workspace-users';
import { whatsappOverview } from '@/lib/whatsapp/admin/inspect';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  return withAdminAction({ perm: 'workspace.inspect', action: 'admin.whatsapp.overview', req: request }, async (opsDb, publicDb) => {
    const overview = await whatsappOverview(publicDb as any, opsDb as any);
    const owners = await resolveWorkspaceUsers(overview.workspaces.map((w) => w.owner_id).filter(Boolean));
    return {
      result: {
        ...overview,
        workspaces: overview.workspaces.map((w) => ({ ...w, owner_email: owners.get(w.owner_id)?.email || '' })),
      },
    };
  });
}
