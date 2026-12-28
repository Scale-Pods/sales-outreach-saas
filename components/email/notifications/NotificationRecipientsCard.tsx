'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  MoreHorizontal,
  PauseCircle,
  Plus,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { SkeletonBlock } from '@/components/email/ui';
import {
  MAX_CAMPAIGN_RECIPIENTS,
  MAX_WORKSPACE_RECIPIENTS,
  isValidRecipientEmail,
  parsePastedRecipientEmails,
  type NotificationCategoryKey,
} from '@/lib/email/notification-recipient-rules';
import {
  CAMPAIGN_CATEGORY_DESCRIPTORS,
  WORKSPACE_CATEGORY_DESCRIPTORS,
  summarizeCategories,
  type NotificationRecipientItem,
} from './types';

function getInitials(displayName: string | null | undefined, email: string): string {
  const source = (displayName || email || '?').trim();
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function StatusBadge({
  status,
  unsubscribedAt,
}: {
  status: NotificationRecipientItem['status'];
  unsubscribedAt?: string | null;
}) {
  if (unsubscribedAt) {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-transparent bg-warning/10 text-warning font-medium"
      >
        <PauseCircle className="w-3 h-3 shrink-0" />
        <span>Stopped alerts</span>
      </Badge>
    );
  }
  if (status === 'verified') {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-transparent bg-success/10 text-success font-medium"
      >
        <CheckCircle2 className="w-3 h-3 shrink-0" />
        <span>Verified</span>
      </Badge>
    );
  }
  if (status === 'pending') {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-transparent bg-warning/10 text-warning font-medium"
      >
        <Clock className="w-3 h-3 shrink-0" />
        <span>Pending verification</span>
      </Badge>
    );
  }
  if (status === 'bouncing') {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-transparent bg-danger/15 text-danger font-medium"
      >
        <AlertTriangle className="w-3 h-3 shrink-0" />
        <span>Bouncing</span>
      </Badge>
    );
  }
  return (
    <Badge
      variant="outline"
      className="gap-1 border-line bg-surface-2 text-fg-3 font-medium"
    >
      <PauseCircle className="w-3 h-3 shrink-0" />
      <span>Disabled</span>
    </Badge>
  );
}

export interface NotificationRecipientsCardProps {
  scope: 'workspace' | 'campaign';
  campaignId?: string | null;
  recipients: NotificationRecipientItem[];
  isLoading: boolean;
  tableReady: boolean;
  errorMessage?: string | null;
  canEdit: boolean;
  ownerEmail?: string | null;
  onRecipientsMutated: (next: NotificationRecipientItem[]) => void;
  onRefreshRequested: () => Promise<void> | void;
  onSendTestToRecipient?: (email: string) => void;
  testingEmail?: string | null;
  /** no box of its own: for screens where the list sits straight on the page */
  flat?: boolean;
}

