import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { recordAuditLog } from '@/lib/email/audit-log';
import { clearWorkspaceCookie } from '@/lib/email/cookies';
import { currentClaims } from '@/lib/auth/current-session';
import { endAllSessions } from '@/lib/auth/sessions';

export const dynamic = 'force-dynamic';

/**
 * Revokes all active sessions for the signed-in user across all devices.
 */
export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request, { verifyRevocation: true });
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    try {
      const workspace = await getActiveWorkspace(supabase, user);
      await recordAuditLog({
        workspaceId: workspace.id,
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'auth.signout_all_devices',
        resourceType: 'session',
        resourceId: user.id,
        request,
      });
    } catch {
      // Non-fatal if workspace lookup fails during signout
    }

    // the app's own sign-ins end too, not only the email one
    const claims = await currentClaims();
    if (typeof claims?.userId === 'string') await endAllSessions(claims.userId, user.email || 'self').catch(() => undefined);

    const { error } = await supabase.auth.signOut({ scope: 'global' });
    if (error) {
      return safeApiError(error, { service: 'auth:signout-all', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    const res = NextResponse.json({
      success: true,
      message: 'Signed out of all devices successfully',
    });
    clearWorkspaceCookie(res);
    res.cookies.delete('auth_token');
    return res;
  } catch (err: any) {
    return safeApiError(err, { service: 'auth:signout-all', action: 'handler_error', fallbackMessage: 'Failed to sign out of all devices', request });
  }
}
