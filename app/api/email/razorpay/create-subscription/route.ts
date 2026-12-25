import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import {
  getRazorpayClient,
  getRazorpayPlanId,
  isPaidPlanSlug,
} from '@/lib/email/billing/plans';
import { calculatePlanChangePreview } from '@/lib/email/billing/proration';
import { hasUnexpiredPaidPeriod } from '@/lib/email/billing/quotas';
import { enforceBillingRateLimit, isWorkspaceOwner } from '@/lib/email/billing/security';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { recordAuditLog } from '@/lib/email/audit-log';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const CREATE_LOCKS_KEY = '__scalepods_rzp_create_locks__';
function getCreateLocks(): Set<string> {
  const g = globalThis as any;
  if (!g[CREATE_LOCKS_KEY]) g[CREATE_LOCKS_KEY] = new Set<string>();
  return g[CREATE_LOCKS_KEY];
}

export async function POST(request: NextRequest) {
  let acquiredLockWsId: string | null = null;
  try {
    const { supabase, user } = await getSessionUser(request, { verifyRevocation: true });
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    if (!isWorkspaceOwner(workspace, user.id)) {
      return NextResponse.json(
        { success: false, error: 'Only the workspace owner can manage billing subscriptions.' },
        { status: 403 }
      );
    }

    const rateLimited = await enforceBillingRateLimit('rzp_create_sub', workspace.id, request);
    if (rateLimited) return rateLimited;

    const parsedBody = await readBoundedJson<Record<string, any>>(request, { input: {},
      allowEmpty: true,
      allowKeys: ['plan_slug'],
    });
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;
    const planSlug = body.plan_slug;

    if (!isPaidPlanSlug(planSlug)) {
      return NextResponse.json(
        {
          success: false,
          error: 'Invalid plan_slug. Must be basic_monthly, pro_monthly, or enterprise_monthly.',
        },
        { status: 400 }
      );
    }

    const locks = getCreateLocks();
    if (locks.has(workspace.id)) {
      return NextResponse.json(
        { success: false, error: 'Subscription creation already in progress. Please wait.' },
        { status: 409 }
      );
    }
    locks.add(workspace.id);
    acquiredLockWsId = workspace.id;

    const planId = getRazorpayPlanId(planSlug);
    const admin = createAdminClient();
    const keyId = (
      process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID ||
      process.env.RAZORPAY_KEY_ID ||
      ''
    ).trim();

    const { data: existingSub } = await admin
      .from('workspace_subscriptions')
      .select('*')
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    const isActivePaid = hasUnexpiredPaidPeriod(existingSub);

    const preview = await calculatePlanChangePreview(workspace.id, planSlug);

    if (isActivePaid && preview.action !== 'upgrade') {
      const periodEndMsg = existingSub?.current_period_end
        ? ` until ${new Date(existingSub.current_period_end).toLocaleDateString()}`
        : '';
      return NextResponse.json(
        {
          success: false,
          code: 'SUBSCRIPTION_ALREADY_ACTIVE',
          error:
            preview.action === 'downgrade'
              ? existingSub?.subscription_status === 'cancelled'
                ? `Your subscription is already cancelled and remains active${periodEndMsg}.`
                : 'Use Schedule Downgrade to move to a lower tier at the end of your current billing cycle.'
              : `Workspace already has an active ${preview.current_plan.name} plan${periodEndMsg}.`,
        },
        { status: 409 }
      );
    }

    const isUpgradeReplacement = Boolean(
      isActivePaid &&
        preview.action === 'upgrade' &&
        existingSub?.razorpay_subscription_id &&
        existingSub.subscription_status !== 'cancelled'
    );

    // Reuse recent unpaid 'created' subscription for non-upgrade fresh signups
    if (
      !isUpgradeReplacement &&
      existingSub &&
      existingSub.subscription_status === 'created' &&
      existingSub.plan_slug === planSlug &&
      existingSub.razorpay_subscription_id &&
      Date.now() - new Date(existingSub.updated_at).getTime() < 30 * 60 * 1000
    ) {
      return NextResponse.json({
        success: true,
        subscription_id: existingSub.razorpay_subscription_id,
        key_id: keyId,
        plan_slug: planSlug,
        reused: true,
        is_upgrade: false,
        preview,
      });
    }

    const razorpay = getRazorpayClient();

    const createCustomerForActiveMode = async (): Promise<string | null> => {
      try {
        const customer = await razorpay.customers.create({
          name:
            String(user.user_metadata?.full_name || workspace.name || 'ScalePods User').slice(0, 50),
          email: user.email || `${workspace.id}@scalepods.local`,
          fail_existing: 0,
          notes: {
            app: 'sales_saas',
            workspace_id: workspace.id,
          },
        } as any);
        return customer.id || null;
      } catch (custErr: any) {
        console.warn('[razorpay/create-subscription] Customer create fallback:', custErr?.error?.description || custErr?.message);
        return null;
      }
    };

    let customerId: string | null = existingSub?.razorpay_customer_id || null;
    if (!customerId) {
      customerId = await createCustomerForActiveMode();
    }

    const buildSubscriptionPayload = (custId: string | null) => ({
      plan_id: planId,
      total_count: 120,
      customer_notify: 1,
      notes: {
        app: 'sales_saas',
        workspace_id: workspace.id,
        plan_slug: planSlug,
        ...(isUpgradeReplacement
          ? {
              replaces_subscription_id: existingSub.razorpay_subscription_id,
              proration_credit_paise: String(preview.proration_credit_paise),
            }
          : {}),
      },
      ...(custId ? { customer_id: custId } : {}),
    });

    let subscription: any;
    try {
      subscription = await razorpay.subscriptions.create(buildSubscriptionPayload(customerId) as any);
    } catch (subErr: any) {
      const desc = String(subErr?.error?.description || subErr?.message || '');
      // If a Test-mode customer_id was stored prior to Live-mode switch, recreate customer in active mode and retry once
      if (customerId && /does not exist|customer/i.test(desc)) {
        customerId = await createCustomerForActiveMode();
        subscription = await razorpay.subscriptions.create(buildSubscriptionPayload(customerId) as any);
      } else {
        throw subErr;
      }
    }

    // Only write 'created' directly when not preserving an active lower-tier subscription during checkout
    if (!isUpgradeReplacement) {
      const { error: upsertErr } = await admin
        .from('workspace_subscriptions')
        .upsert(
          {
            workspace_id: workspace.id,
            plan_slug: planSlug,
            subscription_status: 'created',
            razorpay_customer_id: customerId,
            razorpay_subscription_id: subscription.id,
            razorpay_plan_id: planId,
            razorpay_short_url: subscription.short_url || null,
            cancel_at_cycle_end: false,
            scheduled_plan_slug: null,
            last_payment_error: null,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'workspace_id' }
        );

      if (upsertErr) {
        console.error('[razorpay/create-subscription] DB upsert error:', upsertErr);
        return NextResponse.json(
          { success: false, error: 'Failed to save subscription state. Please try again.' },
          { status: 500 }
        );
      }
    }

    await recordAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      actorEmail: user.email,
      action: isUpgradeReplacement
        ? 'billing.upgrade_initiated'
        : 'billing.subscription_created',
      resourceType: 'workspace_subscription',
      resourceId: subscription.id,
      request,
      metadata: {
        plan_slug: planSlug,
        replaces_subscription_id: isUpgradeReplacement ? existingSub?.razorpay_subscription_id : null,
        proration_credit_paise: preview.proration_credit_paise,
      },
    });

    return NextResponse.json({
      success: true,
      subscription_id: subscription.id,
      key_id: keyId,
      plan_slug: planSlug,
      is_upgrade: isUpgradeReplacement,
      preview,
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;

    const rzpDesc = String(err?.error?.description || err?.message || '').trim();
    const rzpCode = String(err?.error?.code || '').trim();
    console.error('[razorpay/create-subscription] Error:', {
      statusCode: err?.statusCode,
      code: rzpCode,
      description: rzpDesc,
    });

    if (/Missing Razorpay plan ID/i.test(rzpDesc) || /Missing RAZORPAY_KEY/i.test(rzpDesc)) {
      return NextResponse.json(
        {
          success: false,
          code: 'RAZORPAY_CONFIG_MISSING',
          error: 'Razorpay plan or API key environment variables are not configured for this tier.',
        },
        { status: 500 }
      );
    }

    if (err?.statusCode === 401 || /authentication/i.test(rzpDesc)) {
      return NextResponse.json(
        {
          success: false,
          code: 'RAZORPAY_AUTH_FAILED',
          error: 'Razorpay authentication failed. Verify RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET match Live/Test mode.',
        },
        { status: 502 }
      );
    }

    if (err?.statusCode === 400 && /does not exist|plan/i.test(rzpDesc)) {
      return NextResponse.json(
        {
          success: false,
          code: 'RAZORPAY_PLAN_MISMATCH',
          error: 'Selected Razorpay Plan ID was not found in the active Live/Test mode. Ensure RAZORPAY_PLAN_* env vars match your RAZORPAY_KEY_ID mode.',
        },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { success: false, error: 'Unable to initiate subscription checkout. Please try again.' },
      { status: 500 }
    );
  } finally {
    if (acquiredLockWsId) {
      getCreateLocks().delete(acquiredLockWsId);
    }
  }
}
