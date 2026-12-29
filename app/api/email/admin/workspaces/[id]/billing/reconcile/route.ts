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

      // Razorpay answers "the ID could not be found" for a subscription made with other API keys
      const reconciled = await reconcileSubscription(id).catch((e: any) => {
        if (e?.statusCode === 400 && /could not be found|does not exist/i.test(String(e?.error?.description || ''))) {
          throw new AdminAuthError(
            404,
            'RAZORPAY_SUBSCRIPTION_NOT_FOUND',
            `Razorpay has no subscription ${beforeSub?.razorpay_subscription_id} under the API keys this app uses now. It was probably made with other keys (test mode, or another Razorpay account). Look it up in Razorpay in both Test and Live mode. Nothing was changed.`
          );
        }
        throw e;
      });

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
