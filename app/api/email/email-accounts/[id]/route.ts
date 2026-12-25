import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import {
  getActiveWorkspace,
  handleWorkspaceError,
  requireWorkspaceRole,
} from '@/lib/email/workspace';
import { recordAuditLog } from '@/lib/email/audit-log';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);

    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const body = await request.json();
    const badInput = inputError(body, { names: { display_name: 'Display name', sender_first_name: 'First name', sender_last_name: 'Last name' } });
    if (badInput) return badInput;
    const updatePayload: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };

    // Sending configuration (limits, pacing, status, DNS/tracking) is owner/admin only.
    // Members may still edit sender name, signature, reply-to, tags and pause/resume.
    const ADMIN_ONLY_FIELDS = [
      'daily_send_limit',
      'status',
      'dkim_selector',
      'custom_tracking_domain_id',
      'min_wait_minutes',
      'slow_ramp_enabled',
      'slow_ramp_increment',
      'slow_ramp_start_limit',
      'slow_ramp_started_at',
    ];
    if (ADMIN_ONLY_FIELDS.some((field) => body[field] !== undefined)) {
      const configGuard = await requireWorkspaceRole(
        supabase,
        workspace,
        user.id,
        ['owner', 'admin'],
        'Changing inbox sending settings'
      );
      if (!configGuard.authorized) {
        return configGuard.response;
      }
    }

    if (body.daily_send_limit !== undefined) {
      const parsedLimit = parseInt(String(body.daily_send_limit), 10);
      if (!Number.isFinite(parsedLimit)) {
        return NextResponse.json(
          { success: false, error: 'daily_send_limit must be a number.' },
          { status: 400 }
        );
      }
      updatePayload.daily_send_limit = Math.max(1, parsedLimit);
    }
    if (body.is_active !== undefined) {
      const active = Boolean(body.is_active);
      updatePayload.is_active = active;
      if (active) {
        updatePayload.connection_status = 'connected';
        updatePayload.status = 'connected';
        updatePayload.last_error = null;
      } else {
        updatePayload.connection_status = 'paused';
      }
    }
    if (body.status !== undefined && ['connected', 'error', 'disconnected'].includes(body.status)) {
      updatePayload.status = body.status;
    }
    if (body.dkim_selector !== undefined) {
      updatePayload.dkim_selector = body.dkim_selector ? String(body.dkim_selector).trim() : null;
    }
    if (body.custom_tracking_domain_id !== undefined) {
      const trackingDomainId = body.custom_tracking_domain_id ? String(body.custom_tracking_domain_id) : null;
      if (trackingDomainId) {
        // The domain must belong to this workspace; otherwise links would be rewritten
        // through another tenant's tracking domain.
        const { data: ownedDomain } = await supabase
          .from('custom_tracking_domains')
          .select('id')
          .eq('id', trackingDomainId)
          .eq('workspace_id', workspace.id)
          .maybeSingle();
        if (!ownedDomain) {
          return NextResponse.json(
            { success: false, error: 'Tracking domain not found in this workspace.' },
            { status: 400 }
          );
        }
      }
      updatePayload.custom_tracking_domain_id = trackingDomainId;
    }
    if (body.signature_html !== undefined) {
      updatePayload.signature_html = body.signature_html !== null ? String(body.signature_html) : null;
    }
    if (body.sender_first_name !== undefined) {
      updatePayload.sender_first_name = body.sender_first_name ? String(body.sender_first_name).trim() : null;
    }
    if (body.sender_last_name !== undefined) {
      updatePayload.sender_last_name = body.sender_last_name ? String(body.sender_last_name).trim() : null;
    }
    if (Array.isArray(body.tags)) {
      updatePayload.tags = body.tags.map((t: any) => String(t).trim()).filter(Boolean);
    }
    if (body.min_wait_minutes !== undefined) {
      updatePayload.min_wait_minutes = Math.max(0, parseInt(String(body.min_wait_minutes), 10) || 0);
    }
    if (body.slow_ramp_enabled !== undefined) {
      const enabled = Boolean(body.slow_ramp_enabled);
      updatePayload.slow_ramp_enabled = enabled;
      if (enabled) {
        updatePayload.slow_ramp_started_at = body.slow_ramp_started_at || new Date().toISOString();
      }
    }
    if (body.slow_ramp_start_limit !== undefined) {
      updatePayload.slow_ramp_start_limit = Math.max(1, Math.min(500, parseInt(String(body.slow_ramp_start_limit), 10) || 5));
    }
    if (body.slow_ramp_increment !== undefined) {
      updatePayload.slow_ramp_increment = Math.max(1, Math.min(100, parseInt(String(body.slow_ramp_increment), 10) || 2));
    }
    if (body.reply_to_email !== undefined) {
      updatePayload.reply_to_email = body.reply_to_email ? String(body.reply_to_email).trim() : null;
    }
    if (body.sync_scope !== undefined) {
      if (body.sync_scope !== 'campaign_only' && body.sync_scope !== 'all') {
        return NextResponse.json(
          { success: false, error: 'Invalid sync_scope; must be "campaign_only" or "all".' },
          { status: 400 }
        );
      }
      const roleCheck = await requireWorkspaceRole(
        supabase,
        workspace,
        user.id,
        ['owner', 'admin'],
        'Updating inbox sync scope'
      );
      if (!roleCheck.authorized) {
        return roleCheck.response;
      }
      updatePayload.sync_scope = body.sync_scope;
    }

    const baseSelectCols = `
        id,
        workspace_id,
        user_id,
        email,
        display_name,
        provider,
        smtp_host,
        smtp_port,
        imap_host,
        imap_port,
        imap_enabled,
        daily_send_limit,
        emails_sent_today,
        is_active,
        status,
        connection_status,
        token_expires_at,
        key_version,
        esp_type,
        dns_health,
        dkim_selector,
        custom_tracking_domain_id,
        signature_html,
        sender_first_name,
        sender_last_name,
        tags,
        min_wait_minutes,
        slow_ramp_enabled,
        slow_ramp_start_limit,
        slow_ramp_increment,
        slow_ramp_started_at,
        last_dispatched_at,
        reply_to_email,
        last_error,
        created_at,
        updated_at
      `;

    let { data: updated, error: dbErr } = await supabase
      .from('email_accounts')
      .update(updatePayload)
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .select(`${baseSelectCols}, sync_scope`)
      .single();

    if (
      dbErr &&
      (dbErr.code === '42703' || dbErr.code === 'PGRST204' || /sync_scope/i.test(dbErr.message || ''))
    ) {
      if (body.sync_scope !== undefined) {
        return NextResponse.json(
          {
            success: false,
            code: 'SYNC_SCOPE_MIGRATION_PENDING',
            error: 'Inbox sync scope setting is not available yet until database migration 052 is applied.',
          },
          { status: 400 }
        );
      }
      const retry = await supabase
        .from('email_accounts')
        .update(updatePayload)
        .eq('id', params.id)
        .eq('workspace_id', workspace.id)
        .select(baseSelectCols)
        .single();
      updated = retry.data as any;
      dbErr = retry.error;
    }

    if (dbErr) {
      console.error('Failed to update email account in Supabase:', dbErr);
      return safeApiError(dbErr, { service: 'email-accounts:[id]', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    await recordAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      actorEmail: user.email,
      action:
        body.is_active === false
          ? 'email_account.paused'
          : body.is_active === true
          ? 'email_account.resumed'
          : 'email_account.updated',
      resourceType: 'email_account',
      resourceId: params.id,
      request,
      metadata: { email: updated?.email },
    });

    return NextResponse.json({ success: true, account: updated });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('Error in PATCH /api/email-accounts/[id]:', err);
    return safeApiError(err, { service: 'email-accounts:[id]', action: 'handler_error', fallbackMessage: 'Failed to update account', request });
  }
}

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

    const workspace = await getActiveWorkspace(supabase, user, request);
    const guard = await requireWorkspaceRole(
      supabase,
      workspace,
      user.id,
      ['owner', 'admin'],
      'Disconnecting email accounts'
    );
    if (!guard.authorized) return guard.response;

    const { data: deletedRows, error: dbErr } = await supabase
      .from('email_accounts')
      .delete()
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .select('id');

    if (dbErr) {
      console.error('Failed to delete email account from Supabase:', dbErr);
      return safeApiError(dbErr, { service: 'email-accounts:[id]', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }
    if (!deletedRows || deletedRows.length === 0) {
      return NextResponse.json({ success: false, error: 'Email account not found' }, { status: 404 });
    }

    await recordAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'email_account.disconnected',
      resourceType: 'email_account',
      resourceId: params.id,
      request,
    });

    return NextResponse.json({
      success: true,
      message: 'Email account disconnected successfully',
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('Error in DELETE /api/email-accounts/[id]:', err);
    return safeApiError(err, { service: 'email-accounts:[id]', action: 'handler_error', fallbackMessage: 'Failed to delete account', request });
  }
}
