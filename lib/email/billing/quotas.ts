import { syncWorkspaceAiCreditAllowance } from '@/lib/credits/charge';
import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { BILLING_PLANS, BillingPlanConfig, BillingPlanSlug } from './plans';
import { formatQuotaLimit, isUnlimitedQuota } from './format';
import { allowanceWindow, cycleRollover, type CycleSubscription } from './cycle';

export type SubscriptionStatus =
  | 'free'
  | 'created'
  | 'authenticated'
  | 'active'
  | 'pending'
  | 'halted'
  | 'paused'
  | 'cancelled'
  | 'completed';

export type PlanFeatureKey = 'ai_reply_copilot' | 'sales_crm' | 'webhooks_api';

export interface WorkspaceSubscriptionRecord {
  workspace_id: string;
  plan_slug: BillingPlanSlug;
  subscription_status: SubscriptionStatus;
  razorpay_customer_id: string | null;
  razorpay_subscription_id: string | null;
  razorpay_plan_id: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at_cycle_end: boolean;
  scheduled_plan_slug: BillingPlanSlug | null;
  payment_method_type: string | null;
  payment_method_label: string | null;
  autopay_enabled: boolean;
  retry_count: number;
  razorpay_short_url: string | null;
  last_payment_error: string | null;
  updated_at: string;
}

export interface WorkspaceEntitlements {
  workspace_id: string;
  plan: BillingPlanConfig;
  effective_plan: BillingPlanConfig;
  subscription: WorkspaceSubscriptionRecord;
  is_grace_period: boolean;
  is_halted: boolean;
  usage: {
    inboxes_used: number;
    inboxes_max: number;
    active_leads_used: number;
    active_leads_max: number;
    monthly_emails_used: number;
    monthly_emails_max: number;
  };
  over_limit_inboxes: {
    is_over_limit: boolean;
    active_count: number;
    allowed_count: number;
    paused_account_ids: string[];
    paused_emails: string[];
  };
  features: {
    ai_unibox_triage: boolean;
    ai_reply_copilot: boolean;
    sales_crm: boolean;
    webhooks_api: boolean;
    priority_support: boolean;
  };
}

const ENTITLED_STATUSES = new Set<SubscriptionStatus>(['active', 'authenticated', 'pending']);

/**
 * Returns true when a workspace still has paid-period entitlement:
 * either an active/authenticated/pending subscription, or a cancelled
 * subscription whose already-paid billing cycle has not yet ended.
 */
export function hasUnexpiredPaidPeriod(
  sub: {
    plan_slug?: string | null;
    subscription_status?: string | null;
    current_period_end?: string | null;
  } | null | undefined,
  now: Date = new Date()
): boolean {
  if (!sub) return false;
  const planSlug = sub.plan_slug || 'free';
  if (planSlug === 'free') return false;
  const status = (sub.subscription_status || 'free') as SubscriptionStatus;
  if (ENTITLED_STATUSES.has(status)) return true;
  if (status === 'cancelled' && sub.current_period_end) {
    const endMs = new Date(sub.current_period_end).getTime();
    return Number.isFinite(endMs) && endMs > now.getTime();
  }
  return false;
}

export interface SendCycleRow {
  monthly_sends_used: number;
  cycle_resets_at: string;
}

/**
 * Starts the monthly send counter again when the workspace's billing period has moved on: at the plan's
 * renewal for a paying workspace, on the account's monthly anniversary otherwise. Never on the 1st as such.
 */
export async function applySendCycle<T extends SendCycleRow>(
  admin: ReturnType<typeof createAdminClient>,
  workspaceId: string,
  sub: CycleSubscription | null,
  row: T,
  now: Date = new Date()
): Promise<T> {
  let createdAt: string | null = null;
  if (!allowanceWindow(sub, null, now).paid) {
    const { data } = await admin.from('workspaces').select('created_at').eq('id', workspaceId).maybeSingle();
    createdAt = (data as any)?.created_at ?? null;
  }
  const next = cycleRollover(allowanceWindow(sub, createdAt, now), row.cycle_resets_at, now);
  if (!next) return row;
  const patch = {
    cycle_resets_at: next.resetsAt,
    ...(next.reset ? { monthly_sends_used: 0 } : {}),
    updated_at: now.toISOString(),
  };
  // Only if nobody else has moved it in the meantime.
  await admin.from('workspace_quotas').update(patch).eq('workspace_id', workspaceId).eq('cycle_resets_at', row.cycle_resets_at);
  return { ...row, ...patch };
}

