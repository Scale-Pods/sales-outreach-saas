import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import {
  getActiveWorkspace,
  handleWorkspaceError,
  requireWorkspaceRole,
} from '@/lib/email/workspace';
import { recordAuditLog } from '@/lib/email/audit-log';
import { fetchAllRows } from '@/lib/email/chunked-supabase';

export const dynamic = 'force-dynamic';

/**
 * Exports all non-secret workspace data for portability / GDPR compliance.
 * Strictly omits encrypted credentials, OAuth tokens, and webhook signing secrets.
 */
export async function GET(request: NextRequest) {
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
      'Exporting full workspace data'
    );
    if (!guard.authorized) return guard.response;

    // Paged reads: a single select returns at most 1,000 rows (PostgREST max-rows),
    // so exports of larger workspaces were silently missing leads and blocklist entries.
    const [
      { data: campaigns, truncated: campaignsTruncated },
      { data: leads, truncated: leadsTruncated },
      { data: emailAccounts },
      { data: blocklist, truncated: blocklistTruncated },
      { data: webhooks },
      { data: auditLogs },
    ] = await Promise.all([
      fetchAllRows(() => supabase.from('campaigns').select('*').eq('workspace_id', workspace.id), { maxRows: 250_000 }).then((r) => ({ data: r.rows, truncated: r.truncated })),
      fetchAllRows(() => supabase.from('leads').select('*').eq('workspace_id', workspace.id), { maxRows: 250_000 }).then((r) => ({ data: r.rows, truncated: r.truncated })),
      supabase
        .from('email_accounts')
        .select(
          'id, email, display_name, provider, esp_type, daily_send_limit, is_active, status, connection_status, key_version, created_at, updated_at'
        )
        .eq('workspace_id', workspace.id),
      fetchAllRows(() => supabase.from('global_blocklist').select('*').eq('workspace_id', workspace.id), { maxRows: 250_000 }).then((r) => ({ data: r.rows, truncated: r.truncated })),
      supabase
        .from('webhooks')
        .select('id, name, url, events, is_active, created_at, updated_at')
        .eq('workspace_id', workspace.id),
      supabase
        .from('audit_logs')
        .select('id, actor_email, action, resource_type, resource_id, affected_count, ip_address, created_at')
        .eq('workspace_id', workspace.id)
        .order('created_at', { ascending: false })
        .limit(500),
    ]);

    await recordAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'workspace.exported',
      resourceType: 'workspace',
      resourceId: workspace.id,
      request,
    });

    const bundle = {
      exported_at: new Date().toISOString(),
      // True when a table had more rows than one export includes (250,000).
      truncated: Boolean(campaignsTruncated || leadsTruncated || blocklistTruncated),
      workspace: {
        id: workspace.id,
        name: workspace.name,
        owner_id: workspace.owner_id,
      },
      email_accounts: emailAccounts || [],
      campaigns: campaigns || [],
      leads: leads || [],
      global_blocklist: blocklist || [],
      webhooks: webhooks || [],
      audit_logs: auditLogs || [],
    };

    return new NextResponse(JSON.stringify(bundle, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="scalepods-workspace-export-${new Date().toISOString().slice(0, 10)}.json"`,
      },
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('[workspace/export] Error:', err);
    return safeApiError(err, { service: 'workspace:export', action: 'handler_error', fallbackMessage: 'Failed to export workspace data', request });
  }
}
