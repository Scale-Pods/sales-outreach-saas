import { createAdminClient } from '@/lib/email/supabase/admin';
import { BillingPlanSlug, getPlanSlugByRazorpayPlanId, getRazorpayClient } from './plans';
import { extractSafePaymentMetadata, upsertWorkspaceInvoice } from './invoices';
import { grantPaidCycle } from './plan-credits';
import { SubscriptionStatus, hasUnexpiredPaidPeriod, syncWorkspaceQuotasRow } from './quotas';
import { recordAuditLog } from '@/lib/email/audit-log';

const VALID_RZP_STATUSES = new Set<string>([
  'created',
  'authenticated',
  'active',
  'pending',
  'halted',
  'paused',
  'cancelled',
  'completed',
]);

export interface ReconcileSubscriptionResult {
  synced: boolean;
  subscription_status: SubscriptionStatus;
  plan_slug: string;
  cancel_at_cycle_end: boolean;
  backfilled_invoices: number;
  razorpay_subscription_id: string | null;
}

/**
 * Authoritatively reconciles a workspace's `workspace_subscriptions`, `workspace_invoices`,
 * and `workspace_quotas` directly from the Razorpay Subscriptions & Invoices API.
 */
export async function reconcileSubscription(
  workspaceId: string
): Promise<ReconcileSubscriptionResult> {
  const admin = createAdminClient();
  const { data: subRow } = await admin
    .from('workspace_subscriptions')
    .select('*')
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  if (!subRow?.razorpay_subscription_id) {
    return {
      synced: false,
      subscription_status: (subRow?.subscription_status as SubscriptionStatus) || 'free',
      plan_slug: subRow?.plan_slug || 'free',
      cancel_at_cycle_end: Boolean(subRow?.cancel_at_cycle_end),
      backfilled_invoices: 0,
      razorpay_subscription_id: null,
    };
  }

  const razorpay = getRazorpayClient();
  const fetched: any = await razorpay.subscriptions.fetch(subRow.razorpay_subscription_id);

  if (
    fetched?.notes?.app !== 'sales_saas' ||
    fetched?.notes?.workspace_id !== workspaceId
  ) {
    const err: any = new Error('Subscription isolation check failed.');
    err.statusCode = 403;
    throw err;
  }

  const nextStatus: SubscriptionStatus = VALID_RZP_STATUSES.has(fetched?.status)
    ? (fetched.status as SubscriptionStatus)
    : subRow.subscription_status;

  const nextPlanId = fetched?.plan_id ? String(fetched.plan_id) : subRow.razorpay_plan_id;
  const rawPlanSlug = getPlanSlugByRazorpayPlanId(nextPlanId);
  const resolvedPlanSlug: BillingPlanSlug =
    rawPlanSlug !== 'free' ? rawPlanSlug : ((subRow.plan_slug as BillingPlanSlug) || 'free');
  const periodStart = fetched?.current_start
    ? new Date(Number(fetched.current_start) * 1000).toISOString()
    : subRow.current_period_start;
  const endedOrEndTs = fetched?.ended_at || fetched?.current_end;
  const periodEnd = endedOrEndTs
    ? new Date(Number(endedOrEndTs) * 1000).toISOString()
    : subRow.current_period_end;

  const hasPaidPeriod = hasUnexpiredPaidPeriod({
    plan_slug: resolvedPlanSlug,
    subscription_status: nextStatus,
    current_period_end: periodEnd,
  });
  const nextPlanSlug: BillingPlanSlug =
    nextStatus === 'cancelled' && !hasPaidPeriod ? 'free' : resolvedPlanSlug;

  const cancelAtCycleEnd =
    (nextStatus === 'cancelled' && hasPaidPeriod) ||
    (nextStatus !== 'cancelled' && Boolean(fetched?.ended_at || subRow.cancel_at_cycle_end));
  const autopayEnabled =
    ['active', 'authenticated', 'pending'].includes(nextStatus) && !cancelAtCycleEnd;

  const effectiveSlug = hasPaidPeriod ? nextPlanSlug : 'free';

  let paymentMethodUpdates: Record<string, any> = {};
  let backfilledCount = 0;
  let currentPeriodPaid = false;
  try {
    const invRes: any = await razorpay.invoices.all({
      subscription_id: subRow.razorpay_subscription_id,
      count: 5,
    } as any);
    const items: any[] = Array.isArray(invRes?.items) ? invRes.items : [];
    for (const inv of items) {
      if (inv.status === 'paid') {
        if (Number(inv.billing_end || 0) * 1000 > Date.now()) currentPeriodPaid = true;
        await upsertWorkspaceInvoice({
          workspaceId,
          planSlug: rawPlanSlug !== 'free' ? rawPlanSlug : subRow.plan_slug,
          razorpayInvoiceId: inv.id,
          razorpayPaymentId: inv.payment_id || null,
          totalPaise: typeof inv.amount_paid === 'number' ? inv.amount_paid : inv.amount,
          status: 'paid',
          hostedUrl: inv.short_url || fetched?.short_url || null,
          issuedAtIso: inv.paid_at
            ? new Date(Number(inv.paid_at) * 1000).toISOString()
            : undefined,
        });
        backfilledCount++;
        if (!paymentMethodUpdates.payment_method_type && inv.payment_id) {
          try {
            const p: any = await razorpay.payments.fetch(inv.payment_id);
            const meta = extractSafePaymentMetadata(p);
            if (meta.payment_method_type) {
              paymentMethodUpdates = {
                payment_method_type: meta.payment_method_type,
                payment_method_label: meta.payment_method_label,
              };
            }
          } catch {
            // ignore individual payment fetch failures
          }
        }
      }
    }
  } catch {
    // ignore if invoices endpoint returns empty or unavailable in sandbox
  }

  if (backfilledCount === 0 && Number(fetched?.paid_count || 0) > 0) {
    const { count: existingInvCount } = await admin
      .from('workspace_invoices')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId);
    if ((existingInvCount || 0) === 0) {
      const reconciledSlug = rawPlanSlug !== 'free' ? rawPlanSlug : subRow.plan_slug;
      await upsertWorkspaceInvoice({
        workspaceId,
        planSlug: reconciledSlug,
        razorpayInvoiceId: `sync_${subRow.razorpay_subscription_id}_1`,
        status: 'paid',
        hostedUrl: fetched?.short_url || null,
        issuedAtIso: fetched?.current_start
          ? new Date(Number(fetched.current_start) * 1000).toISOString()
          : new Date().toISOString(),
      });
    }
  }

  await admin
    .from('workspace_subscriptions')
    .update({
      plan_slug: nextPlanSlug,
      subscription_status: nextStatus,
      razorpay_plan_id: nextPlanId,
      current_period_start: periodStart,
      current_period_end: periodEnd,
      cancel_at_cycle_end: cancelAtCycleEnd,
      scheduled_plan_slug:
        nextStatus === 'cancelled' || subRow.scheduled_plan_slug === nextPlanSlug ? null : subRow.scheduled_plan_slug,
      autopay_enabled: autopayEnabled,
      retry_count: nextStatus === 'active' ? 0 : subRow.retry_count || 0,
      razorpay_short_url: fetched?.short_url || subRow.razorpay_short_url || null,
      ...paymentMethodUpdates,
      last_payment_error:
        nextStatus === 'active' || nextStatus === 'authenticated'
          ? null
          : subRow.last_payment_error,
      updated_at: new Date().toISOString(),
    })
    .eq('workspace_id', workspaceId);

  await syncWorkspaceQuotasRow(workspaceId, effectiveSlug);

  // Covers a renewal whose webhook never arrived.
  if (nextStatus === 'active' && currentPeriodPaid && fetched?.current_start) {
    await grantPaidCycle(
      {
        workspaceId,
        planSlug: resolvedPlanSlug,
        subscriptionId: subRow.razorpay_subscription_id,
        periodStart: new Date(Number(fetched.current_start) * 1000),
        periodEnd: fetched?.current_end ? new Date(Number(fetched.current_end) * 1000) : null,
      },
      admin
    );
  }

  return {
    synced: true,
    subscription_status: nextStatus,
    plan_slug: nextPlanSlug,
    cancel_at_cycle_end: cancelAtCycleEnd,
    backfilled_invoices: backfilledCount,
    razorpay_subscription_id: subRow.razorpay_subscription_id,
  };
}

