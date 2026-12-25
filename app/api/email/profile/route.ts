import { NextRequest, NextResponse } from 'next/server';
import { isValidIanaTimezone } from '@/lib/email/timezones';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import {
  getActiveWorkspace,
  getWorkspaceRole,
  handleWorkspaceError,
  listUserWorkspaces,
} from '@/lib/email/workspace';
import { getWorkspaceUsageSummary } from '@/lib/email/quotas';
import { getWorkspaceNotificationSettings } from '@/lib/email/reply-notifications';
import { recordAuditLog } from '@/lib/email/audit-log';
import {readBoundedJson, safeApiError } from '@/lib/email/security';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const admin = createAdminClient();

    const [{ data: profileRow }, role, workspaces, { data: wsAddressRow }, usage, notifications, { data: logs }] =
      await Promise.all([
        supabase.from('user_profiles').select('*').eq('user_id', user.id).maybeSingle(),
        getWorkspaceRole(supabase, workspace, user.id),
        listUserWorkspaces(user.id),
        admin
          .from('workspaces')
          .select('physical_address')
          .eq('id', workspace.id)
          .maybeSingle(),
        getWorkspaceUsageSummary(workspace.id),
        getWorkspaceNotificationSettings(workspace.id),
        supabase
          .from('reply_notification_logs')
          .select('id, lead_email, notify_email, category, detected_intent, status, error_message, created_at')
          .eq('workspace_id', workspace.id)
          .order('created_at', { ascending: false })
          .limit(10),
      ]);

    return NextResponse.json({
      success: true,
      profile: {
        user_id: user.id,
        email: user.email || '',
        full_name: profileRow?.full_name ?? user.user_metadata?.full_name ?? '',
        default_timezone: profileRow?.default_timezone || 'Asia/Kolkata',
        avatar_url: user.user_metadata?.avatar_url || null,
        updated_at: profileRow?.updated_at || null,
      },
      workspace_role: role,
      workspaces,
      workspace: {
        id: workspace.id,
        name: workspace.name,
        physical_address: wsAddressRow?.physical_address || '',
        role,
        canEditWorkspaceName: role === 'owner' || role === 'admin',
      },
      usage,
      notifications,
      notificationLogs: logs || [],
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('GET /api/profile error:', err);
    return safeApiError(err, { service: 'profile', action: 'handler_error', fallbackMessage: 'Failed loading profile', request });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const { supabase, user, developerView } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const admin = createAdminClient();
    const parsedBody = await readBoundedJson<Record<string, any>>(request, { input: { names: { full_name: 'Your name', workspace_name: 'Workspace name' }, limits: { full_name: 120, workspace_name: 120, physical_address: 400 } }, allowEmpty: true });
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;

    // 1. Update personal profile if supplied
    if (body.full_name !== undefined || body.default_timezone !== undefined) {
      const fullName =
        typeof body.full_name === 'string'
          ? body.full_name.trim().slice(0, 120)
          : user.user_metadata?.full_name || '';
      // Default Timezone (used for new campaigns). Left as is when not sent.
      const defaultTimezone =
        typeof body.default_timezone === 'string' ? body.default_timezone.trim() : undefined;
      if (defaultTimezone !== undefined && !isValidIanaTimezone(defaultTimezone)) {
        return NextResponse.json(
          { success: false, error: `Unknown timezone "${defaultTimezone.slice(0, 64)}".` },
          { status: 400 }
        );
      }

      const { error: profErr } = await supabase.from('user_profiles').upsert(
        {
          user_id: user.id,
          full_name: fullName,
          ...(defaultTimezone ? { default_timezone: defaultTimezone } : {}),
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      );
      if (profErr) {
        return safeApiError(profErr, { service: 'profile', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
      }

      if (body.full_name !== undefined) {
        await admin.auth.admin
          .updateUserById(user.id, {
            user_metadata: {
              ...(user.user_metadata || {}),
              full_name: fullName,
            },
          })
          .catch(() => {});
      }
    }

    // 2. Update workspace name and/or physical_address if supplied (Owner/Admin check)
    const wantsRename =
      typeof body.workspace_name === 'string' &&
      body.workspace_name.trim() &&
      body.workspace_name.trim() !== workspace.name;
    const wantsPhysicalAddress = typeof body.physical_address === 'string';

    if (wantsRename || wantsPhysicalAddress) {
      const { data: memberRow } = await admin
        .from('workspace_members')
        .select('role')
        .eq('workspace_id', workspace.id)
        .eq('user_id', user.id)
        .maybeSingle();

      const canEditWorkspace =
        !!developerView || workspace.owner_id === user.id || memberRow?.role === 'owner' || memberRow?.role === 'admin';
      if (!canEditWorkspace) {
        return NextResponse.json(
          { success: false, error: 'Only workspace owners or admins can update workspace settings.' },
          { status: 403 }
        );
      }

      const wsUpdate: Record<string, any> = {};
      if (wantsRename) {
        wsUpdate.name = body.workspace_name.trim().slice(0, 120);
      }
      if (wantsPhysicalAddress) {
        const trimmedAddr = body.physical_address.trim().slice(0, 400);
        wsUpdate.physical_address = trimmedAddr || null;
      }

      const { error: wsErr } = await admin
        .from('workspaces')
        .update(wsUpdate)
        .eq('id', workspace.id);
      if (wsErr) {
        return safeApiError(wsErr, { service: 'profile', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
      }
    }

    // 3. Update workspace reply notification settings
    if (body.notifications && typeof body.notifications === 'object') {
      const n = body.notifications;
      const notifyEmail = typeof n.notify_email === 'string' ? n.notify_email.trim().toLowerCase() : '';
      if (notifyEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(notifyEmail)) {
        return NextResponse.json({ success: false, error: 'Invalid notification email address' }, { status: 400 });
      }

      const { error: notifErr } = await supabase.from('workspace_notification_settings').upsert(
        {
          workspace_id: workspace.id,
          notify_email: notifyEmail || user.email || '',
          notify_on_positive: n.notify_on_positive !== undefined ? Boolean(n.notify_on_positive) : true,
          notify_on_negative: n.notify_on_negative !== undefined ? Boolean(n.notify_on_negative) : false,
          notify_on_ooo: n.notify_on_ooo !== undefined ? Boolean(n.notify_on_ooo) : false,
          notify_on_all_replies: n.notify_on_all_replies !== undefined ? Boolean(n.notify_on_all_replies) : false,
          notify_on_disconnect: n.notify_on_disconnect !== undefined ? Boolean(n.notify_on_disconnect) : false,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'workspace_id' }
      );
      if (notifErr) {
        return safeApiError(notifErr, { service: 'profile', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
      }
    }

    await recordAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'profile.updated',
      resourceType: 'workspace',
      resourceId: workspace.id,
      request,
    });

    const [notifications, usage] = await Promise.all([
      getWorkspaceNotificationSettings(workspace.id),
      getWorkspaceUsageSummary(workspace.id),
    ]);

    return NextResponse.json({
      success: true,
      notifications,
      usage,
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('PATCH /api/profile error:', err);
    return safeApiError(err, { service: 'profile', action: 'handler_error', fallbackMessage: 'Failed saving profile preferences', request });
  }
}
