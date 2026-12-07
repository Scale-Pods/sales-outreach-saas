'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  User,
  Building2,
  Bell,
  Shield,
  Copy,
  Check,
  Save,
  Send,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Clock,
  Mail,
  Camera,
  Trash2,
  LogOut,
  Zap,
  Rocket,
  Crown,
  CreditCard,
  ArrowUpRight,
} from 'lucide-react';
import { Select, Checkbox, InfoTooltip } from '@/components/email/ui';
import { createClient } from '@/lib/email/supabase/client';
import { cachedFetchJson } from '@/lib/email/client-cache';
import { formatQuotaLimit } from '@/lib/email/billing/format';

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
  const [isTestingNotif, setIsTestingNotif] = useState(false);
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
    lifetime_purchased: number;
  } | null>(null);
  const [creditTxns, setCreditTxns] = useState<any[]>([]);
  const [storageOverview, setStorageOverview] = useState<{
    counts: { leads: number; campaigns: number; kb_docs: number; ai_sessions: number };
    retention_policy: string;
  } | null>(null);

  const [notifyEmail, setNotifyEmail] = useState('');
  const [notifyPositive, setNotifyPositive] = useState(true);
  const [notifyNegative, setNotifyNegative] = useState(false);
  const [notifyOoo, setNotifyOoo] = useState(false);
  const [notifyAllReplies, setNotifyAllReplies] = useState(false);
  const [notifyDisconnect, setNotifyDisconnect] = useState(false);
  const [notificationLogs, setNotificationLogs] = useState<any[]>([]);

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

      if (data.notifications) {
        setNotifyEmail(data.notifications.notify_email || data.profile?.email || '');
        setNotifyPositive(data.notifications.notify_on_positive ?? true);
        setNotifyNegative(data.notifications.notify_on_negative ?? false);
        setNotifyOoo(data.notifications.notify_on_ooo ?? false);
        setNotifyAllReplies(data.notifications.notify_on_all_replies ?? false);
        setNotifyDisconnect(data.notifications.notify_on_disconnect ?? false);
      }

      setNotificationLogs(Array.isArray(data.notificationLogs) ? data.notificationLogs : []);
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
        notifications: {
          notify_email: notifyEmail,
          notify_on_positive: notifyPositive,
          notify_on_negative: notifyNegative,
          notify_on_ooo: notifyOoo,
          notify_on_all_replies: notifyAllReplies,
          notify_on_disconnect: notifyDisconnect,
        },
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
        throw new Error(data.error || 'Failed to save preferences');
      }

      if (canEditWorkspace && workspaceName.trim() && onWorkspaceRenamed) {
        onWorkspaceRenamed(workspaceName.trim());
      }
      window.dispatchEvent(new CustomEvent('scalepods:profile-updated'));
      showToast('success', 'Profile, workspace & reply notification preferences saved.');
      await fetchProfile(true);
    } catch (err: any) {
      showToast('error', err?.message || 'Error saving settings');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSendTestNotification = async () => {
    try {
      setIsTestingNotif(true);
      const res = await fetch('/api/email/profile/test-notification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notify_email: notifyEmail }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed sending test notification');
      }
      showToast('success', data.message || 'Test notification sent.');
      await fetchProfile(true);
    } catch (err: any) {
      showToast('error', err?.message || 'Test notification failed');
    } finally {
      setIsTestingNotif(false);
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
    if (file.size > 2 * 1024 * 1024) {
      showToast('error', 'Profile picture must be 2 MB or smaller.');
      return;
    }

    try {
      setIsUploadingAvatar(true);
      const fd = new FormData();
      fd.append('file', file);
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
        <div className="h-36 rounded-2xl border border-[#27272A] skeleton-shimmer" />
        <div className="h-64 rounded-2xl border border-[#27272A] skeleton-shimmer" />
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#27272A] pb-5">
        <div className="flex items-center gap-3.5 min-w-0">
          {avatarUrl ? (
            <img
              src={avatarUrl}
              alt={fullName || email || 'Profile avatar'}
              className="w-12 h-12 rounded-2xl object-cover border border-blue-500/30 shrink-0"
            />
          ) : (
            <div className="w-12 h-12 rounded-2xl bg-blue-600/20 border border-blue-500/30 flex items-center justify-center text-base font-bold text-blue-300 shrink-0">
              {initials}
            </div>
          )}
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-white tracking-tight truncate">
              {fullName || 'Account Profile & Notification Preferences'}
            </h2>
            <p className="text-xs text-zinc-400 font-mono truncate flex items-center gap-1.5">
              <span className="truncate">{email}</span> ·{' '}
              <span className="inline-flex items-center gap-1">
                Role: <span className="text-zinc-200 uppercase">{workspaceRole}</span>
                {!canEditWorkspace && <InfoTooltip content="Requires Workspace Admin or Owner permission" />}
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenSecurityModal}
            className="px-3.5 py-2 rounded-xl bg-[#18181B] border border-[#27272A] hover:border-blue-500/40 text-xs font-medium text-zinc-200 inline-flex items-center gap-2 transition-colors"
          >
            <Shield className="w-3.5 h-3.5 text-blue-400" />
            Account Security &amp; 2FA
          </button>
          <button
            type="button"
            onClick={handleLocalSignOut}
            className="px-3.5 py-2 rounded-xl bg-[#18181B] border border-[#27272A] hover:border-rose-500/40 text-xs font-medium text-rose-400 hover:bg-rose-500/10 inline-flex items-center gap-2 transition-colors"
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
              ? 'bg-[#101013] border-emerald-500/40 text-emerald-300'
              : 'bg-[#101013] border-rose-500/40 text-rose-300'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
          )}
          <span>{toast.message}</span>
        </div>
      )}

      <form onSubmit={handleSaveProfile} className="space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Card 1: Personal Profile */}
          <div className="rounded-2xl bg-[#111113] border border-[#27272A] p-6 space-y-4">
            <div className="flex items-center gap-2 border-b border-[#27272A] pb-3">
              <User className="w-4 h-4 text-blue-400" />
              <h3 className="text-sm font-semibold text-white">Personal Information</h3>
            </div>

            <div className="p-3.5 rounded-xl bg-[#09090B] border border-[#27272A] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                {avatarUrl ? (
                  <img
                    src={avatarUrl}
                    alt={fullName || email || 'Profile picture'}
                    className="w-11 h-11 rounded-full object-cover border border-white/[0.14] shrink-0"
                  />
                ) : (
                  <div className="w-11 h-11 rounded-full bg-blue-600/20 border border-blue-500/30 flex items-center justify-center text-sm font-bold text-blue-300 shrink-0">
                    {initials}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-xs font-medium text-white">Profile Picture</div>
                  <div className="text-[11px] text-zinc-400">
                    PNG, JPG, or WebP up to 2 MB · Defaults to character icon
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
                  className="px-2.5 py-1.5 rounded-lg bg-[#18181B] border border-[#27272A] hover:border-blue-500/40 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <Camera className="w-3.5 h-3.5 text-blue-400" />
                  {isUploadingAvatar ? 'Uploading...' : avatarUrl ? 'Change' : 'Upload Photo'}
                </button>
                {avatarUrl && (
                  <button
                    type="button"
                    disabled={isUploadingAvatar}
                    onClick={handleRemoveAvatar}
                    aria-label="Remove profile picture"
                    className="px-2.5 py-1.5 rounded-lg bg-[#18181B] border border-[#27272A] hover:border-rose-500/40 text-xs font-medium text-rose-400 hover:bg-rose-500/10 inline-flex items-center gap-1 transition-colors disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300 block">Full Name</label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Alex Rivera"
                className="w-full px-3 py-2 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300 block">Account Email (Read-only)</label>
              <input
                type="email"
                value={email}
                readOnly
                disabled
                className="w-full px-3 py-2 rounded-lg bg-[#09090B] border border-[#27272A] text-xs text-zinc-400 font-mono cursor-not-allowed"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300 block">Default Timezone</label>
              <Select
                value={defaultTimezone}
                onValueChange={setDefaultTimezone}
                options={TIMEZONE_OPTIONS}
              />
            </div>
          </div>

          {/* Card 2: Workspace & Plan Quotas */}
          <div className="rounded-2xl bg-[#111113] border border-[#27272A] p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-[#27272A] pb-3">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-blue-400" />
                <h3 className="text-sm font-semibold text-white">Workspace &amp; Plan Quotas</h3>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-blue-600/15 border border-blue-500/30 text-[10px] font-mono uppercase text-blue-300">
                {usage?.plan_tier || 'free'} plan
              </span>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300 block">
                Workspace Name {!canEditWorkspace && '(Owner / Admin only)'}
              </label>
              <input
                type="text"
                value={workspaceName}
                onChange={(e) => setWorkspaceName(e.target.value)}
                disabled={!canEditWorkspace}
                className="w-full px-3 py-2 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-white focus:outline-none focus:border-blue-500 disabled:opacity-60 disabled:cursor-not-allowed"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300 block" htmlFor="workspace-physical-address">
                Legal Mailing Address (CAN-SPAM / Compliance) {!canEditWorkspace && '(Owner / Admin only)'}
              </label>
              <textarea
                id="workspace-physical-address"
                rows={2}
                value={physicalAddress}
                onChange={(e) => setPhysicalAddress(e.target.value)}
                disabled={!canEditWorkspace}
                placeholder="e.g. ScalePods Inc., 548 Market St #41290, San Francisco, CA 94104"
                className="w-full px-3 py-2 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-blue-500 disabled:opacity-60 disabled:cursor-not-allowed resize-none"
              />
              <p className="text-[11px] text-zinc-500">
                Available as <code className="text-zinc-300">{'{{physical_address}}'}</code> and auto-appended when Physical Address Footer is enabled in Campaign Settings.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300 block">Workspace ID</label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={workspaceId}
                  readOnly
                  className="flex-1 px-3 py-2 rounded-lg bg-[#09090B] border border-[#27272A] text-xs text-zinc-400 font-mono"
                />
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(workspaceId);
                    setCopiedId(true);
                    setTimeout(() => setCopiedId(false), 1500);
                  }}
                  className="px-3 py-2 rounded-lg bg-[#18181B] border border-[#27272A] hover:border-zinc-500 text-xs text-zinc-300 inline-flex items-center gap-1.5"
                >
                  {copiedId ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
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
                  ? 'bg-amber-500/15 text-amber-200 border-amber-400/35'
                  : planSlug === 'pro_monthly'
                  ? 'bg-indigo-500/20 text-indigo-200 border-indigo-400/35'
                  : planSlug === 'basic_monthly'
                  ? 'bg-blue-500/15 text-blue-300 border-blue-500/30'
                  : 'bg-zinc-800/70 text-zinc-300 border-zinc-700';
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
                <div className="p-3.5 rounded-xl bg-[#09090B] border border-[#27272A] flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg border text-xs font-semibold ${badgeCls}`}
                      >
                        <TierIcon className="w-3.5 h-3.5" />
                        <span>{entitlements.effective_plan?.name || 'Free'} Plan</span>
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white/[0.05] text-zinc-300 border border-white/[0.08]">
                        {pillText}
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-400">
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
                        window.location.href = '/dashboard/email?tab=settings&section=billing';
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#18181B] hover:bg-zinc-800 border border-[#27272A] text-xs font-medium text-white inline-flex items-center gap-1.5"
                  >
                    <CreditCard className="w-3.5 h-3.5 text-blue-400" />
                    <span>Manage Billing</span>
                    <ArrowUpRight className="w-3 h-3 text-zinc-400" />
                  </button>
                </div>
              );
            })()}

            {usage && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 tabular-nums">
                <div className="p-2.5 rounded-xl bg-[#09090B] border border-[#27272A]">
                  <span className="text-[10px] text-zinc-500 block">Inboxes</span>
                  <span className="text-xs font-semibold text-white font-mono">
                    {usage.inboxes?.used ?? 0} / {formatQuotaLimit(usage.inboxes?.max ?? 5)}
                  </span>
                </div>
                <div className="p-2.5 rounded-xl bg-[#09090B] border border-[#27272A]">
                  <span className="text-[10px] text-zinc-500 block">Active Leads</span>
                  <span className="text-xs font-semibold text-white font-mono">
                    {(usage.leads?.used ?? 0).toLocaleString()} / {formatQuotaLimit(usage.leads?.max ?? 1000)}
                  </span>
                </div>
                <div className="p-2.5 rounded-xl bg-[#09090B] border border-[#27272A]">
                  <span className="text-[10px] text-zinc-500 block">Monthly Sends</span>
                  <span className="text-xs font-semibold text-white font-mono">
                    {(usage.monthly_sends?.used ?? 0).toLocaleString()} / {formatQuotaLimit(usage.monthly_sends?.max ?? 5000)}
                  </span>
                </div>
              </div>
            )}

            {creditWallet && (
              <div className="p-3 rounded-xl bg-[#09090B] border border-blue-500/25 space-y-2">
                <div className="flex items-center justify-between text-xs tabular-nums">
                  <span className="font-medium text-white">Verification Credit Wallet</span>
                  <span className="px-2 py-0.5 rounded-full bg-blue-600/15 border border-blue-500/30 text-blue-300 font-semibold">
                    {creditWallet.balance.toLocaleString()} available
                  </span>
                </div>
                <div className="text-[11px] text-zinc-400 tabular-nums">
                  Lifetime used: {creditWallet.lifetime_used.toLocaleString()} credits · 1 credit = 1 email verification
                </div>
                {creditTxns.length > 0 && (
                  <div className="pt-1.5 border-t border-white/[0.06] space-y-1">
                    {creditTxns.slice(0, 3).map((tx: any) => (
                      <div key={tx.id} className="flex items-center justify-between text-[11px] text-zinc-400 tabular-nums">
                        <span className="truncate">{tx.reason}</span>
                        <span className={tx.type === 'refund' || tx.type === 'grant' ? 'text-emerald-400' : 'text-zinc-300'}>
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
              <div className="p-3 rounded-xl bg-[#09090B] border border-[#27272A] space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-white">Workspace Storage &amp; Retention</span>
                  <span className="text-[10px] font-mono text-emerald-400">Auto-Pruning Active</span>
                </div>
                <div className="grid grid-cols-4 gap-2 text-center">
                  <div className="p-2 rounded-lg bg-[#111113] border border-white/[0.05]">
                    <span className="text-[10px] text-zinc-500 block">Leads</span>
                    <span className="text-xs font-semibold text-white font-mono tabular-nums">
                      {storageOverview.counts.leads.toLocaleString()}
                    </span>
                  </div>
                  <div className="p-2 rounded-lg bg-[#111113] border border-white/[0.05]">
                    <span className="text-[10px] text-zinc-500 block">Campaigns</span>
                    <span className="text-xs font-semibold text-white font-mono tabular-nums">
                      {storageOverview.counts.campaigns.toLocaleString()}
                    </span>
                  </div>
                  <div className="p-2 rounded-lg bg-[#111113] border border-white/[0.05]">
                    <span className="text-[10px] text-zinc-500 block">KB Docs</span>
                    <span className="text-xs font-semibold text-white font-mono tabular-nums">
                      {storageOverview.counts.kb_docs.toLocaleString()}
                    </span>
                  </div>
                  <div className="p-2 rounded-lg bg-[#111113] border border-white/[0.05]">
                    <span className="text-[10px] text-zinc-500 block">AI Sessions</span>
                    <span className="text-xs font-semibold text-white font-mono tabular-nums">
                      {storageOverview.counts.ai_sessions.toLocaleString()}
                    </span>
                  </div>
                </div>
                <div className="text-[11px] text-zinc-400 font-mono">
                  {storageOverview.retention_policy}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Card 3: Reply Notification Alerts */}
        <div className="rounded-2xl bg-[#111113] border border-[#27272A] p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#27272A] pb-4">
            <div className="flex items-center gap-2.5">
              <Bell className="w-4 h-4 text-blue-400" />
              <div>
                <h3 className="text-sm font-semibold text-white">Reply Notification Preferences</h3>
                <p className="text-xs text-zinc-400">
                  Choose which reply categories send instant email alerts and which destination email receives them.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={isTestingNotif}
              onClick={handleSendTestNotification}
              className="px-3.5 py-2 rounded-lg bg-[#18181B] border border-[#27272A] hover:border-blue-500/40 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 self-start sm:self-auto disabled:opacity-50"
            >
              {isTestingNotif ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5 text-blue-400" />}
              Send Test Notification
            </button>
          </div>

          <div className="space-y-1.5 max-w-lg">
            <label className="text-xs font-medium text-zinc-300 block">Notification Email Address</label>
            <div className="relative">
              <Mail className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                value={notifyEmail}
                onChange={(e) => setNotifyEmail(e.target.value)}
                placeholder="alerts@yourcompany.com"
                className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-white font-mono focus:outline-none focus:border-blue-500"
              />
            </div>
            <p className="text-[11px] text-zinc-500">
              Instant reply alerts are sent via your active connected workspace inbox with deduplication per message.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <div className="p-3.5 rounded-xl bg-[#09090B] border border-[#27272A] flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-white">Positive Reply Alerts</div>
                <div className="text-[11px] text-zinc-400 mt-0.5">
                  Notify when AI classifies a reply as <span className="text-emerald-400">interested</span>,{' '}
                  <span className="text-emerald-400">meeting_booked</span>, or <span className="text-emerald-400">won</span>.
                </div>
              </div>
              <Checkbox checked={notifyPositive} onCheckedChange={setNotifyPositive} />
            </div>

            <div className="p-3.5 rounded-xl bg-[#09090B] border border-[#27272A] flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-white">Negative Reply Alerts</div>
                <div className="text-[11px] text-zinc-400 mt-0.5">
                  Notify when classified as <span className="text-rose-400">not_interested</span>,{' '}
                  <span className="text-rose-400">wrong_person</span>, or opt-out.
                </div>
              </div>
              <Checkbox checked={notifyNegative} onCheckedChange={setNotifyNegative} />
            </div>

            <div className="p-3.5 rounded-xl bg-[#09090B] border border-[#27272A] flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-white">Out of Office (OOO) Alerts</div>
                <div className="text-[11px] text-zinc-400 mt-0.5">
                  Notify when an auto-responder <span className="text-amber-400">out_of_office</span> reply arrives.
                </div>
              </div>
              <Checkbox checked={notifyOoo} onCheckedChange={setNotifyOoo} />
            </div>

            <div className="p-3.5 rounded-xl bg-[#09090B] border border-[#27272A] flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-white">All Inbound Replies</div>
                <div className="text-[11px] text-zinc-400 mt-0.5">
                  Notify on every non-bounce prospect reply regardless of AI category.
                </div>
              </div>
              <Checkbox checked={notifyAllReplies} onCheckedChange={setNotifyAllReplies} />
            </div>

            <div className="p-3.5 rounded-xl bg-[#09090B] border border-[#27272A] flex items-start justify-between gap-3 md:col-span-2">
              <div>
                <div className="text-xs font-medium text-white">Account Disconnect Notifications</div>
                <div className="text-[11px] text-zinc-400 mt-0.5">
                  Alert this address if an inbox token expires (<code className="text-zinc-300">needs_reconnect</code>).
                </div>
              </div>
              <Checkbox checked={notifyDisconnect} onCheckedChange={setNotifyDisconnect} />
            </div>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isSaving}
            className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white inline-flex items-center gap-2 transition-colors disabled:opacity-50"
          >
            {isSaving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            {isSaving ? 'Saving Changes...' : 'Save Profile & Notification Settings'}
          </button>
        </div>
      </form>

      {/* Recent Notification Dispatches */}
      <div className="rounded-2xl bg-[#111113] border border-[#27272A] p-5 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-zinc-300">
          <Clock className="w-3.5 h-3.5 text-zinc-400" />
          Recent Notification Alerts
        </div>
        {notificationLogs.length === 0 ? (
          <p className="text-xs text-zinc-500">No reply notifications dispatched yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[11px] text-zinc-500 border-b border-[#27272A]">
                <tr>
                  <th className="py-2 pr-4">Category</th>
                  <th className="py-2 pr-4">Prospect</th>
                  <th className="py-2 pr-4">Recipient</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#27272A]">
                {notificationLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 pr-4 font-mono text-zinc-300">{log.category}</td>
                    <td className="py-2 pr-4 text-zinc-300">{log.lead_email || '-'}</td>
                    <td className="py-2 pr-4 font-mono text-zinc-300">{log.notify_email}</td>
                    <td className="py-2 pr-4">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-mono ${
                          log.status === 'sent'
                            ? 'bg-emerald-500/15 text-emerald-400'
                            : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {log.status}
                      </span>
                    </td>
                    <td className="py-2 text-zinc-500 font-mono">
                      {new Date(log.created_at).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