export function NotificationRecipientsCard({
  scope,
  campaignId,
  recipients,
  isLoading,
  tableReady,
  errorMessage,
  canEdit,
  ownerEmail,
  onRecipientsMutated,
  onRefreshRequested,
  onSendTestToRecipient,
  testingEmail,
  flat,
}: NotificationRecipientsCardProps) {
  const maxLimit = scope === 'workspace' ? MAX_WORKSPACE_RECIPIENTS : MAX_CAMPAIGN_RECIPIENTS;
  const descriptors =
    scope === 'workspace' ? WORKSPACE_CATEGORY_DESCRIPTORS : CAMPAIGN_CATEGORY_DESCRIPTORS;

  const [inputValue, setInputValue] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);

  const [editingCategoriesId, setEditingCategoriesId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const editingRecipient = useMemo(
    () => recipients.find((r) => r.id === editingCategoriesId) || null,
    [recipients, editingCategoriesId]
  );

  // Tick every second only when any pending recipient still has an active 60s resend cooldown
  const hasActiveCooldown = useMemo(() => {
    return recipients.some((r) => {
      if (r.status !== 'pending' || !r.verification_sent_at) return false;
      const elapsed = nowMs - new Date(r.verification_sent_at).getTime();
      return elapsed >= 0 && elapsed < 60_000;
    });
  }, [recipients, nowMs]);

  useEffect(() => {
    if (!hasActiveCooldown) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasActiveCooldown]);

  // Prefill workspace owner's email when list is empty and owner hasn't typed anything
  const [prefilledOnce, setPrefilledOnce] = useState(false);
  useEffect(() => {
    if (
      scope === 'workspace' &&
      !isLoading &&
      tableReady &&
      recipients.length === 0 &&
      ownerEmail &&
      !prefilledOnce &&
      !inputValue.trim()
    ) {
      setInputValue(ownerEmail);
      setPrefilledOnce(true);
    }
  }, [scope, isLoading, tableReady, recipients.length, ownerEmail, prefilledOnce, inputValue]);

  const validateBeforeAdd = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      return { valid: false as const, error: 'Enter an email address or paste a list.' };
    }
    const rawTokens = trimmed
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const parsed = parsePastedRecipientEmails(trimmed);
    const parsedSet = new Set(parsed.map((p) => p.email));

    const invalidTokens = rawTokens.filter((tok) => {
      const m = tok.match(/<([^<>@\s]+@[^<>@\s]+)>$/);
      const candidate = (m ? m[1] : tok).trim().toLowerCase();
      return !isValidRecipientEmail(candidate) || !parsedSet.has(candidate);
    });

    if (parsed.length === 0 || (rawTokens.length === 1 && invalidTokens.length > 0)) {
      return { valid: false as const, error: 'Enter a valid email address (e.g. ops@company.com).' };
    }

    const existing = new Set(recipients.map((r) => r.email.toLowerCase()));
    const fresh = parsed.filter((p) => !existing.has(p.email));
    if (fresh.length === 0) {
      return { valid: false as const, error: 'All entered addresses are already on this list.' };
    }
    if (recipients.length + fresh.length > maxLimit) {
      return {
        valid: false as const,
        error: `Recipient limit is ${maxLimit} for ${scope} notifications (${recipients.length}/${maxLimit} used).`,
      };
    }

    return {
      valid: true as const,
      entries: fresh,
      skippedInvalid: invalidTokens.length,
    };
  };

  const handleAdd = async (rawOverride?: string) => {
    if (!canEdit || isAdding) return;
    const raw = rawOverride ?? inputValue;
    const check = validateBeforeAdd(raw);
    if (!check.valid) {
      setInputError(check.error);
      return;
    }

    setInputError(null);
    setIsAdding(true);
    try {
      const res = await fetch('/api/email/notifications/recipients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope,
          ...(scope === 'campaign' && campaignId ? { campaign_id: campaignId } : {}),
          emails: check.entries.map((e) =>
            e.display_name ? `${e.display_name} <${e.email}>` : e.email
          ),
          categories: scope === 'workspace' ? ['positive', 'disconnect'] : ['positive'],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        const msg = data?.error || 'Could not add recipient';
        setInputError(msg);
        toast.error(msg);
        return;
      }

      const addedList = Array.isArray(data.recipients) ? (data.recipients as NotificationRecipientItem[]) : [];
      onRecipientsMutated([...recipients, ...addedList]);
      setInputValue('');
      setNowMs(Date.now());

      if (Array.isArray(data.verification_warnings) && data.verification_warnings.length > 0) {
        toast.error(`Added recipient, but verification send warned: ${data.verification_warnings[0]}`);
      } else {
        toast.success(
          addedList.length === 1
            ? `Added ${addedList[0].email}${addedList[0].status === 'verified' ? ' (verified)' : ' · verification sent'}`
            : `Added ${addedList.length} recipients`
        );
      }
      await onRefreshRequested();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Network error adding recipient';
      setInputError(msg);
      toast.error(msg);
    } finally {
      setIsAdding(false);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = e.clipboardData?.getData('text') || '';
    if (!/[\n,;]/.test(pasted)) return;
    // Allow pasting clean comma/newline separated values into field so user sees what is parsed
    const nextVal = inputValue ? `${inputValue}\n${pasted}` : pasted;
    e.preventDefault();
    setInputValue(nextVal);
    setInputError(null);
  };

  const handleToggleDisabled = async (item: NotificationRecipientItem) => {
    if (!canEdit || busyId) return;
    const nextDisabled = item.status !== 'disabled';
    const nextStatus = nextDisabled ? 'disabled' : item.verified_at ? 'verified' : 'pending';
    const previous = recipients;
    onRecipientsMutated(
      recipients.map((r) => (r.id === item.id ? { ...r, status: nextStatus } : r))
    );
    setBusyId(item.id);
    try {
      const res = await fetch(`/api/email/notifications/recipients/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ disabled: nextDisabled }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        onRecipientsMutated(previous);
        toast.error(data?.error || 'Could not update recipient');
        return;
      }
      toast.success(nextDisabled ? `Paused alerts for ${item.email}` : `Resumed alerts for ${item.email}`);
    } catch {
      onRecipientsMutated(previous);
      toast.error('Network error updating recipient');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleCategory = async (
    item: NotificationRecipientItem,
    categoryKey: NotificationCategoryKey
  ) => {
    if (!canEdit || busyId) return;
    const current = Array.isArray(item.categories) ? item.categories : (['positive'] as NotificationCategoryKey[]);
    const exists = current.includes(categoryKey);
    if (exists && current.length <= 1) {
      toast.error('Each recipient must subscribe to at least one category.');
      return;
    }
    const nextCategories: NotificationCategoryKey[] = exists
      ? current.filter((c) => c !== categoryKey)
      : [...current, categoryKey];

    const previous = recipients;
    onRecipientsMutated(
      recipients.map((r) => (r.id === item.id ? { ...r, categories: nextCategories } : r))
    );
    setBusyId(item.id);
    try {
      const res = await fetch(`/api/email/notifications/recipients/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ categories: nextCategories }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        onRecipientsMutated(previous);
        toast.error(data?.error || 'Failed updating categories');
        return;
      }
      toast.success(`Updated alert categories for ${item.email}`);
    } catch {
      onRecipientsMutated(previous);
      toast.error('Network error updating categories');
    } finally {
      setBusyId(null);
    }
  };

  const handleResendVerification = async (item: NotificationRecipientItem) => {
    if (!canEdit || busyId) return;
    setBusyId(item.id);
    try {
      const res = await fetch(`/api/email/notifications/recipients/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resend_verification: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        toast.error(data?.error || 'Could not resend verification');
        return;
      }
      const sentAt = new Date().toISOString();
      onRecipientsMutated(
        recipients.map((r) => (r.id === item.id ? { ...r, verification_sent_at: sentAt } : r))
      );
      setNowMs(Date.now());
      toast.success(`Verification email resent to ${item.email}`);
    } catch {
      toast.error('Network error resending verification');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmRemove = async (item: NotificationRecipientItem) => {
    if (!canEdit || busyId) return;
    const previous = recipients;
    onRecipientsMutated(recipients.filter((r) => r.id !== item.id));
    setConfirmRemoveId(null);
    setBusyId(item.id);
    try {
      const res = await fetch(`/api/email/notifications/recipients/${item.id}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        onRecipientsMutated(previous);
        toast.error(data?.error || 'Failed removing recipient');
        return;
      }
      toast.success(`Removed ${item.email}`);
    } catch {
      onRecipientsMutated(previous);
      toast.error('Network error removing recipient');
    } finally {
      setBusyId(null);
    }
  };

  const remainingCooldownSec = (item: NotificationRecipientItem): number => {
    if (item.status !== 'pending' || !item.verification_sent_at) return 0;
    const elapsedMs = nowMs - new Date(item.verification_sent_at).getTime();
    if (elapsedMs < 0 || elapsedMs >= 60_000) return 0;
    return Math.ceil((60_000 - elapsedMs) / 1000);
  };

  return (
    <div className={flat ? 'space-y-4 min-w-0' : 'rounded-xl border border-line bg-surface p-5 space-y-4 min-w-0'}>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3.5">
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-brand shrink-0" />
            <h3 className="text-sm font-semibold text-fg">
              {scope === 'workspace' ? 'Notification Recipients' : 'Campaign Recipients'}
            </h3>
          </div>
          <p className="text-xs text-fg-3">
            {scope === 'workspace'
              ? 'Team members notified when reply or inbox events occur. Changes apply immediately.'
              : 'Additional or override recipients scoped to this campaign.'}
          </p>
        </div>
        <Badge
          variant="outline"
          className="font-mono tabular-nums border-line bg-surface-2 text-fg-2 shrink-0"
        >
          {recipients.length} / {maxLimit}
        </Badge>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-lg border border-transparent bg-danger/10 px-3.5 py-2.5 text-xs text-danger flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {!tableReady && !isLoading ? (
        <div className="rounded-xl border border-transparent bg-warning/10 p-4 text-xs text-warning space-y-1">
          <p className="font-medium">Not switched on yet</p>
          <p className="opacity-90">Adding more alert recipients isn&apos;t available for your account yet. Please contact support.</p>
        </div>
      ) : (
        <>
          {/* Add recipient form */}
          <div className="space-y-2">
            <label
              htmlFor={`add-recipient-${scope}-${campaignId || 'ws'}`}
              className="text-xs font-medium text-fg-2 block"
            >
              Add recipient email or paste list
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <textarea
                id={`add-recipient-${scope}-${campaignId || 'ws'}`}
                rows={inputValue.includes('\n') ? 2 : 1}
                value={inputValue}
                disabled={!canEdit || isAdding}
                onChange={(e) => {
                  setInputValue(e.target.value);
                  if (inputError) setInputError(null);
                }}
                onPaste={handlePaste}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleAdd();
                  }
                }}
                aria-invalid={Boolean(inputError)}
                aria-describedby={`add-recipient-hint-${scope}`}
                placeholder="ae@company.com, ops@company.com"
                className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-surface-2 border border-line text-xs text-fg placeholder:text-fg-3 font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60 resize-none disabled:opacity-50"
              />
              <button
                type="button"
                disabled={!canEdit || isAdding || recipients.length >= maxLimit}
                onClick={() => handleAdd()}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-medium text-white shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50"
              >
                {isAdding ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                <span>{isAdding ? 'Adding...' : 'Add recipient'}</span>
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <p id={`add-recipient-hint-${scope}`} className="text-fg-3">
                Press Enter to add, or paste comma / newline separated emails (defaults to{' '}
                {scope === 'workspace' ? 'Positive + Error/Disconnect' : 'Positive'} alerts). Your own email auto-verifies.
              </p>
              {ownerEmail &&
                canEdit &&
                !recipients.some((r) => r.email.toLowerCase() === ownerEmail.toLowerCase()) && (
                  <button
                    type="button"
                    disabled={isAdding}
                    onClick={() => handleAdd(ownerEmail)}
                    className="text-brand hover:underline font-medium"
                  >
                    + Add &amp; auto-verify my email ({ownerEmail})
                  </button>
                )}
            </div>
            {inputError && (
              <p role="alert" className="text-xs text-danger flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{inputError}</span>
              </p>
            )}
          </div>

          {/* Loading / Empty / Populated states */}
          {isLoading ? (
            <div className="space-y-2.5 pt-1" aria-busy="true">
              <SkeletonBlock className="h-16 w-full rounded-xl" />
              <SkeletonBlock className="h-16 w-full rounded-xl" />
            </div>
          ) : recipients.length === 0 ? (
            <div className={flat ? 'px-2 py-8 text-center space-y-2' : 'rounded-xl border border-dashed border-line bg-canvas p-6 text-center space-y-2'}>
              <UserPlus className="w-5 h-5 text-fg-3 mx-auto" />
              <p className="text-xs font-medium text-fg">
                No {scope === 'workspace' ? 'workspace' : 'campaign'} alert recipients configured yet
              </p>
              <p className="text-[11px] text-fg-3 max-w-md mx-auto">
                Add one or more team addresses above to start routing alerts with per-recipient verification and failure protection.
              </p>
              {ownerEmail && canEdit && (
                <button
                  type="button"
                  disabled={isAdding}
                  onClick={() => handleAdd(ownerEmail)}
                  className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-2 hover:border-brand/40 border border-line text-xs font-medium text-fg transition-colors"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-success" />
                  <span>Use my email ({ownerEmail})</span>
                </button>
              )}
            </div>
          ) : (
            <ul className={flat ? 'divide-y divide-line' : 'space-y-2'} aria-live="polite">
              {recipients.map((item) => {
                const cooldown = remainingCooldownSec(item);
                const isBusy = busyId === item.id;
                const isEditingCats = editingRecipient?.id === item.id;
                const isConfirmingRemove = confirmRemoveId === item.id;

                return (
                  <li
                    key={item.id}
                    className={flat ? 'py-3.5 space-y-3' : 'rounded-xl border border-line bg-canvas p-3.5 space-y-3 transition-colors'}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <div
                          aria-hidden="true"
                          className="w-8 h-8 rounded-full bg-brand/15 border border-transparent flex items-center justify-center text-[11px] font-semibold text-brand shrink-0 mt-0.5"
                        >
                          {getInitials(item.display_name, item.email)}
                        </div>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-medium text-fg font-mono truncate max-w-full">
                              {item.email}
                            </span>
                            {item.display_name && (
                              <span className="text-xs text-fg-3 truncate">
                                ({item.display_name})
                              </span>
                            )}
                            <StatusBadge
                              status={item.status}
                              unsubscribedAt={item.unsubscribed_at}
                            />
                          </div>
                          <p className="text-[11px] text-fg-3 truncate">
                            Alerts: {summarizeCategories(item.categories)}
                          </p>
                          {item.status === 'pending' && canEdit && (
                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-warning pt-0.5">
                              <span>Verification email sent</span>
                              <span>·</span>
                              <button
                                type="button"
                                disabled={cooldown > 0 || isBusy}
                                onClick={() => handleResendVerification(item)}
                                className="font-medium text-brand hover:underline disabled:text-fg-3 disabled:cursor-not-allowed tabular-nums"
                              >
                                {cooldown > 0 ? `Resend (${cooldown}s)` : 'Resend'}
                              </button>
                            </div>
                          )}
                          {item.status === 'bouncing' && item.last_error && (
                            <p className="text-[11px] text-danger truncate">
                              Last error: {item.last_error}
                            </p>
                          )}
                        </div>
                      </div>

                      {canEdit && (
                        <div className="flex items-center gap-2 shrink-0">
                          {(item.status === 'verified' || item.status === 'disabled') && (
                            <Switch
                              aria-label={`${item.status === 'disabled' ? 'Enable' : 'Disable'} alerts for ${item.email}`}
                              checked={item.status !== 'disabled'}
                              disabled={isBusy}
                              onCheckedChange={() => handleToggleDisabled(item)}
                            />
                          )}
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <button
                                type="button"
                                aria-label={`Actions for ${item.email}`}
                                className="p-1.5 rounded-lg border border-line bg-surface-2 text-fg-2 hover:text-fg hover:border-brand/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60"
                              >
                                <MoreHorizontal className="w-4 h-4" />
                              </button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent
                              align="end"
                              className="sp-solid w-48 bg-surface text-fg border border-line shadow-2xl"
                            >
                              <DropdownMenuItem
                                onSelect={() =>
                                  setEditingCategoriesId(isEditingCats ? null : item.id)
                                }
                                className="text-xs gap-2 cursor-pointer"
                              >
                                <SlidersHorizontal className="w-3.5 h-3.5 text-fg-3" />
                                <span>Edit categories</span>
                              </DropdownMenuItem>
                              {onSendTestToRecipient && (
                                <DropdownMenuItem
                                  disabled={testingEmail === item.email}
                                  onSelect={() => onSendTestToRecipient(item.email)}
                                  className="text-xs gap-2 cursor-pointer"
                                >
                                  <Send className="w-3.5 h-3.5 text-fg-3" />
                                  <span>
                                    {testingEmail === item.email ? 'Sending test...' : 'Send test'}
                                  </span>
                                </DropdownMenuItem>
                              )}
                              {item.status === 'pending' && (
                                <DropdownMenuItem
                                  disabled={cooldown > 0 || isBusy}
                                  onSelect={() => handleResendVerification(item)}
                                  className="text-xs gap-2 cursor-pointer"
                                >
                                  <RefreshCw className="w-3.5 h-3.5 text-fg-3" />
                                  <span>
                                    {cooldown > 0
                                      ? `Resend verification (${cooldown}s)`
                                      : 'Resend verification'}
                                  </span>
                                </DropdownMenuItem>
                              )}
                              {(item.status === 'verified' || item.status === 'disabled') && (
                                <DropdownMenuItem
                                  onSelect={() => handleToggleDisabled(item)}
                                  className="text-xs gap-2 cursor-pointer"
                                >
                                  <PauseCircle className="w-3.5 h-3.5 text-fg-3" />
                                  <span>{item.status === 'disabled' ? 'Enable' : 'Disable'}</span>
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuSeparator className="bg-line" />
                              <DropdownMenuItem
                                onSelect={() => setConfirmRemoveId(item.id)}
                                className="text-xs gap-2 text-danger focus:text-danger cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Remove</span>
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      )}
                    </div>

                    {/* Inline category editor */}
                    {isEditingCats && canEdit && (
                      <div className="pt-2.5 border-t border-line space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-medium text-fg-2">
                            Alert categories for {item.email}
                          </span>
                          <button
                            type="button"
                            onClick={() => setEditingCategoriesId(null)}
                            className="text-[11px] text-fg-3 hover:text-fg"
                          >
                            Done
                          </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {descriptors.map((desc) => {
                            const active = (item.categories || ['positive']).includes(desc.key);
                            return (
                              <button
                                key={desc.key}
                                type="button"
                                aria-pressed={active}
                                disabled={isBusy}
                                onClick={() => handleToggleCategory(item, desc.key)}
                                className={`text-left rounded-lg border px-2.5 py-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60 ${
                                  active
                                    ? 'border-transparent bg-brand/15 text-fg'
                                    : 'border-line bg-surface-2 text-fg-3 hover:text-fg'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-medium">{desc.label}</span>
                                  {active && <Check className="w-3.5 h-3.5 text-brand shrink-0" />}
                                </div>
                                <p className="text-[10.5px] text-fg-3 mt-0.5">{desc.hint}</p>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Inline remove confirmation (no native confirm()) */}
                    {isConfirmingRemove && canEdit && (
                      <div
                        role="region"
                        aria-label={`Confirm removal of ${item.email}`}
                        className="pt-2.5 border-t border-danger/25 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <span className="text-danger">
                          Remove <strong>{item.email}</strong> from alerts?
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmRemoveId(null)}
                            className="px-2.5 py-1 rounded-md border border-line bg-surface-2 text-fg-2 hover:text-fg"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleConfirmRemove(item)}
                            className="px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white font-medium disabled:opacity-50"
                          >
                            Remove recipient
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
