import { after, NextRequest, NextResponse } from 'next/server';
import { alertTeamChange } from '@/lib/security/alerts';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { setWorkspaceCookie } from '@/lib/email/cookies';
import { recordAuditLog } from '@/lib/email/audit-log';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

/**
 * GET /api/workspace/team/accept?token=...
 * Returns safe invite metadata without exposing secrets. Rejects accepted, revoked, or expired tokens (HTTP 410).
 */
export async function GET(request: NextRequest) {
  try {
    const token = request.nextUrl.searchParams.get('token')?.trim() || '';
    if (!token) {
      return NextResponse.json({ success: false, error: 'Invite token is required' }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: invite, error } = await admin
      .from('workspace_invites')
      .select('id, workspace_id, email, role, expires_at, accepted_at, revoked_at, workspaces(name)')
      .eq('token', token)
      .maybeSingle();

    if (error || !invite) {
      return NextResponse.json({ success: false, error: 'Invite not found or invalid' }, { status: 404 });
    }

    if (invite.revoked_at) {
      return NextResponse.json({ success: false, error: 'This invite has been revoked.' }, { status: 410 });
    }

    if (invite.accepted_at) {
      return NextResponse.json({ success: false, error: 'This invite has already been accepted.' }, { status: 410 });
    }

    if (invite.expires_at && new Date(invite.expires_at).getTime() < Date.now()) {
      return NextResponse.json({ success: false, error: 'This invite has expired.' }, { status: 410 });
    }

    const wsName = Array.isArray(invite.workspaces)
      ? invite.workspaces[0]?.name
      : (invite.workspaces as any)?.name;

    return NextResponse.json({
      success: true,
      invite: {
        id: invite.id,
        workspace_id: invite.workspace_id,
        workspace_name: wsName || 'ScalePods Workspace',
        email: invite.email,
        role: invite.role,
        expires_at: invite.expires_at,
      },
    });
  } catch (err: any) {
    return safeApiError(err, { service: 'workspace:team:accept', action: 'handler_error', fallbackMessage: 'Failed to inspect invite', request });
  }
}

/**
 * POST /api/workspace/team/accept
 * Verifies token, email match, revocation, expiry; atomically marks accepted,
 * grants membership, records audit_logs, and switches active workspace cookie.
 */
export async function POST(request: NextRequest) {
  try {
    const { user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const badInput = inputError(body);
    if (badInput) return badInput;
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    if (!token) {
      return NextResponse.json({ success: false, error: 'Invite token is required' }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: invite, error } = await admin
      .from('workspace_invites')
      .select('*')
      .eq('token', token)
      .maybeSingle();

    if (error || !invite) {
      return NextResponse.json({ success: false, error: 'Invite not found or invalid' }, { status: 404 });
    }

    if (invite.revoked_at) {
      return NextResponse.json({ success: false, error: 'This invite has been revoked.' }, { status: 410 });
    }

    if (invite.accepted_at) {
      return NextResponse.json({ success: false, error: 'Invite has already been accepted' }, { status: 410 });
    }

    if (invite.expires_at && new Date(invite.expires_at).getTime() < Date.now()) {
      return NextResponse.json({ success: false, error: 'Invite has expired' }, { status: 410 });
    }

    const userEmail = (user.email || '').toLowerCase().trim();
    const inviteEmail = (invite.email || '').toLowerCase().trim();
    if (!userEmail || userEmail !== inviteEmail) {
      return NextResponse.json(
        {
          success: false,
          error: `This invite is issued to ${invite.email}. Please sign in with that email address.`,
        },
        { status: 403 }
      );
    }

    const nowIso = new Date().toISOString();
    const { data: claimedInvite, error: claimErr } = await admin
      .from('workspace_invites')
      .update({ accepted_at: nowIso })
      .eq('id', invite.id)
      .is('accepted_at', null)
      .is('revoked_at', null)
      .select('id')
      .maybeSingle();

    if (claimErr) {
      return safeApiError(claimErr, { service: 'workspace:team:accept', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }
    if (!claimedInvite) {
      return NextResponse.json(
        { success: false, error: 'Invite has already been accepted or revoked' },
        { status: 410 }
      );
    }

    const assignedRole = invite.role === 'admin' ? 'admin' : 'member';
    const { error: memberErr } = await admin.from('workspace_members').upsert(
      {
        workspace_id: invite.workspace_id,
        user_id: user.id,
        role: assignedRole,
      },
      { onConflict: 'workspace_id,user_id' }
    );

    if (memberErr) {
      return safeApiError(memberErr, { service: 'workspace:team:accept', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    await recordAuditLog({
      workspaceId: invite.workspace_id,
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'team.invite_accepted',
      resourceType: 'workspace_invite',
      resourceId: invite.id,
      request,
      metadata: { role: assignedRole },
    });

    after(() => alertTeamChange(invite.workspace_id, `${user.email} joined your team as ${assignedRole}`));

    const res = NextResponse.json({
      success: true,
      workspace_id: invite.workspace_id,
      role: assignedRole,
    });

    setWorkspaceCookie(res, invite.workspace_id);

    return res;
  } catch (err: any) {
    return safeApiError(err, { service: 'workspace:team:accept', action: 'handler_error', fallbackMessage: 'Failed to accept workspace invite', request });
  }
}
