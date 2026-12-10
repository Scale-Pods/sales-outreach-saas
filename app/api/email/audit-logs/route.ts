import { readRange } from "@/lib/date-range";
import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { safeApiError } from '@/lib/email/security';
import { formatAuditLogsCsv, type WorkspaceAuditLogRow } from '@/lib/email/workspace-audit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const { searchParams } = new URL(request.url);
    const activityType = searchParams.get('activity_type')?.trim() || '';
    const search = searchParams.get('search')?.trim().toLowerCase() || '';
    const cursor = searchParams.get('cursor')?.trim() || '';
    const format = searchParams.get('format')?.trim().toLowerCase() || 'json';
    const rawLimit = Number(searchParams.get('limit') || (format === 'csv' ? 500 : 50));
    const limit = Number.isFinite(rawLimit)
      ? Math.min(Math.max(1, Math.floor(rawLimit)), format === 'csv' ? 1000 : 100)
      : 50;

    const adminDb = createAdminClient();
    let query = adminDb
      .from('workspace_audit_logs')
      .select(
        'id, workspace_id, actor_user_id, user_name, activity_type, ip_address, campaign_id, list_id, webhook_id, api_key_id, details, affected_count, created_at'
      )
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: false })
      .limit(limit + 1);

    if (activityType && activityType !== 'all') {
      query = query.eq('activity_type', activityType);
    }
    const range = readRange(searchParams);
    if (range.from) query = query.gte('created_at', range.from);
    if (range.to) query = query.lte('created_at', range.to);
    if (cursor) {
      query = query.lt('created_at', cursor);
    }

    const { data, error } = await query;

    if (error) {
      if (/relation .* does not exist|schema cache/i.test(error.message)) {
        if (format === 'csv') {
          return new NextResponse(formatAuditLogsCsv([]), {
            status: 200,
            headers: {
              'Content-Type': 'text/csv; charset=utf-8',
              'Content-Disposition': 'attachment; filename="workspace-audit-logs.csv"',
            },
          });
        }
        return NextResponse.json({
          ok: true,
          tableReady: false,
          logs: [],
          activityTypes: [],
          nextCursor: null,
        });
      }
      throw new Error(error.message);
    }

    let rows = (data || []) as WorkspaceAuditLogRow[];
    const hasMore = rows.length > limit;
    if (hasMore) rows = rows.slice(0, limit);

    if (search) {
      rows = rows.filter((r) => {
        const hay = [
          r.activity_type,
          r.user_name,
          r.ip_address,
          r.campaign_id,
          r.list_id,
          r.webhook_id,
          r.api_key_id,
          JSON.stringify(r.details || {}),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(search);
      });
    }

    if (format === 'csv') {
      return new NextResponse(formatAuditLogsCsv(rows), {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="workspace-audit-logs.csv"',
          'Cache-Control': 'no-store',
        },
      });
    }

    const activityTypes = Array.from(new Set(rows.map((r) => r.activity_type))).sort();
    const nextCursor = hasMore && rows.length > 0 ? rows[rows.length - 1].created_at : null;

    return NextResponse.json({
      ok: true,
      tableReady: true,
      logs: rows,
      activityTypes,
      nextCursor,
    });
  } catch (err) {
    const wsRes = handleWorkspaceError(err);
    if (wsRes) return wsRes;
    return safeApiError(err, {
      service: 'audit_logs',
      action: 'list',
      fallbackMessage: 'Failed to load workspace audit logs',
      request,
    });
  }
}
