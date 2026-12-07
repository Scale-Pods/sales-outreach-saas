import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);

    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);

    // Query safe public columns only — NEVER select credentials_encrypted
    const { data: accounts, error: dbErr } = await supabase
      .from('email_accounts')
      .select(`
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
        created_at,
        updated_at
      `)
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: false });

    if (dbErr) {
      console.error('Failed to fetch email accounts from Supabase:', dbErr);
      return safeApiError(dbErr, { service: 'email-accounts', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    return NextResponse.json({
      success: true,
      workspace: {
        id: workspace.id,
        name: workspace.name,
      },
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
