import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import {
  BillingPlanSlug,
  getPlanSlugByRazorpayPlanId,
  getRazorpayClient,
  isPaidPlanSlug,
} from '@/lib/email/billing/plans';
import { syncWorkspaceQuotasRow } from '@/lib/email/billing/quotas';
import { grantPaidCycle } from '@/lib/email/billing/plan-credits';
import { enforceBillingRateLimit, isWorkspaceOwner } from '@/lib/email/billing/security';
import { readBoundedJson } from '@/lib/email/security';
import { extractSafePaymentMetadata, upsertWorkspaceInvoice } from '@/lib/email/billing/invoices';
import { finalizeReplacedSubscription } from '@/lib/email/billing/sync';
import { recordAuditLog } from '@/lib/email/audit-log';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request, { verifyRevocation: true });
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    if (!isWorkspaceOwner(workspace, user.id)) {
      return NextResponse.json(
        { success: false, error: 'Only the workspace owner can verify billing payments.' },
        { status: 403 }
      );
    }

    const rateLimited = await enforceBillingRateLimit('rzp_verify_sub', workspace.id, request);
    if (rateLimited) return rateLimited;

    const parsedBody = await readBoundedJson<Record<string, any>>(request, { input: {}, allowEmpty: true });
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;
    const paymentId = String(body.razorpay_payment_id || '').trim();
    const signature = String(body.razorpay_signature || '').trim();
    const submittedSubId = String(body.razorpay_subscription_id || '').trim();

    if (!paymentId || !signature) {
      return NextResponse.json(
        { success: false, error: 'razorpay_payment_id and razorpay_signature are required' },
        { status: 400 }
      );
    }

    const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
    if (!keySecret) {
      return NextResponse.json(
        { success: false, error: 'Billing verification is unavailable.' },
        { status: 503 }
      );
    }

    const admin = createAdminClient();
    const { data: subRow } = await admin
      .from('workspace_subscriptions')
      .select('*')
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    const targetSubId = submittedSubId || subRow?.razorpay_subscription_id || '';
    if (!targetSubId) {
      return NextResponse.json(
        { success: false, error: 'No pending subscription found for workspace' },
        { status: 404 }
      );
    }

    const expectedDigest = crypto
      .createHmac('sha256', keySecret)
      .update(`${paymentId}|${targetSubId}`)
      .digest('hex');

    const a = Buffer.from(signature, 'utf8');
    const b = Buffer.from(expectedDigest, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return NextResponse.json(
        { success: false, error: 'Invalid payment signature' },
        { status: 400 }
      );
    }

    // Authoritative cross-check against Razorpay API before activating
    const razorpay = getRazorpayClient();
    const fetched: any = await razorpay.subscriptions.fetch(targetSubId);
    // The Razorpay plan decides: the note written at sign-up is stale once a downgrade has taken effect.
    const chargedPlanSlug = getPlanSlugByRazorpayPlanId(fetched?.plan_id);
    const derivedPlanSlug: BillingPlanSlug =
      chargedPlanSlug === 'free' && isPaidPlanSlug(fetched?.notes?.plan_slug)
        ? (fetched.notes.plan_slug as BillingPlanSlug)
        : chargedPlanSlug;

    if (
      fetched?.notes?.app !== 'sales_saas' ||
      fetched?.notes?.workspace_id !== workspace.id ||
      derivedPlanSlug === 'free'
    ) {
      return NextResponse.json(
        { success: false, error: 'Subscription verification mismatch.' },
        { status: 400 }
      );
    }

    let payEntity: any = null;
    try {
      payEntity = await razorpay.payments.fetch(paymentId);
    } catch {
      payEntity = null;
    }

    const rzpSubStatus = String(fetched?.status || '').toLowerCase();
    // A saved payment id and signature stay valid for ever, so they must not switch a plan back on after
    // its subscription was cancelled, replaced, finished or halted.
    if (['cancelled', 'completed', 'expired', 'halted', 'paused'].includes(rzpSubStatus)) {
      return NextResponse.json(
        { success: false, code: 'SUBSCRIPTION_NOT_ACTIVE', error: 'This subscription is no longer active. No plan changes were applied.' },
        { status: 400 }
      );
    }
    const rzpPayStatus = String(payEntity?.status || '').toLowerCase();
    const isSubEntitled = rzpSubStatus === 'active' || rzpSubStatus === 'authenticated';
    const isPayHealthy = rzpPayStatus === 'captured' || rzpPayStatus === 'authorized';
    if (!isSubEntitled && !isPayHealthy) {
      return NextResponse.json(
        {
          success: false,
          code: 'PAYMENT_NOT_CONFIRMED',
          error:
            rzpPayStatus === 'failed'
              ? 'Payment failed at Razorpay. No plan changes were applied.'
              : 'Payment authorization is still pending confirmation. Click Refresh in a few seconds.',
        },
        { status: 400 }
      );
    }

    const safePaymentMeta = extractSafePaymentMetadata(payEntity);
    const nextStatus: 'authenticated' | 'active' =
      rzpSubStatus === 'active' ? 'active' : 'authenticated';
    const periodStart = fetched?.current_start
      ? new Date(Number(fetched.current_start) * 1000).toISOString()
      : subRow?.current_period_start || new Date().toISOString();
    const periodEnd = fetched?.current_end
      ? new Date(Number(fetched.current_end) * 1000).toISOString()
      : subRow?.current_period_end || null;

    const oldSubIdToReplace =
      fetched?.notes?.replaces_subscription_id ||
      (subRow?.razorpay_subscription_id && subRow.razorpay_subscription_id !== targetSubId
        ? subRow.razorpay_subscription_id
        : null);
    const prorationCreditPaise = Math.max(0, Number(fetched?.notes?.proration_credit_paise || 0));

    await admin
      .from('workspace_subscriptions')
      .upsert(
        {
          workspace_id: workspace.id,
          plan_slug: derivedPlanSlug,
          subscription_status: nextStatus,
          razorpay_customer_id:
            fetched?.customer_id || subRow?.razorpay_customer_id || null,
          razorpay_subscription_id: targetSubId,
          razorpay_plan_id: fetched?.plan_id || subRow?.razorpay_plan_id || null,
          current_period_start: periodStart,
          current_period_end: periodEnd,
          cancel_at_cycle_end: false,
          scheduled_plan_slug: null,
          autopay_enabled: true,
          retry_count: 0,
          razorpay_short_url: fetched?.short_url || subRow?.razorpay_short_url || null,
          ...(safePaymentMeta.payment_method_type
            ? {
                payment_method_type: safePaymentMeta.payment_method_type,
                payment_method_label: safePaymentMeta.payment_method_label,
              }
            : {}),
          last_payment_error: null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'workspace_id' }
      );

    await syncWorkspaceQuotasRow(workspace.id, derivedPlanSlug);

    // Credits arrive with a charged period. If Razorpay hasn't charged it yet, the webhook adds them.
    if (nextStatus === 'active' && Number(fetched?.paid_count || 0) > 0 && fetched?.current_start) {
      await grantPaidCycle({
        workspaceId: workspace.id,
        planSlug: derivedPlanSlug,
        subscriptionId: targetSubId,
        periodStart: new Date(Number(fetched.current_start) * 1000),
        periodEnd: fetched?.current_end ? new Date(Number(fetched.current_end) * 1000) : null,
      }).catch((e) => console.error('[razorpay/verify-subscription] credits:', e?.message || e));
    }

    if (oldSubIdToReplace) {
      await finalizeReplacedSubscription({
        workspaceId: workspace.id,
        oldSubscriptionId: oldSubIdToReplace,
        newSubscriptionId: targetSubId,
        prorationCreditPaise,
        actorUserId: user.id,
        actorEmail: user.email,
      });
    }

    await upsertWorkspaceInvoice({
      workspaceId: workspace.id,
      planSlug: derivedPlanSlug,
      razorpayPaymentId: paymentId,
      razorpayInvoiceId: payEntity?.invoice_id || null,
      totalPaise: typeof payEntity?.amount === 'number' ? payEntity.amount : undefined,
      creditAppliedPaise: prorationCreditPaise,
      status: 'paid',
      hostedUrl: fetched?.short_url || null,
    });

    await recordAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'billing.subscription_verified',
      resourceType: 'workspace_subscription',
      resourceId: targetSubId,
      request,
      metadata: {
        plan_slug: derivedPlanSlug,
        subscription_status: nextStatus,
        replaced_subscription_id: oldSubIdToReplace,
      },
    });

    return NextResponse.json({
      success: true,
      subscription_status: nextStatus,
      plan_slug: derivedPlanSlug,
      replaced_previous: Boolean(oldSubIdToReplace),
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('[razorpay/verify-subscription] Error:', err);
    return NextResponse.json(
      { success: false, error: 'Unable to verify subscription payment. Please click Refresh.' },
      { status: 500 }
    );
  }
}
