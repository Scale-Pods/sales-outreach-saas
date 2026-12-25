'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  CreditCard,
  Check,
  AlertTriangle,
  RefreshCw,
  Calendar,
  ShieldCheck,
  Shield,
  Zap,
  Rocket,
  Crown,
  Download,
  FileText,
  Receipt,
  ArrowRight,
  ExternalLink,
  X,
  CheckCircle2,
  XCircle,
  Minus,
} from 'lucide-react';
import { SkeletonBlock, KpiRowSkeleton, CardGridSkeleton, PlanFeatureGateCard, InfoHoverCard } from '@/components/email/ui';
import { cachedFetchJson, invalidateClientCache } from '@/lib/email/client-cache';
import { formatCompactQuotaLimit, formatQuotaLimit, getQuotaProgressPercent, isUnlimitedQuota } from '@/lib/email/billing/format';
import { MAX } from '@/lib/validation/limits';
import { FieldSelect } from '@/components/email/ui/FieldSelect';
export { PlanFeatureGateCard };

declare global {
  interface Window {
    Razorpay?: any;
  }
}

type PlanSlug = 'free' | 'basic_monthly' | 'pro_monthly' | 'enterprise_monthly';

interface BillingPlan {
  slug: PlanSlug;
  name: string;
  rank: number;
  priceInr: number;
  pricePaise: number;
  priceLabel: string;
  annualPriceInr?: number;
  annualPriceLabel?: string;
  maxInboxes: number;
  maxActiveLeads: number;
  maxMonthlyEmails: number;
  monthlyCredits?: number;
  features?: {
    aiUniboxTriage: boolean;
    aiReplyCopilot: boolean;
    salesCrm: boolean;
    webhooksApi: boolean;
    prioritySupport: boolean;
  };
  highlights: string[];
}

interface EntitlementsData {
  plan: BillingPlan;
  effective_plan: BillingPlan;
  subscription: {
    plan_slug: PlanSlug;
    subscription_status: string;
    current_period_start: string | null;
    current_period_end: string | null;
    cancel_at_cycle_end: boolean;
    scheduled_plan_slug: PlanSlug | null;
    payment_method_type: string | null;
    payment_method_label: string | null;
    autopay_enabled: boolean;
    retry_count: number;
    razorpay_short_url: string | null;
    last_payment_error: string | null;
  };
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
  over_limit_inboxes?: {
    is_over_limit: boolean;
    active_count: number;
    allowed_count: number;
    paused_account_ids: string[];
    paused_emails: string[];
  };
}

interface BillingProfile {
  legal_name: string;
  gstin: string;
  billing_address: string;
  billing_state: string;
  billing_country: string;
  billing_email: string;
  credit_balance_paise: number;
}

interface WorkspaceInvoice {
  id: string;
  invoice_number: string;
  plan_slug: string;
  subtotal_paise: number;
  gst_paise: number;
  credit_applied_paise: number;
  total_paise: number;
  currency: string;
  status: 'paid' | 'open' | 'failed';
  issued_at: string;
}

interface PlanPreviewData {
  action: 'upgrade' | 'downgrade' | 'same' | 'new';
  current_plan: BillingPlan;
  target_plan: BillingPlan;
  days_remaining: number;
  total_cycle_days: number;
  unused_quota_pct: number;
  proration_credit_paise: number;
  target_price_paise: number;
  net_effective_cost_paise: number;
  current_period_end: string | null;
}

type CheckoutStep = 'creating' | 'opening' | 'verifying' | null;

const INDIAN_GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

const PLAN_VISUALS: Record<
  PlanSlug,
  {
    Icon: React.ElementType;
    tagline: string;
    badgeClass: string;
    iconClass: string;
    cardClass: string;
    ctaClass: string;
    pill?: string;
  }
> = {
  free: {
    Icon: Shield,
    tagline: 'Solo evaluation & light testing',
    badgeClass: 'bg-surface-3/80 text-fg border-tint/[0.08]',
    iconClass: 'text-fg-2',
    cardClass: 'bg-surface border-tint/[0.08] hover:border-tint/[0.14]',
    ctaClass: 'bg-surface-2 hover:bg-tint/[0.06] text-fg border border-tint/[0.08]',
  },
  basic_monthly: {
    Icon: Zap,
    tagline: 'Multi-inbox outbound starter',
    badgeClass: 'bg-brand/10 text-brand border-transparent',
    iconClass: 'text-brand',
    cardClass: 'bg-surface border-tint/[0.08] hover:border-tint/[0.16]',
    ctaClass: 'bg-surface-2 hover:bg-tint/[0.08] text-fg border border-tint/[0.10]',
  },
  pro_monthly: {
    Icon: Rocket,
    tagline: 'Full AI Copilot, Sales CRM & API',
    badgeClass: 'bg-brand/15 text-brand border-indigo-400/30',
    iconClass: 'text-brand',
    cardClass:
      'bg-surface border-brand/35 hover:border-indigo-400/50',
    ctaClass: 'bg-brand-solid hover:bg-brand-solid-hover text-white shadow-sm',
    pill: 'Most Popular',
  },
  enterprise_monthly: {
    Icon: Crown,
    tagline: 'Unlimited inboxes & agency scale',
    badgeClass: 'bg-warning/10 text-warning border-transparent',
    iconClass: 'text-warning',
    cardClass:
      'bg-surface border-tint/[0.08] hover:border-tint/[0.16]',
    ctaClass: 'bg-surface-2 hover:bg-tint/[0.08] text-fg border border-tint/[0.10]',
  },
};

const INDIAN_STATES = [
  { code: 'KA', label: 'Karnataka (KA) • 18% CGST+SGST' },
  { code: 'MH', label: 'Maharashtra (MH) • 18% IGST' },
  { code: 'DL', label: 'Delhi (DL) • 18% IGST' },
  { code: 'TN', label: 'Tamil Nadu (TN) • 18% IGST' },
  { code: 'TS', label: 'Telangana (TS) • 18% IGST' },
  { code: 'GJ', label: 'Gujarat (GJ) • 18% IGST' },
  { code: 'UP', label: 'Uttar Pradesh (UP) • 18% IGST' },
  { code: 'HR', label: 'Haryana (HR) • 18% IGST' },
  { code: 'WB', label: 'West Bengal (WB) • 18% IGST' },
  { code: 'OTHER', label: 'Other Indian State • 18% IGST' },
  { code: 'EXPORT', label: 'Outside India • 0% Export' },
];

function loadRazorpayCheckoutScript(timeoutMs = 10_000): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const existing = document.querySelector(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    ) as HTMLScriptElement | null;
    const script = existing || document.createElement('script');

    const cleanup = () => {
      clearTimeout(timer);
      script.removeEventListener('load', onLoad);
      script.removeEventListener('error', onError);
    };

    const finish = (ok: boolean, removeOnFail = false) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (!ok && removeOnFail && script.parentNode) {
        script.parentNode.removeChild(script);
      }
      resolve(ok);
    };

    const onLoad = () => finish(Boolean(window.Razorpay), true);
    const onError = () => finish(false, true);

    const timer = setTimeout(() => {
      finish(Boolean(window.Razorpay), true);
    }, timeoutMs);

    script.addEventListener('load', onLoad);
    script.addEventListener('error', onError);

    if (!existing) {
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.async = true;
      document.body.appendChild(script);
    }
  });
}

