/**
 * The scheduled part of plan credits (email cron tick):
 *  - workspaces that aren't paying get their monthly top-up on their own date;
 *  - a paying workspace whose period has ended with no renewal recorded is checked with Razorpay, so a
 *    missed webhook doesn't leave it without its credits and sends.
 */
import { createAdminClient } from '@/lib/email/supabase/admin';
import { acquireWorkerLock } from '@/lib/email/worker-lock';
import { planFor } from '@/lib/platform/plan';
import { billingPeriod } from '@/lib/platform/plan-period';
import { SLUG_OF_TIER } from '@/lib/platform/plan-limits';
import { allowanceWindow, isPaidSubscription, type CycleSubscription } from './cycle';
import { SUBSCRIPTION_CYCLE_COLUMNS, topUpUnpaidPlan } from './plan-credits';
import { reconcileSubscription } from './sync';

const HOUR = 3_600_000;

export async function runBillingCycleUpkeep(
  admin: ReturnType<typeof createAdminClient>,
  opts: { deadlineMs?: number; limit?: number } = {}
): Promise<{ topped_up: number; checked_renewals: number; errors: number }> {
  const out = { topped_up: 0, checked_renewals: 0, errors: 0 };
  const late = () => Boolean(opts.deadlineMs && Date.now() >= opts.deadlineMs);
  const now = new Date();

  const { data: due } = await admin
    .from('workspace_ai_credits')
    .select('workspace_id')
    .lte('next_monthly_reset_at', now.toISOString())
    .order('next_monthly_reset_at', { ascending: true })
    .limit(opts.limit ?? 25);

  for (const row of (due || []) as Array<{ workspace_id: string }>) {
    if (late()) break;
    try {
      const id = row.workspace_id;
      const [{ data: sub }, { data: ws }] = await Promise.all([
        admin.from('workspace_subscriptions').select(SUBSCRIPTION_CYCLE_COLUMNS).eq('workspace_id', id).maybeSingle(),
        admin.from('workspaces').select('created_at').eq('id', id).maybeSingle(),
      ]);
      const s = sub as CycleSubscription | null;
      const createdAt = (ws as any)?.created_at;
      const plan = await planFor(id);
      // A plan set by ScalePods doesn't come from a payment, so it is topped up like Free.
      const paying = isPaidSubscription(s, now) && plan.source !== 'developer';
      let next: Date;
      if (paying) {
        // Credits come with the renewal: just look again then.
        const end = allowanceWindow(s, createdAt, now).end;
        next = end.getTime() > now.getTime() ? end : new Date(now.getTime() + HOUR);
      } else {
        if (await topUpUnpaidPlan(id, SLUG_OF_TIER[plan.tier], admin)) out.topped_up++;
        next = billingPeriod(createdAt, now).next;
      }
      await admin.from('workspace_ai_credits').update({ next_monthly_reset_at: next.toISOString() }).eq('workspace_id', id);
    } catch (e: any) {
      out.errors++;
      console.error('[billing/upkeep] top-up:', row.workspace_id, e?.message || e);
    }
  }

  const { data: stale } = await admin
    .from('workspace_subscriptions')
    .select('workspace_id')
    .in('subscription_status', ['active', 'authenticated', 'pending'])
    .not('razorpay_subscription_id', 'is', null)
    .lt('current_period_end', new Date(now.getTime() - HOUR).toISOString())
    .limit(5);

  for (const row of (stale || []) as Array<{ workspace_id: string }>) {
    if (late()) break;
    // At most once an hour per workspace; the lock is left to run out on purpose.
    const lock = await acquireWorkerLock(admin as any, `billing_sync:${row.workspace_id}`, 3600);
    if (!lock.acquired) continue;
    try {
      await reconcileSubscription(row.workspace_id);
      out.checked_renewals++;
    } catch (e: any) {
      out.errors++;
      console.error('[billing/upkeep] reconcile:', row.workspace_id, e?.message || e);
    }
  }
  return out;
}
