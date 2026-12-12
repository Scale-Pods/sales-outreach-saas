import { readRange } from "@/lib/date-range";
import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import {
  getActiveWorkspace,
  handleWorkspaceError,
  requireWorkspaceRole,
} from '@/lib/email/workspace';

export const dynamic = 'force-dynamic';

function csvCell(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  // Prevent CSV formula injection in Excel/Sheets
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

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
      'Viewing security audit logs'
    );
    if (!guard.authorized) return guard.response;
    const { searchParams } = new URL(request.url);
    const actionFilter = searchParams.get('action')?.trim();
    const format = searchParams.get('format')?.trim();
    const rawLimit = Number(searchParams.get('limit') || 25);
    const rawOffset = Number(searchParams.get('offset') || 0);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, Math.floor(rawLimit)), 100) : 25;
    const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;

    let auditQuery = supabase
      .from('audit_logs')
      .select(
        format === 'csv'
          ? 'id, actor_email, action, resource_type, resource_id, affected_count, ip_address, metadata, created_at'
          : 'id, actor_email, action, resource_type, resource_id, affected_count, ip_address, created_at'
      )
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    const range = readRange(searchParams);
    if (range.from) auditQuery = auditQuery.gte('created_at', range.from);
    if (range.to) auditQuery = auditQuery.lte('created_at', range.to);

    if (actionFilter && actionFilter !== 'all') {
      auditQuery = auditQuery.eq('action', actionFilter);
    }

    if (format === 'csv') {
      const { data: auditRows, error: auditErr } = await auditQuery;
      const auditLogs = auditErr ? [] : auditRows || [];
      const header = ['Timestamp', 'Activity', 'Actor', 'Resource Type', 'Resource ID', 'Affected Count', 'IP Address'];
      const lines = [
        header.map(csvCell).join(','),
        ...auditLogs.map((row: any) =>
          [
            row.created_at,
            row.action,
            row.actor_email || 'system',
            row.resource_type || '',
            row.resource_id || '',
            row.affected_count ?? 1,
            row.ip_address || '',
          ]
            .map(csvCell)
            .join(',')
        ),
      ];
      return new NextResponse(lines.join('\n'), {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="scalepods-audit-logs-${new Date().toISOString().slice(0, 10)}.csv"`,
        },
      });
    }

    // Run Security Audit Logs & Message Logs concurrently in a single DB round-trip batch
    const [auditRes, msgRes] = await Promise.all([
      auditQuery,
      (() => {
        let q = supabase
          .from('messages')
          .select('id, email_account_id, direction, from_email, to_email, subject, message_id, received_at')
          .eq('workspace_id', workspace.id);
        if (range.from) q = q.gte('received_at', range.from);
        if (range.to) q = q.lte('received_at', range.to);
        return q.order('received_at', { ascending: false }).limit(Math.min(limit, 50));
      })(),
    ]);

    const auditErr = auditRes.error;
    const auditLogs = auditErr ? [] : auditRes.data || [];
    const { data: rows, error } = msgRes;

    if (error) {
      return safeApiError(error, { service: 'logs', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    const logs = (rows || []).map((m: any) => ({
      id: m.id,
      account_id: m.email_account_id || '',
      sender_email: m.from_email,
      recipient_email: m.to_email,
      subject: m.subject || '(No Subject)',
      gmail_message_id: m.message_id || null,
      status: m.direction === 'inbound' ? 'received' : 'sent',
      error_message: null,
      sent_at: m.received_at ? new Date(m.received_at).getTime() : Date.now(),
    }));

    return NextResponse.json({
      success: true,
      logs,
      auditLogs,
      auditTableReady: !auditErr,
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('Failed to retrieve logs:', err);
    return safeApiError(err, { service: 'logs', action: 'handler_error', fallbackMessage: 'Failed to retrieve logs', request });
  }
}
