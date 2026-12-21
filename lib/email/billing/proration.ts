import { createAdminClient } from '@/lib/email/supabase/admin';
import { BILLING_PLANS, BillingPlanConfig, BillingPlanSlug } from './plans';
import { SubscriptionStatus, hasUnexpiredPaidPeriod } from './quotas';

export interface PlanChangePreview {
  action: 'upgrade' | 'downgrade' | 'same' | 'new';
  current_plan: BillingPlanConfig;
  target_plan: BillingPlanConfig;
  subscription_status: SubscriptionStatus;
  has_active_paid_sub: boolean;
  replaces_subscription_id: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
  total_cycle_days: number;
  days_remaining: number;
  time_remaining_ratio: number;
  monthly_emails_used: number;
  monthly_emails_max: number;
  credits_used: number;
  monthly_credits_max: number;
  usage_consumed_ratio: number;
  unused_quota_pct: number;
  effective_remaining_ratio: number;
  proration_credit_paise: number;
  existing_credit_balance_paise: number;
  target_price_paise: number;
  net_effective_cost_paise: number;
}

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, val));
}

export async function calculatePlanChangePreview(
  workspaceId: string,
  targetPlanSlug: BillingPlanSlug,
  now: Date = new Date()
): Promise<PlanChangePreview> {
  const admin = createAdminClient();
  const targetPlan = BILLING_PLANS[targetPlanSlug] || BILLING_PLANS.free;

  const monthStartIso = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0)
  ).toISOString();

  const { data: subRow } = await admin
    .from('workspace_subscriptions')
    .select('*')
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  const subStatus: SubscriptionStatus = (subRow?.subscription_status || 'free') as SubscriptionStatus;
  const hasActivePaidSub = hasUnexpiredPaidPeriod(subRow, now);
  const currentPlanSlug: BillingPlanSlug = hasActivePaidSub
    ? ((subRow?.plan_slug as BillingPlanSlug) || 'free')
    : 'free';
  const currentPlan = BILLING_PLANS[currentPlanSlug] || BILLING_PLANS.free;

  const periodStartIso = subRow?.current_period_start || monthStartIso;
  const periodEndIso = subRow?.current_period_end || null;
  const usageWindowStartIso =
    new Date(periodStartIso).getTime() > new Date(monthStartIso).getTime()
      ? periodStartIso
      : monthStartIso;

  const [quotaRes, creditRes, profileRes] = await Promise.all([
    admin
      .from('workspace_quotas')
      .select('monthly_sends_used')
      .eq('workspace_id', workspaceId)
      .maybeSingle(),
    admin
      .from('ai_credit_ledger')
      .select('credits_delta')
      .eq('workspace_id', workspaceId)
      .eq('status', 'settled')
      .lt('credits_delta', 0)
      .gte('created_at', usageWindowStartIso),
    admin
      .from('workspace_billing_profiles')
      .select('credit_balance_paise')
      .eq('workspace_id', workspaceId)
      .maybeSingle(),
  ]);

  const emailsUsed = Number(quotaRes.data?.monthly_sends_used || 0);
  const creditsUsed = (creditRes.data || []).reduce(
    (sum: number, row: any) => sum + Math.max(0, -Number(row.credits_delta || 0)),
    0
  );
  const existingCreditBalancePaise = Math.max(0, Number(profileRes.data?.credit_balance_paise || 0));

  let timeRemainingRatio = 0;
  let daysRemaining = 0;
  let totalCycleDays = 30;

  if (hasActivePaidSub && subRow?.current_period_start && subRow?.current_period_end) {
    const startMs = new Date(subRow.current_period_start).getTime();
    const endMs = new Date(subRow.current_period_end).getTime();
    const nowMs = now.getTime();
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      totalCycleDays = Math.max(1, Math.round((endMs - startMs) / 86_400_000));
      const remainingMs = Math.max(0, endMs - nowMs);
      daysRemaining = Math.max(0, Math.ceil(remainingMs / 86_400_000));
      timeRemainingRatio = clamp(remainingMs / (endMs - startMs), 0, 1);
    }
  } else if (hasActivePaidSub && currentPlan.rank > 0) {
    // Fallback if Razorpay has not populated period timestamps yet (freshly authenticated)
    timeRemainingRatio = 1;
    daysRemaining = 30;
  }

  const emailRatio =
    currentPlan.maxMonthlyEmails > 0 ? emailsUsed / currentPlan.maxMonthlyEmails : 0;
  const creditRatio =
    currentPlan.monthlyCredits > 0 ? creditsUsed / Math.max(1, currentPlan.monthlyCredits) : 0;
  const usageConsumedRatio = clamp(Math.max(emailRatio, creditRatio), 0, 1);
  const unusedQuotaPct = Math.round(Math.max(0, 1 - usageConsumedRatio) * 100);

  const effectiveRemainingRatio = hasActivePaidSub
    ? Math.min(timeRemainingRatio, Math.max(0, 1 - usageConsumedRatio))
    : 0;

  const prorationCreditPaise = hasActivePaidSub
    ? Math.floor(currentPlan.pricePaise * effectiveRemainingRatio)
    : 0;

  let action: PlanChangePreview['action'] = 'new';
  if (!hasActivePaidSub || currentPlan.slug === 'free') {
    action = targetPlan.slug === 'free' ? 'same' : 'new';
  } else if (targetPlan.rank > currentPlan.rank) {
    action = 'upgrade';
  } else if (targetPlan.rank < currentPlan.rank) {
    action = 'downgrade';
  } else {
    action = 'same';
  }

  return {
    action,
    current_plan: currentPlan,
    target_plan: targetPlan,
    subscription_status: subStatus,
    has_active_paid_sub: hasActivePaidSub,
    replaces_subscription_id:
      hasActivePaidSub && action === 'upgrade' ? subRow?.razorpay_subscription_id || null : null,
    current_period_start: subRow?.current_period_start || null,
    current_period_end: periodEndIso,
    total_cycle_days: totalCycleDays,
    days_remaining: daysRemaining,
    time_remaining_ratio: Number(timeRemainingRatio.toFixed(4)),
    monthly_emails_used: emailsUsed,
    monthly_emails_max: currentPlan.maxMonthlyEmails,
    credits_used: creditsUsed,
    monthly_credits_max: currentPlan.monthlyCredits,
    usage_consumed_ratio: Number(usageConsumedRatio.toFixed(4)),
    unused_quota_pct: unusedQuotaPct,
    effective_remaining_ratio: Number(effectiveRemainingRatio.toFixed(4)),
    proration_credit_paise: prorationCreditPaise,
    existing_credit_balance_paise: existingCreditBalancePaise,
    target_price_paise: targetPlan.pricePaise,
    net_effective_cost_paise: Math.max(0, targetPlan.pricePaise - prorationCreditPaise),
  };
}
