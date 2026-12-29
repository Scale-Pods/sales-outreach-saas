/**
 * Plan credits (migration 085). A paid renewal adds the plan's monthly credits to the balance. A workspace
 * that isn't paying is topped up to its plan's credits once a month, from the day the account was created.
 */
import { createAdminClient } from '@/lib/email/supabase/admin';
import { monthlyCreditsForPlan } from '@/lib/credits/pricing';
import { allowanceWindow, isPaidSubscription, paidCycleKey, type CycleSubscription } from './cycle';

type Admin = ReturnType<typeof createAdminClient>;

/** True when the database function isn't there yet (migration 085 not run). */
export const isMissingFunction = (error: any) =>
  error?.code === 'PGRST202' || error?.code === '42883' || /could not find the function|does not exist/i.test(String(error?.message || ''));

export const SUBSCRIPTION_CYCLE_COLUMNS =
  'plan_slug, subscription_status, razorpay_subscription_id, current_period_start, current_period_end';

async function grant(admin: Admin, args: Record<string, unknown>): Promise<boolean> {
  const { data, error } = await admin.rpc('grant_ai_plan_cycle', args);
  if (error) {
    if (isMissingFunction(error)) {
      console.warn('[plan-credits] grant_ai_plan_cycle is missing: run migration 085.');
      return false;
    }
    throw new Error(`Could not add the plan's credits: ${String(error.message).slice(0, 160)}`);
  }
  return Boolean((data as any)?.granted);
}

/** Adds one paid billing period's credits (once per subscription and period). */
export async function grantPaidCycle(
  p: { workspaceId: string; planSlug: string; subscriptionId: string; periodStart: Date; periodEnd: Date | null },
  admin: Admin = createAdminClient()
): Promise<boolean> {
  if (!p.planSlug || p.planSlug === 'free' || !p.subscriptionId || !Number.isFinite(p.periodStart.getTime())) return false;
  return grant(admin, {
    p_workspace_id: p.workspaceId,
    p_cycle_key: paidCycleKey(p.subscriptionId, p.periodStart),
    p_credits: monthlyCreditsForPlan(p.planSlug),
    p_plan_key: p.planSlug,
    p_period_end: p.periodEnd && Number.isFinite(p.periodEnd.getTime()) ? p.periodEnd.toISOString() : null,
    p_mode: 'add',
  });
}

/**
 * Tops a workspace up to `planSlug`'s monthly credits when a subscription isn't what gives it that plan
 * (Free, or a plan set by ScalePods). Once per plan and month.
 */
export async function topUpUnpaidPlan(workspaceId: string, planSlug: string, admin: Admin = createAdminClient()): Promise<boolean> {
  const { data: sub } = await admin
    .from('workspace_subscriptions')
    .select(SUBSCRIPTION_CYCLE_COLUMNS)
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  const row = sub as CycleSubscription | null;
  if (isPaidSubscription(row) && row?.plan_slug === planSlug) return false;

  const { data: ws } = await admin.from('workspaces').select('created_at').eq('id', workspaceId).maybeSingle();
  if (!ws) return false;
  const window = allowanceWindow(null, (ws as any).created_at);
  return grant(admin, {
    p_workspace_id: workspaceId,
    p_cycle_key: `topup:${planSlug}:${Math.floor(window.start.getTime() / 1000)}`,
    p_credits: monthlyCreditsForPlan(planSlug),
    p_plan_key: planSlug,
    p_period_end: window.end.toISOString(),
    p_mode: 'topup',
  });
}
