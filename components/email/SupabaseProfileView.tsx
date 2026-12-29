'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  User,
  Building2,
  Shield,
  Copy,
  Check,
  Save,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Camera,
  Trash2,
  LogOut,
  Zap,
  Rocket,
  Crown,
  CreditCard,
  ArrowUpRight,
} from 'lucide-react';
import { Select, InfoTooltip } from '@/components/email/ui';
import { createClient } from '@/lib/email/supabase/client';
import { cachedFetchJson } from '@/lib/email/client-cache';
import { formatQuotaLimit } from '@/lib/email/billing/format';
import { compressImageForUpload } from '@/lib/email/compress-image';
import { CreditCoin } from '@/components/platform/credit-coin';

interface SupabaseProfileViewProps {
  onOpenSecurityModal: () => void;
  onWorkspaceRenamed?: (name: string) => void;
  onSignOut?: () => void;
  onManageBilling?: () => void;
}

const TIMEZONE_OPTIONS = [
  { value: 'Asia/Kolkata', label: 'Asia/Kolkata (IST, UTC+05:30)' },
  { value: 'America/New_York', label: 'America/New_York (EST/EDT)' },
  { value: 'America/Los_Angeles', label: 'America/Los_Angeles (PST/PDT)' },
  { value: 'America/Chicago', label: 'America/Chicago (CST/CDT)' },
  { value: 'Europe/London', label: 'Europe/London (GMT/BST)' },
  { value: 'Europe/Berlin', label: 'Europe/Berlin (CET/CEST)' },
  { value: 'UTC', label: 'UTC (Coordinated Universal Time)' },
  { value: 'Australia/Sydney', label: 'Australia/Sydney (AEST/AEDT)' },
];

