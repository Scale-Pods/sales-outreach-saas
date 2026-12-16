import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, requireWorkspaceRole } from '@/lib/email/workspace';
import { deleteTrackingDomain } from '@/lib/email/tracking-domains';

export const dynamic = 'force-dynamic';

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);

    const roleGuard = await requireWorkspaceRole(supabase, workspace, user.id, ['owner', 'admin'], 'Removing a tracking domain');

    if (!roleGuard.authorized) return roleGuard.response;
    await deleteTrackingDomain(workspace.id, params.id);

    return NextResponse.json({ success: true, message: 'Tracking domain deleted' });
  } catch (err: any) {
    return safeApiError(err, { service: 'tracking-domains:[id]', action: 'handler_error', fallbackMessage: 'Failed to delete tracking domain', request });
  }
}