export async function syncWorkspaceQuotasRow(
  workspaceId: string,
  effectiveSlug: BillingPlanSlug
): Promise<void> {
  const plan = BILLING_PLANS[effectiveSlug] || BILLING_PLANS.free;
  const admin = createAdminClient();
  const tierMap: Record<BillingPlanSlug, 'free' | 'starter' | 'growth' | 'scale'> = {
    free: 'free',
    basic_monthly: 'starter',
    pro_monthly: 'growth',
    enterprise_monthly: 'scale',
  };

  await admin
    .from('workspace_quotas')
    .upsert(
      {
        workspace_id: workspaceId,
        plan_tier: tierMap[plan.slug],
        max_email_accounts: plan.maxInboxes === -1 ? 999999 : plan.maxInboxes,
        max_active_leads: plan.maxActiveLeads,
        max_monthly_sends: plan.maxMonthlyEmails,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'workspace_id' }
    );

  // Plan credits (AI, lead generation, email checks) follow the plan too.
  await syncWorkspaceAiCreditAllowance(workspaceId, plan.slug, admin);
}

export async function getWorkspaceEntitlements(
  workspaceId: string
): Promise<WorkspaceEntitlements> {
  const admin = createAdminClient();
  const now = new Date();

  const [subRes, inboxRes, leadRes, quotaRes, overrideRes] = await Promise.all([
    admin
      .from('workspace_subscriptions')
      .select('*')
      .eq('workspace_id', workspaceId)
      .maybeSingle(),
    admin
      .from('email_accounts')
      .select('id, email, created_at')
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true }),
    admin
      .from('leads')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId),
    admin
      .from('workspace_quotas')
      .select('monthly_sends_used, cycle_resets_at')
      .eq('workspace_id', workspaceId)
      .maybeSingle(),
    admin
      .schema('ops')
      .from('admin_entitlement_overrides')
      .select('id, plan_tier, expires_at, reason')
      .eq('workspace_id', workspaceId)
      .gt('expires_at', now.toISOString())
      .order('expires_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const { last_webhook_event_at: _omitWebhookTs, ...safeSubRow } = (subRes.data || {}) as Record<string, any>;

  const subscription: WorkspaceSubscriptionRecord = {
    workspace_id: workspaceId,
    plan_slug: 'free',
    subscription_status: 'free',
    razorpay_customer_id: null,
    razorpay_subscription_id: null,
    razorpay_plan_id: null,
    current_period_start: null,
    current_period_end: null,
    cancel_at_cycle_end: false,
    scheduled_plan_slug: null,
    payment_method_type: null,
    payment_method_label: null,
    autopay_enabled: true,
    retry_count: 0,
    razorpay_short_url: null,
    last_payment_error: null,
    updated_at: now.toISOString(),
    ...safeSubRow,
  };

  const subscribedPlan = BILLING_PLANS[subscription.plan_slug] || BILLING_PLANS.free;
  const hasPaidEntitlement = hasUnexpiredPaidPeriod(subscription, now);
  const baseEffectivePlan = hasPaidEntitlement ? subscribedPlan : BILLING_PLANS.free;
  const activeOverride = overrideRes?.data;
  const overridePlan =
    activeOverride?.plan_tier && BILLING_PLANS[activeOverride.plan_tier as BillingPlanSlug]
      ? BILLING_PLANS[activeOverride.plan_tier as BillingPlanSlug]
      : null;
  const effectivePlan = overridePlan || baseEffectivePlan;

  const sends = quotaRes.data ? await applySendCycle(admin, workspaceId, subRes.data as CycleSubscription | null, quotaRes.data as SendCycleRow) : null;

  const inboxRows = (inboxRes.data || []) as Array<{ id: string; email: string }>;
  const inboxesUsed = inboxRows.length;
  const pausedAccounts =
    !isUnlimitedQuota(effectivePlan.maxInboxes) && inboxesUsed > effectivePlan.maxInboxes
      ? inboxRows.slice(effectivePlan.maxInboxes)
      : [];

  return {
    workspace_id: workspaceId,
    plan: subscribedPlan,
    effective_plan: effectivePlan,
    subscription,
    is_grace_period: subscription.subscription_status === 'pending',
    is_halted: subscription.subscription_status === 'halted',
    usage: {
      inboxes_used: inboxesUsed,
      inboxes_max: effectivePlan.maxInboxes,
      active_leads_used: leadRes.count || 0,
      active_leads_max: effectivePlan.maxActiveLeads,
      monthly_emails_used: Number(sends?.monthly_sends_used || 0),
      monthly_emails_max: effectivePlan.maxMonthlyEmails,
    },
    over_limit_inboxes: {
      is_over_limit: pausedAccounts.length > 0,
      active_count: inboxesUsed,
      allowed_count: effectivePlan.maxInboxes,
      paused_account_ids: pausedAccounts.map((a) => a.id),
      paused_emails: pausedAccounts.map((a) => a.email),
    },
    features: {
      ai_unibox_triage: effectivePlan.features.aiUniboxTriage,
      ai_reply_copilot: effectivePlan.features.aiReplyCopilot,
      sales_crm: effectivePlan.features.salesCrm,
      webhooks_api: effectivePlan.features.webhooksApi,
      priority_support: effectivePlan.features.prioritySupport,
    },
  };
}