export function SupabaseProfileView({
  onOpenSecurityModal,
  onWorkspaceRenamed,
  onSignOut,
  onManageBilling,
}: SupabaseProfileViewProps) {
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [defaultTimezone, setDefaultTimezone] = useState('Asia/Kolkata');

  const [workspaceId, setWorkspaceId] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [physicalAddress, setPhysicalAddress] = useState('');
  const [workspaceRole, setWorkspaceRole] = useState('member');
  const [canEditWorkspace, setCanEditWorkspace] = useState(false);

  const [usage, setUsage] = useState<any>(null);
  const [entitlements, setEntitlements] = useState<any>(null);
  const [creditWallet, setCreditWallet] = useState<{
    balance: number;
    lifetime_used: number;
    lifetime_purchased?: number;
    monthly_allowance?: number;
    next_reset_at?: string;
    renews_with_plan?: boolean;
  } | null>(null);
  const [creditTxns, setCreditTxns] = useState<any[]>([]);
  const [storageOverview, setStorageOverview] = useState<{
    counts: { leads: number; campaigns: number; kb_docs: number; ai_sessions: number };
    retention_policy: string;
  } | null>(null);

  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const showToast = (type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 5000);
  };

  const fetchProfile = useCallback(async (silent = false) => {
    try {
      if (!silent) setIsLoading(true);
      const res = await fetch('/api/email/profile');
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to load profile');
      }

      setFullName(data.profile?.full_name || '');
      setEmail(data.profile?.email || '');
      setAvatarUrl(data.profile?.avatar_url || null);
      setDefaultTimezone(data.profile?.default_timezone || 'Asia/Kolkata');

      setWorkspaceId(data.workspace?.id || '');
      setWorkspaceName(data.workspace?.name || '');
      setPhysicalAddress(data.workspace?.physical_address || '');
      setWorkspaceRole(data.workspace?.role || 'member');
      setCanEditWorkspace(Boolean(data.workspace?.canEditWorkspaceName));

      setUsage(data.usage || null);

      try {
        const [credData, storData, entData] = await Promise.all([
          cachedFetchJson('/api/email/credits', { ttlMs: 30_000 }),
          cachedFetchJson('/api/email/workspace/storage', { ttlMs: 30_000 }),
          cachedFetchJson('/api/email/billing/entitlements', { ttlMs: 30_000 }),
        ]);
        if (credData.success && credData.wallet) {
          setCreditWallet(credData.wallet);
          setCreditTxns(Array.isArray(credData.transactions) ? credData.transactions.slice(0, 5) : []);
        }
        if (storData.success && storData.counts) {
          setStorageOverview({
            counts: storData.counts,
            retention_policy: storData.retention_policy,
          });
        }
        if (entData.success && entData.entitlements) {
          setEntitlements(entData.entitlements);
        }
      } catch {
        // ignore credit/storage/billing fetch errors
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Network error loading profile');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchProfile();
  }, [fetchProfile]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsSaving(true);
      const payload: Record<string, any> = {
        full_name: fullName,
        default_timezone: defaultTimezone,
      };

      if (canEditWorkspace && workspaceName.trim()) {
        payload.workspace_name = workspaceName.trim();
      }
      if (canEditWorkspace) {
        payload.physical_address = physicalAddress.trim();
      }

      const res = await fetch('/api/email/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to save profile settings');
      }

      if (canEditWorkspace && workspaceName.trim() && onWorkspaceRenamed) {
        onWorkspaceRenamed(workspaceName.trim());
      }
      window.dispatchEvent(new CustomEvent('scalepods:profile-updated'));
      showToast('success', 'Profile and workspace settings saved.');
      await fetchProfile(true);
    } catch (err: any) {
      showToast('error', err?.message || 'Error saving settings');
    } finally {
      setIsSaving(false);
    }
  };

  const handleAvatarSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      showToast('error', 'Please choose a PNG, JPG, or WebP image.');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      showToast('error', 'That photo is over 15 MB. Please choose a smaller one.');
      return;
    }

    try {
      setIsUploadingAvatar(true);
      // Crop to a square and shrink to 512px before upload: keeps each photo to a few dozen KB
      // and removes camera metadata such as location.
      const { file: prepared } = await compressImageForUpload(file, { maxWidth: 512, maxHeight: 512, squareCrop: true, quality: 0.85 });
      if (prepared.size > 2 * 1024 * 1024) {
        throw new Error('Profile picture must be 2 MB or smaller.');
      }
      const fd = new FormData();
      fd.append('file', prepared);
      const res = await fetch('/api/email/profile/avatar', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to upload avatar');
      }
      setAvatarUrl(data.avatar_url || null);
      window.dispatchEvent(new CustomEvent('scalepods:profile-updated'));
      showToast('success', 'Profile picture updated.');
    } catch (err: any) {
      showToast('error', err?.message || 'Avatar upload failed');
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  const handleRemoveAvatar = async () => {
    try {
      setIsUploadingAvatar(true);
      const res = await fetch('/api/email/profile/avatar', { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to remove avatar');
      }
      setAvatarUrl(null);
      window.dispatchEvent(new CustomEvent('scalepods:profile-updated'));
      showToast('success', 'Reverted to character avatar.');
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to remove avatar');
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  const handleLocalSignOut = async () => {
    if (onSignOut) {
      onSignOut();
      return;
    }
    const supabase = createClient();
    await supabase.auth.signOut().catch(() => {});
    window.location.href = '/dashboard/email';
  };

  const initials = (fullName || email || 'U')
    .split(/[\s.@_-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');

  if (isLoading) {
    return (
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="h-36 rounded-2xl border border-line skeleton-shimmer" />
        <div className="h-64 rounded-2xl border border-line skeleton-shimmer" />
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-line pb-5">
        <div className="flex items-center gap-3.5 min-w-0">
          {avatarUrl ? (
            <img
              src={avatarUrl}
              alt={fullName || email || 'Profile avatar'}
              className="w-12 h-12 rounded-2xl object-cover border border-brand/30 shrink-0"
            />
          ) : (
            <div className="w-12 h-12 rounded-2xl bg-brand/20 border border-transparent flex items-center justify-center text-base font-bold text-brand shrink-0">
              {initials}
            </div>
          )}
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-fg tracking-tight truncate">
              {fullName || 'Account Profile & Notification Preferences'}
            </h2>
            <p className="text-xs text-fg-3 font-mono truncate flex items-center gap-1.5">
              <span className="truncate">{email}</span> ·{' '}
              <span className="inline-flex items-center gap-1">
                Role: <span className="text-fg ">{workspaceRole}</span>
                {!canEditWorkspace && <InfoTooltip content="Requires Workspace Admin or Owner permission" />}
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenSecurityModal}
            className="px-3.5 py-2 rounded-xl bg-surface-2 border border-line hover:border-brand/40 text-xs font-medium text-fg inline-flex items-center gap-2 transition-colors"
          >
            <Shield className="w-3.5 h-3.5 text-brand" />
            Account Security &amp; 2FA
          </button>
          <button
            type="button"
            onClick={handleLocalSignOut}
            className="px-3.5 py-2 rounded-xl bg-surface-2 border border-line hover:border-danger/40 text-xs font-medium text-danger hover:bg-danger/10 inline-flex items-center gap-2 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 max-w-md p-3.5 rounded-xl border text-xs shadow-2xl flex items-center gap-2.5 ${
            toast.type === 'success'
              ? 'bg-surface border-success/40 text-success'
              : 'bg-surface border-danger/40 text-danger'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-success" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 text-danger" />
          )}
          <span>{toast.message}</span>
        </div>
      )}

      <form onSubmit={handleSaveProfile} className="space-y-6">
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
          {/* Card 1: Personal Profile */}
          <div className="rounded-2xl bg-surface border border-line p-6 space-y-4">
            <div className="flex items-center gap-2 border-b border-line pb-3">
              <User className="w-4 h-4 text-brand" />
              <h3 className="text-sm font-semibold text-fg">Personal Information</h3>
            </div>

            <div className="p-3.5 rounded-xl bg-canvas border border-line flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                {avatarUrl ? (
                  <img
                    src={avatarUrl}
                    alt={fullName || email || 'Profile picture'}
                    className="w-11 h-11 rounded-full object-cover border border-tint/[0.14] shrink-0"
                  />
                ) : (
                  <div className="w-11 h-11 rounded-full bg-brand/20 border border-transparent flex items-center justify-center text-sm font-bold text-brand shrink-0">
                    {initials}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-xs font-medium text-fg">Profile Picture</div>
                  <div className="text-[11px] text-fg-3">
                    PNG, JPG, or WebP · cropped square and resized for you
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleAvatarSelected}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={isUploadingAvatar}
                  onClick={() => avatarInputRef.current?.click()}
                  className="px-2.5 py-1.5 rounded-lg bg-surface-2 border border-line hover:border-brand/40 text-xs font-medium text-fg inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <Camera className="w-3.5 h-3.5 text-brand" />
                  {isUploadingAvatar ? 'Uploading...' : avatarUrl ? 'Change' : 'Upload Photo'}
                </button>
                {avatarUrl && (
                  <button
                    type="button"
                    disabled={isUploadingAvatar}
                    onClick={handleRemoveAvatar}
                    aria-label="Remove profile picture"
                    className="px-2.5 py-1.5 rounded-lg bg-surface-2 border border-line hover:border-danger/40 text-xs font-medium text-danger hover:bg-danger/10 inline-flex items-center gap-1 transition-colors disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-fg-2 block">Full Name</label>
              <input
                type="text"
                value={fullName} maxLength={120}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Alex Rivera"
                className="w-full px-3 py-2 rounded-lg bg-surface-2 border border-line text-xs text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-fg-2 block">Account Email (Read-only)</label>
              <input
                type="email"
                value={email}
                readOnly
                disabled
                className="w-full px-3 py-2 rounded-lg bg-canvas border border-line text-xs text-fg-3 font-mono cursor-not-allowed"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-fg-2 block">Default Timezone</label>
              <Select
                value={defaultTimezone}
                onValueChange={setDefaultTimezone}
                options={TIMEZONE_OPTIONS}
              />
            </div>
          </div>

          {/* Card 2: Workspace & Plan Quotas */}
          <div className="rounded-2xl bg-surface border border-line p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-brand" />
                <h3 className="text-sm font-semibold text-fg">Workspace &amp; Plan Quotas</h3>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-brand/15 border border-transparent text-[11px] font-medium capitalize text-brand">
                {usage?.plan_tier || 'free'} plan
              </span>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-fg-2 block">
                Workspace Name {!canEditWorkspace && '(Owner / Admin only)'}
              </label>
              <input
                type="text"
                value={workspaceName} maxLength={120}
                onChange={(e) => setWorkspaceName(e.target.value)}
                disabled={!canEditWorkspace}
                className="w-full px-3 py-2 rounded-lg bg-surface-2 border border-line text-xs text-fg focus:outline-none focus:border-brand disabled:opacity-60 disabled:cursor-not-allowed"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-fg-2 block" htmlFor="workspace-physical-address">
                Legal Mailing Address (CAN-SPAM / Compliance) {!canEditWorkspace && '(Owner / Admin only)'}
              </label>
              <textarea
                id="workspace-physical-address"
                rows={2}
                value={physicalAddress}
                onChange={(e) => setPhysicalAddress(e.target.value)}
                disabled={!canEditWorkspace}
                placeholder="e.g. ScalePods Inc., 548 Market St #41290, San Francisco, CA 94104"
                className="w-full px-3 py-2 rounded-lg bg-surface-2 border border-line text-xs text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand disabled:opacity-60 disabled:cursor-not-allowed resize-none"
              />
              <p className="text-[11px] text-fg-3">
                Available as <code className="text-fg-2">{'{{physical_address}}'}</code> and auto-appended when Physical Address Footer is enabled in Campaign Settings.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-fg-2 block">Workspace ID</label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={workspaceId}
                  readOnly
                  className="flex-1 px-3 py-2 rounded-lg bg-canvas border border-line text-xs text-fg-3 font-mono"
                />
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(workspaceId);
                    setCopiedId(true);
                    setTimeout(() => setCopiedId(false), 1500);
                  }}
                  className="px-3 py-2 rounded-lg bg-surface-2 border border-line hover:border-tint/[0.16] text-xs text-fg-2 inline-flex items-center gap-1.5"
                >
                  {copiedId ? <Check className="w-3.5 h-3.5 text-success" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedId ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>

            {entitlements && (() => {
              const planSlug = entitlements.effective_plan?.slug || 'free';
              const subStatus = entitlements.subscription?.subscription_status || 'free';
              const cancelEnd = Boolean(entitlements.subscription?.cancel_at_cycle_end);
              const periodEnd = entitlements.subscription?.current_period_end;
              const TierIcon =
                planSlug === 'enterprise_monthly'
                  ? Crown
                  : planSlug === 'pro_monthly'
                  ? Rocket
                  : planSlug === 'basic_monthly'
                  ? Zap
                  : Shield;
              const badgeCls =
                planSlug === 'enterprise_monthly'
                  ? 'bg-warning/15 text-warning border-transparent'
                  : planSlug === 'pro_monthly'
                  ? 'bg-brand/20 text-brand border-indigo-400/35'
                  : planSlug === 'basic_monthly'
                  ? 'bg-brand/15 text-brand border-transparent'
                  : 'bg-surface-3/70 text-fg-2 border-tint/[0.16]';
              const pillText =
                subStatus === 'halted'
                  ? 'HALTED'
                  : subStatus === 'pending'
                  ? 'AUTOPAY RETRYING'
                  : cancelEnd && periodEnd
                  ? `CANCELS ON ${new Date(periodEnd).toLocaleDateString()}`
                  : ['active', 'authenticated'].includes(subStatus)
                  ? 'ACTIVE'
                  : subStatus.toUpperCase();
              return (
                <div className="p-3.5 rounded-xl bg-canvas border border-line flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg border text-xs font-semibold ${badgeCls}`}
                      >
                        <TierIcon className="w-3.5 h-3.5" />
                        <span>{entitlements.effective_plan?.name || 'Free'} Plan</span>
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-tint/[0.05] text-fg-2 border border-tint/[0.08]">
                        {pillText}
                      </span>
                    </div>
                    <div className="text-[11px] text-fg-3">
                      {periodEnd
                        ? `${cancelEnd ? 'Ends on' : 'Renews on'} ${new Date(periodEnd).toLocaleDateString()}`
                        : 'Manage subscription, GSTIN details, Autopay & invoices'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (onManageBilling) {
                        onManageBilling();
                      } else {
                        window.location.href = '/dashboard/billing';
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-surface-3 border border-line text-xs font-medium text-fg inline-flex items-center gap-1.5"
                  >
                    <CreditCard className="w-3.5 h-3.5 text-brand" />
                    <span>Manage Billing</span>
                    <ArrowUpRight className="w-3 h-3 text-fg-3" />
                  </button>
                </div>
              );
            })()}

            {usage && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 tabular-nums">
                <div className="p-2.5 rounded-xl bg-canvas border border-line">
                  <span className="text-[10px] text-fg-3 block">Inboxes</span>
                  <span className="text-xs font-semibold text-fg font-mono">
                    {usage.inboxes?.used ?? 0} / {formatQuotaLimit(usage.inboxes?.max ?? 5)}
                  </span>
                </div>
                <div className="p-2.5 rounded-xl bg-canvas border border-line">
                  <span className="text-[10px] text-fg-3 block">Active Leads</span>
                  <span className="text-xs font-semibold text-fg font-mono">
                    {(usage.leads?.used ?? 0).toLocaleString()} / {formatQuotaLimit(usage.leads?.max ?? 1000)}
                  </span>
                </div>
                <div className="p-2.5 rounded-xl bg-canvas border border-line">
                  <span className="text-[10px] text-fg-3 block">Monthly Sends</span>
                  <span className="text-xs font-semibold text-fg font-mono">
                    {(usage.monthly_sends?.used ?? 0).toLocaleString()} / {formatQuotaLimit(usage.monthly_sends?.max ?? 5000)}
                  </span>
                </div>
              </div>
            )}

            {creditWallet && (
              <div className="p-3 rounded-xl bg-canvas border border-brand/25 space-y-2">
                <div className="flex items-center justify-between text-xs tabular-nums">
                  <span className="inline-flex items-center gap-1.5 font-medium text-fg"><CreditCoin size={18} />Credits</span>
                  <span className="px-2 py-0.5 rounded-full bg-brand/15 border border-transparent text-brand font-semibold">
                    {creditWallet.balance.toLocaleString()} available
                  </span>
                </div>
                <div className="text-[11px] text-fg-3 tabular-nums">
                  Used this billing month: {creditWallet.lifetime_used.toLocaleString()} credits · AI, lead finding and email checks share this balance
                  {creditWallet.monthly_allowance && creditWallet.next_reset_at
                    ? creditWallet.renews_with_plan
                      ? ` · ${creditWallet.monthly_allowance.toLocaleString()} more are added when your plan renews on ${new Date(creditWallet.next_reset_at).toLocaleDateString()}`
                      : ` · topped up to ${creditWallet.monthly_allowance.toLocaleString()} on ${new Date(creditWallet.next_reset_at).toLocaleDateString()}`
                    : ''}
                </div>
                {creditTxns.length > 0 && (
                  <div className="pt-1.5 border-t border-tint/[0.06] space-y-1">
                    {creditTxns.slice(0, 3).map((tx: any) => (
                      <div key={tx.id} className="flex items-center justify-between text-[11px] text-fg-3 tabular-nums">
                        <span className="truncate">{tx.reason}</span>
                        <span className={tx.type === 'refund' || tx.type === 'grant' ? 'text-success' : 'text-fg-2'}>
                          {tx.type === 'deduct' ? '-' : '+'}
                          {tx.amount}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {storageOverview && (
              <div className="p-3 rounded-xl bg-canvas border border-line space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-fg">Workspace Storage &amp; Retention</span>
                  <span className="text-[10px] font-mono text-success">Auto-Pruning Active</span>
                </div>
                <div className="grid grid-cols-4 gap-2 text-center">
                  <div className="p-2 rounded-lg bg-surface border border-tint/[0.05]">
                    <span className="text-[10px] text-fg-3 block">Leads</span>
                    <span className="text-xs font-semibold text-fg font-mono tabular-nums">
                      {storageOverview.counts.leads.toLocaleString()}
                    </span>
                  </div>
                  <div className="p-2 rounded-lg bg-surface border border-tint/[0.05]">
                    <span className="text-[10px] text-fg-3 block">Campaigns</span>
                    <span className="text-xs font-semibold text-fg font-mono tabular-nums">
                      {storageOverview.counts.campaigns.toLocaleString()}
                    </span>
                  </div>
                  <div className="p-2 rounded-lg bg-surface border border-tint/[0.05]">
                    <span className="text-[10px] text-fg-3 block">KB Docs</span>
                    <span className="text-xs font-semibold text-fg font-mono tabular-nums">
                      {storageOverview.counts.kb_docs.toLocaleString()}
                    </span>
                  </div>
                  <div className="p-2 rounded-lg bg-surface border border-tint/[0.05]">
                    <span className="text-[10px] text-fg-3 block">AI Sessions</span>
                    <span className="text-xs font-semibold text-fg font-mono tabular-nums">
                      {storageOverview.counts.ai_sessions.toLocaleString()}
                    </span>
                  </div>
                </div>
                <div className="text-[11px] text-fg-3 font-mono">
                  {storageOverview.retention_policy}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isSaving}
            className="px-5 py-2.5 rounded-xl bg-brand-solid hover:bg-brand-solid-hover text-xs font-semibold text-white inline-flex items-center gap-2 transition-colors disabled:opacity-50"
          >
            {isSaving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            {isSaving ? 'Saving Changes...' : 'Save Profile & Workspace'}
          </button>
        </div>
      </form>
    </div>
  );
}
