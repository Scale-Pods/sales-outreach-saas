import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, getWorkspaceRole, handleWorkspaceError } from '@/lib/email/workspace';
import { recordAuditLog } from '@/lib/email/audit-log';
import { clearWorkspaceCookie } from '@/lib/email/cookies';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

/**
 * Deletes the active workspace, purges all encrypted email_accounts credentials,
 * cascades workspace records, and signs the user out globally.
 */
export async function DELETE(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request, { verifyRevocation: true });
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const callerRole = await getWorkspaceRole(supabase, workspace, user.id);
    if (callerRole !== 'owner') {
      return NextResponse.json(
        { success: false, error: 'Only the workspace owner can delete the workspace.' },
        { status: 403 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const badInput = inputError(body);
    if (badInput) return badInput;
    const confirmName = typeof body.confirmName === 'string' ? body.confirmName.trim() : '';

    if (!confirmName || confirmName !== workspace.name) {
      return NextResponse.json(
        { success: false, error: 'Workspace confirmation name does not match.' },
        { status: 400 }
      );
    }

    await recordAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'workspace.deleted',
      resourceType: 'workspace',
      resourceId: workspace.id,
      request,
      metadata: { workspace_name: workspace.name },
    });

    const admin = createAdminClient();

    // Explicitly purge encrypted credentials first, then delete workspace (cascades remaining tables)
    await admin.from('email_accounts').delete().eq('workspace_id', workspace.id);
    const { error: delErr } = await admin.from('workspaces').delete().eq('id', workspace.id);

    if (delErr) {
      return safeApiError(delErr, { service: 'workspace:delete', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    await supabase.auth.signOut({ scope: 'global' });

    const res = NextResponse.json({
      success: true,
      message: 'Workspace and all connected credentials have been permanently deleted.',
    });
    clearWorkspaceCookie(res);
    return res;
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('[workspace/delete] Error:', err);
    return safeApiError(err, { service: 'workspace:delete', action: 'handler_error', fallbackMessage: 'Failed to delete workspace', request });
  }
}
