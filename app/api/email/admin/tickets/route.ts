import { readRange } from "@/lib/date-range";
import { NextRequest } from 'next/server';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { resolveWorkspaceUsers } from '@/lib/email/workspace-users';
import { readTicketDiagnosis } from '@/lib/email/admin/ticket-diagnosis';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const statusFilter = (request.nextUrl.searchParams.get('status') || '').trim();
  const q = (request.nextUrl.searchParams.get('q') || '').trim().toLowerCase();

  return withAdminAction(
    {
      perm: 'workspace.inspect',
      action: 'admin.tickets.list',
      reason: 'List support tickets',
      req: request,
    },
    async (_opsDb, publicDb) => {
      let query = publicDb
        .from('support_tickets')
        .select(
          'id, ticket_number, workspace_id, created_by_user_id, user_id, user_email, subject, category, status, priority, assigned_admin_email, auto_context, context, created_at, updated_at'
        )
        .order('updated_at', { ascending: false })
        .limit(150);

      // Tickets still waiting on the team always show, however old; the date range only trims resolved ones.
      const range = readRange(request.nextUrl.searchParams);
      const onlyStatus = statusFilter && statusFilter !== 'all' ? statusFilter : '';
      if (onlyStatus) query = query.eq('status', onlyStatus);
      if (!onlyStatus) {
        if (range.from) query = query.or(`status.neq.resolved,updated_at.gte.${range.from}`);
        if (range.to) query = query.or(`status.neq.resolved,updated_at.lte.${range.to}`);
      } else if (onlyStatus === 'resolved') {
        if (range.from) query = query.gte('updated_at', range.from);
        if (range.to) query = query.lte('updated_at', range.to);
      }

      const [ticketsRes, openCountRes, workspacesRes] = await Promise.all([
        query,
        publicDb
          .from('support_tickets')
          .select('id', { count: 'exact', head: true })
          .in('status', ['open', 'in_progress', 'waiting', 'waiting_customer']),
        publicDb.from('workspaces').select('id, name, owner_id'),
      ]);

      if (ticketsRes.error) {
        throw new Error(`Failed loading support tickets: ${ticketsRes.error.message}`);
      }

      const wsMap = new Map<string, any>(
        ((workspacesRes.data || []) as any[]).map((w) => [w.id, w])
      );
      const userIds = Array.from(
        new Set(
          ((ticketsRes.data || []) as any[])
            .map((t) => t.created_by_user_id || t.user_id)
            .filter(Boolean)
        )
      );
      const userMap = await resolveWorkspaceUsers(userIds);

      const enriched = ((ticketsRes.data || []) as any[])
        .map((t) => {
          const ws = t.workspace_id ? wsMap.get(t.workspace_id) : null;
          const uid = t.created_by_user_id || t.user_id;
          const u = uid ? userMap.get(uid) : null;
          // only the health-check counts leave the server; the rest of context stays on the ticket page
          const { context: ctx, ...rest } = t;
          const diagnosis = readTicketDiagnosis({ context: ctx });
          return {
            ...rest,
            diagnosis_summary: diagnosis ? diagnosis.summary : null,
            workspace_name: ws?.name || 'Unknown Workspace',
            customer_email: t.user_email || u?.email || '',
            customer_name: u?.full_name || '',
          };
        })
        .filter((row) => {
          if (!q) return true;
          return (
            String(row.subject || '').toLowerCase().includes(q) ||
            String(row.ticket_number || '').includes(q) ||
            String(row.workspace_name || '').toLowerCase().includes(q) ||
            String(row.customer_email || '').toLowerCase().includes(q) ||
            String(row.id || '').toLowerCase().includes(q)
          );
        });

      return {
        result: {
          tickets: enriched,
          open_count: openCountRes.count || 0,
        },
      };
    }
  );
}
