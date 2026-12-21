'use client';

import { PagedItems } from '@/components/ui/pager';

import React, { useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  Activity,
  AlertOctagon,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  CreditCard,
  Eye,
  History,
  Inbox,
  Loader2,
  LogIn,
  Mail,
  Pause,
  Phone,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Stethoscope,
  Route,
  Users,
} from 'lucide-react';
import { InfoHoverCard } from '@/components/email/ui/InfoHoverCard';
import { AdminAiCreditsPanel } from './AdminAiCreditsPanel';
import { AdminDiagnosePanel } from './AdminDiagnosePanel';
import { enterWorkspace } from '@/components/admin/portal/kit';
import { AdminLeadTracePanel } from './AdminLeadTracePanel';
import { isResolvedError } from '@/lib/email/admin/error-resolution';
import type {
  ChannelDiagnosticAccount,
  ChannelErrorEvent,
  ChannelQuotaSummary,
} from '@/lib/email/admin/channelAdapter';

const AdminCampaignDrawer = dynamic(
  () => import('./AdminCampaignDrawer').then((m) => m.AdminCampaignDrawer),
  { ssr: false }
);

const AdminStepUpModal = dynamic(
  () => import('./AdminStepUpModal').then((m) => m.AdminStepUpModal),
  { ssr: false }
);

type InspectorTab = 'diagnose' | 'trace' | 'errors' | 'dispatch' | 'inboxes' | 'billing' | 'credits' | 'history' | 'leads';

interface InspectorPayload {
  workspace: {
    id: string;
    name: string;
    owner_id: string;
    owner_email: string;
    owner_name: string;
    member_count: number;
    physical_address: string | null;
    created_at: string;
  };
  billing: {
    subscription: Record<string, any> | null;
    profile: Record<string, any> | null;
    quotas: Record<string, any> | null;
    invoices: Array<Record<string, any>>;
    webhook_events: Array<Record<string, any>>;
    overrides?: Array<Record<string, any>>;
  };
  dispatch: {
    campaigns: Array<Record<string, any>>;
    send_attempts: Array<Record<string, any>>;
    job_events: Array<Record<string, any>>;
  };
  channels: {
    email: {
      accounts: ChannelDiagnosticAccount[];
      recent_errors: ChannelErrorEvent[];
      quota: ChannelQuotaSummary;
    };
  };
  error_events?: Array<Record<string, any>>;
  config_history: Array<Record<string, any>>;
  leads: Array<{
    id: string;
    email: string;
    first_name: string | null;
    last_name: string | null;
    company: string | null;
    job_title: string | null;
    verification_status: string;
    created_at: string;
    pii_masked: boolean;
  }>;
}

