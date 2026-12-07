import { NextRequest } from 'next/server';
import { AdminAuthError } from '@/lib/email/admin/auth';
import { isValidUuid } from '@/lib/email/admin/mask';
import { withAdminAction } from '@/lib/email/admin/withAdminAction';
import { reconcileSubscription } from '@/lib/email/billing/sync';
import { requireTicketAndReason } from '@/lib/email/support-attachments';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const validWs = isValidUuid(id);

  return withAdminAction(
    {
      perm: 'billing.sync',
      action: 'admin.billing.reconcile',
      workspaceId: validWs ? id : null,
      stepUp: true,
      req: request,
    },
    async (_opsDb, publicDb) => {
      if (!validWs) {
        throw new AdminAuthError(400, 'INVALID_ID', 'Invalid workspace ID format');
      }

      let rawBody: Record<string, any> = {};
      try {
        rawBody = await request.json();
      } catch {
        throw new AdminAuthError(400, 'INVALID_JSON', 'Invalid JSON payload');
      }
      const { ticketId, reason } = requireTicketAndReason(rawBody);

      const { data: beforeSub } = await publicDb
        .from('workspace_subscriptions')
        .select('plan_slug, subscription_status, razorpay_subscription_id, current_period_end, cancel_at_cycle_end')
        .eq('workspace_id', id)
        .maybeSingle();

      const reconciled = await reconcileSubscription(id);

      const { data: afterSub } = await publicDb
        .from('workspace_subscriptions')
        .select('plan_slug, subscription_status, razorpay_subscription_id, current_period_end, cancel_at_cycle_end')
        .eq('workspace_id', id)
        .maybeSingle();

      return {
        workspaceId: id,
        ticketId,
        reason,
        before: beforeSub || null,
        after: afterSub || reconciled,
        result: {
          reconciled,
          subscription: afterSub || null,
        },
      };
    }
  );
}
