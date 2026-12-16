'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ExternalLink,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import {
  resolveRecipientsFromList,
  type NotificationCategoryKey,
  type NotificationRecipientRecord,
  type NotificationRoutingMode,
} from '@/lib/email/notification-recipients';
import { NotificationRecipientsCard } from './NotificationRecipientsCard';
import type { NotificationRecipientItem } from './types';

export interface CampaignReplyNotificationsCardProps {
  campaignId: string;
  routingMode: NotificationRoutingMode;
  canEdit: boolean;
  onRoutingModeChange: (mode: NotificationRoutingMode) => void;
}

const ROUTING_OPTIONS: Array<{
  mode: NotificationRoutingMode;
  label: string;
  hint: string;
}> = [
  {
    mode: 'inherit',
    label: 'Workspace recipients',
    hint: 'Inherit default verified workspace recipients.',
  },
  {
    mode: 'add',
    label: 'Workspace + these',
    hint: 'Combine workspace recipients with campaign-specific ones.',
  },
  {
    mode: 'override',
    label: 'Only these',
    hint: 'Ignore workspace recipients and alert only the list below.',
  },
];

const PREVIEW_CATEGORIES: Array<{ key: NotificationCategoryKey; label: string }> = [
  { key: 'positive', label: 'Positive' },
  { key: 'negative', label: 'Negative' },
  { key: 'ooo', label: 'OOO' },
  { key: 'all', label: 'All replies' },
];

