import { planFor } from '@/lib/platform/plan';
import { after, NextRequest, NextResponse } from 'next/server';
import { alertTeamChange } from '@/lib/security/alerts';
import { safeApiError } from '@/lib/email/security';
import crypto from 'crypto';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import {
  getActiveWorkspace,
  getWorkspaceRole,
  handleWorkspaceError,
  requireWorkspaceRole,
} from '@/lib/email/workspace';
import { resolveWorkspaceUsers } from '@/lib/email/workspace-users';
import { recordAuditLog } from '@/lib/email/audit-log';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const callerRole = await getWorkspaceRole(supabase, workspace, user.id);
    const canManageTeam = callerRole === 'owner' || callerRole === 'admin';
    const admin = createAdminClient();

    const [{ data: memberRows }, { data: invites }] = await Promise.all([
      admin
        .from('workspace_members')
        .select('user_id, role, created_at')
        .eq('workspace_id', workspace.id)
        .order('created_at', { ascending: true }),
      admin
        .from('workspace_invites')
        .select('id, email, role, token, expires_at, accepted_at, revoked_at, created_at')
        .eq('workspace_id', workspace.id)
        .is('accepted_at', null)
        .is('revoked_at', null)
        .order('created_at', { ascending: false }),
    ]);

    const memberIds = Array.from(
      new Set([workspace.owner_id, ...(memberRows || []).map((m: any) => m.user_id)].filter(Boolean))
    );
    const resolvedUsersMap = await resolveWorkspaceUsers(memberIds);

    const members = (memberRows || []).map((m: any) => {
      const info = resolvedUsersMap.get(m.user_id);
      return {
        user_id: m.user_id,
        email: info?.email || m.user_id,
        name: info?.full_name || info?.email || m.user_id,
        role: m.user_id === workspace.owner_id ? 'owner' : m.role || 'member',
        created_at: m.created_at,
      };
    });

    const sanitizedInvites = (invites || []).map((inv: any) => ({
      id: inv.id,
      email: inv.email,
      role: inv.role,
      expires_at: inv.expires_at,
      accepted_at: inv.accepted_at,
      created_at: inv.created_at,
      ...(canManageTeam ? { token: inv.token } : {}),
    }));

    return NextResponse.json({
      success: true,
      workspace: { id: workspace.id, name: workspace.name, owner_id: workspace.owner_id },
      workspace_role: callerRole,
      caller_role: callerRole,
      can_manage_team: canManageTeam,
      can_manage_roles: callerRole === 'owner',
      members,
      invites: sanitizedInvites,
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'workspace:team', action: 'handler_error', fallbackMessage: 'Failed to load workspace team', request });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const guard = await requireWorkspaceRole(
      supabase,
      workspace,
      user.id,
      ['owner', 'admin'],
      'Inviting team members'
    );
    if (!guard.authorized) return guard.response;

    const body = await request.json();
    const badInput = inputError(body);
    if (badInput) return badInput;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const role = body.role === 'admin' ? 'admin' : 'member';

    if (!email || !email.includes('@')) {
      return NextResponse.json({ success: false, error: 'Valid email is required' }, { status: 400 });
    }

    const admin = createAdminClient();

    // Prevent inviting a user who is already an active member
    const { data: existingMembers } = await admin
      .from('workspace_members')
      .select('user_id')
      .eq('workspace_id', workspace.id);
    if (existingMembers && existingMembers.length > 0) {
      const resolvedMemberMap = await resolveWorkspaceUsers(
        existingMembers.map((m: any) => m.user_id).filter(Boolean)
      );
      const alreadyMember = Array.from(resolvedMemberMap.values()).some(
        (info) => info.email.toLowerCase().trim() === email
      );
      if (alreadyMember) {
        return NextResponse.json(
          { success: false, error: `${email} is already a member of this workspace.` },
          { status: 409 }
        );
      }
    }

    const { limits } = await planFor(workspace.id);
    const { count: pending } = await admin
      .from('workspace_invites')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspace.id)
      .is('accepted_at', null)
      .neq('email', email)
      .gt('expires_at', new Date().toISOString());
    if ((existingMembers?.length || 0) + (pending || 0) >= limits.users) {
      return NextResponse.json(
        { success: false, code: 'PLAN_LIMIT_EXCEEDED', error: `The ${limits.name} plan includes ${limits.users} user${limits.users === 1 ? '' : 's'}. Upgrade your plan in Billing to invite more.` },
        { status: 402 }
      );
    }

    const token = crypto.randomBytes(24).toString('base64url');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const { data: invite, error } = await admin
      .from('workspace_invites')
      .insert({
        workspace_id: workspace.id,
        email,
        role,
        token,
        invited_by: user.id,
        expires_at: expiresAt,
      })
      .select('*')
      .single();

    if (error || !invite) {
      return safeApiError(error, { service: 'workspace:team', action: 'handler_error', fallbackMessage: 'Failed to create invite', request });
    }

    await recordAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'team.invited',
      resourceType: 'workspace_invite',
      resourceId: invite.id,
      request,
      metadata: { email, role },
    });

    return NextResponse.json({ success: true, invite }, { status: 201 });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'workspace:team', action: 'handler_error', fallbackMessage: 'Failed to create invite', request });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const guard = await requireWorkspaceRole(
      supabase,
      workspace,
      user.id,
      ['owner'],
      'Changing team roles or transferring ownership'
    );
    if (!guard.authorized) return guard.response;

    const body = await request.json().catch(() => ({}));
    const badInput1 = inputError(body);
    if (badInput1) return badInput1;
    const targetUserId = typeof body.user_id === 'string' ? body.user_id.trim() : '';
    const action = typeof body.action === 'string' ? body.action.trim() : 'update_role';

    if (!targetUserId) {
      return NextResponse.json({ success: false, error: 'user_id is required' }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: memberRows } = await admin
      .from('workspace_members')
      .select('user_id, role')
      .eq('workspace_id', workspace.id);

    const targetRow = (memberRows || []).find((m: any) => m.user_id === targetUserId);
    if (!targetRow) {
      return NextResponse.json(
        { success: false, error: 'Target user is not an active member of this workspace.' },
        { status: 404 }
      );
    }

    if (action === 'transfer_ownership') {
      if (targetUserId === workspace.owner_id) {
        return NextResponse.json(
          { success: false, error: 'Target user is already the primary workspace owner.' },
          { status: 400 }
        );
      }

      const { error: wsErr } = await admin
        .from('workspaces')
        .update({ owner_id: targetUserId })
        .eq('id', workspace.id);
      if (wsErr) {
        return safeApiError(wsErr, { service: 'workspace:team', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
      }

      await Promise.all([
        admin
          .from('workspace_members')
          .update({ role: 'owner' })
          .eq('workspace_id', workspace.id)
          .eq('user_id', targetUserId),
        admin
          .from('workspace_members')
          .update({ role: 'admin' })
          .eq('workspace_id', workspace.id)
          .eq('user_id', user.id),
      ]);

      await recordAuditLog({
        workspaceId: workspace.id,
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'workspace.ownership_transferred',
        resourceType: 'workspace_member',
        resourceId: targetUserId,
        request,
        metadata: { previous_owner: user.id, new_owner: targetUserId },
      });

      const newOwner = (await resolveWorkspaceUsers([targetUserId])).get(targetUserId)?.email || 'another member';
      after(() => alertTeamChange(workspace.id, `${user.email} made ${newOwner} the owner of the workspace`, [user.email || '']));

      return NextResponse.json({
        success: true,
        transferred_to: targetUserId,
      });
    }

    const nextRole = body.role;
    if (nextRole !== 'owner' && nextRole !== 'admin' && nextRole !== 'member') {
      return NextResponse.json(
        { success: false, error: 'role must be owner, admin, or member' },
        { status: 400 }
      );
    }

    const isCurrentlyOwner = targetUserId === workspace.owner_id || targetRow.role === 'owner';
    if (isCurrentlyOwner && nextRole !== 'owner') {
      const ownerCount = (memberRows || []).filter(
        (m: any) => m.user_id === workspace.owner_id || m.role === 'owner'
      ).length;
      if (ownerCount <= 1) {
        return NextResponse.json(
          { success: false, error: 'A workspace must retain at least one Owner.' },
          { status: 400 }
        );
      }
      if (targetUserId === workspace.owner_id) {
        return NextResponse.json(
          {
            success: false,
            error: 'Use transfer_ownership before changing the primary owner role.',
          },
          { status: 400 }
        );
      }
    }

    const { error: updErr } = await admin
      .from('workspace_members')
      .update({ role: nextRole })
      .eq('workspace_id', workspace.id)
      .eq('user_id', targetUserId);

    if (updErr) {
      return safeApiError(updErr, { service: 'workspace:team', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    await recordAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'team.role_updated',
      resourceType: 'workspace_member',
      resourceId: targetUserId,
      request,
      metadata: { previous_role: targetRow.role, new_role: nextRole },
    });

    if (nextRole !== targetRow.role) {
      const who = (await resolveWorkspaceUsers([targetUserId])).get(targetUserId)?.email || 'a team member';
      after(() => alertTeamChange(workspace.id, `${user.email} changed the role of ${who} to ${nextRole}`));
    }

    return NextResponse.json({
      success: true,
      user_id: targetUserId,
      role: nextRole,
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'workspace:team', action: 'handler_error', fallbackMessage: 'Failed to update member role', request });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const guard = await requireWorkspaceRole(
      supabase,
      workspace,
      user.id,
      ['owner', 'admin'],
      'Removing team members or revoking invites'
    );
    if (!guard.authorized) return guard.response;

    const targetUserId = request.nextUrl.searchParams.get('userId')?.trim() || '';
    const inviteId = request.nextUrl.searchParams.get('id')?.trim() || '';
    const admin = createAdminClient();

    if (targetUserId) {
      const { data: memberRows } = await admin
        .from('workspace_members')
        .select('user_id, role')
        .eq('workspace_id', workspace.id);

      const targetRow = (memberRows || []).find((m: any) => m.user_id === targetUserId);
      if (!targetRow) {
        return NextResponse.json(
          { success: false, error: 'Workspace member not found' },
          { status: 404 }
        );
      }

      const isTargetOwner = targetUserId === workspace.owner_id || targetRow.role === 'owner';
      if (isTargetOwner) {
        const ownerCount = (memberRows || []).filter(
          (m: any) => m.user_id === workspace.owner_id || m.role === 'owner'
        ).length;
        if (ownerCount <= 1) {
          return NextResponse.json(
            { success: false, error: 'A workspace must retain at least one Owner.' },
            { status: 400 }
          );
        }
        if (guard.role !== 'owner') {
          return NextResponse.json(
            { success: false, error: 'Only a Workspace Owner can remove another Owner.' },
            { status: 403 }
          );
        }
      }

      const { error: rmErr } = await admin
        .from('workspace_members')
        .delete()
        .eq('workspace_id', workspace.id)
        .eq('user_id', targetUserId);

      if (rmErr) {
        return safeApiError(rmErr, { service: 'workspace:team', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
      }

      // Unassign active threads held by revoked user so work does not stall orphaned
      await admin
        .from('campaign_leads')
        .update({ assigned_to_user_id: null, updated_at: new Date().toISOString() })
        .eq('workspace_id', workspace.id)
        .eq('assigned_to_user_id', targetUserId);

      await recordAuditLog({
        workspaceId: workspace.id,
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'team.member_removed',
        resourceType: 'workspace_member',
        resourceId: targetUserId,
        request,
      });

      return NextResponse.json({ success: true, removed_user_id: targetUserId });
    }

    if (!inviteId) {
      return NextResponse.json(
        { success: false, error: 'Invite id or member userId is required' },
        { status: 400 }
      );
    }

    const { data: revoked, error } = await admin
      .from('workspace_invites')
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', inviteId)
      .eq('workspace_id', workspace.id)
      .is('accepted_at', null)
      .select('id, email')
      .maybeSingle();

    if (error) {
      return safeApiError(error, { service: 'workspace:team', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }
    if (!revoked) {
      return NextResponse.json({ success: false, error: 'Pending invite not found' }, { status: 404 });
    }

    await recordAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'team.invite_revoked',
      resourceType: 'workspace_invite',
      resourceId: inviteId,
      request,
      metadata: { email: revoked.email },
    });

    return NextResponse.json({ success: true });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'workspace:team', action: 'handler_error', fallbackMessage: 'Failed to update team', request });
  }
}