export async function assertCanAddInbox(workspaceId: string): Promise<void> {
  const ent = await getWorkspaceEntitlements(workspaceId);
  if (
    !isUnlimitedQuota(ent.usage.inboxes_max) &&
    ent.usage.inboxes_used >= ent.usage.inboxes_max
  ) {
    const err: any = new Error(
      `Plan limit reached: ${ent.usage.inboxes_used}/${formatQuotaLimit(ent.usage.inboxes_max)} inboxes on ${ent.effective_plan.name}. Upgrade your plan to connect more inboxes.`
    );
    err.statusCode = 402;
    err.code = 'PLAN_LIMIT_EXCEEDED';
    throw err;
  }
}

export async function assertCanImportLeads(
  workspaceId: string,
  netNewCount: number
): Promise<{ allowed: boolean; code?: 'PLAN_LIMIT_EXCEEDED'; error?: string }> {
  const ent = await getWorkspaceEntitlements(workspaceId);
  if (isUnlimitedQuota(ent.usage.active_leads_max)) {
    return { allowed: true };
  }
  const projected = ent.usage.active_leads_used + Math.max(0, netNewCount);
  if (projected > ent.usage.active_leads_max) {
    return {
      allowed: false,
      code: 'PLAN_LIMIT_EXCEEDED',
      error: `Plan limit reached: importing ${netNewCount} leads would reach ${projected}/${formatQuotaLimit(ent.usage.active_leads_max)} active leads on ${ent.effective_plan.name}.`,
    };
  }
  return { allowed: true };
}

export async function canDispatchForWorkspace(
  workspaceId: string,
  preloaded?: WorkspaceEntitlements | Promise<WorkspaceEntitlements>
): Promise<{ allowed: boolean; code?: string; reason?: string }> {
  const ent = await (preloaded ?? getWorkspaceEntitlements(workspaceId));
  if (ent.subscription.subscription_status === 'halted') {
    return {
      allowed: false,
      code: 'SUBSCRIPTION_HALTED',
      reason: 'Subscription payment halted — update payment method in Billing to resume sending.',
    };
  }
  if (
    !isUnlimitedQuota(ent.usage.monthly_emails_max) &&
    ent.usage.monthly_emails_used >= ent.usage.monthly_emails_max
  ) {
    return {
      allowed: false,
      code: 'PLAN_LIMIT_EXCEEDED',
      reason: `Monthly email limit reached (${ent.usage.monthly_emails_used}/${formatQuotaLimit(ent.usage.monthly_emails_max)}) on ${ent.effective_plan.name}.`,
    };
  }
  return { allowed: true };
}

/**
 * Returns null if all workspace inboxes are within plan limits, or the oldest allowed IDs + paused IDs when over limit.
 */
export async function getDispatchInboxPolicyForWorkspace(
  workspaceId: string,
  preloaded?: WorkspaceEntitlements | Promise<WorkspaceEntitlements>
): Promise<{
  allowedAccountIds: Set<string> | null;
  pausedAccountIds: Set<string>;
  pausedEmails: string[];
  maxInboxes: number;
}> {
  const ent = await (preloaded ?? getWorkspaceEntitlements(workspaceId));
  const maxInboxes = ent.usage.inboxes_max;
  if (isUnlimitedQuota(maxInboxes) || !ent.over_limit_inboxes.is_over_limit) {
    return {
      allowedAccountIds: null,
      pausedAccountIds: new Set<string>(),
      pausedEmails: [],
      maxInboxes,
    };
  }

  const admin = createAdminClient();
  const { data: rows } = await admin
    .from('email_accounts')
    .select('id, email')
    .eq('workspace_id', workspaceId)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true });

  const all = (rows || []) as Array<{ id: string; email: string }>;
  const allowed = all.slice(0, maxInboxes);
  const paused = all.slice(maxInboxes);

  return {
    allowedAccountIds: new Set(allowed.map((a) => a.id)),
    pausedAccountIds: new Set(paused.map((a) => a.id)),
    pausedEmails: paused.map((a) => a.email),
    maxInboxes,
  };
}

const FEATURE_LABELS: Record<PlanFeatureKey, string> = {
  ai_reply_copilot: 'AI Reply Copilot & Composer',
  sales_crm: 'Built-in Sales CRM Pipeline',
  webhooks_api: 'Outgoing Webhooks & API',
};

export async function requirePlanFeature(
  workspaceId: string,
  feature: PlanFeatureKey
): Promise<NextResponse | null> {
  const ent = await getWorkspaceEntitlements(workspaceId);
  if (ent.features[feature]) {
    return null;
  }

  return NextResponse.json(
    {
      success: false,
      code: 'FEATURE_NOT_IN_PLAN',
      feature,
      current_plan: ent.effective_plan.slug,
      required_plan: 'pro_monthly',
      error: `${FEATURE_LABELS[feature]} requires the Growth or Enterprise plan (currently on ${ent.effective_plan.name}). Upgrade in Billing & Plans to unlock.`,
    },
    { status: 403 }
  );
}
