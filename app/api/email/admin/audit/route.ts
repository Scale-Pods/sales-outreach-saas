import { readRange } from "@/lib/date-range";
import { NextRequest } from 'next/server';
import { isValidUuid } from '@/lib/email/admin/mask';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { describeUndo, UNDO_ACTION, UNDO_WINDOW_MS } from '@/lib/email/admin/undo';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const actionFilter = (sp.get('action') || '').trim();
  const adminEmailFilter = (sp.get('adminEmail') || '').trim();
  const workspaceFilter = (sp.get('workspaceId') || '').trim();
  const ticketFilter = (sp.get('ticketId') || '').trim();

  return withAdminAction(
    {
      perm: 'workspace.inspect',
      action: 'admin.audit.view',
      reason: 'Audit log viewer query',
      req: request,
    },
    async (opsDb) => {
      let query = opsDb
        .from('admin_audit_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(150);

      const range = readRange(sp);
      if (range.from) query = query.gte('created_at', range.from);
      if (range.to) query = query.lte('created_at', range.to);
      if (actionFilter) {
        query = query.ilike('action', `%${actionFilter}%`);
      }
      if (adminEmailFilter) {
        query = query.ilike('admin_email', `%${adminEmailFilter}%`);
      }
      if (workspaceFilter && isValidUuid(workspaceFilter)) {
        query = query.eq('target_workspace_id', workspaceFilter);
      }
      if (ticketFilter) {
        query = query.ilike('ticket_id', `%${ticketFilter}%`);
      }

      const { data, error } = await query;
      if (error) {
        throw new Error(`Audit log query failed: ${error.message}`);
      }

      // Which of these changes can still be undone (and which already were).
      const undoneIds = new Set<string>();
      const sinceIso = new Date(Date.now() - UNDO_WINDOW_MS - 3600_000).toISOString();
      const { data: undoRows } = await opsDb
        .from('admin_audit_logs')
        .select('after_state')
        .eq('action', UNDO_ACTION)
        .gte('created_at', sinceIso)
        .limit(1000);
      for (const r of (undoRows || []) as any[]) {
        const id = r?.after_state?.undone_log_id;
        if (typeof id === 'string') undoneIds.add(id);
      }
      const now = new Date();
      const logs = ((data || []) as any[]).map((row) => ({ ...row, undo: describeUndo(row, undoneIds, now) }));

      return {
        result: {
          logs,
        },
      };
    }
  );
}
