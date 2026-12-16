'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Bell,
  CheckCircle2,
  ExternalLink,
  Eye,
  Mail,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { InfoTooltip, Select, SkeletonBlock } from '@/components/email/ui';
import { NotificationRecipientsCard } from './NotificationRecipientsCard';
import { NotificationDeliveryLog } from './NotificationDeliveryLog';
import { EmailPreviewDialog } from './EmailPreviewDialog';
import type { CustomRoutingCampaignItem, NotificationRecipientItem } from './types';

interface NotificationDefaultsDraft {
  notify_email: string;
  notify_on_positive: boolean;
  notify_on_negative: boolean;
  notify_on_ooo: boolean;
  notify_on_all_replies: boolean;
  notify_on_disconnect: boolean;
}

const DEFAULT_PREFS: NotificationDefaultsDraft = {
  notify_email: '',
  notify_on_positive: true,
  notify_on_negative: false,
  notify_on_ooo: false,
  notify_on_all_replies: false,
  notify_on_disconnect: true,
};

interface MailerHealthSummary {
  active_provider: string;
  last_failover_at: string | null;
  failures_24h: number;
}

export interface WorkspaceNotificationsSectionProps {
  workspaceRole: 'owner' | 'admin' | 'member';
}

export function WorkspaceNotificationsSection({
  workspaceRole,
}: WorkspaceNotificationsSectionProps) {
  const canEditWorkspace = workspaceRole === 'owner' || workspaceRole === 'admin';
  const isAdmin = workspaceRole === 'owner' || workspaceRole === 'admin';

  const [isLoading, setIsLoading] = useState(true);
  const [workspaceId, setWorkspaceId] = useState('');
  const [timezone, setTimezone] = useState('Asia/Kolkata');

  // Independent Notification Preferences state (never saves Profile!)
  const [savedPrefs, setSavedPrefs] = useState<NotificationDefaultsDraft>(DEFAULT_PREFS);
  const [draftPrefs, setDraftPrefs] = useState<NotificationDefaultsDraft>(DEFAULT_PREFS);
  const [isSavingPrefs, setIsSavingPrefs] = useState(false);

  // Recipients + Custom Campaigns state
  const [recipients, setRecipients] = useState<NotificationRecipientItem[]>([]);
  const [recipientsLoading, setRecipientsLoading] = useState(true);
  const [recipientsTableReady, setRecipientsTableReady] = useState(true);
  const [recipientsError, setRecipientsError] = useState<string | null>(null);
  const [ownerEmail, setOwnerEmail] = useState<string>('');
  const [customCampaigns, setCustomCampaigns] = useState<CustomRoutingCampaignItem[]>([]);

  // Admin Delivery Health
  const [mailerHealth, setMailerHealth] = useState<MailerHealthSummary | null>(null);

  // Test Notification & Email Preview
  const [selectedTestEmail, setSelectedTestEmail] = useState('');
  const [isSendingTest, setIsSendingTest] = useState(false);
  const [testResult, setTestResult] = useState<{
    kind: 'success' | 'error';
    text: string;
    provider?: string | null;
  } | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [logRefreshCounter, setLogRefreshCounter] = useState(0);

  const loadWorkspacePrefs = useCallback(async () => {
    try {
      setIsLoading(true);
      const res = await fetch('/api/email/profile');
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setWorkspaceId(data.workspace?.id || '');
        setTimezone(data.profile?.default_timezone || 'Asia/Kolkata');
        if (data.profile?.email) {
          setOwnerEmail((prev) => prev || data.profile.email);
        }
        const n = data.notifications || {};
        const nextPrefs: NotificationDefaultsDraft = {
          notify_email: n.notify_email || data.profile?.email || '',
          notify_on_positive: n.notify_on_positive ?? true,
          notify_on_negative: n.notify_on_negative ?? false,
          notify_on_ooo: n.notify_on_ooo ?? false,
          notify_on_all_replies: n.notify_on_all_replies ?? false,
          notify_on_disconnect: n.notify_on_disconnect ?? true,
        };
        setSavedPrefs(nextPrefs);
        setDraftPrefs(nextPrefs);
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  const loadRecipients = useCallback(async () => {
    try {
      setRecipientsLoading(true);
      setRecipientsError(null);
      const res = await fetch(
        '/api/email/notifications/recipients?scope=workspace&includeCustomCampaigns=1'
      );
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to load recipients');
      }
      setRecipientsTableReady(data.table_ready !== false);
      const loaded = Array.isArray(data.recipients) ? data.recipients : [];
      setRecipients(loaded);
      if (data.owner_email) setOwnerEmail(data.owner_email);
      if (Array.isArray(data.custom_campaigns)) {
        setCustomCampaigns(data.custom_campaigns);
      }
    } catch (err: unknown) {
      setRecipientsError(err instanceof Error ? err.message : 'Could not load recipients');
    } finally {
      setRecipientsLoading(false);
    }
  }, []);

  const loadHealth = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const res = await fetch('/api/email/health');
      const data = await res.json().catch(() => null);
      if (data?.mailer) {
        setMailerHealth({
          active_provider: String(data.mailer.active_provider || 'none'),
          last_failover_at: data.mailer.last_failover_at || null,
          failures_24h: Number(data.mailer.failures_24h || 0),
        });
      }
    } catch {
      // Non-fatal health chip read
    }
  }, [isAdmin]);

  useEffect(() => {
    loadWorkspacePrefs();
    loadRecipients();
    loadHealth();
  }, [loadWorkspacePrefs, loadRecipients, loadHealth]);

  // Available addresses for "Send Test" dropdown
  const testEmailOptions = useMemo(() => {
    const map = new Map<string, { value: string; label: string }>();
    for (const r of recipients) {
      const e = r.email.toLowerCase();
      map.set(e, {
        value: e,
        label: r.status === 'verified' ? `${e} (verified)` : `${e} (${r.status})`,
      });
    }
    if (draftPrefs.notify_email.trim()) {
      const e = draftPrefs.notify_email.trim().toLowerCase();
      if (!map.has(e)) map.set(e, { value: e, label: `${e} (fallback)` });
    }
    if (ownerEmail.trim()) {
      const e = ownerEmail.trim().toLowerCase();
      if (!map.has(e)) map.set(e, { value: e, label: `${e} (account)` });
    }
    return Array.from(map.values());
  }, [recipients, draftPrefs.notify_email, ownerEmail]);

  useEffect(() => {
    if (!selectedTestEmail && testEmailOptions.length > 0) {
      setSelectedTestEmail(testEmailOptions[0].value);
    }
  }, [selectedTestEmail, testEmailOptions]);

  const hasUnsavedChanges = useMemo(() => {
    return (
      draftPrefs.notify_email.trim() !== savedPrefs.notify_email.trim() ||
      draftPrefs.notify_on_positive !== savedPrefs.notify_on_positive ||
      draftPrefs.notify_on_negative !== savedPrefs.notify_on_negative ||
      draftPrefs.notify_on_ooo !== savedPrefs.notify_on_ooo ||
      draftPrefs.notify_on_all_replies !== savedPrefs.notify_on_all_replies ||
      draftPrefs.notify_on_disconnect !== savedPrefs.notify_on_disconnect
    );
  }, [draftPrefs, savedPrefs]);

  const handleSavePrefs = async () => {
    try {
      setIsSavingPrefs(true);
      const res = await fetch('/api/email/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notifications: draftPrefs }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Could not save notification defaults');
      }
      setSavedPrefs(draftPrefs);
      toast.success('Notification preferences saved');
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setIsSavingPrefs(false);
    }
  };

  const handleSendTest = async (emailOverride?: string) => {
    const target = (emailOverride || selectedTestEmail || draftPrefs.notify_email || ownerEmail).trim();
    if (!target) {
      setTestResult({ kind: 'error', text: 'Select or enter a recipient address first.' });
      return;
    }
    if (emailOverride) setSelectedTestEmail(emailOverride);

    setIsSendingTest(true);
    setTestResult(null);
    try {
      const res = await fetch('/api/email/profile/test-notification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notify_email: target }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        const errText = data?.error || 'Test delivery failed';
        setTestResult({
          kind: 'error',
          text: errText,
          provider: data?.provider || null,
        });
        toast.error(errText);
      } else {
        const msg = data.message || `Test notification sent to ${target}`;
        setTestResult({
          kind: 'success',
          text: msg,
          provider: data.provider || null,
        });
        toast.success(msg);
      }
      setLogRefreshCounter((c) => c + 1);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Network error sending test';
      setTestResult({ kind: 'error', text: msg });
      toast.error(msg);
    } finally {
      setIsSendingTest(false);
    }
  };

  const healthBadgeMeta = useMemo(() => {
    if (!mailerHealth) return null;
    const recentFailover =
      mailerHealth.last_failover_at &&
      Date.now() - new Date(mailerHealth.last_failover_at).getTime() < 24 * 60 * 60 * 1000;
    if (mailerHealth.active_provider === 'none' || mailerHealth.failures_24h >= 5) {
      return {
        state: 'failing' as const,
        label: 'Failing',
        cls: 'border-rose-500/40 bg-rose-500/15 text-danger',
        tooltip: `Active provider: ${mailerHealth.active_provider}. Failures (24h): ${mailerHealth.failures_24h}.`,
      };
    }
    if (recentFailover || mailerHealth.failures_24h > 0) {
      return {
        state: 'backup' as const,
        label: 'Using backup provider',
        cls: 'border-amber-500/40 bg-amber-500/10 text-warning',
        tooltip: `Primary transport failed over recently (active: ${mailerHealth.active_provider}, failures 24h: ${mailerHealth.failures_24h}).`,
      };
    }
    return {
      state: 'healthy' as const,
      label: 'Healthy',
      cls: 'border-emerald-500/35 bg-emerald-500/10 text-success',
      tooltip: `Primary mailer active (${mailerHealth.active_provider}). 0 failures in last 24h.`,
    };
  }, [mailerHealth]);

  const categoryRows: Array<{
    key: keyof Omit<NotificationDefaultsDraft, 'notify_email'>;
    label: string;
    hint: string;
  }> = [
    {
      key: 'notify_on_positive',
      label: 'Positive replies',
      hint: 'Alert when AI classifies a reply as interested, meeting_booked, or won.',
    },
    {
      key: 'notify_on_negative',
      label: 'Negative / opt-out replies',
      hint: 'Alert when prospect responds with not_interested, wrong_person, or opt-out.',
    },
    {
      key: 'notify_on_ooo',
      label: 'Out of office (OOO)',
      hint: 'Alert when an automated out-of-office responder arrives.',
    },
    {
      key: 'notify_on_all_replies',
      label: 'All inbound replies',
      hint: 'Alert on every non-bounce reply regardless of detected intent.',
    },
    {
      key: 'notify_on_disconnect',
      label: 'Account disconnects',
      hint: 'Alert admins if a sending mailbox expires and enters needs_reconnect.',
    },
  ];

  return (
    <div className="space-y-6 pb-20 min-w-0">
      {/* Header + Admin Mailer Health Chip */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-line bg-surface px-5 py-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-blue-600/15 border border-blue-500/30 flex items-center justify-center shrink-0">
            <Bell className="w-4 h-4 text-brand" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-fg truncate">
              Reply &amp; Account Notifications
            </h2>
            <p className="text-xs text-fg-3">
              Manage workspace alert recipients, default event triggers, test delivery, and delivery telemetry.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {isAdmin && healthBadgeMeta && (
            <div className="inline-flex items-center gap-1.5">
              <Badge variant="outline" className={`gap-1.5 font-medium ${healthBadgeMeta.cls}`}>
                <Activity className="w-3 h-3 shrink-0" />
                <span>Mailer: {healthBadgeMeta.label}</span>
              </Badge>
              <InfoTooltip content={healthBadgeMeta.tooltip} />
            </div>
          )}
          <button
            type="button"
            onClick={() => setPreviewOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-line bg-surface-2 hover:border-blue-500/40 text-xs font-medium text-fg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
          >
            <Eye className="w-3.5 h-3.5 text-brand" />
            <span>Preview email</span>
          </button>
        </div>
      </div>

      {/* Admin Failover / Failure Warning Banner */}
      {isAdmin && healthBadgeMeta && healthBadgeMeta.state !== 'healthy' && (
        <div
          role="alert"
          className={`rounded-xl border px-4 py-3 flex items-start gap-3 text-xs ${
            healthBadgeMeta.state === 'failing'
              ? 'border-rose-500/40 bg-rose-500/10 text-danger'
              : 'border-amber-500/40 bg-amber-500/10 text-warning'
          }`}
        >
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-semibold">
              {healthBadgeMeta.state === 'failing'
                ? 'System notification mailer is degraded'
                : 'Backup mail provider engaged'}
            </p>
            <p className="opacity-90">{healthBadgeMeta.tooltip}</p>
          </div>
        </div>
      )}

      {/* Primary Responsive Grid: 2 columns at >=1280px (xl), 1 column below */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left column (7 cols at xl): Workspace Recipients + Custom Routing Table */}
        <div className="xl:col-span-7 space-y-6 min-w-0">
          <NotificationRecipientsCard
            scope="workspace"
            recipients={recipients}
            isLoading={recipientsLoading}
            tableReady={recipientsTableReady}
            errorMessage={recipientsError}
            canEdit={canEditWorkspace}
            ownerEmail={ownerEmail}
            onRecipientsMutated={setRecipients}
            onRefreshRequested={loadRecipients}
            onSendTestToRecipient={(email) => handleSendTest(email)}
            testingEmail={isSendingTest ? selectedTestEmail : null}
          />

          {/* Campaigns with custom routing table */}
          <div className="rounded-xl border border-line bg-surface p-5 space-y-3 min-w-0">
            <div className="flex items-center justify-between gap-2 border-b border-line pb-3">
              <div>
                <h3 className="text-sm font-semibold text-fg">
                  Campaigns with Custom Routing
                </h3>
                <p className="text-xs text-fg-3">
                  Campaigns adding or overriding workspace recipients in Campaign Settings.
                </p>
              </div>
              <Badge variant="outline" className="font-mono tabular-nums border-line bg-surface-2 text-fg-2">
                {customCampaigns.length}
              </Badge>
            </div>

            {recipientsLoading ? (
              <SkeletonBlock className="h-16 w-full rounded-lg" />
            ) : customCampaigns.length === 0 ? (
              <p className="text-xs text-fg-3 py-2">
                All campaigns currently inherit workspace recipients. Configure per-campaign routing inside any campaign&apos;s Settings tab.
              </p>
            ) : (
              <div className="w-full max-w-full overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="border-line hover:bg-transparent">
                      <TableHead className="text-[11px] text-fg-3">Campaign</TableHead>
                      <TableHead className="text-[11px] text-fg-3">Mode</TableHead>
                      <TableHead className="text-[11px] text-fg-3 text-right">Verified recipients</TableHead>
                      <TableHead className="text-[11px] text-fg-3 text-right">Edit</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {customCampaigns.map((camp) => (
                      <TableRow key={camp.id} className="border-line">
                        <TableCell className="text-xs font-medium text-fg max-w-[200px] truncate py-2.5">
                          {camp.name}
                        </TableCell>
                        <TableCell className="py-2.5">
                          <Badge
                            variant="outline"
                            className={`text-[10.5px] font-medium ${
                              camp.notification_routing === 'override'
                                ? 'border-amber-500/35 bg-amber-500/10 text-warning'
                                : 'border-blue-500/35 bg-blue-600/15 text-brand'
                            }`}
                          >
                            {camp.notification_routing === 'override'
                              ? 'Only campaign'
                              : 'Workspace + campaign'}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs font-mono text-fg-2 text-right tabular-nums py-2.5">
                          {camp.recipient_count}
                        </TableCell>
                        <TableCell className="text-right py-2.5">
                          <Link
                            href={`/dashboard/email?tab=campaigns&campaignId=${encodeURIComponent(camp.id)}&ctab=settings`}
                            className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline"
                          >
                            <span>Open</span>
                            <ExternalLink className="w-3 h-3" />
                          </Link>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </div>
        </div>

        {/* Right column (5 cols at xl): Default Categories + Fallback Email + Test Notification */}
        <div className="xl:col-span-5 space-y-6 min-w-0">
          {/* Default Triggers & Fallback Address */}
          <div className="rounded-xl border border-line bg-surface p-5 space-y-4">
            <div className="border-b border-line pb-3.5 space-y-0.5">
              <h3 className="text-sm font-semibold text-fg">
                Legacy Fallback &amp; Default Triggers
              </h3>
              <p className="text-xs text-fg-3">
                Used only when no multi-recipient rules match. Saves independently from Profile.
              </p>
            </div>

            {isLoading ? (
              <div className="space-y-3" aria-busy="true">
                <SkeletonBlock className="h-9 w-full rounded-lg" />
                <SkeletonBlock className="h-12 w-full rounded-lg" />
                <SkeletonBlock className="h-12 w-full rounded-lg" />
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  <label
                    htmlFor="fallback-notify-email"
                    className="text-xs font-medium text-fg-2 block"
                  >
                    Fallback Notification Email
                  </label>
                  <div className="relative">
                    <Mail className="w-3.5 h-3.5 text-fg-3 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="fallback-notify-email"
                      type="email"
                      value={draftPrefs.notify_email}
                      onChange={(e) =>
                        setDraftPrefs((prev) => ({ ...prev, notify_email: e.target.value }))
                      }
                      aria-describedby="fallback-notify-email-hint"
                      placeholder="alerts@company.com"
                      className="w-full pl-9 pr-3 py-2 rounded-lg bg-surface-2 border border-line text-xs text-fg font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
                    />
                  </div>
                  <p id="fallback-notify-email-hint" className="text-[11px] text-fg-3">
                    Sent via ScalePods system mailer (SES / Gmail OAuth failover) with per-message dedupe.
                  </p>
                </div>

                <div className="divide-y divide-line rounded-xl border border-line bg-canvas">
                  {categoryRows.map((row) => {
                    const descId = `notif-toggle-desc-${row.key}`;
                    return (
                      <div
                        key={row.key}
                        className="px-3.5 py-3 flex items-center justify-between gap-4"
                      >
                        <div className="min-w-0">
                          <label
                            htmlFor={`notif-toggle-${row.key}`}
                            className="text-xs font-medium text-fg block cursor-pointer"
                          >
                            {row.label}
                          </label>
                          <p id={descId} className="text-[11px] text-fg-3 mt-0.5">
                            {row.hint}
                          </p>
                        </div>
                        <Switch
                          id={`notif-toggle-${row.key}`}
                          aria-describedby={descId}
                          checked={draftPrefs[row.key]}
                          onCheckedChange={(checked) =>
                            setDraftPrefs((prev) => ({ ...prev, [row.key]: checked }))
                          }
                        />
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {/* Send Test Notification Card */}
          <div className="rounded-xl border border-line bg-surface p-5 space-y-4">
            <div className="border-b border-line pb-3.5 space-y-0.5">
              <h3 className="text-sm font-semibold text-fg">Test Alert Delivery</h3>
              <p className="text-xs text-fg-3">
                Dispatch a live sample alert through the real mailer pipeline and inspect the outcome below.
              </p>
            </div>

            <div className="space-y-3">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-fg-2 block">
                  Test recipient
                </label>
                <Select
                  value={selectedTestEmail}
                  onValueChange={setSelectedTestEmail}
                  placeholder="Select recipient..."
                  options={testEmailOptions}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isSendingTest || !selectedTestEmail}
                  onClick={() => handleSendTest()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-medium text-white transition-colors disabled:opacity-50"
                >
                  {isSendingTest ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>{isSendingTest ? 'Sending test...' : 'Send test'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-line bg-surface-2 hover:border-blue-500/40 text-xs font-medium text-fg transition-colors"
                >
                  <Eye className="w-3.5 h-3.5 text-fg-3" />
                  <span>Preview email</span>
                </button>
              </div>

              {testResult && (
                <div
                  role="status"
                  aria-live="polite"
                  className={`rounded-lg border px-3.5 py-2.5 text-xs flex items-start gap-2.5 ${
                    testResult.kind === 'success'
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-success'
                      : 'border-rose-500/35 bg-rose-500/10 text-danger'
                  }`}
                >
                  {testResult.kind === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-medium break-words">{testResult.text}</p>
                    {testResult.provider && (
                      <p className="text-[11px] opacity-80 font-mono">
                        Provider: {testResult.provider}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Full-width Paginated Delivery Log */}
      <NotificationDeliveryLog refreshTrigger={logRefreshCounter} />

      {/* Email Template Preview Dialog */}
      <EmailPreviewDialog
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        workspaceId={workspaceId}
        timezone={timezone}
      />

      {/* Sticky Bottom Unsaved Changes Bar (Phase 2) */}
      {hasUnsavedChanges && (
        <div
          role="region"
          aria-label="Unsaved notification changes"
          className="fixed bottom-4 left-4 right-4 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 z-[60] w-auto sm:min-w-[420px] max-w-xl rounded-xl border border-line bg-surface px-4 py-3 shadow-2xl flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 text-xs text-fg">
            <AlertTriangle className="w-4 h-4 text-warning shrink-0" />
            <span>Unsaved changes to default notification preferences</span>
          </div>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              disabled={isSavingPrefs}
              onClick={() => setDraftPrefs(savedPrefs)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-line bg-surface-2 hover:text-fg text-xs font-medium text-fg-2 disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Discard</span>
            </button>
            <button
              type="button"
              disabled={isSavingPrefs}
              onClick={handleSavePrefs}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-semibold text-white disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isSavingPrefs ? 'Saving...' : 'Save'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
