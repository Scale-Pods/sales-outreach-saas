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
    topBarClass: string;
    cardClass: string;
    ctaClass: string;
    pill?: string;
  }
> = {
  free: {
    Icon: Shield,
    tagline: 'Solo evaluation & light testing',
    badgeClass: 'bg-zinc-800/80 text-zinc-200 border-white/[0.08]',
    iconClass: 'text-zinc-300',
    topBarClass: 'from-zinc-500/30 via-zinc-600/15 to-transparent',
    cardClass: 'bg-[#101013] border-white/[0.08] hover:border-white/[0.14]',
    ctaClass: 'bg-[#16161A] hover:bg-white/[0.06] text-zinc-100 border border-white/[0.08]',
  },
  basic_monthly: {
    Icon: Zap,
    tagline: 'Multi-inbox outbound starter',
    badgeClass: 'bg-blue-500/10 text-blue-300 border-blue-500/25',
    iconClass: 'text-blue-400',
    topBarClass: 'from-blue-500/50 via-blue-400/20 to-transparent',
    cardClass: 'bg-[#101013] border-white/[0.08] hover:border-white/[0.16]',
    ctaClass: 'bg-[#16161A] hover:bg-white/[0.08] text-white border border-white/[0.10]',
  },
  pro_monthly: {
    Icon: Rocket,
    tagline: 'Full AI Copilot, Sales CRM & API',
    badgeClass: 'bg-indigo-500/15 text-indigo-200 border-indigo-400/30',
    iconClass: 'text-indigo-300',
    topBarClass: 'from-indigo-500/80 via-blue-500/50 to-transparent',
    cardClass:
      'bg-[#111218] border-indigo-500/35 hover:border-indigo-400/50',
    ctaClass: 'bg-blue-600 hover:bg-blue-500 text-white shadow-sm',
    pill: 'Most Popular',
  },
  enterprise_monthly: {
    Icon: Crown,
    tagline: 'Unlimited inboxes & agency scale',
    badgeClass: 'bg-amber-500/10 text-amber-200 border-amber-400/25',
    iconClass: 'text-amber-300',
    topBarClass: 'from-amber-400/60 via-emerald-400/30 to-transparent',
    cardClass:
      'bg-[#101013] border-white/[0.08] hover:border-white/[0.16]',
    ctaClass: 'bg-[#16161A] hover:bg-white/[0.08] text-white border border-white/[0.10]',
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

export function SupabaseBillingView() {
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

  const handlePlanAction = async (targetPlan: BillingPlan) => {
    if (!entitlements) return;
    const currentEffective = entitlements.effective_plan;
    const hasActivePaid = ['active', 'authenticated', 'pending'].includes(
      entitlements.subscription.subscription_status
    );

    if (targetPlan.slug === 'free' || (hasActivePaid && targetPlan.rank < currentEffective.rank)) {
      if (targetPlan.slug === 'free') {
        setShowCancelModal(true);
        return;
      }
      setBusyPlan(targetPlan.slug);
      try {
        const res = await fetch('/api/email/razorpay/downgrade', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ target_plan: targetPlan.slug }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
          showToast('success', `Downgrade to ${targetPlan.name} scheduled for end of billing cycle.`);
          await fetchBillingData(undefined, true);
        } else {
          showToast('error', data.error || 'Failed to schedule downgrade');
        }
      } catch {
        showToast('error', 'Network error scheduling downgrade');
      } finally {
        setBusyPlan(null);
      }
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
        <div className="p-5 rounded-xl bg-[#101013] border border-white/[0.08] flex items-center justify-between">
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
  const subStatus = sub?.subscription_status || 'free';
  const showPaymentBanner = entitlements?.is_grace_period || entitlements?.is_halted;
  const currentEffectiveSlug = (entitlements?.effective_plan.slug || 'free') as PlanSlug;
  const activeVisual = PLAN_VISUALS[currentEffectiveSlug] || PLAN_VISUALS.free;
  const ActivePlanIcon = activeVisual.Icon;
  const hasActivePaidSub =
    sub?.plan_slug !== 'free' && ['active', 'authenticated', 'pending'].includes(subStatus);

  const statusPill = (() => {
    if (subStatus === 'halted') {
      return { text: 'HALTED', cls: 'bg-rose-950/60 text-rose-300 border-rose-500/40' };
    }
    if (subStatus === 'pending') {
      return { text: 'AUTOPAY RETRYING', cls: 'bg-amber-950/60 text-amber-300 border-amber-500/40' };
    }
    if (sub?.cancel_at_cycle_end && sub?.current_period_end) {
      return {
        text: `CANCELS ON ${new Date(sub.current_period_end).toLocaleDateString()}`,
        cls: 'bg-amber-950/50 text-amber-200 border-amber-500/35',
      };
    }
    if (['active', 'authenticated'].includes(subStatus)) {
      return { text: 'ACTIVE', cls: 'bg-emerald-950/50 text-emerald-300 border-emerald-500/35' };
    }
    return { text: subStatus.toUpperCase(), cls: 'bg-zinc-800/70 text-zinc-300 border-zinc-700' };
  })();

  return (
    <div className="space-y-6">
      {toast && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between ${
            toast.type === 'success'
              ? 'bg-emerald-950/50 border-emerald-500/35 text-emerald-200'
              : 'bg-rose-950/50 border-rose-500/35 text-rose-200'
          }`}
        >
          <span>{toast.message}</span>
          <button type="button" onClick={() => setToast(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {activationSuccessMsg && (
        <div className="p-4 rounded-xl bg-gradient-to-r from-emerald-950/60 via-emerald-900/30 to-blue-950/40 border border-emerald-500/40 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            <div>
              <div className="text-xs font-semibold text-emerald-200">Subscription Confirmed</div>
              <div className="text-xs text-emerald-300/90 mt-0.5">{activationSuccessMsg}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActivationSuccessMsg(null)}
            className="text-emerald-300/70 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {checkoutStep && (
        <div className="p-4 rounded-xl bg-blue-950/40 border border-blue-500/40 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <RefreshCw className="w-4 h-4 text-blue-400 animate-spin shrink-0" />
            <div className="text-xs">
              <div className="font-semibold text-white">
                {checkoutStep === 'creating'
                  ? 'Creating secure Razorpay mandate...'
                  : checkoutStep === 'opening'
                  ? 'Opening Razorpay Checkout...'
                  : 'Verifying signature & activating plan...'}
              </div>
              <div className="text-blue-200/80 text-[11px] mt-0.5">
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
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                      : active
                      ? 'bg-blue-500/25 text-blue-200 border-blue-400/50 animate-pulse'
                      : 'bg-zinc-900 text-zinc-500 border-zinc-800'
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
        <div className="p-4 rounded-xl bg-amber-950/40 border border-amber-500/40 flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs">
              <div className="font-semibold text-amber-200">
                {subStatus === 'halted'
                  ? 'Subscription Halted — Payment Retries Exhausted'
                  : `Autopay Retry Scheduled (${sub?.retry_count || 1} attempt${
                      (sub?.retry_count || 1) > 1 ? 's' : ''
                    })`}
              </div>
              <p className="text-amber-300/90 max-w-2xl">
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
              className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-black font-semibold text-xs inline-flex items-center gap-1.5"
            >
              <span>Update Payment Method</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      )}

      {entitlements?.over_limit_inboxes?.is_over_limit && (
        <div className="p-4 rounded-xl bg-amber-950/35 border border-amber-500/35 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs">
            <div className="font-semibold text-amber-200">
              Plan Inbox Cap Active ({entitlements.over_limit_inboxes.active_count} /{' '}
              {entitlements.over_limit_inboxes.allowed_count} inboxes)
            </div>
            <p className="text-amber-200/85">
              Your {entitlements.effective_plan.name} plan allows {entitlements.over_limit_inboxes.allowed_count} active
              sending inbox(es). The oldest {entitlements.over_limit_inboxes.allowed_count} remain active while extra
              inbox(es) ({entitlements.over_limit_inboxes.paused_emails.join(', ')}) are automatically paused from
              campaign dispatch until you upgrade or disconnect an account.
            </p>
          </div>
        </div>
      )}

      {/* Current Plan Summary */}
      <div className="p-5 rounded-xl bg-[#101013] border border-white/[0.08] flex flex-wrap items-center justify-between gap-4">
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
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                Ledger Credit: {formatInr(billingProfile.credit_balance_paise)}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-400">
            {sub?.current_period_end && (
              <div className="flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5" />
                <span>
                  {sub.cancel_at_cycle_end ? 'Access ends on' : 'Next billing date:'}{' '}
                  {new Date(sub.current_period_end).toLocaleDateString()}
                </span>
              </div>
            )}
            {sub?.scheduled_plan_slug && sub.scheduled_plan_slug !== sub.plan_slug && !sub.cancel_at_cycle_end && (
              <div className="flex items-center gap-2 text-amber-300">
                <span>Scheduled switch to {sub.scheduled_plan_slug.replace('_monthly', '')} at cycle end</span>
                {isOwner && (
                  <button
                    type="button"
                    onClick={handleCancelScheduledDowngrade}
                    disabled={busyPlan === 'cancel_scheduled'}
                    className="underline hover:text-white"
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
            className="px-3 py-1.5 rounded-lg bg-[#18181c] border border-white/[0.1] text-xs text-zinc-300 inline-flex items-center gap-1.5 hover:text-white disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? 'Syncing...' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Usage Meters */}
      {entitlements && (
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
            <h3 className="text-sm font-semibold text-white">Plans &amp; Upgrades</h3>
            <InfoHoverCard
              title="Usage-Adjusted Proration"
              description="Mid-cycle upgrades calculate remaining days and unused send quota automatically, crediting the unused balance toward your next tier with zero double-billing."
            />
          </div>
          <p className="text-xs text-zinc-400 truncate">
            Mid-cycle upgrades prorate automatically.
          </p>
        </div>
        <div className="inline-flex items-center p-1 rounded-xl bg-[#101013] border border-white/[0.08]">
          <button
            type="button"
            onClick={() => setBillingInterval('monthly')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              billingInterval === 'monthly'
                ? 'bg-blue-600 text-white'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            onClick={() => setBillingInterval('annual')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors inline-flex items-center gap-1.5 ${
              billingInterval === 'annual'
                ? 'bg-blue-600 text-white'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <span>Annual</span>
            <span className="px-1.5 py-0.2 rounded text-[10px] bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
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
              className={`relative overflow-hidden rounded-2xl border p-6 flex flex-col justify-between gap-5 transition-all duration-200 hover:-translate-y-0.5 ${
                isCurrent
                  ? 'bg-gradient-to-b from-blue-950/35 via-[#11131a] to-[#101014] border-blue-500/60 ring-1 ring-blue-500/30 shadow-lg shadow-blue-950/25'
                  : visual.cardClass
              }`}
            >
              {/* Top Tier Accent Hairline */}
              <div className={`absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r ${visual.topBarClass}`} />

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
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-blue-500/20 text-blue-200 border border-blue-400/40">
                        Active Plan
                      </span>
                    ) : visual.pill ? (
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-500/25 text-indigo-100 border border-indigo-400/45 shadow-sm">
                        {visual.pill}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-[11px] text-zinc-400">{visual.tagline}</p>
                </div>

                {/* Price */}
                <div className="pb-4 border-b border-white/[0.07]">
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-3xl font-bold tracking-tight text-white tabular-nums">
                      {displayPrice}
                    </span>
                    <span className="text-xs text-zinc-400 font-medium">{displayUnit}</span>
                  </div>
                  <div className="text-[11px] mt-1">
                    {isAnnualPreview ? (
                      <span className="text-amber-300/90 font-medium">Annual plans launching soon</span>
                    ) : plan.slug === 'free' ? (
                      <span className="text-zinc-500">Free forever • No card required</span>
                    ) : (
                      <span className="text-zinc-400">GST tax invoice included</span>
                    )}
                  </div>
                </div>

                {/* Quota Specs */}
                <div className="grid grid-cols-3 gap-1.5 text-center">
                  <div className="p-2 rounded-lg bg-white/[0.03] border border-white/[0.05]">
                    <div className="text-xs font-bold text-white font-mono tabular-nums">
                      {isUnlimitedQuota(plan.maxInboxes) ? 'Unlimited' : plan.maxInboxes}
                    </div>
                    <div className="text-[10px] text-zinc-500">Inboxes</div>
                  </div>
                  <div className="p-2 rounded-lg bg-white/[0.03] border border-white/[0.05]">
                    <div className="text-xs font-bold text-white font-mono tabular-nums">
                      {formatCompactQuotaLimit(plan.maxActiveLeads)}
                    </div>
                    <div className="text-[10px] text-zinc-500">Leads</div>
                  </div>
                  <div className="p-2 rounded-lg bg-white/[0.03] border border-white/[0.05]">
                    <div className="text-xs font-bold text-white font-mono tabular-nums">
                      {formatCompactQuotaLimit(plan.maxMonthlyEmails)}
                    </div>
                    <div className="text-[10px] text-zinc-500">Emails/mo</div>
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
                        cap.enabled ? 'text-zinc-200' : 'text-zinc-600'
                      }`}
                    >
                      {cap.enabled ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <Minus className="w-3.5 h-3.5 text-zinc-700 shrink-0" />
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
                  className="w-full py-2.5 rounded-xl text-xs font-semibold bg-zinc-900 border border-zinc-800 text-zinc-500 cursor-not-allowed"
                >
                  Annual Coming Soon
                </button>
              ) : plan.slug === 'free' && !hasActivePaidSub ? (
                <div className="w-full py-2.5 rounded-xl text-xs font-medium text-zinc-400 bg-white/[0.03] border border-white/[0.06] text-center">
                  Current Baseline Tier
                </div>
              ) : isOwner ? (
                <button
                  type="button"
                  disabled={isCurrent || busyPlan === plan.slug || loadingPreview}
                  onClick={() => handlePlanAction(plan)}
                  className={`w-full py-2.5 rounded-xl text-xs font-semibold transition-all inline-flex items-center justify-center gap-1.5 ${
                    isCurrent
                      ? 'bg-white/[0.06] border border-white/[0.08] text-zinc-400 cursor-default'
                      : isDowngrade
                      ? 'bg-[#16161A] hover:bg-white/[0.06] border border-white/[0.08] text-zinc-200 disabled:opacity-50'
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
                <div className="text-[11px] text-zinc-500 text-center py-2">
                  Owner required to change plan
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Payment Method & Autopay Card + Billing Details / GSTIN */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Payment Method & Autopay */}
        <div className="p-5 rounded-xl bg-[#101013] border border-white/[0.08] space-y-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <CreditCard className="w-4 h-4 text-blue-400 shrink-0" />
              <h3 className="text-sm font-semibold text-white truncate">Payment Methods &amp; Autopay</h3>
              <InfoHoverCard
                title="Razorpay Mandate & Security"
                description="Mandates are verified via constant-time HMAC-SHA256 signatures with app-isolated metadata and zero raw card storage."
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
                    ? 'bg-amber-950/50 text-amber-300 border-amber-500/35'
                    : entitlements?.is_grace_period
                    ? 'bg-amber-950/60 text-amber-300 border-amber-500/40'
                    : 'bg-emerald-950/50 text-emerald-300 border-emerald-500/35'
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

          <div className="p-3.5 rounded-lg bg-[#0b0b0e] border border-white/[0.06] flex items-center justify-between gap-3 min-w-0">
            <div className="space-y-0.5 min-w-0">
              <div className="text-xs font-medium text-white truncate">
                {sub?.payment_method_label ||
                  (hasActivePaidSub ? 'Razorpay Recurring Mandate' : 'No saved payment method')}
              </div>
              <div className="text-[11px] text-zinc-400 truncate">
                {hasActivePaidSub ? 'Default renewal mandate' : 'Configured on first paid checkout'}
              </div>
            </div>
            {sub?.razorpay_short_url && (
              <a
                href={sub.razorpay_short_url}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-lg bg-[#16161A] hover:bg-white/[0.08] border border-white/[0.1] text-[11px] text-zinc-200 inline-flex items-center gap-1 shrink-0"
              >
                <span>Manage Autopay</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>

          {/* 3-Step Visual Autopay & Retry Indicator */}
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-medium text-zinc-300">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#16161A] border border-white/[0.08]">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              Auto-Debit
            </span>
            <ArrowRight className="w-3 h-3 text-zinc-600 shrink-0" />
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#16161A] border border-white/[0.08]">
              <span className="w-1.5 h-1.5 rounded-full bg-blue-400" />
              3-Day Smart Retry
            </span>
            <ArrowRight className="w-3 h-3 text-zinc-600 shrink-0" />
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#16161A] border border-white/[0.08]">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
              Grace Protection
            </span>
          </div>
        </div>

        {/* Billing Profile & GSTIN */}
        <form
          onSubmit={handleSaveBillingProfile}
          className="p-5 rounded-xl bg-[#101013] border border-white/[0.08] space-y-3.5 min-w-0"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Receipt className="w-4 h-4 text-blue-400 shrink-0" />
              <h3 className="text-sm font-semibold text-white truncate">Billing Details &amp; GSTIN</h3>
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
            <span className="text-[10px] font-mono text-zinc-400 tabular-nums shrink-0">SAC 998314 &middot; 18% GST</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="min-w-0">
              <label className="text-[11px] text-zinc-400 block mb-1">Company Legal Name</label>
              <input
                type="text"
                value={billingProfile.legal_name}
                onChange={(e) => setBillingProfile((p) => ({ ...p, legal_name: e.target.value }))}
                disabled={!isOwner}
                placeholder="ScalePods LLP"
                className="w-full min-w-0 px-3 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-blue-500 disabled:opacity-60"
              />
            </div>
            <div className="min-w-0">
              <label className="text-[11px] text-zinc-400 block mb-1">Indian GSTIN (Optional)</label>
              <input
                type="text"
                value={billingProfile.gstin}
                onChange={(e) =>
                  setBillingProfile((p) => ({ ...p, gstin: e.target.value.toUpperCase() }))
                }
                disabled={!isOwner}
                placeholder="29ABCDE1234F1Z5"
                maxLength={15}
                className="w-full min-w-0 px-3 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs font-mono text-white focus:outline-none focus:border-blue-500 disabled:opacity-60"
              />
            </div>
            <div className="min-w-0">
              <label className="text-[11px] text-zinc-400 block mb-1">State / Place of Supply</label>
              <select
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
                className="w-full min-w-0 truncate pl-3 pr-8 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-blue-500 disabled:opacity-60"
              >
                {INDIAN_STATES.map((st) => (
                  <option key={st.code} value={st.code} className="bg-[#101013]">
                    {st.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-0">
              <label className="text-[11px] text-zinc-400 block mb-1">Billing Email</label>
              <input
                type="email"
                value={billingProfile.billing_email}
                onChange={(e) => setBillingProfile((p) => ({ ...p, billing_email: e.target.value }))}
                disabled={!isOwner}
                placeholder="finance@company.com"
                className="w-full min-w-0 px-3 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-blue-500 disabled:opacity-60"
              />
            </div>
          </div>

          <div>
            <label className="text-[11px] text-zinc-400 block mb-1">Registered Billing Address</label>
            <input
              type="text"
              value={billingProfile.billing_address}
              onChange={(e) => setBillingProfile((p) => ({ ...p, billing_address: e.target.value }))}
              disabled={!isOwner}
              placeholder="Mumbai, Maharashtra 400009"
              className="w-full px-3 py-1.5 rounded-lg bg-[#18181c] border border-white/[0.1] text-xs text-white focus:outline-none focus:border-blue-500 disabled:opacity-60"
            />
          </div>

          {isOwner && (
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingProfile}
                className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white disabled:opacity-50"
              >
                {savingProfile ? 'Saving...' : 'Save Billing Details'}
              </button>
            </div>
          )}
        </form>
      </div>

      {/* Invoices Table */}
      <div className="p-5 rounded-xl bg-[#101013] border border-white/[0.08] space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-blue-400" />
            <h3 className="text-sm font-semibold text-white">GST Tax Invoices</h3>
          </div>
          <span className="text-[11px] text-zinc-500">Click Download to print or save as PDF</span>
        </div>

        {invoices.length === 0 ? (
          <div className="p-6 rounded-lg bg-[#0b0b0e] border border-white/[0.05] text-center text-xs text-zinc-500">
            No paid invoices recorded yet. Invoices appear automatically after subscription payments.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[11px] text-zinc-500 border-b border-white/[0.08]">
                <tr>
                  <th className="py-2 pr-4">Date</th>
                  <th className="py-2 pr-4">Invoice #</th>
                  <th className="py-2 pr-4">Plan</th>
                  <th className="py-2 pr-4">Paid / Total</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 text-right">Tax Invoice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {invoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="py-2.5 pr-4 text-zinc-300 font-mono">
                      {new Date(inv.issued_at).toLocaleDateString()}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-white">{inv.invoice_number}</td>
                    <td className="py-2.5 pr-4 text-zinc-300 capitalize">
                      {inv.plan_slug.replace('_monthly', '')}
                    </td>
                    <td className="py-2.5 pr-4 text-white font-mono tabular-nums">
                      {formatInr(inv.total_paise)}{' '}
                      <span className="text-[10px] text-zinc-500">
                        (incl. {formatInr(inv.gst_paise)} GST)
                      </span>
                    </td>
                    <td className="py-2.5 pr-4">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                          inv.status === 'paid'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : inv.status === 'failed'
                            ? 'bg-rose-500/15 text-rose-300'
                            : 'bg-amber-500/15 text-amber-300'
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
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#18181c] hover:bg-zinc-800 border border-white/[0.1] text-[11px] text-zinc-200"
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
        <div className="p-5 rounded-xl bg-[#101013] border border-rose-500/20 flex flex-wrap items-center justify-between gap-4 min-w-0">
          <div className="space-y-0.5 min-w-0">
            <div className="text-sm font-semibold text-white flex items-center gap-2">
              <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>
                {sub?.cancel_at_cycle_end ? 'Subscription Cancellation Scheduled' : 'Cancel Subscription'}
              </span>
              <InfoHoverCard
                title="Cancellation Options"
                description="Choose End of Cycle to retain paid limits until the current billing period expires, or Cancel Immediately to downgrade to Free right away."
              />
            </div>
            <p className="text-xs text-zinc-400 truncate tabular-nums">
              {sub?.cancel_at_cycle_end
                ? `Access remains active until ${
                    sub.current_period_end
                      ? new Date(sub.current_period_end).toLocaleDateString()
                      : 'cycle end'
                  }.`
                : 'Choose end-of-cycle or immediate cancellation.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {sub?.cancel_at_cycle_end ? (
              <button
                type="button"
                onClick={() => handleCancelSubscription('immediate')}
                disabled={cancellingMode !== null}
                className="px-3.5 py-2 rounded-lg border border-rose-500/35 bg-rose-950/30 hover:bg-rose-950/50 text-xs font-medium text-rose-300 disabled:opacity-50"
              >
                {cancellingMode === 'immediate' ? 'Cancelling...' : 'Cancel Immediately'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowCancelModal(true)}
                className="px-4 py-2 rounded-lg border border-rose-500/35 bg-rose-950/30 hover:bg-rose-950/50 text-xs font-medium text-rose-300"
              >
                Cancel Subscription
              </button>
            )}
          </div>
        </div>
      )}

      {/* Upgrade Breakdown Modal */}
      {upgradePreview && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#121216] border border-white/[0.12] p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Rocket className="w-4 h-4 text-indigo-400" />
                <h4 className="text-sm font-semibold text-white">Confirm Plan Upgrade</h4>
              </div>
              <button
                type="button"
                onClick={() => setUpgradePreview(null)}
                className="text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-[#0b0b0e] border border-white/[0.08] flex items-center justify-between text-xs">
              <div>
                <div className="text-zinc-400">From</div>
                <div className="font-semibold text-white">{upgradePreview.current_plan.name}</div>
              </div>
              <ArrowRight className="w-4 h-4 text-blue-400" />
              <div className="text-right">
                <div className="text-zinc-400">To</div>
                <div className="font-semibold text-indigo-300">{upgradePreview.target_plan.name}</div>
              </div>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between text-zinc-300">
                <span>Remaining Time in Cycle</span>
                <span className="font-mono">
                  {upgradePreview.days_remaining} / {upgradePreview.total_cycle_days} days
                </span>
              </div>
              <div className="flex justify-between text-zinc-300">
                <span>Unused Monthly Quota Remaining</span>
                <span className="font-mono">{upgradePreview.unused_quota_pct}%</span>
              </div>
              <div className="flex justify-between text-emerald-300">
                <span>Usage-Adjusted Proration Credit</span>
                <span className="font-mono">+{formatInr(upgradePreview.proration_credit_paise)}</span>
              </div>
              <div className="pt-2 border-t border-white/[0.08] flex justify-between font-semibold text-white">
                <span>New Mandate Rate ({upgradePreview.target_plan.name})</span>
                <span className="font-mono">{upgradePreview.target_plan.priceLabel}</span>
              </div>
            </div>

            <p className="text-[11px] text-zinc-400 leading-relaxed">
              Authorizing the upgraded mandate unlocks {upgradePreview.target_plan.name} quotas immediately, adds{' '}
              {formatInr(upgradePreview.proration_credit_paise)} proration credit to your billing ledger, and
              automatically cancels your old Razorpay subscription so you are never double-billed.
            </p>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setUpgradePreview(null)}
                className="px-3.5 py-2 rounded-lg bg-[#18181c] border border-white/[0.1] text-xs text-zinc-300"
              >
                Keep {upgradePreview.current_plan.name}
              </button>
              <button
                type="button"
                onClick={() => startRazorpayCheckout(upgradePreview.target_plan.slug)}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
              >
                Authorize Upgrade
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cancel Confirmation Modal */}
      {showCancelModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#121216] border border-rose-500/30 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-400" />
                <h4 className="text-sm font-semibold text-white">Cancel Paid Subscription?</h4>
              </div>
              <button
                type="button"
                onClick={() => setShowCancelModal(false)}
                className="text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-zinc-300 leading-relaxed">
              Choose how you want to cancel your <strong className="text-white">{entitlements?.plan.name}</strong>{' '}
              Razorpay subscription:
            </p>

            <div className="space-y-2.5">
              <button
                type="button"
                disabled={cancellingMode !== null}
                onClick={() => handleCancelSubscription('cycle_end')}
                className="w-full p-3 rounded-xl bg-[#18181c] hover:bg-zinc-800 border border-white/[0.1] text-left space-y-0.5 disabled:opacity-50"
              >
                <div className="text-xs font-semibold text-white">
                  {cancellingMode === 'cycle_end' ? 'Confirming with Razorpay...' : 'Cancel at end of billing cycle'}
                </div>
                <div className="text-[11px] text-zinc-400">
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
                className="w-full p-3 rounded-xl bg-rose-950/30 hover:bg-rose-950/50 border border-rose-500/30 text-left space-y-0.5 disabled:opacity-50"
              >
                <div className="text-xs font-semibold text-rose-300">
                  {cancellingMode === 'immediate' ? 'Terminating mandate...' : 'Cancel immediately'}
                </div>
                <div className="text-[11px] text-rose-200/75">
                  Immediately ends Razorpay mandate and reverts workspace quotas to Free (1 inbox, no CRM/Copilot).
                </div>
              </button>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setShowCancelModal(false)}
                className="px-3.5 py-1.5 rounded-lg text-xs text-zinc-400 hover:text-white"
              >
                Keep Current Plan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compact Legal & Compliance Footer */}
      <div className="pt-2 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
        <span>ScalePods AI Infrastructure · Razorpay Recurring Billing</span>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <a href="/terms" target="_blank" rel="noopener noreferrer" className="hover:text-zinc-300 transition-colors">
            Terms
          </a>
          <span className="text-zinc-700">·</span>
          <a href="/privacy" target="_blank" rel="noopener noreferrer" className="hover:text-zinc-300 transition-colors">
            Privacy
          </a>
          <span className="text-zinc-700">·</span>
          <a href="/refund-policy" target="_blank" rel="noopener noreferrer" className="hover:text-zinc-300 transition-colors">
            Refund Policy
          </a>
          <span className="text-zinc-700">·</span>
          <a href="/contact" target="_blank" rel="noopener noreferrer" className="hover:text-zinc-300 transition-colors">
            Contact
          </a>
        </div>
      </div>
    </div>
  );
}

function UsageBar({ label, used, max }: { label: string; used: number; max: number }) {
  const isUnlimited = isUnlimitedQuota(max);
  const pct = getQuotaProgressPercent(used, max);
  const over = !isUnlimited && used > max;

  return (
    <div className="p-4 rounded-xl bg-[#101013] border border-white/[0.08] space-y-2">
      <div className="flex items-center justify-between text-xs">
        <span className="text-zinc-400">{label}</span>
        <span className={`font-mono font-medium tabular-nums ${over ? 'text-amber-300' : 'text-white'}`}>
          {used.toLocaleString()} / {formatQuotaLimit(max)}
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
        <div
          className={`h-full transition-all ${
            isUnlimited ? 'bg-zinc-600/60' : over || pct >= 90 ? 'bg-amber-400' : 'bg-blue-500'
          }`}
          style={{ width: isUnlimited ? '12%' : `${pct}%` }}
        />
      </div>
    </div>
  );
}
