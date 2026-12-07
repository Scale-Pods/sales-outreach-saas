'use client';

import React, { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  Checkbox,
} from '@/components/email/ui';
import {
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Trash2,
  Loader2,
  Coins,
} from 'lucide-react';
import {
  ScalePodsCheckDraw,
  ScalePodsMicroLoader,
  ScalePodsVerificationSweep,
  type VerificationDotStatus,
} from '@/components/email/ui/animations';

export interface VerificationJobRecord {
  id: string;
  campaign_id: string | null;
  status: string;
  total_emails: number;
  processed_emails: number;
  credits_deducted: number;
  credits_refunded: number;
  summary_counts: Record<string, number>;
  lead_ids: string[];
}

interface VerificationResultsModalProps {
  job: VerificationJobRecord | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onResolved: (result: { action: string; removedCount: number; keptCount: number }) => void;
}

const STATUS_META: Array<{
  key: string;
  label: string;
  color: string;
  barColor: string;
  defaultDiscard: boolean;
}> = [
  { key: 'safe', label: 'Deliverable / Safe', color: 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10', barColor: 'bg-emerald-500', defaultDiscard: false },
  { key: 'catch_all', label: 'Catch-All', color: 'text-amber-300 border-amber-500/30 bg-amber-500/10', barColor: 'bg-amber-500', defaultDiscard: false },
  { key: 'role_account', label: 'Role Account', color: 'text-blue-300 border-blue-500/30 bg-blue-500/10', barColor: 'bg-blue-500', defaultDiscard: false },
  { key: 'invalid', label: 'Invalid', color: 'text-rose-300 border-rose-500/30 bg-rose-500/10', barColor: 'bg-rose-500', defaultDiscard: true },
  { key: 'disposable', label: 'Disposable', color: 'text-rose-300 border-rose-500/30 bg-rose-500/10', barColor: 'bg-rose-600', defaultDiscard: true },
  { key: 'spamtrap', label: 'Spamtrap', color: 'text-rose-300 border-rose-500/40 bg-rose-500/15', barColor: 'bg-rose-700', defaultDiscard: true },
  { key: 'disabled', label: 'Disabled', color: 'text-rose-300 border-rose-500/30 bg-rose-500/10', barColor: 'bg-rose-400', defaultDiscard: true },
  { key: 'inbox_full', label: 'Inbox Full', color: 'text-orange-300 border-orange-500/30 bg-orange-500/10', barColor: 'bg-orange-500', defaultDiscard: false },
  { key: 'unknown', label: 'Unknown (Refunded)', color: 'text-zinc-300 border-white/[0.1] bg-zinc-800/60', barColor: 'bg-zinc-500', defaultDiscard: false },
];

export function VerificationResultsModal({
  job,
  open,
  onOpenChange,
  onResolved,
}: VerificationResultsModalProps) {
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>([
    'invalid',
    'disposable',
    'spamtrap',
    'disabled',
  ]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!job) return null;

  const counts = job.summary_counts || {};
  const total = Math.max(1, job.total_emails || Object.values(counts).reduce((a, b) => a + (b || 0), 0));

  const toggleStatus = (key: string) => {
    setSelectedStatuses((prev) =>
      prev.includes(key) ? prev.filter((s) => s !== key) : [...prev, key]
    );
  };

  const selectedCount = selectedStatuses.reduce((sum, k) => sum + (counts[k] || 0), 0);

  const handleResolve = async (action: 'keep_all' | 'discard_from_campaign' | 'discard_and_delete') => {
    try {
      setIsSubmitting(true);
      setErrorMsg(null);
      const res = await fetch(`/api/email/verification/jobs/${job.id}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          statusesToRemove: selectedStatuses,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed resolving verification results');
      }
      window.dispatchEvent(new CustomEvent('scalepods:data-mutated'));
      onResolved({
        action,
        removedCount: data.removedCount || 0,
        keptCount: data.keptCount || 0,
      });
      onOpenChange(false);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Resolution failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ScalePodsCheckDraw size={18} withRing className="text-emerald-400" />
            Email Verification Results ({job.total_emails} emails)
          </DialogTitle>
          <DialogDescription>
            Review Reoon verification breakdown and choose how to handle risky addresses.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2 overflow-y-auto max-h-[60vh] pr-1">
          {errorMsg && (
            <div className="p-3 rounded-lg bg-rose-950/40 border border-rose-500/30 text-xs text-rose-300">
              {errorMsg}
            </div>
          )}

          {/* Lead Verification Sweep Visual + Credit Summary */}
          {(() => {
            const safeN = counts.safe || 0;
            const catchN = (counts.catch_all || 0) + (counts.role_account || 0) + (counts.unknown || 0);
            const dncN =
              (counts.invalid || 0) +
              (counts.disposable || 0) +
              (counts.spamtrap || 0) +
              (counts.disabled || 0) +
              (counts.inbox_full || 0);
            const sumAll = Math.max(1, safeN + catchN + dncN);
            const validDots = Math.round((safeN / sumAll) * 22);
            const catchDots = Math.round((catchN / sumAll) * 22);
            const dotResults: VerificationDotStatus[] = Array.from({ length: 22 }, (_, i) =>
              i < validDots ? 'valid' : i < validDots + catchDots ? 'catch' : 'dnc'
            );
            return (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-3.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs tabular-nums">
                <div className="flex items-center gap-3.5">
                  <ScalePodsVerificationSweep results={dotResults} size={60} />
                  <div className="space-y-1">
                    <div className="font-semibold text-white">Reoon Verification Sweep</div>
                    <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-mono">
                      <span className="text-emerald-400">● {safeN} valid</span>
                      <span className="text-amber-300">● {catchN} catch</span>
                      <span className="text-rose-400">● {dncN} risky/dnc</span>
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-zinc-300">
                    <Coins className="w-3.5 h-3.5 text-blue-400" />
                    Credits used: <strong className="text-white">{job.credits_deducted}</strong>
                  </span>
                  {job.credits_refunded > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px] font-medium">
                      +{job.credits_refunded} Credits Refunded (Unknown)
                    </span>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Stacked Visual Breakdown Bar */}
          <div className="h-2.5 w-full rounded-full bg-zinc-800 overflow-hidden flex">
            {STATUS_META.map((m) => {
              const count = counts[m.key] || 0;
              if (count <= 0) return null;
              const widthPct = (count / total) * 100;
              return (
                <div
                  key={m.key}
                  style={{ width: `${widthPct}%` }}
                  className={`${m.barColor} h-full`}
                  title={`${m.label}: ${count}`}
                />
              );
            })}
          </div>

          {/* Category Cards with Interactive Checkboxes */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {STATUS_META.map((m) => {
              const count = counts[m.key] || 0;
              const pct = ((count / total) * 100).toFixed(0);
              const isChecked = selectedStatuses.includes(m.key);
              return (
                <label
                  key={m.key}
                  className={`p-3 rounded-lg border flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                    isChecked
                      ? 'bg-[#16161A] border-rose-500/40'
                      : 'bg-[#101013] border-white/[0.08] hover:border-zinc-600'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Checkbox
                      checked={isChecked}
                      onCheckedChange={() => toggleStatus(m.key)}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-white truncate">{m.label}</div>
                      <div className="text-[11px] text-zinc-400 tabular-nums">
                        {count} ({pct}%)
                      </div>
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full border text-[10px] font-medium tabular-nums shrink-0 ${m.color}`}
                  >
                    {count}
                  </span>
                </label>
              );
            })}
          </div>
        </div>

        <DialogFooter className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.08]">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => handleResolve('keep_all')}
            className="px-3 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] hover:border-zinc-600 text-xs text-zinc-200 disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            Keep All Leads
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isSubmitting || selectedStatuses.length === 0}
              onClick={() => handleResolve('discard_from_campaign')}
              className="px-3 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/30 hover:bg-amber-500/25 text-xs font-medium text-amber-300 disabled:opacity-40 inline-flex items-center gap-1.5"
            >
              {isSubmitting ? (
                <ScalePodsMicroLoader variant="orbit" size={14} />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5" />
              )}
              Discard Selected from Campaign ({selectedCount})
            </button>
            <button
              type="button"
              disabled={isSubmitting || selectedStatuses.length === 0}
              onClick={() => handleResolve('discard_and_delete')}
              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white disabled:opacity-40 inline-flex items-center gap-1.5"
            >
              {isSubmitting ? (
                <ScalePodsMicroLoader variant="orbit" size={14} />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              Discard &amp; Delete ({selectedCount})
            </button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
