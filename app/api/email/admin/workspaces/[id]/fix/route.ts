import { NextRequest } from 'next/server';
import { AdminAuthError } from '@/lib/email/admin/auth';
import { AdminFixError, isAdminFixAction, runAdminFix } from '@/lib/email/admin/fixes';
import { isValidUuid } from '@/lib/email/admin/mask';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { recordJobEvent } from '@/lib/email/ops-telemetry';
import { requireTicketAndReason } from '@/lib/email/support-attachments';
import { processVerificationJob } from '@/lib/email/verification-jobs';

export const dynamic = 'force-dynamic';

/**
 * Applies one fix from the allowed list (lib/email/admin/fixes.ts) to one item in one workspace.
 * Needs the support.fix permission, a fresh MFA step-up, a ticket id and a reason. Never starts sending.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const validWs = isValidUuid(id);

  return withAdminAction(
    {
      perm: 'support.fix',
      action: 'admin.workspace.fix',
      workspaceId: validWs ? id : null,
      stepUp: true,
      req: request,
    },
    async (_opsDb, publicDb, adminCtx) => {
      if (!validWs) {
        throw new AdminAuthError(400, 'INVALID_ID', 'Invalid workspace ID format');
      }
      let body: Record<string, any> = {};
      try {
        body = await request.json();
      } catch {
        throw new AdminAuthError(400, 'INVALID_JSON', 'Invalid JSON payload');
      }
      const { ticketId, reason } = requireTicketAndReason(body);
      if (!isAdminFixAction(body.action)) {
        throw new AdminAuthError(400, 'UNKNOWN_FIX', 'That fix is not on the allowed list');
      }
      const targetId = typeof body.targetId === 'string' ? body.targetId : '';
      if (!isValidUuid(targetId)) {
        throw new AdminAuthError(400, 'INVALID_TARGET', 'Invalid target ID format');
      }

      let outcome;
      try {
        outcome = await runAdminFix(publicDb as any, id, body.action, targetId, {
          advanceVerificationJob: processVerificationJob,
        });
      } catch (err) {
        if (err instanceof AdminFixError) {
          throw new AdminAuthError(err.status, err.code, err.message);
        }
        throw err;
      }

      if (outcome.changed) {
        await recordJobEvent({
          workspaceId: id,
          queue: 'admin_support',
          jobId: targetId,
          state: `admin_${outcome.action.replace('.', '_')}`,
          workerId: adminCtx.email,
          errorMessage: `${outcome.message} (${ticketId})`,
        }).catch(() => {});
      }

      return {
        workspaceId: id,
        ticketId,
        reason,
        before: { action: outcome.action, target_id: targetId, row: outcome.before },
        after: { action: outcome.action, target_id: targetId, changed: outcome.changed, row: outcome.after },
        result: { fix: { action: outcome.action, targetId, changed: outcome.changed, message: outcome.message } },
      };
    }
  );
}
