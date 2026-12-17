import { NextRequest } from 'next/server';
import { AdminAuthError, roleHasAdminPermission } from '@/lib/email/admin/auth';
import { isValidUuid } from '@/lib/email/admin/mask';
import { planUndo, runUndo, UNDO_ACTION, UndoError } from '@/lib/email/admin/undo';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { recordJobEvent } from '@/lib/email/ops-telemetry';
import { requireTicketAndReason } from '@/lib/email/support-attachments';

export const dynamic = 'force-dynamic';

/**
 * Undoes one audited admin change (see lib/email/admin/undo.ts for what can be undone).
 * Needs the support.fix permission, a fresh MFA step-up, a ticket id and a reason, and is itself audited.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ logId: string }> }) {
  const { logId } = await context.params;

  return withAdminAction(
    {
      perm: 'support.fix',
      action: UNDO_ACTION,
      stepUp: true,
      req: request,
    },
    async (opsDb, publicDb, adminCtx) => {
      if (!isValidUuid(logId)) {
        throw new AdminAuthError(400, 'INVALID_ID', 'Invalid audit entry id');
      }
      let body: Record<string, any> = {};
      try {
        body = await request.json();
      } catch {
        throw new AdminAuthError(400, 'INVALID_JSON', 'Invalid JSON payload');
      }
      const { ticketId, reason } = requireTicketAndReason(body);

      const { data: log, error: logErr } = await (opsDb as any)
        .from('admin_audit_logs')
        .select('id, action, target_workspace_id, ticket_id, before_state, after_state, created_at')
        .eq('id', logId)
        .maybeSingle();
      if (logErr) throw new Error(`Audit lookup failed: ${logErr.message}`);
      if (!log) throw new AdminAuthError(404, 'NOT_FOUND', 'That audit entry was not found');

      const { data: previousUndo } = await (opsDb as any)
        .from('admin_audit_logs')
        .select('id')
        .eq('action', UNDO_ACTION)
        .eq('after_state->>undone_log_id', logId)
        .limit(1);
      if (Array.isArray(previousUndo) && previousUndo.length > 0) {
        throw new AdminAuthError(409, 'ALREADY_UNDONE', 'This change has already been undone');
      }

      const check = planUndo(log);
      if (!check.ok) {
        throw new AdminAuthError(check.code === 'BAD_LOG' ? 404 : 409, check.code, check.message);
      }
      const plan = check.plan;
      if (!roleHasAdminPermission(adminCtx.role, plan.needsPermission)) {
        throw new AdminAuthError(403, 'FORBIDDEN', 'Your admin role cannot undo this kind of change');
      }

      let outcome;
      try {
        outcome = await runUndo(publicDb as any, plan);
      } catch (err) {
        if (err instanceof UndoError) throw new AdminAuthError(err.status, err.code, err.message);
        throw err;
      }

      await recordJobEvent({
        workspaceId: plan.workspaceId,
        queue: 'admin_support',
        jobId: plan.targetId,
        state: 'admin_undo',
        workerId: adminCtx.email,
        errorMessage: `${outcome.message} (${ticketId})`,
      }).catch(() => {});

      return {
        workspaceId: plan.workspaceId,
        ticketId,
        reason,
        before: { undone_log_id: logId, table: plan.table, target_id: plan.targetId, row: outcome.before },
        after: {
          undone_log_id: logId,
          undone_action: log.action,
          table: plan.table,
          target_id: plan.targetId,
          row: outcome.after,
        },
        result: { undo: { logId, message: outcome.message, turnsSendingBackOn: plan.turnsSendingBackOn } },
      };
    }
  );
}