function formatInr(paise: number): string {
  return `₹${(Number(paise || 0) / 100).toFixed(2)}`;
}

export function SupabaseBillingView({ plansOnly = false, onActivated }: { plansOnly?: boolean; onActivated?: () => void } = {}) {
  const [entitlements, setEntitlements] = useState<EntitlementsData | null>(null);
  const [plans, setPlans] = useState<BillingPlan[]>([]);
  const [isOwner, setIsOwner] = useState(false);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [busyPlan, setBusyPlan] = useState<string | null>(null);
  const checkoutLockRef = React.useRef(false);
  const [checkoutStep, setCheckoutStep] = useState<CheckoutStep>(null);
  const [billingInterval, setBillingInterval] = useState<'monthly' | 'annual'>('monthly');
  const [activationSuccessMsg, setActivationSuccessMsg] = useState<string | null>(null);

  const [upgradePreview, setUpgradePreview] = useState<PlanPreviewData | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const [showCancelModal, setShowCancelModal] = useState(false);
  const [endForDowngrade, setEndForDowngrade] = useState<{ plan: { slug: PlanSlug; name: string }; message: string } | null>(null);
  const [cancellingMode, setCancellingMode] = useState<'cycle_end' | 'immediate' | 'resume' | null>(null);

  const [billingProfile, setBillingProfile] = useState<BillingProfile>({
    legal_name: '',
    gstin: '',
    billing_address: '',
    billing_state: 'KA',
    billing_country: 'IN',
    billing_email: '',
    credit_balance_paise: 0,
  });
  const [invoices, setInvoices] = useState<WorkspaceInvoice[]>([]);
  const [savingProfile, setSavingProfile] = useState(false);

  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const showToast = (type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 5500);
  };

  const fetchBillingData = useCallback(async (signal?: AbortSignal, force = false) => {
    try {
      setLoading(true);
      if (force) {
        invalidateClientCache('/api/email/billing/');
        invalidateClientCache('/api/email/razorpay/');
      }
      const [entData, profData] = await Promise.all([
        cachedFetchJson('/api/email/billing/entitlements', { ttlMs: 30_000, signal, force }),
        cachedFetchJson('/api/email/razorpay/billing-profile', { ttlMs: 30_000, signal, force }),
      ]);

      if (entData?.success) {
        setEntitlements(entData.entitlements);
        setPlans(entData.plans || []);
        setIsOwner(Boolean(entData.is_owner));
        if (force && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('scalepods:plan-updated'));
        }
      }
      if (profData?.success) {
        if (profData.billing_profile) {
          setBillingProfile({
            legal_name: profData.billing_profile.legal_name || '',
            gstin: profData.billing_profile.gstin || '',
            billing_address: profData.billing_profile.billing_address || '',
            billing_state: profData.billing_profile.billing_state || 'KA',
            billing_country: profData.billing_profile.billing_country || 'IN',
            billing_email: profData.billing_profile.billing_email || '',
            credit_balance_paise: Number(profData.billing_profile.credit_balance_paise || 0),
          });
        }
        setInvoices(Array.isArray(profData.invoices) ? profData.invoices : []);
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchBillingData(controller.signal);
    loadRazorpayCheckoutScript();
    return () => controller.abort();
  }, [fetchBillingData]);

  const handleSyncAndRefresh = async () => {
    setSyncing(true);
    try {
      const res = await fetch('/api/email/razorpay/sync', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        if (data.synced) {
          showToast('success', `Subscription synced (${data.subscription_status}).`);
        }
      } else if (data.error) {
        showToast('error', data.error);
      }
    } catch {
      showToast('error', 'Unable to sync subscription status right now.');
    } finally {
      invalidateClientCache('/api/email/billing/');
      invalidateClientCache('/api/email/razorpay/');
      await fetchBillingData(undefined, true);
      setSyncing(false);
    }
  };

  const startRazorpayCheckout = async (planSlug: PlanSlug) => {
    if (checkoutLockRef.current) return;
    checkoutLockRef.current = true;
    setBusyPlan(planSlug);
    setCheckoutStep('creating');
    setUpgradePreview(null);
    let checkoutOpened = false;
    try {
      const loaded = await loadRazorpayCheckoutScript();
      if (!loaded || !window.Razorpay) {
        showToast('error', 'Unable to load Razorpay Checkout. Check network or content blockers and try again.');
        return;
      }

      const res = await fetch('/api/email/razorpay/create-subscription', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan_slug: planSlug }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        showToast('error', data.error || 'Failed to initiate subscription');
        return;
      }

      const checkoutKey = data.key_id || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
      if (!checkoutKey || !data.subscription_id) {
        showToast('error', 'Billing configuration is incomplete. Please try again shortly.');
        return;
      }

      setCheckoutStep('opening');

      const rzp = new window.Razorpay({
        key: checkoutKey,
        subscription_id: data.subscription_id,
        name: 'ScalePods Sales SaaS',
        description: `Subscription: ${planSlug.replace('_monthly', '').toUpperCase()}`,
        theme: { color: '#2563EB' },
        modal: {
          ondismiss: () => {
            checkoutLockRef.current = false;
            setBusyPlan(null);
            setCheckoutStep(null);
          },
        },
        handler: async (response: any) => {
          setCheckoutStep('verifying');
          try {
            const verifyRes = await fetch('/api/email/razorpay/verify-subscription', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
                razorpay_subscription_id: response.razorpay_subscription_id || data.subscription_id,
              }),
            });
            const verifyData = await verifyRes.json().catch(() => ({}));
            if (verifyRes.ok && verifyData.success) {
              const planLabel = planSlug.replace('_monthly', '').toUpperCase();
              setActivationSuccessMsg(
                `${planLabel} plan activated (${verifyData.subscription_status})${
                  verifyData.replaced_previous ? ' — previous mandate cancelled cleanly.' : '.'
                }`
              );
              showToast('success', `Plan activated (${verifyData.subscription_status}).`);
              await fetchBillingData(undefined, true);
              onActivated?.();
            } else {
              showToast('error', verifyData.error || 'Subscription verification failed');
            }
          } catch {
            showToast('error', 'Network error verifying subscription');
          } finally {
            checkoutLockRef.current = false;
            setBusyPlan(null);
            setCheckoutStep(null);
          }
        },
      });

      if (typeof rzp.on === 'function') {
        rzp.on('payment.failed', (resp: any) => {
          checkoutLockRef.current = false;
          setBusyPlan(null);
          setCheckoutStep(null);
          const desc = resp?.error?.description || 'Payment failed. Please try again.';
          showToast('error', desc);
        });
      }

      checkoutOpened = true;
      rzp.open();
    } catch {
      showToast('error', 'Failed to start Razorpay checkout');
    } finally {
      if (!checkoutOpened) {
        checkoutLockRef.current = false;
        setBusyPlan(null);
        setCheckoutStep(null);
      }
    }
  };

  const requestDowngrade = async (targetPlan: { slug: PlanSlug; name: string }, confirmCancel = false) => {
    setBusyPlan(targetPlan.slug);
    try {
      const res = await fetch('/api/email/razorpay/downgrade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target_plan: targetPlan.slug, confirm_cancel: confirmCancel }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setEndForDowngrade(null);
        showToast(
          'success',
          data.how === 'cancel_at_period_end'
            ? `Your current plan ends with this billing period. Subscribe to ${targetPlan.name} after that.`
            : `Downgrade to ${targetPlan.name} scheduled for end of billing cycle.`
        );
        await fetchBillingData(undefined, true);
      } else if (data.code === 'CANCEL_REQUIRED') {
        setEndForDowngrade({ plan: targetPlan, message: data.error });
      } else {
        showToast('error', data.error || 'Failed to schedule downgrade');
      }
    } catch {
      showToast('error', 'Network error scheduling downgrade');
    } finally {
      setBusyPlan(null);
    }
  };

  const handlePlanAction = async (targetPlan: BillingPlan) => {
    if (!entitlements) return;
    const currentEffective = entitlements.effective_plan;
    const subStatusLocal = entitlements.subscription.subscription_status;
    const hasUnexpiredCancelled =
      entitlements.subscription.plan_slug !== 'free' &&
      subStatusLocal === 'cancelled' &&
      Boolean(
        entitlements.subscription.current_period_end &&
          new Date(entitlements.subscription.current_period_end).getTime() > Date.now()
      );
    const hasActivePaid =
      ['active', 'authenticated', 'pending'].includes(subStatusLocal) || hasUnexpiredCancelled;

    if (targetPlan.slug === 'free' || (hasActivePaid && targetPlan.rank < currentEffective.rank)) {
      if (targetPlan.slug === 'free') {
        setShowCancelModal(true);
        return;
      }
      await requestDowngrade(targetPlan);
      return;
    }

    if (hasActivePaid && targetPlan.rank > currentEffective.rank) {
      setLoadingPreview(true);
      try {
        const res = await fetch(`/api/email/razorpay/preview-plan-change?target_plan=${targetPlan.slug}`);
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success && data.preview) {
          setUpgradePreview(data.preview);
        } else {
          await startRazorpayCheckout(targetPlan.slug);
        }
      } catch {
        await startRazorpayCheckout(targetPlan.slug);
      } finally {
        setLoadingPreview(false);
      }
      return;
    }

    await startRazorpayCheckout(targetPlan.slug);
  };

  const handleCancelSubscription = async (mode: 'cycle_end' | 'immediate' | 'resume') => {
    setCancellingMode(mode);
    try {
      const res = await fetch('/api/email/razorpay/cancel-subscription', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        if (mode === 'immediate') {
          showToast('success', 'Subscription cancelled immediately and reverted to Free.');
        } else if (mode === 'resume') {
          showToast('success', 'Subscription auto-renewal resumed.');
        } else {
          showToast('success', 'Subscription confirmed for cancellation at end of current cycle in Razorpay.');
        }
        setShowCancelModal(false);
        await fetchBillingData(undefined, true);
      } else {
        showToast('error', data.error || 'Failed to update subscription status');
      }
    } catch {
      showToast('error', 'Network error updating subscription');
    } finally {
      setCancellingMode(null);
    }
  };

  const handleCancelScheduledDowngrade = async () => {
    setBusyPlan('cancel_scheduled');
    try {
      const res = await fetch('/api/email/razorpay/downgrade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel_scheduled' }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast('success', 'Scheduled downgrade cancelled. You will stay on your current plan.');
        await fetchBillingData(undefined, true);
      } else {
        showToast('error', data.error || 'Could not cancel scheduled downgrade');
      }
    } catch {
      showToast('error', 'Network error updating plan schedule');
    } finally {
      setBusyPlan(null);
    }
  };

  const handleSaveBillingProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const gstinClean = billingProfile.gstin.trim().toUpperCase();
    if (gstinClean && !INDIAN_GSTIN_REGEX.test(gstinClean)) {
      showToast('error', 'Invalid GSTIN format (example: 29ABCDE1234F1Z5).');
      return;
    }
    setSavingProfile(true);
    try {
      const res = await fetch('/api/email/razorpay/billing-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          legal_name: billingProfile.legal_name,
          gstin: gstinClean,
          billing_address: billingProfile.billing_address,
          billing_state: billingProfile.billing_state,
          billing_country: billingProfile.billing_country,
          billing_email: billingProfile.billing_email,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast('success', 'Billing details & GSTIN saved cleanly.');
        await fetchBillingData(undefined, true);
      } else {
        showToast('error', data.error || 'Unable to save billing profile');
      }
    } catch {
      showToast('error', 'Network error saving billing profile');
    } finally {
      setSavingProfile(false);
    }
  };

  if (loading && !entitlements) {
    return (
      <div className="space-y-6">
        <div className="p-5 rounded-xl bg-surface border border-tint/[0.08] flex items-center justify-between">
          <div className="space-y-2">
            <SkeletonBlock className="h-5 w-44" />
            <SkeletonBlock className="h-3.5 w-60" />
          </div>
          <SkeletonBlock className="h-8 w-24" />
        </div>
        <KpiRowSkeleton count={3} />
        <CardGridSkeleton cards={4} />
      </div>
    );
  }

  const sub = entitlements?.subscription;
  const planName = (slug: string | null | undefined) => plans.find((p) => p.slug === slug)?.name || String(slug || '').replace('_monthly', '');
  const subStatus = sub?.subscription_status || 'free';
  const showPaymentBanner = entitlements?.is_grace_period || entitlements?.is_halted;
  const currentEffectiveSlug = (entitlements?.effective_plan.slug || 'free') as PlanSlug;
  const activeVisual = PLAN_VISUALS[currentEffectiveSlug] || PLAN_VISUALS.free;
  const ActivePlanIcon = activeVisual.Icon;
  const hasUnexpiredCancelled =
    sub?.plan_slug !== 'free' &&
    subStatus === 'cancelled' &&
    Boolean(sub?.current_period_end && new Date(sub.current_period_end).getTime() > Date.now());
  const hasActivePaidSub =
    (sub?.plan_slug !== 'free' && ['active', 'authenticated', 'pending'].includes(subStatus)) ||
    hasUnexpiredCancelled;

  const statusPill = (() => {
    if (subStatus === 'halted') {
      return { text: 'HALTED', cls: 'bg-danger/10 text-danger border-transparent' };
    }
    if (subStatus === 'pending') {
      return { text: 'AUTOPAY RETRYING', cls: 'bg-warning/10 text-warning border-transparent' };
    }
    if ((sub?.cancel_at_cycle_end || subStatus === 'cancelled') && sub?.current_period_end) {
      return {
        text: `CANCELS ON ${new Date(sub.current_period_end).toLocaleDateString()}`,
        cls: 'bg-warning/10 text-warning border-transparent',
      };
    }
    if (['active', 'authenticated'].includes(subStatus)) {
      return { text: 'ACTIVE', cls: 'bg-success/10 text-success border-transparent' };
    }
    return { text: subStatus.toUpperCase(), cls: 'bg-surface-3/70 text-fg-2 border-tint/[0.16]' };
  })();

  return (
    <div className="space-y-6">
      {toast && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between ${
            toast.type === 'success'
              ? 'bg-success/10 border-transparent text-success'
              : 'bg-danger/10 border-transparent text-danger'
          }`}
        >
          <span>{toast.message}</span>
          <button type="button" onClick={() => setToast(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {activationSuccessMsg && (
        <div className="p-4 rounded-xl bg-success/10 border border-transparent flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="w-5 h-5 text-success shrink-0" />
            <div>
              <div className="text-xs font-semibold text-success">Subscription Confirmed</div>
              <div className="text-xs text-success/90 mt-0.5">{activationSuccessMsg}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActivationSuccessMsg(null)}
            className="text-success/70 hover:text-fg"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {checkoutStep && (
        <div className="p-4 rounded-xl bg-brand/10 border border-transparent flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <RefreshCw className="w-4 h-4 text-brand animate-spin shrink-0" />
            <div className="text-xs">
              <div className="font-semibold text-fg">
                {checkoutStep === 'creating'
                  ? 'Creating secure Razorpay mandate...'
                  : checkoutStep === 'opening'
                  ? 'Opening Razorpay Checkout...'
                  : 'Verifying signature & activating plan...'}
              </div>
              <div className="text-brand/80 text-[11px] mt-0.5">
                Please keep this tab open until confirmation completes.
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 text-[10px] font-medium">
            {(['creating', 'opening', 'verifying'] as const).map((step, idx) => {
              const active = checkoutStep === step;
              const done =
                (step === 'creating' && checkoutStep !== 'creating') ||
                (step === 'opening' && checkoutStep === 'verifying');
              return (
                <span
                  key={step}
                  className={`px-2 py-0.5 rounded-full border ${
                    done
                      ? 'bg-success/20 text-success border-transparent'
                      : active
                      ? 'bg-brand/25 text-brand border-brand/50 animate-pulse'
                      : 'bg-surface text-fg-3 border-line'
                  }`}
                >
                  {idx + 1}. {step === 'creating' ? 'Mandate' : step === 'opening' ? 'Checkout' : 'Verify'}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {showPaymentBanner && (
        <div className="p-4 rounded-xl bg-warning/10 border border-transparent flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-warning shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs">
              <div className="font-semibold text-warning">
                {subStatus === 'halted'
                  ? 'Subscription Halted — Payment Retries Exhausted'
                  : `Autopay Retry Scheduled (${sub?.retry_count || 1} attempt${
                      (sub?.retry_count || 1) > 1 ? 's' : ''
                    })`}
              </div>
              <p className="text-warning/90 max-w-2xl">
                {subStatus === 'halted'
                  ? 'Your subscription has been halted after retry attempts failed. Outbound campaign sending is paused until you re-subscribe.'
                  : sub?.last_payment_error ||
                    'Razorpay automatically retries pending recurring payments on day +1, +3, and +5. Paid features remain unlocked during this grace window.'}
              </p>
            </div>
          </div>
          {sub?.razorpay_short_url && (
            <a
              href={sub.razorpay_short_url}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3.5 py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white font-semibold text-xs inline-flex items-center gap-1.5"
            >
              <span>Update Payment Method</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      )}

      {entitlements?.over_limit_inboxes?.is_over_limit && (
        <div className="p-4 rounded-xl bg-warning/10 border border-transparent flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-warning shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs">
            <div className="font-semibold text-warning">
              Plan Inbox Cap Active ({entitlements.over_limit_inboxes.active_count} /{' '}
              {entitlements.over_limit_inboxes.allowed_count} inboxes)
            </div>
            <p className="text-warning/85">
              Your {entitlements.effective_plan.name} plan allows {entitlements.over_limit_inboxes.allowed_count} active
              sending inbox(es). The oldest {entitlements.over_limit_inboxes.allowed_count} remain active while extra
              inbox(es) ({entitlements.over_limit_inboxes.paused_emails.join(', ')}) are automatically paused from
              campaign dispatch until you upgrade or disconnect an account.
            </p>
          </div>
        </div>
      )}

      {/* Current Plan Summary */}
      <div className="p-5 rounded-xl bg-surface border border-tint/[0.08] flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold ${activeVisual.badgeClass}`}
            >
              <ActivePlanIcon className={`w-3.5 h-3.5 ${activeVisual.iconClass}`} />
              <span>{entitlements?.effective_plan.name || 'Free'} Plan</span>
            </span>
            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold border ${statusPill.cls}`}>
              {statusPill.text}
            </span>
            {billingProfile.credit_balance_paise > 0 && (
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-success/15 text-success border border-transparent">
                Ledger Credit: {formatInr(billingProfile.credit_balance_paise)}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-fg-3">
            {sub?.current_period_end && (
              <div className="flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5" />
                <span>
                  {sub.cancel_at_cycle_end ? 'Access ends on' : 'Next billing date:'}{' '}
                  {new Date(sub.current_period_end).toLocaleDateString()}
                  {sub.cancel_at_cycle_end && sub.scheduled_plan_slug && sub.scheduled_plan_slug !== 'free'
                    ? `. Subscribe to ${planName(sub.scheduled_plan_slug)} after that.`
                    : ''}
                </span>
              </div>
            )}
            {sub?.scheduled_plan_slug && sub.scheduled_plan_slug !== sub.plan_slug && !sub.cancel_at_cycle_end && (
              <div className="flex items-center gap-2 text-warning">
                {['upi', 'emandate'].includes(sub.payment_method_type || '') ? (
                  <>
                    <span>Your switch to {planName(sub.scheduled_plan_slug)} is not set up with Razorpay yet.</span>
                    {isOwner && (
                      <button
                        type="button"
                        onClick={() => requestDowngrade({ slug: sub.scheduled_plan_slug as PlanSlug, name: planName(sub.scheduled_plan_slug) })}
                        className="underline hover:text-fg"
                      >
                        Set it up
                      </button>
                    )}
                  </>
                ) : (
                  <span>Scheduled switch to {planName(sub.scheduled_plan_slug)} at cycle end</span>
                )}
                {isOwner && (
                  <button
                    type="button"
                    onClick={handleCancelScheduledDowngrade}
                    disabled={busyPlan === 'cancel_scheduled'}
                    className="underline hover:text-fg"
                  >
                    Keep Current Plan
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleSyncAndRefresh}
            disabled={syncing || loading}
            className="px-3 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.1] text-xs text-fg-2 inline-flex items-center gap-1.5 hover:text-fg disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? 'Syncing...' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Usage Meters */}
      {!plansOnly && entitlements && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <UsageBar
            label="Connected Inboxes"
            used={entitlements.usage.inboxes_used}
            max={entitlements.usage.inboxes_max}
          />
          <UsageBar
            label="Active Leads"
            used={entitlements.usage.active_leads_used}
            max={entitlements.usage.active_leads_max}
          />
          <UsageBar
            label="Monthly Emails"
            used={entitlements.usage.monthly_emails_used}
            max={entitlements.usage.monthly_emails_max}
          />
        </div>
      )}

      {/* Billing Interval Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm font-semibold text-fg">Plans &amp; Upgrades</h3>
            <InfoHoverCard
              title="Upgrading mid-month"
              description="When you upgrade before your month ends, the days and emails you haven't used yet are credited toward the new plan, so you never pay twice."
            />
          </div>
          <p className="text-xs text-fg-3 truncate">
            Mid-cycle upgrades prorate automatically.
          </p>
        </div>
        <div className="inline-flex items-center p-1 rounded-xl bg-surface border border-tint/[0.08]">
          <button
            type="button"
            onClick={() => setBillingInterval('monthly')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              billingInterval === 'monthly'
                ? 'bg-brand-solid text-white'
                : 'text-fg-3 hover:text-fg'
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            onClick={() => setBillingInterval('annual')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors inline-flex items-center gap-1.5 ${
              billingInterval === 'annual'
                ? 'bg-brand-solid text-white'
                : 'text-fg-3 hover:text-fg'
            }`}
          >
            <span>Annual</span>
            <span className="px-1.5 py-0.2 rounded text-[10px] bg-success/20 text-success border border-transparent">
              Save 20%
            </span>
          </button>
        </div>
      </div>

      {/* Plan Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
        {plans.map((plan) => {
          const visual = PLAN_VISUALS[plan.slug] || PLAN_VISUALS.free;
          const PlanIcon = visual.Icon;
          const isCurrent = currentEffectiveSlug === plan.slug;
          const currentRank = entitlements?.effective_plan.rank ?? 0;
          const isUpgrade = hasActivePaidSub && plan.rank > currentRank;
          const isDowngrade = hasActivePaidSub && plan.rank < currentRank;
          const isAnnualPreview = billingInterval === 'annual' && plan.slug !== 'free';
          const displayPrice = isAnnualPreview
            ? `₹${plan.annualPriceInr ?? plan.priceInr}`
            : `₹${plan.priceInr}`;
          const displayUnit = isAnnualPreview ? '/ year' : '/ month';
          const features = plan.features || {
            aiUniboxTriage: true,
            aiReplyCopilot: plan.rank >= 2,
            salesCrm: plan.rank >= 2,
            webhooksApi: plan.rank >= 2,
            prioritySupport: plan.rank >= 3,
          };

          return (
            <div
              key={plan.slug}
              className={`relative overflow-hidden rounded-2xl border p-6 flex flex-col justify-between gap-5 transition-all duration-200 ${
                isCurrent
                  ? 'bg-surface border-brand ring-1 ring-brand/30'
                  : visual.cardClass
              }`}
            >

              <div className="space-y-4">
                {/* Header & Badge */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold ${visual.badgeClass}`}
                    >
                      <PlanIcon className={`w-3.5 h-3.5 ${visual.iconClass}`} />
                      <span>{plan.name}</span>
                    </span>
                    {isCurrent ? (
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-brand/20 text-brand border border-transparent">
                        Active Plan
                      </span>
                    ) : visual.pill ? (
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-brand/25 text-brand border border-indigo-400/45 shadow-sm">
                        {visual.pill}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-[11px] text-fg-3">{visual.tagline}</p>
                </div>

                {/* Price */}
                <div className="pb-4 border-b border-tint/[0.07]">
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-3xl font-bold tracking-tight text-fg tabular-nums">
                      {displayPrice}
                    </span>
                    <span className="text-xs text-fg-3 font-medium">{displayUnit}</span>
                  </div>
                  <div className="text-[11px] mt-1">
                    {isAnnualPreview ? (
                      <span className="text-warning/90 font-medium">Annual plans launching soon</span>
                    ) : plan.slug === 'free' ? (
                      <span className="text-fg-3">Free forever • No card required</span>
                    ) : (
                      <span className="text-fg-3">GST tax invoice included</span>
                    )}
                  </div>
                </div>

                {/* Quota Specs */}
                <div className="grid grid-cols-3 gap-1.5 text-center">
                  <div className="p-2 rounded-lg bg-tint/[0.03] border border-tint/[0.05]">
                    <div className="text-xs font-bold text-fg font-mono tabular-nums">
                      {isUnlimitedQuota(plan.maxInboxes) ? 'Unlimited' : plan.maxInboxes}
                    </div>
                    <div className="text-[10px] text-fg-3">Inboxes</div>
                  </div>
                  <div className="p-2 rounded-lg bg-tint/[0.03] border border-tint/[0.05]">
                    <div className="text-xs font-bold text-fg font-mono tabular-nums">
                      {formatCompactQuotaLimit(plan.maxActiveLeads)}
                    </div>
                    <div className="text-[10px] text-fg-3">Leads</div>
                  </div>
                  <div className="p-2 rounded-lg bg-tint/[0.03] border border-tint/[0.05]">
                    <div className="text-xs font-bold text-fg font-mono tabular-nums">
                      {formatCompactQuotaLimit(plan.maxMonthlyEmails)}
                    </div>
                    <div className="text-[10px] text-fg-3">Emails/mo</div>
                  </div>
                </div>

                {/* Capability Matrix */}
                <ul className="space-y-2 text-xs pt-1">
                  {[
                    { label: 'AI Unibox Reply Triage', enabled: features.aiUniboxTriage },
                    { label: 'AI Reply Copilot & Composer', enabled: features.aiReplyCopilot },
                    { label: 'Built-in Sales CRM Pipeline', enabled: features.salesCrm },
                    { label: 'Outgoing Webhooks & API', enabled: features.webhooksApi },
                    { label: 'Priority SLA Support', enabled: features.prioritySupport },
                  ].map((cap) => (
                    <li
                      key={cap.label}
                      className={`flex items-center gap-2 ${
                        cap.enabled ? 'text-fg' : 'text-fg-4'
                      }`}
                    >
                      {cap.enabled ? (
                        <Check className="w-3.5 h-3.5 text-success shrink-0" />
                      ) : (
                        <Minus className="w-3.5 h-3.5 text-fg-4 shrink-0" />
                      )}
                      <span className={cap.enabled ? '' : 'line-through decoration-zinc-700/70'}>
                        {cap.label}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              {isAnnualPreview ? (
                <button
                  type="button"
                  disabled
                  className="w-full py-2.5 rounded-xl text-xs font-semibold bg-surface border border-line text-fg-3 cursor-not-allowed"
                >
                  Annual Coming Soon
                </button>
              ) : plan.slug === 'free' && !hasActivePaidSub ? (
                <div className="w-full py-2.5 rounded-xl text-xs font-medium text-fg-3 bg-tint/[0.03] border border-tint/[0.06] text-center">
                  Current Baseline Tier
                </div>
              ) : isOwner ? (
                <button
                  type="button"
                  disabled={isCurrent || busyPlan === plan.slug || loadingPreview}
                  onClick={() => handlePlanAction(plan)}
                  className={`w-full py-2.5 rounded-xl text-xs font-semibold transition-all inline-flex items-center justify-center gap-1.5 ${
                    isCurrent
                      ? 'bg-tint/[0.06] border border-tint/[0.08] text-fg-3 cursor-default'
                      : isDowngrade
                      ? 'bg-surface-2 hover:bg-tint/[0.06] border border-tint/[0.08] text-fg disabled:opacity-50'
                      : `${visual.ctaClass} disabled:opacity-50`
                  }`}
                >
                  <span>
                    {busyPlan === plan.slug
                      ? 'Processing...'
                      : isCurrent
                      ? 'Current Plan'
                      : isUpgrade
                      ? `Upgrade to ${plan.name}`
                      : isDowngrade
                      ? plan.slug === 'free'
                        ? 'Downgrade to Free'
                        : `Schedule ${plan.name}`
                      : `Subscribe to ${plan.name}`}
                  </span>
                </button>
              ) : (
                <div className="text-[11px] text-fg-3 text-center py-2">
                  Owner required to change plan
                </div>
              )}
            </div>
          );
        })}
      </div>

      {!plansOnly && (<>
      {/* Payment Method & Autopay Card + Billing Details / GSTIN */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Payment Method & Autopay */}
        <div className="p-5 rounded-xl bg-surface border border-tint/[0.08] space-y-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <CreditCard className="w-4 h-4 text-brand shrink-0" />
              <h3 className="text-sm font-semibold text-fg truncate">Payment Methods &amp; Autopay</h3>
              <InfoHoverCard
                title="Automatic payments"
                description="Razorpay handles your card and charges it each month. We never see or store your card number."
                example={[
                  { label: 'Step 1', value: 'Auto-Debit' },
                  { label: 'Step 2', value: '3-Day Smart Retry' },
                  { label: 'Step 3', value: 'Grace Protection' },
                ]}
              />
            </div>
            {hasActivePaidSub && (
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${
                  sub?.cancel_at_cycle_end
                    ? 'bg-warning/10 text-warning border-transparent'
                    : entitlements?.is_grace_period
                    ? 'bg-warning/10 text-warning border-transparent'
                    : 'bg-success/10 text-success border-transparent'
                }`}
              >
                {sub?.cancel_at_cycle_end
                  ? 'Ends at Cycle End'
                  : entitlements?.is_grace_period
                  ? 'Autopay Retrying'
                  : 'Autopay Active'}
              </span>
            )}
          </div>

          <div className="p-3.5 rounded-lg bg-canvas border border-tint/[0.06] flex items-center justify-between gap-3 min-w-0">
            <div className="space-y-0.5 min-w-0">
              <div className="text-xs font-medium text-fg truncate">
                {sub?.payment_method_label ||
                  (hasActivePaidSub ? 'Razorpay Recurring Mandate' : 'No saved payment method')}
              </div>
              <div className="text-[11px] text-fg-3 truncate">
                {hasActivePaidSub ? 'Default renewal mandate' : 'Configured on first paid checkout'}
              </div>
            </div>
            {sub?.razorpay_short_url && (
              <a
                href={sub.razorpay_short_url}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-tint/[0.08] border border-tint/[0.1] text-[11px] text-fg inline-flex items-center gap-1 shrink-0"
              >
                <span>Manage Autopay</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>

          {/* 3-Step Visual Autopay & Retry Indicator */}
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-medium text-fg-2">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-surface-2 border border-tint/[0.08]">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              Auto-Debit
            </span>
            <ArrowRight className="w-3 h-3 text-fg-4 shrink-0" />
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-surface-2 border border-tint/[0.08]">
              <span className="w-1.5 h-1.5 rounded-full bg-blue-400" />
              3-Day Smart Retry
            </span>
            <ArrowRight className="w-3 h-3 text-fg-4 shrink-0" />
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-surface-2 border border-tint/[0.08]">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
              Grace Protection
            </span>
          </div>
        </div>

        {/* Billing Profile & GSTIN */}
        <form
          onSubmit={handleSaveBillingProfile}
          className="p-5 rounded-xl bg-surface border border-tint/[0.08] space-y-3.5 min-w-0"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Receipt className="w-4 h-4 text-brand shrink-0" />
              <h3 className="text-sm font-semibold text-fg truncate">Billing Details &amp; GSTIN</h3>
              <InfoHoverCard
                title="Indian GST Tax Split"
                description="Workspaces billed in Karnataka (KA) carry 9% CGST + 9% SGST. Other Indian states carry 18% IGST, and non-Indian exports carry 0% GST."
                example={[
                  { label: 'SAC Code', value: '998314' },
                  { label: 'Karnataka', value: '9% CGST + 9% SGST' },
                  { label: 'Inter-State', value: '18% IGST' },
                ]}
              />
            </div>
            <span className="text-[10px] font-mono text-fg-3 tabular-nums shrink-0">SAC 998314 &middot; 18% GST</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="min-w-0">
              <label className="text-[11px] text-fg-3 block mb-1">Company Legal Name</label>
              <input
                type="text"
                value={billingProfile.legal_name} maxLength={MAX.title}
                onChange={(e) => setBillingProfile((p) => ({ ...p, legal_name: e.target.value }))}
                disabled={!isOwner}
                placeholder="ScalePods LLP"
                className="w-full min-w-0 px-3 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-xs text-fg focus:outline-none focus:border-brand disabled:opacity-60"
              />
            </div>
            <div className="min-w-0">
              <label className="text-[11px] text-fg-3 block mb-1">Indian GSTIN (Optional)</label>
              <input
                type="text"
                value={billingProfile.gstin}
                onChange={(e) =>
                  setBillingProfile((p) => ({ ...p, gstin: e.target.value.toUpperCase() }))
                }
                disabled={!isOwner}
                placeholder="29ABCDE1234F1Z5"
                maxLength={15}
                className="w-full min-w-0 px-3 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-xs font-mono text-fg focus:outline-none focus:border-brand disabled:opacity-60"
              />
            </div>
            <div className="min-w-0">
              <label className="text-[11px] text-fg-3 block mb-1">State / Place of Supply</label>
              <FieldSelect
                value={billingProfile.billing_country !== 'IN' ? 'EXPORT' : (billingProfile.billing_state || 'KA')}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === 'EXPORT') {
                    setBillingProfile((p) => ({ ...p, billing_state: 'EXPORT', billing_country: 'US' }));
                  } else {
                    setBillingProfile((p) => ({ ...p, billing_state: val, billing_country: 'IN' }));
                  }
                }}
                disabled={!isOwner}
                className="w-full min-w-0 truncate pl-3 pr-8 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-xs text-fg focus:outline-none focus:border-brand disabled:opacity-60"
              >
                {INDIAN_STATES.map((st) => (
                  <option key={st.code} value={st.code}>
                    {st.label}
                  </option>
                ))}
              </FieldSelect>
            </div>
            <div className="min-w-0">
              <label className="text-[11px] text-fg-3 block mb-1">Billing Email</label>
              <input
                type="email"
                value={billingProfile.billing_email}
                onChange={(e) => setBillingProfile((p) => ({ ...p, billing_email: e.target.value }))}
                disabled={!isOwner}
                placeholder="finance@company.com"
                className="w-full min-w-0 px-3 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-xs text-fg focus:outline-none focus:border-brand disabled:opacity-60"
              />
            </div>
          </div>

          <div>
            <label className="text-[11px] text-fg-3 block mb-1">Registered Billing Address</label>
            <input
              type="text"
              value={billingProfile.billing_address}
              onChange={(e) => setBillingProfile((p) => ({ ...p, billing_address: e.target.value }))}
              disabled={!isOwner}
              placeholder="Mumbai, Maharashtra 400009"
              className="w-full px-3 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.1] text-xs text-fg focus:outline-none focus:border-brand disabled:opacity-60"
            />
          </div>

          {isOwner && (
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingProfile}
                className="px-3.5 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-semibold text-white disabled:opacity-50"
              >
                {savingProfile ? 'Saving...' : 'Save Billing Details'}
              </button>
            </div>
          )}
        </form>
      </div>

      {/* Invoices Table */}
      <div className="p-5 rounded-xl bg-surface border border-tint/[0.08] space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-brand" />
            <h3 className="text-sm font-semibold text-fg">GST Tax Invoices</h3>
          </div>
          <span className="text-[11px] text-fg-3">Click Download to print or save as PDF</span>
        </div>

        {invoices.length === 0 ? (
          <div className="p-6 rounded-lg bg-canvas border border-tint/[0.05] text-center text-xs text-fg-3">
            No paid invoices recorded yet. Invoices appear automatically after subscription payments.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[11px] text-fg-3 border-b border-tint/[0.08]">
                <tr>
                  <th className="py-2 pr-4">Date</th>
                  <th className="py-2 pr-4">Invoice #</th>
                  <th className="py-2 pr-4">Plan</th>
                  <th className="py-2 pr-4">Paid / Total</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 text-right">Tax Invoice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-tint/[0.05]">
                {invoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="py-2.5 pr-4 text-fg-2 font-mono">
                      {new Date(inv.issued_at).toLocaleDateString()}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-fg">{inv.invoice_number}</td>
                    <td className="py-2.5 pr-4 text-fg-2 capitalize">
                      {inv.plan_slug.replace('_monthly', '')}
                    </td>
                    <td className="py-2.5 pr-4 text-fg font-mono tabular-nums">
                      {formatInr(inv.total_paise)}{' '}
                      <span className="text-[10px] text-fg-3">
                        (incl. {formatInr(inv.gst_paise)} GST)
                      </span>
                    </td>
                    <td className="py-2.5 pr-4">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11.5px] font-medium ${
                          inv.status === 'paid'
                            ? 'bg-success/15 text-success'
                            : inv.status === 'failed'
                            ? 'bg-danger/15 text-danger'
                            : 'bg-warning/15 text-warning'
                        }`}
                      >
                        {inv.status}
                      </span>
                    </td>
                    <td className="py-2.5 text-right">
                      <a
                        href={`/api/email/razorpay/invoices/${inv.id}/download`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface-2 hover:bg-surface-3 border border-tint/[0.1] text-[11px] text-fg"
                      >
                        <Download className="w-3 h-3" />
                        <span>Download</span>
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Bottom Cancel Subscription Card */}
      {isOwner && hasActivePaidSub && (
        <div className="p-5 rounded-xl bg-surface border border-danger/20 flex flex-wrap items-center justify-between gap-4 min-w-0">
          <div className="space-y-0.5 min-w-0">
            <div className="text-sm font-semibold text-fg flex items-center gap-2">
              <XCircle className="w-4 h-4 text-danger shrink-0" />
              <span>
                {subStatus === 'cancelled' || sub?.cancel_at_cycle_end
                  ? 'Subscription Cancellation Scheduled'
                  : 'Cancel Subscription'}
              </span>
              <InfoHoverCard
                title="Cancellation Options"
                description="Choose End of Cycle or Stop Autopay Now — either way, you retain full paid access until the end of the billing period you already paid for."
              />
            </div>
            <p className="text-xs text-fg-3 truncate tabular-nums">
              {subStatus === 'cancelled' || sub?.cancel_at_cycle_end
                ? `Autopay stopped. Access remains active until ${
                    sub?.current_period_end
                      ? new Date(sub.current_period_end).toLocaleDateString()
                      : 'cycle end'
                  }.`
                : 'Choose end-of-cycle or immediate autopay cancellation.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {subStatus === 'cancelled' ? (
              <span className="px-3 py-1.5 rounded-lg border border-transparent bg-warning/10 text-xs font-medium text-warning">
                Autopay Cancelled
              </span>
            ) : sub?.cancel_at_cycle_end ? (
              <button
                type="button"
                onClick={() => handleCancelSubscription('immediate')}
                disabled={cancellingMode !== null}
                className="px-3.5 py-2 rounded-lg border border-transparent bg-danger/10 hover:bg-danger/10 text-xs font-medium text-danger disabled:opacity-50"
              >
                {cancellingMode === 'immediate' ? 'Cancelling...' : 'Cancel Immediately'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowCancelModal(true)}
                className="px-4 py-2 rounded-lg border border-transparent bg-danger/10 hover:bg-danger/10 text-xs font-medium text-danger"
              >
                Cancel Subscription
              </button>
            )}
          </div>
        </div>
      )}

      </>)}

      {/* Upgrade Breakdown Modal */}
      {upgradePreview && (
        <div className="fixed inset-0 z-[80] bg-scrim flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-surface border border-tint/[0.12] p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Rocket className="w-4 h-4 text-brand" />
                <h4 className="text-sm font-semibold text-fg">Confirm Plan Upgrade</h4>
              </div>
              <button
                type="button"
                onClick={() => setUpgradePreview(null)}
                className="text-fg-3 hover:text-fg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-canvas border border-tint/[0.08] flex items-center justify-between text-xs">
              <div>
                <div className="text-fg-3">From</div>
                <div className="font-semibold text-fg">{upgradePreview.current_plan.name}</div>
              </div>
              <ArrowRight className="w-4 h-4 text-brand" />
              <div className="text-right">
                <div className="text-fg-3">To</div>
                <div className="font-semibold text-brand">{upgradePreview.target_plan.name}</div>
              </div>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between text-fg-2">
                <span>Remaining Time in Cycle</span>
                <span className="font-mono">
                  {upgradePreview.days_remaining} / {upgradePreview.total_cycle_days} days
                </span>
              </div>
              <div className="flex justify-between text-fg-2">
                <span>Unused Monthly Quota Remaining</span>
                <span className="font-mono">{upgradePreview.unused_quota_pct}%</span>
              </div>
              <div className="flex justify-between text-success">
                <span>Usage-Adjusted Proration Credit</span>
                <span className="font-mono">+{formatInr(upgradePreview.proration_credit_paise)}</span>
              </div>
              <div className="pt-2 border-t border-tint/[0.08] flex justify-between font-semibold text-fg">
                <span>New Mandate Rate ({upgradePreview.target_plan.name})</span>
                <span className="font-mono">{upgradePreview.target_plan.priceLabel}</span>
              </div>
            </div>

            <p className="text-[11px] text-fg-3 leading-relaxed">
              Authorizing the upgraded mandate unlocks {upgradePreview.target_plan.name} quotas immediately, adds{' '}
              {formatInr(upgradePreview.proration_credit_paise)} proration credit to your billing ledger, and
              automatically cancels your old Razorpay subscription so you are never double-billed.
            </p>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setUpgradePreview(null)}
                className="px-3.5 py-2 rounded-lg bg-surface-2 border border-tint/[0.1] text-xs text-fg-2"
              >
                Keep {upgradePreview.current_plan.name}
              </button>
              <button
                type="button"
                onClick={() => startRazorpayCheckout(upgradePreview.target_plan.slug)}
                className="px-4 py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-semibold text-white"
              >
                Authorize Upgrade
              </button>
            </div>
          </div>
        </div>
      )}

      {/* A lower plan that Razorpay can only reach by ending this subscription */}
      {endForDowngrade && (
        <div className="fixed inset-0 z-50 bg-scrim flex items-center justify-center p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-md rounded-2xl bg-surface border border-line p-6 space-y-4 shadow-2xl">
            <h3 className="text-sm font-semibold text-fg">Move to {endForDowngrade.plan.name}</h3>
            <p className="text-xs text-fg-2">{endForDowngrade.message}</p>
            <p className="text-xs text-fg-2">
              {sub?.current_period_end ? `Your current plan stays until ${new Date(sub.current_period_end).toLocaleDateString()}. ` : ''}
              After that you are on Free until you subscribe to {endForDowngrade.plan.name} here.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEndForDowngrade(null)}
                className="px-3.5 py-2 rounded-lg border border-line text-xs font-medium text-fg-2 hover:text-fg"
              >
                Keep current plan
              </button>
              <button
                type="button"
                disabled={busyPlan !== null}
                onClick={() => requestDowngrade(endForDowngrade.plan, true)}
                className="px-3.5 py-2 rounded-lg bg-danger/10 text-xs font-medium text-danger disabled:opacity-50"
              >
                {busyPlan ? 'Confirming with Razorpay...' : 'End it at period end'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cancel Confirmation Modal */}
      {showCancelModal && (
        <div className="fixed inset-0 z-50 bg-scrim flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-surface border border-danger/30 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-danger" />
                <h4 className="text-sm font-semibold text-fg">Cancel Paid Subscription?</h4>
              </div>
              <button
                type="button"
                onClick={() => setShowCancelModal(false)}
                className="text-fg-3 hover:text-fg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-fg-2 leading-relaxed">
              Choose how you want to cancel your <strong className="text-fg">{entitlements?.plan.name}</strong>{' '}
              Razorpay subscription:
            </p>

            <div className="space-y-2.5">
              <button
                type="button"
                disabled={cancellingMode !== null}
                onClick={() => handleCancelSubscription('cycle_end')}
                className="w-full p-3 rounded-xl bg-surface-2 hover:bg-surface-3 border border-tint/[0.1] text-left space-y-0.5 disabled:opacity-50"
              >
                <div className="text-xs font-semibold text-fg">
                  {cancellingMode === 'cycle_end' ? 'Confirming with Razorpay...' : 'Cancel at end of billing cycle'}
                </div>
                <div className="text-[11px] text-fg-3">
                  Keep full {entitlements?.plan.name} access until{' '}
                  {sub?.current_period_end
                    ? new Date(sub.current_period_end).toLocaleDateString()
                    : 'period end'}
                  , then revert cleanly to Free.
                </div>
              </button>

              <button
                type="button"
                disabled={cancellingMode !== null}
                onClick={() => handleCancelSubscription('immediate')}
                className="w-full p-3 rounded-xl bg-danger/10 hover:bg-danger/10 border border-transparent text-left space-y-0.5 disabled:opacity-50"
              >
                <div className="text-xs font-semibold text-danger">
                  {cancellingMode === 'immediate' ? 'Stopping autopay...' : 'Stop autopay immediately'}
                </div>
                <div className="text-[11px] text-danger/75">
                  Stops the Razorpay mandate right away; your {entitlements?.plan.name} access remains active until period end.
                </div>
              </button>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setShowCancelModal(false)}
                className="px-3.5 py-1.5 rounded-lg text-xs text-fg-3 hover:text-fg"
              >
                Keep Current Plan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compact Legal & Compliance Footer */}
      {!plansOnly && (
      <div className="pt-2 border-t border-tint/[0.06] flex flex-wrap items-center justify-between gap-2 text-[11px] text-fg-3">
        <span>ScalePods AI Infrastructure · Razorpay Recurring Billing</span>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <a href="/terms" target="_blank" rel="noopener noreferrer" className="hover:text-fg-2 transition-colors">
            Terms
          </a>
          <span className="text-fg-4">·</span>
          <a href="/privacy" target="_blank" rel="noopener noreferrer" className="hover:text-fg-2 transition-colors">
            Privacy
          </a>
          <span className="text-fg-4">·</span>
          <a href="/refund-policy" target="_blank" rel="noopener noreferrer" className="hover:text-fg-2 transition-colors">
            Refund Policy
          </a>
          <span className="text-fg-4">·</span>
          <a href="/contact" target="_blank" rel="noopener noreferrer" className="hover:text-fg-2 transition-colors">
            Contact
          </a>
        </div>
      </div>
      )}
    </div>
  );
}

function UsageBar({ label, used, max }: { label: string; used: number; max: number }) {
  const isUnlimited = isUnlimitedQuota(max);
  const pct = getQuotaProgressPercent(used, max);
  const over = !isUnlimited && used > max;

  return (
    <div className="p-4 rounded-xl bg-surface border border-tint/[0.08] space-y-2">
      <div className="flex items-center justify-between text-xs">
        <span className="text-fg-3">{label}</span>
        <span className={`font-mono font-medium tabular-nums ${over ? 'text-warning' : 'text-fg'}`}>
          {used.toLocaleString()} / {formatQuotaLimit(max)}
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-surface-3 overflow-hidden">
        <div
          className={`h-full transition-all ${
            isUnlimited ? 'bg-tint/10' : over || pct >= 90 ? 'bg-amber-400' : 'bg-brand'
          }`}
          style={{ width: isUnlimited ? '12%' : `${pct}%` }}
        />
      </div>
    </div>
  );
}