export async function creditWorkspaceBillingLedger(
  workspaceId: string,
  creditDeltaPaise: number
): Promise<void> {
  const safeDelta = Math.max(0, Math.round(creditDeltaPaise));
  if (safeDelta <= 0) return;

  const admin = createAdminClient();
  const { data: existing } = await admin
    .from('workspace_billing_profiles')
    .select('workspace_id, credit_balance_paise')
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  const nextBalance = Math.max(0, Number(existing?.credit_balance_paise || 0)) + safeDelta;
  await admin
    .from('workspace_billing_profiles')
    .upsert(
      {
        workspace_id: workspaceId,
        credit_balance_paise: nextBalance,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'workspace_id' }
    );
}

/**
 * Cancels the superseded subscription immediately inside Razorpay so an upgraded workspace
 * is never double-billed, and records any proration credit in the workspace ledger.
 */
export async function finalizeReplacedSubscription(params: {
  workspaceId: string;
  oldSubscriptionId: string | null | undefined;
  newSubscriptionId: string;
  prorationCreditPaise?: number;
  actorUserId?: string;
  actorEmail?: string;
}): Promise<void> {
  const oldId = (params.oldSubscriptionId || '').trim();
  if (!oldId || oldId === params.newSubscriptionId) return;

  const admin = createAdminClient();
  const { data: existingReplaceAudit } = await admin
    .from('audit_logs')
    .select('id')
    .eq('workspace_id', params.workspaceId)
    .eq('action', 'billing.subscription_replaced')
    .eq('resource_id', params.newSubscriptionId)
    .limit(1)
    .maybeSingle();

  if (existingReplaceAudit) {
    return;
  }

  try {
    const razorpay = getRazorpayClient();
    await razorpay.subscriptions.cancel(oldId, false);
  } catch (err: any) {
    // Already cancelled or synthetic test ID — log cleanly without blocking activation
    console.warn('[billing/sync] Could not cancel superseded subscription:', oldId, err?.message || err);
  }

  if (params.prorationCreditPaise && params.prorationCreditPaise > 0) {
    await creditWorkspaceBillingLedger(params.workspaceId, params.prorationCreditPaise);
  }

  await recordAuditLog({
    workspaceId: params.workspaceId,
    actorUserId: params.actorUserId,
    actorEmail: params.actorEmail,
    action: 'billing.subscription_replaced',
    resourceType: 'workspace_subscription',
    resourceId: params.newSubscriptionId,
    metadata: {
      replaced_subscription_id: oldId,
      proration_credit_paise: Math.max(0, Math.round(params.prorationCreditPaise || 0)),
    },
  });
}
