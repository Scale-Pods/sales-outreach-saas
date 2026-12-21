import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, getWorkspaceRole, handleWorkspaceError } from '@/lib/email/workspace';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);

    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const workspaceRole = await getWorkspaceRole(supabase, workspace, user.id);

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
        pause_reason,
        consecutive_hard_bounces,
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
        last_synced_at,
        created_at,
        updated_at
      `;

    let syncScopeSupported = true;
    // Query safe public columns only — NEVER select credentials_encrypted
    let { data: accounts, error: dbErr } = await supabase
      .from('email_accounts')
      .select(`${baseSelectCols}, sync_scope, last_sync_error`)
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: false });

    if (
      dbErr &&
      (dbErr.code === '42703' || dbErr.code === 'PGRST204' || /sync_scope|last_sync_error/i.test(dbErr.message || ''))
    ) {
      syncScopeSupported = false;
      const retry = await supabase
        .from('email_accounts')
        .select(baseSelectCols)
        .eq('workspace_id', workspace.id)
        .order('created_at', { ascending: false });
      accounts = retry.data as any;
      dbErr = retry.error;
    }

    if (dbErr) {
      console.error('Failed to fetch email accounts from Supabase:', dbErr);
      return safeApiError(dbErr, { service: 'email-accounts', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    return NextResponse.json({
      success: true,
      workspace: {
        id: workspace.id,
        name: workspace.name,
        role: workspaceRole,
      },
      sync_scope_supported: syncScopeSupported,
      accounts: accounts || [],
      count: accounts?.length || 0,
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('Error in GET /api/email-accounts:', err);
    return safeApiError(err, { service: 'email-accounts', action: 'handler_error', fallbackMessage: 'Failed to list email accounts', request });
  }
}
