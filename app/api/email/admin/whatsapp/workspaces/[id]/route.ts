import { NextRequest } from 'next/server';
import { AdminAuthError } from '@/lib/email/admin/auth';
import { isValidUuid } from '@/lib/email/admin/mask';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { resolveWorkspaceUsers } from '@/lib/email/workspace-users';
import { inspectWhatsApp } from '@/lib/whatsapp/admin/inspect';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const validId = isValidUuid(id);

  return withAdminAction(
    { perm: 'workspace.inspect', action: 'admin.whatsapp.inspect', workspaceId: validId ? id : null, reason: 'Read-only workspace inspection', req: request },
    async (opsDb, publicDb) => {
      if (!validId) throw new AdminAuthError(400, 'INVALID_WORKSPACE_ID', 'Invalid workspace ID format');
      const { data: workspace, error } = await publicDb.from('workspaces').select('id, name, owner_id, created_at').eq('id', id).maybeSingle();
      if (error) throw new Error(`Workspace lookup failed: ${error.message}`);
      if (!workspace) throw new AdminAuthError(404, 'WORKSPACE_NOT_FOUND', 'Workspace not found');

      const [owners, members, details] = await Promise.all([
        resolveWorkspaceUsers([workspace.owner_id]),
        publicDb.from('workspace_members').select('user_id').eq('workspace_id', id),
        inspectWhatsApp(publicDb as any, opsDb as any, id),
      ]);
      return {
        workspaceId: id,
        result: {
          workspace: { ...workspace, owner_email: owners.get(workspace.owner_id)?.email || '', member_count: (members.data || []).length },
          ...details,
        },
      };
    }
  );
}