export function CampaignReplyNotificationsCard({
  campaignId,
  routingMode,
  canEdit,
  onRoutingModeChange,
}: CampaignReplyNotificationsCardProps) {
  const [campaignRecipients, setCampaignRecipients] = useState<NotificationRecipientItem[]>([]);
  const [workspaceRecipients, setWorkspaceRecipients] = useState<NotificationRecipientItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [tableReady, setTableReady] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [ownerEmail, setOwnerEmail] = useState('');
  const [previewCategory, setPreviewCategory] = useState<NotificationCategoryKey>('positive');
  const [testingEmail, setTestingEmail] = useState<string | null>(null);

  const loadRecipients = useCallback(async () => {
    if (!campaignId) return;
    try {
      setIsLoading(true);
      setErrorMsg(null);
      const res = await fetch(
        `/api/email/notifications/recipients?scope=campaign&campaignId=${encodeURIComponent(
          campaignId
        )}&includeWorkspace=1`
      );
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed loading campaign notification recipients');
      }
      setTableReady(data.table_ready !== false);
      setCampaignRecipients(Array.isArray(data.recipients) ? data.recipients : []);
      setWorkspaceRecipients(
        Array.isArray(data.workspace_recipients) ? data.workspace_recipients : []
      );
      if (data.owner_email) setOwnerEmail(data.owner_email);
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed loading campaign alert recipients'
      );
    } finally {
      setIsLoading(false);
    }
  }, [campaignId]);

  useEffect(() => {
    loadRecipients();
  }, [loadRecipients]);

  const resolvedRecipients = useMemo(() => {
    return resolveRecipientsFromList({
      routingMode,
      category: previewCategory,
      workspaceRecipients: workspaceRecipients as NotificationRecipientRecord[],
      campaignRecipients: campaignRecipients as NotificationRecipientRecord[],
    });
  }, [routingMode, previewCategory, workspaceRecipients, campaignRecipients]);

  const handleSendTest = async (email: string) => {
    setTestingEmail(email);
    try {
      const res = await fetch('/api/email/profile/test-notification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notify_email: email }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        toast.error(data?.error || 'Failed sending test notification');
      } else {
        toast.success(data.message || `Test notification sent to ${email}`);
      }
    } catch {
      toast.error('Network error sending test');
    } finally {
      setTestingEmail(null);
    }
  };

  return (
    <div className="rounded-xl border border-line bg-surface p-4 sm:p-5 space-y-5 min-w-0">
      {/* Card Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-line pb-3.5">
        <div className="flex items-start gap-2.5 min-w-0">
          <Bell className="w-4 h-4 text-brand shrink-0 mt-0.5" />
          <div className="min-w-0">
            <h4 className="text-sm font-semibold text-fg">Reply Notifications</h4>
            <p className="text-xs text-fg-3">
              Choose who gets notified when prospects reply to this campaign. Save Campaign Settings below to persist routing mode changes.
            </p>
          </div>
        </div>
        <Link
          href="/dashboard/email?tab=settings&section=notifications"
          className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline shrink-0"
        >
          <span>Manage workspace recipients</span>
          <ExternalLink className="w-3 h-3" />
        </Link>
      </div>

      {/* Segmented Control (no raw <input type="radio">) */}
      <div className="space-y-2">
        <span id="campaign-routing-label" className="text-xs font-medium text-fg-2 block">
          Notification routing mode
        </span>
        <div
          role="radiogroup"
          aria-labelledby="campaign-routing-label"
          className="grid grid-cols-1 sm:grid-cols-3 gap-2 rounded-xl border border-line bg-canvas p-1.5"
        >
          {ROUTING_OPTIONS.map((opt) => {
            const active = routingMode === opt.mode;
            return (
              <button
                key={opt.mode}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={!canEdit}
                onClick={() => onRoutingModeChange(opt.mode)}
                className={`text-left rounded-lg px-3 py-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 disabled:opacity-60 ${
                  active
                    ? 'bg-brand-solid text-white shadow-sm'
                    : 'bg-transparent text-fg-2 hover:bg-surface-2 hover:text-fg'
                }`}
              >
                <div className="text-xs font-semibold">{opt.label}</div>
                <div
                  className={`text-[11px] mt-0.5 ${
                    active ? 'text-blue-100/90' : 'text-fg-3'
                  }`}
                >
                  {opt.hint}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Reused Recipient List Component (scope='campaign') when adding or overriding */}
      {routingMode !== 'inherit' && (
        <NotificationRecipientsCard
          scope="campaign"
          campaignId={campaignId}
          recipients={campaignRecipients}
          isLoading={isLoading}
          tableReady={tableReady}
          errorMessage={errorMsg}
          canEdit={canEdit}
          ownerEmail={ownerEmail}
          onRecipientsMutated={setCampaignRecipients}
          onRefreshRequested={loadRecipients}
          onSendTestToRecipient={handleSendTest}
          testingEmail={testingEmail}
        />
      )}

      {/* Live "Who will be notified" Resolved Preview */}
      <div className="rounded-xl border border-line bg-canvas p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="w-3.5 h-3.5 text-brand shrink-0" />
            <span className="text-xs font-semibold text-fg">
              Who will be notified
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {PREVIEW_CATEGORIES.map((cat) => {
              const active = previewCategory === cat.key;
              return (
                <button
                  key={cat.key}
                  type="button"
                  onClick={() => setPreviewCategory(cat.key)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                    active
                      ? 'bg-brand-solid text-white'
                      : 'bg-surface-2 text-fg-3 hover:text-fg border border-line'
                  }`}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>
        </div>

        {!isLoading && resolvedRecipients.length === 0 ? (
          <div
            role="status"
            aria-live="polite"
            className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-warning"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">No one will be notified for this campaign</p>
              <p className="text-[11px] opacity-90 mt-0.5">
                {routingMode === 'override'
                  ? 'Add and verify at least one campaign recipient subscribed to this category.'
                  : 'Verify a workspace or campaign recipient subscribed to this category.'}
              </p>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2" aria-live="polite">
            {resolvedRecipients.map((r) => (
              <Badge
                key={r.email}
                variant="outline"
                className="gap-1.5 py-1 px-2.5 border-emerald-500/30 bg-emerald-500/10 text-success font-mono text-[11px]"
              >
                <CheckCircle2 className="w-3 h-3 shrink-0" />
                <span>{r.email}</span>
                <span className="text-[10px] font-sans opacity-80">
                  · {r.scope === 'campaign' ? 'Campaign' : 'Workspace'}
                </span>
              </Badge>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