function formatTs(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function AdminWorkspaceInspector({
  workspaceId,
  defaultTicketId = '',
  compact = false,
}: {
  workspaceId: string;
  defaultTicketId?: string;
  compact?: boolean;
}) {
  const [tab, setTab] = useState<InspectorTab>('diagnose');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [data, setData] = useState<InspectorPayload | null>(null);
  const [expandedJsonIds, setExpandedJsonIds] = useState<Set<string>>(new Set());
  const [revealingPii, setRevealingPii] = useState(false);
  const [piiRevealedAt, setPiiRevealedAt] = useState<string | null>(null);
  const [ticketInput, setTicketInput] = useState(defaultTicketId);

  // Campaign Deep Drawer
  const [editingCampaignId, setEditingCampaignId] = useState<string | null>(null);

  // Step-Up MFA retry modal
  const [stepUpState, setStepUpState] = useState<{
    open: boolean;
    label: string;
    retryFn: (() => Promise<void>) | null;
  }>({ open: false, label: '', retryFn: null });

  // Inbox handshake diagnostics map
  const [testingInboxId, setTestingInboxId] = useState<string | null>(null);
  const [inboxDiagMap, setInboxDiagMap] = useState<Record<string, any>>({});

  // Billing reconcile & override states
  const [reconciling, setReconciling] = useState(false);
  const [overridePlan, setOverridePlan] = useState('pro_monthly');
  const [overrideHours, setOverrideHours] = useState(72);
  const [overrideReason, setOverrideReason] = useState('');
  const [grantingOverride, setGrantingOverride] = useState(false);

  // One-click fixes and error resolution
  const [fixBusy, setFixBusy] = useState<string | null>(null);
  const [openErrorId, setOpenErrorId] = useState<string | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const [resolvingErrors, setResolvingErrors] = useState(false);

  // Queue requeue state
  const [requeuing, setRequeuing] = useState(false);
  const [copiedWsId, setCopiedWsId] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t && ['diagnose', 'trace', 'errors', 'dispatch', 'inboxes', 'billing', 'credits', 'history', 'leads'].includes(t)) {
      setTab(t as InspectorTab);
    }
  }, []);

  useEffect(() => {
    if (defaultTicketId && !ticketInput) setTicketInput(defaultTicketId);
  }, [defaultTicketId, ticketInput]);

  const loadWorkspace = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetch(`/api/email/admin/workspaces/${encodeURIComponent(workspaceId)}`, {
        cache: 'no-store',
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `Failed to inspect workspace (${res.status})`);
      }
      setData(json);
    } catch (err: any) {
      setError(err?.message || 'Failed to inspect workspace');
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const promptStepUp = (retryFn: () => Promise<void>, label: string) => {
    setStepUpState({ open: true, label, retryFn });
  };

  const toggleExpanded = (key: string) => {
    setExpandedJsonIds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const getAuditMeta = (fallbackReason: string) => ({
    ticketId: (ticketInput || defaultTicketId || `OPS-${workspaceId.slice(0, 8)}`).trim(),
    reason: fallbackReason,
  });

  const handleTestInbox = async (inboxId: string) => {
    const run = async () => {
      try {
        setTestingInboxId(inboxId);
        setActionBanner(null);
        const res = await fetch(
          `/api/email/admin/workspaces/${encodeURIComponent(workspaceId)}/inboxes/${encodeURIComponent(inboxId)}/test`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(getAuditMeta('Live server-side inbox handshake diagnostic')),
          }
        );
        const json = await res.json();
        if (res.status === 403 && json.code === 'STEP_UP_MFA_REQUIRED') {
          promptStepUp(run, 'Test inbox handshake');
          return;
        }
        if (!res.ok || !json.ok) {
          throw new Error(json.error || 'Inbox handshake test failed');
        }
        setInboxDiagMap((prev) => ({ ...prev, [inboxId]: json.diagnostics }));
        setActionBanner({
          type: json.diagnostics?.healthy ? 'ok' : 'err',
          text: json.diagnostics?.healthy
            ? `Handshake verified for ${json.diagnostics?.email}`
            : `Handshake reported issue for ${json.diagnostics?.email}`,
        });
      } catch (err: any) {
        setActionBanner({ type: 'err', text: err?.message || 'Inbox test failed' });
      } finally {
        setTestingInboxId(null);
      }
    };
    await run();
  };

  const handleBillingReconcile = async () => {
    const run = async () => {
      try {
        setReconciling(true);
        setActionBanner(null);
        const res = await fetch(
          `/api/email/admin/workspaces/${encodeURIComponent(workspaceId)}/billing/reconcile`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(getAuditMeta('Force Razorpay subscription reconciliation')),
          }
        );
        const json = await res.json();
        if (res.status === 403 && json.code === 'STEP_UP_MFA_REQUIRED') {
          promptStepUp(run, 'Reconcile Razorpay billing');
          return;
        }
        if (!res.ok || !json.ok) {
          throw new Error(json.error || 'Billing reconciliation failed');
        }
        setActionBanner({
          type: 'ok',
          text: `Billing synced: ${json.reconciled?.plan_slug} (${json.reconciled?.subscription_status})`,
        });
        await loadWorkspace();
      } catch (err: any) {
        setActionBanner({ type: 'err', text: err?.message || 'Reconcile failed' });
      } finally {
        setReconciling(false);
      }
    };
    await run();
  };

  const handleGrantOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    const run = async () => {
      try {
        setGrantingOverride(true);
        setActionBanner(null);
        const meta = getAuditMeta(overrideReason.trim() || 'Temporary support plan override');
        const res = await fetch(
          `/api/email/admin/workspaces/${encodeURIComponent(workspaceId)}/billing/override`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              planTier: overridePlan,
              durationHours: Number(overrideHours),
              ticketId: meta.ticketId,
              reason: meta.reason,
            }),
          }
        );
        const json = await res.json();
        if (res.status === 403 && json.code === 'STEP_UP_MFA_REQUIRED') {
          promptStepUp(run, 'Grant billing entitlement override');
          return;
        }
        if (!res.ok || !json.ok) {
          throw new Error(json.error || 'Failed creating override');
        }
        setOverrideReason('');
        setActionBanner({
          type: 'ok',
          text: `Granted ${overridePlan} override for ${overrideHours}h (effective: ${json.effective_plan})`,
        });
        await loadWorkspace();
      } catch (err: any) {
        setActionBanner({ type: 'err', text: err?.message || 'Override failed' });
      } finally {
        setGrantingOverride(false);
      }
    };
    await run();
  };

  const handleRequeueJobs = async () => {
    const run = async () => {
      try {
        setRequeuing(true);
        setActionBanner(null);
        const res = await fetch(
          `/api/email/admin/workspaces/${encodeURIComponent(workspaceId)}/queue/requeue`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(getAuditMeta('Requeue failed or lock-expired dispatch jobs')),
          }
        );
        const json = await res.json();
        if (res.status === 403 && json.code === 'STEP_UP_MFA_REQUIRED') {
          promptStepUp(run, 'Requeue stuck send jobs');
          return;
        }
        if (!res.ok || !json.ok) {
          throw new Error(json.error || 'Queue requeue failed');
        }
        setActionBanner({
          type: 'ok',
          text: `Requeued ${json.requeued_count} failed/stuck job(s) back to pending.`,
        });
        await loadWorkspace();
      } catch (err: any) {
        setActionBanner({ type: 'err', text: err?.message || 'Requeue failed' });
      } finally {
        setRequeuing(false);
      }
    };
    await run();
  };

  /** Runs one fix from lib/email/admin/fixes.ts through the audited /fix route. */
  const runFix = async (action: string, targetId: string, label: string) => {
    const run = async () => {
      const key = `${action}:${targetId}`;
      try {
        setFixBusy(key);
        setActionBanner(null);
        const res = await fetch(`/api/email/admin/workspaces/${encodeURIComponent(workspaceId)}/fix`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, targetId, ...getAuditMeta(label) }),
        });
        const json = await res.json().catch(() => ({}));
        if (res.status === 403 && json.code === 'STEP_UP_MFA_REQUIRED') {
          promptStepUp(run, label);
          return;
        }
        if (!res.ok || !json.ok) throw new Error(json.error || `${label} failed (${res.status})`);
        setActionBanner({ type: 'ok', text: json.fix?.message || `${label}: done` });
        await loadWorkspace();
      } catch (err: any) {
        setActionBanner({ type: 'err', text: err?.message || `${label} failed` });
      } finally {
        setFixBusy(null);
      }
    };
    await run();
  };

  const startCampaign = async (campaignId: string, name: string) => {
    if (typeof window !== 'undefined' && !window.confirm(`Start sending "${name}" for this customer now?`)) return;
    const run = async () => {
      const key = `campaign.start:${campaignId}`;
      try {
        setFixBusy(key);
        setActionBanner(null);
        const res = await fetch(
          `/api/email/admin/workspaces/${encodeURIComponent(workspaceId)}/campaigns/${encodeURIComponent(campaignId)}/start`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(getAuditMeta(`Start campaign ${name}`)),
          }
        );
        const json = await res.json().catch(() => ({}));
        if (res.status === 403 && json.code === 'STEP_UP_MFA_REQUIRED') {
          promptStepUp(run, `Start campaign ${name}`);
          return;
        }
        if (!res.ok || !json.ok) throw new Error(json.error || `Could not start "${name}" (${res.status})`);
        setActionBanner({ type: 'ok', text: json.message || `Started "${name}".` });
        await loadWorkspace();
      } catch (err: any) {
        setActionBanner({ type: 'err', text: err?.message || 'Could not start the campaign' });
      } finally {
        setFixBusy(null);
      }
    };
    await run();
  };

  const setErrorsResolved = async (ids: string[], resolved: boolean) => {
    if (ids.length === 0) return;
    const run = async () => {
      try {
        setResolvingErrors(true);
        setActionBanner(null);
        const res = await fetch(`/api/email/admin/workspaces/${encodeURIComponent(workspaceId)}/errors`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids, resolved, ...getAuditMeta(resolved ? 'Marked errors resolved' : 'Reopened errors') }),
        });
        const json = await res.json().catch(() => ({}));
        if (res.status === 403 && json.code === 'STEP_UP_MFA_REQUIRED') {
          promptStepUp(run, resolved ? 'Mark errors resolved' : 'Reopen errors');
          return;
        }
        if (!res.ok || !json.ok) throw new Error(json.error || `Could not update errors (${res.status})`);
        const n = json.changed ?? ids.length;
        setActionBanner({ type: 'ok', text: resolved ? `Marked ${n} error(s) resolved.` : `Reopened ${n} error(s).` });
        await loadWorkspace();
      } catch (err: any) {
        setActionBanner({ type: 'err', text: err?.message || 'Could not update errors' });
      } finally {
        setResolvingErrors(false);
      }
    };
    await run();
  };

  const handleRevealPii = async () => {
    try {
      setRevealingPii(true);
      setError(null);
      const res = await fetch(
        `/api/email/admin/workspaces/${encodeURIComponent(workspaceId)}/reveal-pii`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ticketId: ticketInput.trim() || undefined,
            reason: 'Support lead diagnostic inspection',
          }),
        }
      );
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Failed to reveal PII');
      }
      setData((prev) => (prev ? { ...prev, leads: json.leads || prev.leads } : prev));
      setPiiRevealedAt(json.revealed_at || new Date().toISOString());
    } catch (err: any) {
      setError(err?.message || 'Failed to reveal PII');
    } finally {
      setRevealingPii(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4 min-w-0 animate-pulse">
        <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-2.5">
          <div className="h-5 w-48 bg-surface-2 rounded" />
          <div className="h-3 w-80 bg-surface-2 rounded" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className="bg-surface border border-tint/[0.08] rounded-xl p-4 h-20" />
          ))}
        </div>
        <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 h-64" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="space-y-4">
        {!compact && (
          <Link
            href="/admin/email"
            className="inline-flex items-center gap-1.5 text-xs text-fg-3 hover:text-fg"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Overview
          </Link>
        )}
        <div className="bg-danger/10 border border-danger/20 text-danger text-xs rounded-lg p-4">
          {error || 'Workspace diagnostics unavailable'}
        </div>
      </div>
    );
  }

  const ws = data.workspace;
  const sub = data.billing.subscription;
  const profile = data.billing.profile;
  const allErrorEvents = data.error_events || [];
  const openErrorEvents = allErrorEvents.filter((ev) => !isResolvedError(ev as any));
  const errorEvents = showResolved ? allErrorEvents : openErrorEvents;
  const overrides = data.billing.overrides || [];

  const copyWorkspaceId = () => {
    navigator.clipboard?.writeText(ws.id).catch(() => {});
    setCopiedWsId(true);
    setTimeout(() => setCopiedWsId(false), 1500);
  };

  const tabs: Array<{ id: InspectorTab; label: string; icon: React.ComponentType<any> }> = [
    { id: 'diagnose', label: 'Diagnose', icon: Stethoscope },
    { id: 'trace', label: 'Trace a lead', icon: Route },
    { id: 'errors', label: `Errors & Bugs (${openErrorEvents.length})`, icon: AlertOctagon },
    { id: 'dispatch', label: 'Campaigns & Queue', icon: Send },
    { id: 'inboxes', label: 'Inboxes & OAuth', icon: Inbox },
    { id: 'billing', label: 'Billing', icon: CreditCard },
    { id: 'credits', label: 'AI & Credits', icon: Sparkles },
    { id: 'history', label: 'Config History', icon: History },
    { id: 'leads', label: 'Leads (PII Masked)', icon: Users },
  ];

  return (
    <div className="space-y-4 min-w-0">
      <div className="space-y-2.5 min-w-0">
        {!compact && (
          <Link
            href="/admin/email"
            className="inline-flex items-center gap-1.5 text-xs text-fg-3 hover:text-fg transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Overview
          </Link>
        )}

        <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3 min-w-0">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <h1 className="text-base font-semibold text-fg truncate">{ws.name}</h1>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-brand/15 text-brand border border-brand/30">
                {sub?.plan_slug || 'free'} · {sub?.subscription_status || 'free'}
              </span>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-surface-2 text-fg-2 border border-tint/[0.08]">
                {profile?.billing_country || 'IN'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-fg-3 font-mono min-w-0">
              <span className="truncate">{ws.id}</span>
              <button
                type="button"
                onClick={copyWorkspaceId}
                title="Copy workspace ID"
                className="text-fg-3 hover:text-fg shrink-0 p-0.5"
              >
                {copiedWsId ? (
                  <Check className="w-3 h-3 text-success" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
              </button>
              <span className="truncate">
                · Owner: {ws.owner_email || '—'} · {ws.member_count} member(s)
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => enterWorkspace({ id: ws.id, name: ws.name }, '/dashboard/email')}
              title="Open the app as this client: voice and email pages, editable, every change logged"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-brand text-white hover:bg-brand/90 text-xs font-semibold"
            >
              <LogIn className="w-3.5 h-3.5" />
              Enter workspace
            </button>
            <input
              type="text"
              value={ticketInput}
              onChange={(e) => setTicketInput(e.target.value)}
              placeholder="Ticket ID (optional)"
              className="w-36 bg-surface-2 border border-tint/[0.08] rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-fg placeholder:text-fg-3 outline-none"
            />
            <button
              type="button"
              onClick={loadWorkspace}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface-2 hover:bg-tint/[0.06] border border-tint/[0.08] text-xs text-fg"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>
        </div>
      </div>

      {actionBanner && (
        <div
          className={`text-xs rounded-lg px-3.5 py-2.5 border ${
            actionBanner.type === 'ok'
              ? 'bg-success/10 border-success/20 text-success'
              : 'bg-danger/10 border-danger/20 text-danger'
          }`}
        >
          {actionBanner.text}
        </div>
      )}

      {/* Tabs */}
      <div className="flex items-center gap-1.5 border-b border-tint/[0.08] overflow-x-auto pb-2">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                active
                  ? 'bg-brand-solid text-white'
                  : 'text-fg-3 hover:text-fg hover:bg-surface-2'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {tab === 'diagnose' && (
        <AdminDiagnosePanel
          workspaceId={workspaceId}
          getAuditMeta={getAuditMeta}
          onRequireStepUp={promptStepUp}
          onChanged={loadWorkspace}
        />
      )}

      {tab === 'trace' && <AdminLeadTracePanel workspaceId={workspaceId} getAuditMeta={getAuditMeta} />}

      {/* Tab 0: Errors & Bugs */}
      {tab === 'errors' && (
        <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-3 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
            <h2 className="text-xs font-semibold text-fg truncate">
              Errors and crashes ({openErrorEvents.length} open
              {allErrorEvents.length > openErrorEvents.length ? `, ${allErrorEvents.length - openErrorEvents.length} resolved` : ''})
            </h2>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-fg-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showResolved}
                  onChange={(e) => setShowResolved(e.target.checked)}
                />
                Show resolved
              </label>
              <button
                type="button"
                disabled={resolvingErrors || openErrorEvents.length === 0}
                onClick={() => setErrorsResolved(openErrorEvents.map((ev) => String(ev.id)), true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface-2 hover:bg-tint/[0.06] border border-tint/[0.08] text-[11px] font-medium text-fg disabled:opacity-50"
              >
                {resolvingErrors ? <Loader2 className="w-3 h-3 animate-spin" /> : <CheckCircle2 className="w-3 h-3" />}
                Mark all open resolved
              </button>
            </div>
          </div>
          <p className="text-[11px] text-fg-3">
            Click a row for the full message, stack and details. Chunk and short-name &quot;is not a function&quot; errors
            usually come from a tab left open across a deploy; the app now reloads once by itself for those.
          </p>
          {errorEvents.length === 0 ? (
            <div className="py-8 text-center text-xs text-fg-3 border border-tint/[0.08] rounded-lg">
              {allErrorEvents.length === 0 ? 'No error events recorded for this workspace.' : 'No open errors. Tick Show resolved to see the rest.'}
            </div>
          ) : (
            <div className="w-full max-w-full overflow-x-auto border border-tint/[0.08] rounded-lg">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-surface-2 border-b border-tint/[0.08] text-[11px] text-fg-3">
                    <th className="py-2 px-3 w-6"></th>
                    <th className="py-2 px-3">Time</th>
                    <th className="py-2 px-3">Source</th>
                    <th className="py-2 px-3">Route</th>
                    <th className="py-2 px-3">Code</th>
                    <th className="py-2 px-3">Message</th>
                    <th className="py-2 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-tint/[0.06]">
                  {<PagedItems size={15} cols={7}>{errorEvents.map((ev) => {
                    const evId = String(ev.id);
                    const open = openErrorId === evId;
                    const resolved = isResolvedError(ev as any);
                    const meta = (ev.metadata || {}) as Record<string, any>;
                    return (
                      <React.Fragment key={evId}>
                        <tr
                          className={`cursor-pointer hover:bg-tint/[0.03] ${resolved ? 'opacity-60' : ''}`}
                          onClick={() => setOpenErrorId(open ? null : evId)}
                        >
                          <td className="py-2 px-3 text-fg-3">
                            {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                          </td>
                          <td className="py-2 px-3 tabular-nums whitespace-nowrap text-fg-3">
                            {formatTs(ev.created_at)}
                          </td>
                          <td className="py-2 px-3 font-mono whitespace-nowrap">
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded border ${
                                ev.source === 'client'
                                  ? 'bg-purple-500/10 text-violet2 border-purple-500/20'
                                  : ev.source === 'worker'
                                  ? 'bg-warning/10 text-warning border-warning/20'
                                  : 'bg-danger/10 text-danger border-danger/20'
                              }`}
                            >
                              {ev.source}
                            </span>
                          </td>
                          <td className="py-2 px-3 font-mono text-fg-2 max-w-[180px] truncate" title={ev.route || ''}>
                            {ev.route || '—'}
                          </td>
                          <td className="py-2 px-3 font-mono whitespace-nowrap text-fg-2 tabular-nums">
                            {ev.status_code || '—'} {ev.error_code || ''}
                          </td>
                          <td className={`py-2 px-3 max-w-[260px] truncate ${resolved ? 'text-fg-3 line-through' : 'text-danger'}`} title={ev.message || ''}>
                            {ev.message}
                          </td>
                          <td className="py-2 px-3 text-right whitespace-nowrap">
                            <button
                              type="button"
                              disabled={resolvingErrors}
                              onClick={(e) => {
                                e.stopPropagation();
                                setErrorsResolved([evId], !resolved);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-surface-2 hover:bg-tint/[0.06] border border-tint/[0.08] text-[11px] text-fg disabled:opacity-50"
                            >
                              {resolved ? <RotateCcw className="w-3 h-3" /> : <Check className="w-3 h-3" />}
                              {resolved ? 'Reopen' : 'Resolve'}
                            </button>
                          </td>
                        </tr>
                        {open && (
                          <tr className="bg-canvas/40">
                            <td colSpan={7} className="px-3 py-3">
                              <div className="space-y-2 text-[11px] min-w-0">
                                <div className="text-fg whitespace-pre-wrap break-words">{ev.message}</div>
                                <div className="flex flex-wrap gap-x-4 gap-y-1 text-fg-3 font-mono">
                                  <span>id: {evId}</span>
                                  {ev.correlation_id && <span>correlation: {ev.correlation_id}</span>}
                                  {ev.user_id && <span>user: {ev.user_id}</span>}
                                  {meta.build_id && <span>build: {String(meta.build_id)}</span>}
                                  {meta.stale_build && <span className="text-warning">old tab after deploy</span>}
                                  {resolved && (
                                    <span className="text-success">
                                      resolved {formatTs(meta.resolved_at)} by {String(meta.resolved_by || '')}
                                    </span>
                                  )}
                                </div>
                                {meta.stack && (
                                  <pre className="p-2.5 rounded bg-canvas border border-tint/[0.08] font-mono text-fg-2 overflow-x-auto whitespace-pre-wrap max-h-64">
                                    {String(meta.stack)}
                                  </pre>
                                )}
                                {meta.component_stack && (
                                  <pre className="p-2.5 rounded bg-canvas border border-tint/[0.08] font-mono text-fg-3 overflow-x-auto whitespace-pre-wrap max-h-48">
                                    {String(meta.component_stack)}
                                  </pre>
                                )}
                                {!meta.stack && ev.source === 'client' && (
                                  <div className="text-fg-3">No stack was saved for this one. Errors from now on carry it.</div>
                                )}
                                <details>
                                  <summary className="cursor-pointer text-fg-3">All details</summary>
                                  <pre className="mt-1 p-2.5 rounded bg-canvas border border-tint/[0.08] font-mono text-fg-2 overflow-x-auto max-h-64">
                                    {JSON.stringify(ev, null, 2)}
                                  </pre>
                                </details>
                                <button
                                  type="button"
                                  onClick={() => navigator.clipboard?.writeText(JSON.stringify(ev, null, 2)).catch(() => {})}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-surface-2 hover:bg-tint/[0.06] border border-tint/[0.08] text-fg"
                                >
                                  <Copy className="w-3 h-3" /> Copy details
                                </button>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}</PagedItems>}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 1: Dispatch & Campaigns */}
      {tab === 'dispatch' && (
        <div className="space-y-4 min-w-0">
          <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-3 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
              <h2 className="text-xs font-semibold text-fg truncate">
                Campaigns ({data.dispatch.campaigns.length})
              </h2>
              <button
                type="button"
                onClick={handleRequeueJobs}
                disabled={requeuing}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface-2 hover:bg-tint/[0.06] border border-tint/[0.08] text-[11px] font-medium text-fg"
              >
                {requeuing ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <RotateCcw className="w-3 h-3" />
                )}
                Requeue Failed / Stuck Jobs
              </button>
            </div>
            <div className="w-full max-w-full overflow-x-auto border border-tint/[0.08] rounded-lg">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-surface-2 border-b border-tint/[0.08] text-[11px] text-fg-3">
                    <th className="py-2 px-3">Campaign</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3">Timezone & Window</th>
                    <th className="py-2 px-3">Pause Reason</th>
                    <th className="py-2 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-tint/[0.06]">
                  {data.dispatch.campaigns.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-fg-3">
                        No campaigns in this workspace.
                      </td>
                    </tr>
                  ) : (
                    <PagedItems size={15} cols={5}>{data.dispatch.campaigns.map((c) => (
                      <tr key={c.id}>
                        <td className="py-2 px-3 max-w-[200px]">
                          <div className="text-fg font-medium truncate">{c.name}</div>
                          <div className="text-[11px] font-mono text-fg-3 truncate">{c.id}</div>
                        </td>
                        <td className="py-2 px-3 font-mono whitespace-nowrap">{c.status}</td>
                        <td className="py-2 px-3 tabular-nums whitespace-nowrap text-fg-2">
                          {c.timezone} · {c.send_window_start}-{c.send_window_end}
                        </td>
                        <td className="py-2 px-3 text-warning max-w-[200px] truncate">
                          {c.pause_reason || '—'}
                        </td>
                        <td className="py-2 px-3 text-right whitespace-nowrap space-x-1.5">
                          {c.status === 'active' && (
                            <button
                              type="button"
                              disabled={fixBusy === `campaign.pause:${c.id}`}
                              onClick={() => runFix('campaign.pause', c.id, `Pause campaign ${c.name}`)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-warning/10 hover:bg-warning/20 border border-warning/20 text-[11px] text-warning disabled:opacity-50"
                            >
                              {fixBusy === `campaign.pause:${c.id}` ? <Loader2 className="w-3 h-3 animate-spin" /> : <Pause className="w-3 h-3" />}
                              Pause
                            </button>
                          )}
                          {(c.status === 'paused' || c.status === 'draft') && (
                            <button
                              type="button"
                              title="Runs the same checks as the customer's Start, plus a working inbox and leads waiting"
                              disabled={fixBusy === `campaign.start:${c.id}`}
                              onClick={() => startCampaign(c.id, c.name)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-success/10 hover:bg-success/20 border border-success/20 text-[11px] text-success disabled:opacity-50"
                            >
                              {fixBusy === `campaign.start:${c.id}` ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
                              {c.status === 'paused' ? 'Resume' : 'Start'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setEditingCampaignId(c.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-surface-2 hover:bg-brand-solid border border-tint/[0.08] text-[11px] text-fg hover:text-fg transition-colors"
                          >
                            <SlidersHorizontal className="w-3 h-3" />
                            Inspect & Edit
                          </button>
                        </td>
                      </tr>
                    ))}</PagedItems>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-3 min-w-0">
            <h2 className="text-xs font-semibold text-fg">
              Recent Send Attempts ({data.dispatch.send_attempts.length})
            </h2>
            <div className="w-full max-w-full overflow-x-auto border border-tint/[0.08] rounded-lg">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-surface-2 border-b border-tint/[0.08] text-[11px] text-fg-3">
                    <th className="py-2 px-3">Time</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3">Provider Code</th>
                    <th className="py-2 px-3">Latency</th>
                    <th className="py-2 px-3">Error</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-tint/[0.06]">
                  {data.dispatch.send_attempts.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-fg-3">
                        No send_attempts recorded yet.
                      </td>
                    </tr>
                  ) : (
                    <PagedItems size={15} cols={5}>{data.dispatch.send_attempts.map((a) => (
                      <tr key={a.id}>
                        <td className="py-2 px-3 tabular-nums whitespace-nowrap text-fg-3">
                          {formatTs(a.created_at)}
                        </td>
                        <td className="py-2 px-3 font-mono whitespace-nowrap">{a.status}</td>
                        <td className="py-2 px-3 font-mono whitespace-nowrap text-fg-2">
                          {a.provider_code || '—'}
                        </td>
                        <td className="py-2 px-3 tabular-nums whitespace-nowrap">
                          {a.latency_ms != null ? `${a.latency_ms}ms` : '—'}
                        </td>
                        <td className="py-2 px-3 text-danger max-w-[240px] truncate" title={a.error_message || ''}>
                          {a.error_message || '—'}
                        </td>
                      </tr>
                    ))}</PagedItems>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-3 min-w-0">
            <h2 className="text-xs font-semibold text-fg">
              Job Events ({data.dispatch.job_events.length})
            </h2>
            <div className="w-full max-w-full overflow-x-auto border border-tint/[0.08] rounded-lg">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-surface-2 border-b border-tint/[0.08] text-[11px] text-fg-3">
                    <th className="py-2 px-3">Time</th>
                    <th className="py-2 px-3">Queue</th>
                    <th className="py-2 px-3">State</th>
                    <th className="py-2 px-3">Worker</th>
                    <th className="py-2 px-3">Error</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-tint/[0.06]">
                  {data.dispatch.job_events.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-fg-3">
                        No job_events recorded yet.
                      </td>
                    </tr>
                  ) : (
                    <PagedItems size={15} cols={5}>{data.dispatch.job_events.map((j) => (
                      <tr key={j.id}>
                        <td className="py-2 px-3 tabular-nums whitespace-nowrap text-fg-3">
                          {formatTs(j.created_at)}
                        </td>
                        <td className="py-2 px-3 font-mono">{j.queue}</td>
                        <td className="py-2 px-3 font-mono">{j.state}</td>
                        <td className="py-2 px-3 font-mono text-fg-3">{j.worker_id || '—'}</td>
                        <td className="py-2 px-3 text-danger max-w-[240px] truncate" title={j.error_message || ''}>
                          {j.error_message || '—'}
                        </td>
                      </tr>
                    ))}</PagedItems>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Inboxes & OAuth */}
      {tab === 'inboxes' && (
        <div className="space-y-4 min-w-0">
          <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-3 min-w-0">
            <div className="flex items-center justify-between gap-3 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <Mail className="w-4 h-4 text-fg-3 shrink-0" />
                <h2 className="text-xs font-semibold text-fg truncate">
                  Email Channel Diagnostics ({data.channels.email.accounts.length})
                </h2>
                <InfoHoverCard
                  title="Zero-Secret Inspection"
                  description="Handshake tests run strictly server-side and return only pass/fail diagnostics without decrypted secrets."
                />
              </div>
              <div className="text-[11px] text-fg-3 tabular-nums shrink-0">
                {data.channels.email.quota.accountsUsed}/{data.channels.email.quota.accountsLimit} inboxes
              </div>
            </div>

            <div className="space-y-3">
              {data.channels.email.accounts.length === 0 ? (
                <div className="py-6 text-center text-xs text-fg-3 border border-tint/[0.08] rounded-lg">
                  No email accounts connected.
                </div>
              ) : (
                <PagedItems size={15}>{data.channels.email.accounts.map((acc) => {
                  const diag = inboxDiagMap[acc.id];
                  return (
                    <div
                      key={acc.id}
                      className="bg-surface-2 border border-tint/[0.08] rounded-lg p-3.5 space-y-2.5 min-w-0"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-fg truncate">
                            {acc.address}
                          </div>
                          <div className="text-[11px] font-mono text-fg-3 truncate">
                            {acc.provider} · {acc.espType || 'unknown'} ·{' '}
                            <span className="tabular-nums">
                              {acc.emailsSentToday}/{acc.dailySendLimit}
                            </span>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <span
                            className={`text-[11px] font-mono px-2 py-0.5 rounded border ${
                              acc.connectionStatus === 'connected' && acc.isActive
                                ? 'bg-success/10 text-success border-success/20'
                                : 'bg-warning/10 text-warning border-warning/20'
                            }`}
                          >
                            {acc.connectionStatus}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleTestInbox(acc.id)}
                            disabled={testingInboxId === acc.id}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-brand-solid hover:bg-brand-solid-hover disabled:opacity-50 text-[11px] font-medium text-white"
                          >
                            {testingInboxId === acc.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Activity className="w-3 h-3" />
                            )}
                            Test Handshake
                          </button>
                          {acc.isActive ? (
                            <button
                              type="button"
                              disabled={fixBusy === `inbox.pause:${acc.id}`}
                              onClick={() => runFix('inbox.pause', acc.id, `Pause inbox ${acc.address}`)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-warning/10 hover:bg-warning/20 border border-warning/20 text-[11px] text-warning disabled:opacity-50"
                            >
                              {fixBusy === `inbox.pause:${acc.id}` ? <Loader2 className="w-3 h-3 animate-spin" /> : <Pause className="w-3 h-3" />}
                              Pause
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={fixBusy === `inbox.resume:${acc.id}`}
                              onClick={() => runFix('inbox.resume', acc.id, `Turn inbox ${acc.address} back on`)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-success/10 hover:bg-success/20 border border-success/20 text-[11px] text-success disabled:opacity-50"
                            >
                              {fixBusy === `inbox.resume:${acc.id}` ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
                              Turn on
                            </button>
                          )}
                          {acc.lastError && (
                            <button
                              type="button"
                              disabled={fixBusy === `inbox.clear_error:${acc.id}`}
                              onClick={() => runFix('inbox.clear_error', acc.id, `Clear error on ${acc.address}`)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-surface hover:bg-tint/[0.06] border border-tint/[0.08] text-[11px] text-fg disabled:opacity-50"
                            >
                              <RefreshCw className="w-3 h-3" />
                              Clear error
                            </button>
                          )}
                          {acc.connectionStatus === 'needs_reconnect' && (
                            <button
                              type="button"
                              title="Reconnect needs the mailbox owner's sign-in, so open their Inboxes page"
                              onClick={() => enterWorkspace({ id: data.workspace.id, name: data.workspace.name }, '/dashboard/email?tab=fleet')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-surface hover:bg-tint/[0.06] border border-tint/[0.08] text-[11px] text-fg"
                            >
                              <LogIn className="w-3 h-3" />
                              Reconnect in workspace
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px]">
                        <div>
                          <span className="text-fg-3">Token Expiry: </span>
                          <span className="text-fg tabular-nums">
                            {formatTs(acc.tokenExpiresAt)}
                          </span>
                        </div>
                        <div>
                          <span className="text-fg-3">Last Sync: </span>
                          <span className="text-fg tabular-nums">
                            {formatTs(acc.lastSyncedAt)}
                          </span>
                        </div>
                        <div>
                          <span className="text-fg-3">DNS: </span>
                          <span className="text-fg font-mono">
                            {acc.dnsHealth
                              ? `${(acc.dnsHealth as any).spf?.valid ? 'SPF✓' : 'SPF✕'} / ${
                                  (acc.dnsHealth as any).dkim?.valid ? 'DKIM✓' : 'DKIM✕'
                                } / ${(acc.dnsHealth as any).dmarc?.valid ? 'DMARC✓' : 'DMARC✕'}`
                              : 'Not checked'}
                          </span>
                        </div>
                      </div>

                      {diag && (
                        <pre className="p-2.5 rounded bg-canvas border border-tint/[0.08] text-[11px] font-mono text-fg-2 overflow-x-auto">
                          {JSON.stringify(diag, null, 2)}
                        </pre>
                      )}

                      {(acc.pauseReason || acc.lastError) && (
                        <div className="text-xs text-warning bg-warning/10 border border-warning/20 rounded px-3 py-1.5">
                          {acc.pauseReason || acc.lastError}
                        </div>
                      )}
                    </div>
                  );
                })}</PagedItems>
              )}
            </div>
          </div>

          <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-3 min-w-0">
            <h2 className="text-xs font-semibold text-fg">
              Connection Events ({data.channels.email.recent_errors.length})
            </h2>
            <div className="w-full max-w-full overflow-x-auto border border-tint/[0.08] rounded-lg">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-surface-2 border-b border-tint/[0.08] text-[11px] text-fg-3">
                    <th className="py-2 px-3">Time</th>
                    <th className="py-2 px-3">Event</th>
                    <th className="py-2 px-3">Code</th>
                    <th className="py-2 px-3">Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-tint/[0.06]">
                  {data.channels.email.recent_errors.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-fg-3">
                        No connection errors recorded.
                      </td>
                    </tr>
                  ) : (
                    <PagedItems size={15} cols={4}>{data.channels.email.recent_errors.map((ev) => (
                      <tr key={ev.id}>
                        <td className="py-2 px-3 tabular-nums whitespace-nowrap text-fg-3">
                          {formatTs(ev.createdAt)}
                        </td>
                        <td className="py-2 px-3 font-mono">{ev.eventType}</td>
                        <td className="py-2 px-3 font-mono text-fg-2">{ev.errorCode || '—'}</td>
                        <td className="py-2 px-3 text-danger max-w-[300px] truncate" title={ev.errorMessage || ''}>
                          {ev.errorMessage || '—'}
                        </td>
                      </tr>
                    ))}</PagedItems>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab 3: Billing & Overrides */}
      {tab === 'billing' && (
        <div className="space-y-4 min-w-0">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-3 text-xs min-w-0">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold text-fg">Subscription & Force Sync</h2>
                <button
                  type="button"
                  onClick={handleBillingReconcile}
                  disabled={reconciling}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-brand-solid hover:bg-brand-solid-hover disabled:opacity-50 text-[11px] font-medium text-white"
                >
                  {reconciling ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3 h-3" />
                  )}
                  Force Sync Razorpay
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <span className="text-fg-3">Plan:</span>
                <span className="font-mono text-fg">{sub?.plan_slug || 'free'}</span>
                <span className="text-fg-3">Status:</span>
                <span className="font-mono text-fg">{sub?.subscription_status || 'free'}</span>
                <span className="text-fg-3">Razorpay Sub ID:</span>
                <span className="font-mono text-fg-2 truncate">
                  {sub?.razorpay_subscription_id || '—'}
                </span>
                <span className="text-fg-3">Credit Balance:</span>
                <span className="tabular-nums text-fg">
                  ₹{((Number(profile?.credit_balance_paise || 0)) / 100).toFixed(2)}
                </span>
              </div>
            </div>

            <form
              onSubmit={handleGrantOverride}
              className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-3 text-xs min-w-0"
            >
              <h2 className="font-semibold text-fg">Time-Boxed Entitlement Override</h2>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={overridePlan}
                  onChange={(e) => setOverridePlan(e.target.value)}
                  className="min-w-0 truncate pr-8 bg-surface-2 border border-tint/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-fg outline-none"
                >
                  <option value="basic_monthly">basic_monthly</option>
                  <option value="pro_monthly">pro_monthly</option>
                  <option value="enterprise_monthly">enterprise_monthly</option>
                </select>
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={overrideHours}
                  onChange={(e) => setOverrideHours(Number(e.target.value))}
                  placeholder="Hours (72)"
                  className="bg-surface-2 border border-tint/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-fg tabular-nums outline-none"
                />
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="Reason (optional)"
                  className="flex-1 min-w-0 bg-surface-2 border border-tint/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-fg outline-none"
                />
                <button
                  type="submit"
                  disabled={grantingOverride}
                  className="px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-tint/[0.08] border border-tint/[0.12] text-xs font-medium text-fg shrink-0"
                >
                  {grantingOverride ? 'Granting...' : 'Grant Override'}
                </button>
              </div>
            </form>
          </div>

          {overrides.length > 0 && (
            <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-2">
              <h2 className="text-xs font-semibold text-fg">
                Active & Historical Overrides ({overrides.length})
              </h2>
              <div className="space-y-1.5">
                {<PagedItems size={15}>{overrides.map((ov) => (
                  <div
                    key={ov.id}
                    className="flex items-center justify-between gap-3 bg-surface-2 border border-tint/[0.06] rounded px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-mono text-brand">{ov.plan_tier}</span>
                      <span className="text-fg-3"> · {ov.reason}</span>
                    </div>
                    <span className="text-[11px] text-fg-3 tabular-nums shrink-0">
                      Expires {formatTs(ov.expires_at)}
                    </span>
                  </div>
                ))}</PagedItems>}
              </div>
            </div>
          )}

          <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-3 min-w-0">
            <h2 className="text-xs font-semibold text-fg">
              Razorpay Webhook Events ({data.billing.webhook_events.length})
            </h2>
            <div className="space-y-2">
              {data.billing.webhook_events.length === 0 ? (
                <div className="py-6 text-center text-xs text-fg-3 border border-tint/[0.08] rounded-lg">
                  No billing webhook events logged for this workspace.
                </div>
              ) : (
                <PagedItems size={15}>{data.billing.webhook_events.map((ev) => {
                  const key = `wh_${ev.id}`;
                  const open = expandedJsonIds.has(key);
                  return (
                    <div
                      key={ev.id}
                      className="bg-surface-2 border border-tint/[0.08] rounded-lg overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => toggleExpanded(key)}
                        className="w-full px-3.5 py-2 flex items-center justify-between gap-3 text-left text-xs hover:bg-tint/[0.02]"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {open ? (
                            <ChevronDown className="w-3.5 h-3.5 text-fg-3 shrink-0" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-fg-3 shrink-0" />
                          )}
                          <span className="font-mono text-fg truncate">{ev.event_type}</span>
                        </div>
                        <span className="text-[11px] text-fg-3 tabular-nums shrink-0">
                          {formatTs(ev.created_at)}
                        </span>
                      </button>
                      {open && (
                        <pre className="p-3 bg-canvas border-t border-tint/[0.08] text-[11px] font-mono text-fg-2 overflow-x-auto">
                          {JSON.stringify(ev.raw_payload, null, 2)}
                        </pre>
                      )}
                    </div>
                  );
                })}</PagedItems>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tab 4: Config History */}
      {tab === 'credits' && <AdminAiCreditsPanel workspaceId={workspaceId} />}

      {tab === 'history' && (
        <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-3 min-w-0">
          <h2 className="text-xs font-semibold text-fg">
            Config History ({data.config_history.length})
          </h2>
          {data.config_history.length === 0 ? (
            <div className="py-6 text-center text-xs text-fg-3 border border-tint/[0.08] rounded-lg">
              No configuration mutations recorded yet.
            </div>
          ) : (
            <div className="space-y-2">
              {<PagedItems size={15}>{data.config_history.map((ch) => {
                const key = `ch_${ch.id}`;
                const open = expandedJsonIds.has(key);
                return (
                  <div
                    key={ch.id}
                    className="bg-surface-2 border border-tint/[0.08] rounded-lg overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => toggleExpanded(key)}
                      className="w-full px-3.5 py-2 flex items-center justify-between gap-3 text-left text-xs hover:bg-tint/[0.02]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {open ? (
                          <ChevronDown className="w-3.5 h-3.5 text-fg-3 shrink-0" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-fg-3 shrink-0" />
                        )}
                        <span className="font-mono text-fg">{ch.table_name}</span>
                        <span className="text-[11px] font-mono text-fg-3 truncate">
                          {ch.record_id}
                        </span>
                      </div>
                      <span className="text-[11px] text-fg-3 tabular-nums shrink-0">
                        {formatTs(ch.created_at)}
                      </span>
                    </button>
                    {open && (
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 p-3 bg-canvas border-t border-tint/[0.08]">
                        <pre className="text-[11px] font-mono text-fg-2 overflow-x-auto">
                          {JSON.stringify(ch.old_data, null, 2)}
                        </pre>
                        <pre className="text-[11px] font-mono text-fg-2 overflow-x-auto">
                          {JSON.stringify(ch.new_data, null, 2)}
                        </pre>
                      </div>
                    )}
                  </div>
                );
              })}</PagedItems>}
            </div>
          )}
        </div>
      )}

      {/* Tab 5: Leads (PII Masked) */}
      {tab === 'leads' && (
        <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3 min-w-0">
            <div className="min-w-0">
              <h2 className="text-xs font-semibold text-fg truncate">
                Workspace Leads ({data.leads.length})
              </h2>
              <p className="text-[11px] text-fg-3 truncate">
                Masked by default; revealing PII records an audited workspace.reveal_pii event.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              title="Edit, move or delete leads on the customer's own Leads page; each change is logged under your name"
              onClick={() => enterWorkspace({ id: data.workspace.id, name: data.workspace.name }, '/dashboard/leads')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-tint/[0.06] border border-tint/[0.08] text-xs font-medium text-fg"
            >
              <LogIn className="w-3.5 h-3.5" />
              Edit leads in workspace
            </button>
            <button
              type="button"
              onClick={handleRevealPii}
              disabled={revealingPii}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover disabled:opacity-50 text-xs font-medium text-white shrink-0"
            >
              {revealingPii ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Eye className="w-3.5 h-3.5" />
              )}
              Reveal PII
            </button>
            </div>
          </div>

          {piiRevealedAt && (
            <div className="flex items-center gap-2 text-xs text-warning bg-warning/10 border border-warning/20 rounded-lg px-3 py-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span className="tabular-nums">
                PII revealed at {formatTs(piiRevealedAt)} — audited as workspace.reveal_pii.
              </span>
            </div>
          )}

          <div className="w-full max-w-full overflow-x-auto border border-tint/[0.08] rounded-lg">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-surface-2 border-b border-tint/[0.08] text-[11px] text-fg-3">
                  <th className="py-2 px-3">Email</th>
                  <th className="py-2 px-3">Name</th>
                  <th className="py-2 px-3">Company</th>
                  <th className="py-2 px-3">Role / Title</th>
                  <th className="py-2 px-3">Verification</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-tint/[0.06]">
                {data.leads.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-fg-3">
                      No leads found in this workspace.
                    </td>
                  </tr>
                ) : (
                  <PagedItems size={15} cols={5}>{data.leads.map((lead) => (
                    <tr key={lead.id}>
                      <td className="py-2 px-3 font-mono text-fg">{lead.email}</td>
                      <td className="py-2 px-3 text-fg-2">
                        {[lead.first_name, lead.last_name].filter(Boolean).join(' ') || '—'}
                      </td>
                      <td className="py-2 px-3 text-fg-3">{lead.company || '—'}</td>
                      <td className="py-2 px-3 text-fg-3">{lead.job_title || '—'}</td>
                      <td className="py-2 px-3 font-mono">
                        {lead.verification_status === 'valid' ? (
                          <span className="inline-flex items-center gap-1 text-success">
                            <CheckCircle2 className="w-3 h-3" />
                            valid
                          </span>
                        ) : (
                          lead.verification_status
                        )}
                      </td>
                    </tr>
                  ))}</PagedItems>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Campaign Deep Drawer */}
      <AdminCampaignDrawer
        workspaceId={workspaceId}
        campaignId={editingCampaignId}
        defaultTicketId={ticketInput || defaultTicketId}
        onClose={() => setEditingCampaignId(null)}
        onUpdated={loadWorkspace}
        onRequireStepUp={promptStepUp}
      />

      {/* Inline Step-Up MFA Verification Modal */}
      <AdminStepUpModal
        open={stepUpState.open}
        actionLabel={stepUpState.label}
        onClose={() => setStepUpState({ open: false, label: '', retryFn: null })}
        onVerified={async () => {
          const retry = stepUpState.retryFn;
          setStepUpState({ open: false, label: '', retryFn: null });
          if (retry) await retry();
        }}
      />
    </div>
  );
}
