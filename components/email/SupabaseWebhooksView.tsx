'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Webhook,
  Plus,
  Play,
  Trash2,
  Copy,
  Check,
  AlertCircle,
  CheckCircle2,
  Clock,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  X,
  RefreshCw,
  ExternalLink,
} from 'lucide-react';
import { Checkbox, InfoTooltip, ConfirmDialog, PlanFeatureGateCard } from '@/components/email/ui';
import type { WorkspaceRole } from '@/lib/email/workspace';

interface WebhookItem {
  id: string;
  name: string;
  url: string;
  secret: string;
  events: string[];
  is_active: boolean;
  created_at: string;
}

interface WebhookDelivery {
  id: string;
  webhook_id: string;
  event_type: string;
  payload: any;
  status_code: number | null;
  response_body: string | null;
  delivered_at: string;
  webhooks?: {
    name: string;
    url: string;
  };
}

const AVAILABLE_EVENTS = [
  { id: 'email.replied', label: 'Prospect Replied', desc: 'Fires when prospect replies to any outreach step' },
  { id: 'lead.status_changed', label: 'CRM Status Changed', desc: 'Fires when CRM status updates (Interested, Meeting Booked, etc.)' },
  { id: 'email.bounced', label: 'Email Bounced', desc: 'Fires when a DSN or hard bounce is detected' },
  { id: 'email.unsubscribed', label: 'Lead Unsubscribed', desc: 'Fires when a lead opts out via one-click unsubscribe' },
];

export function SupabaseWebhooksView({
  workspaceRole = 'member',
}: {
  workspaceRole?: WorkspaceRole;
} = {}) {
  const canManageWebhooks = workspaceRole === 'owner' || workspaceRole === 'admin';
  const [webhooks, setWebhooks] = useState<WebhookItem[]>([]);
  const [deliveries, setDeliveries] = useState<WebhookDelivery[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [featureBlockedPlan, setFeatureBlockedPlan] = useState<string | null>(null);
  const [isLoadingDeliveries, setIsLoadingDeliveries] = useState(false);
  const [deleteWebhookId, setDeleteWebhookId] = useState<string | null>(null);

  // Add Modal State
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [selectedEvents, setSelectedEvents] = useState<string[]>([
    'email.replied',
    'lead.status_changed',
    'email.bounced',
    'email.unsubscribed',
  ]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Testing & Notification State
  const [testingId, setTestingId] = useState<string | null>(null);
  const [copiedSecretId, setCopiedSecretId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Expanded payload inspector & delivery filter
  const [expandedDeliveryId, setExpandedDeliveryId] = useState<string | null>(null);
  const [deliveryFilter, setDeliveryFilter] = useState<'all' | 'ok' | 'errors'>('all');

  // 1. Fetch webhooks
  const fetchWebhooks = useCallback(async (signal?: AbortSignal) => {
    try {
      setIsLoading(true);
      const res = await fetch('/api/email/webhooks', { signal });
      const data = await res.json();
      if (res.status === 403 && data.code === 'FEATURE_NOT_IN_PLAN') {
        setFeatureBlockedPlan(String(data.current_plan || 'Free'));
        return;
      }
      if (data.success) {
        setFeatureBlockedPlan(null);
        setWebhooks(data.webhooks || []);
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      console.error('Failed to load webhooks:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // 2. Fetch deliveries
  const fetchDeliveries = useCallback(async (signal?: AbortSignal) => {
    try {
      setIsLoadingDeliveries(true);
      const res = await fetch('/api/email/webhooks/deliveries?limit=50', { signal });
      const data = await res.json();
      if (data.success) {
        setDeliveries(data.deliveries || []);
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      console.error('Failed to load webhook deliveries:', err);
    } finally {
      setIsLoadingDeliveries(false);
    }
  }, []);

  useEffect(() => {
    if (!canManageWebhooks) {
      setIsLoading(false);
      return;
    }
    const controller = new AbortController();
    fetchWebhooks(controller.signal);
    fetchDeliveries(controller.signal);
    return () => controller.abort();
  }, [canManageWebhooks, fetchWebhooks, fetchDeliveries]);

  // 3. Create Webhook
  const handleCreateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !url.trim()) {
      setFormError('Name and URL are required');
      return;
    }

    try {
      setIsSubmitting(true);
      setFormError(null);
      const res = await fetch('/api/email/webhooks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          url: url.trim(),
          secret: secret.trim() || undefined,
          events: selectedEvents,
        }),
      });

      const data = await res.json();
      if (data.success) {
        setAddModalOpen(false);
        setName('');
        setUrl('');
        setSecret('');
        setSelectedEvents([
          'email.replied',
          'lead.status_changed',
          'email.bounced',
          'email.unsubscribed',
        ]);
        setToast({ type: 'success', message: 'Webhook endpoint created successfully' });
        await fetchWebhooks();
        setTimeout(() => setToast(null), 4000);
      } else {
        setFormError(data.error || 'Failed to create webhook');
      }
    } catch (err: any) {
      setFormError(err.message || 'Error creating webhook');
    } finally {
      setIsSubmitting(false);
    }
  };

  // 4. Test Webhook
  const handleTestWebhook = async (id: string) => {
    try {
      setTestingId(id);
      const res = await fetch(`/api/email/webhooks/${id}/test`, { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        setToast({ type: 'success', message: 'Test ping delivered successfully (HTTP 200)' });
      } else {
        setToast({
          type: 'error',
          message: data.delivery?.error || 'Test delivery failed or blocked by SSRF policy',
        });
      }
      await fetchDeliveries();
      setTimeout(() => setToast(null), 5000);
    } catch (err: any) {
      setToast({ type: 'error', message: err.message || 'Test delivery error' });
    } finally {
      setTestingId(null);
    }
  };

  // 5. Delete Webhook
  const handleDeleteWebhook = (id: string) => {
    setDeleteWebhookId(id);
  };

  const confirmDeleteWebhook = async () => {
    if (!deleteWebhookId) return;
    try {
      const res = await fetch(`/api/email/webhooks?id=${deleteWebhookId}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.success) {
        setToast({ type: 'success', message: 'Webhook endpoint deleted' });
        await fetchWebhooks();
        setTimeout(() => setToast(null), 3000);
      }
    } catch (err: any) {
      console.error('Delete failed:', err);
    }
  };

  // Copy secret
  const handleCopySecret = (id: string, sec: string) => {
    navigator.clipboard.writeText(sec);
    setCopiedSecretId(id);
    setTimeout(() => setCopiedSecretId(null), 2000);
  };

  if (featureBlockedPlan) {
    return (
      <PlanFeatureGateCard
        featureName="Outgoing Webhooks & API"
        currentPlanName={featureBlockedPlan}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Toast Alert */}
      {toast && (
        <div
          className={`p-3 rounded-lg border text-xs flex items-center justify-between ${
            toast.type === 'success'
              ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-300'
              : 'bg-rose-950/40 border-rose-500/30 text-rose-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <span>{toast.message}</span>
          </div>
          <button onClick={() => setToast(null)} className="p-1 hover:text-white">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wider text-white flex items-center gap-2">
            <Webhook className="w-4 h-4 text-blue-400" />
            <span>Outbound Webhooks</span>
          </h2>
          <p className="text-xs text-gray-400 mt-1">
            SSRF-safe real-time webhook events signed with HMAC-SHA256 (`X-Scalepods-Signature-256`).
          </p>
        </div>

        {canManageWebhooks ? (
          <button
            onClick={() => setAddModalOpen(true)}
            className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-2 transition-colors self-start sm:self-auto shadow-sm"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Webhook</span>
          </button>
        ) : (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-zinc-400 self-start sm:self-auto">
            Role: <strong className="text-white capitalize">{workspaceRole}</strong>
            <InfoTooltip content="Requires Workspace Admin or Owner permission" />
          </span>
        )}
      </div>

      {!canManageWebhooks ? (
        <div className="bg-[#111318] border border-[#1e222b] rounded-xl p-8 text-center space-y-2">
          <Webhook className="w-7 h-7 text-zinc-500 mx-auto" />
          <p className="text-xs font-semibold text-zinc-200">
            Webhooks &amp; HMAC Signing Secrets Restricted
          </p>
          <p className="text-xs text-zinc-400 max-w-md mx-auto">
            Viewing or modifying workspace webhooks requires <strong className="text-zinc-200">Admin</strong> or{' '}
            <strong className="text-zinc-200">Owner</strong> permission.
          </p>
        </div>
      ) : (
      <>
      {/* Webhooks List */}
      <div className="bg-[#111318] border border-[#1e222b] rounded-xl overflow-hidden divide-y divide-[#1e222b]">
        {isLoading ? (
          <div className="p-8 text-center text-xs text-gray-500">Loading webhooks...</div>
        ) : webhooks.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <Webhook className="w-8 h-8 text-gray-600 mx-auto" />
            <h4 className="text-xs font-semibold text-gray-300">No webhooks configured</h4>
            <p className="text-xs text-gray-500 max-w-sm mx-auto">
              Connect external CRMs, Slack alerts, or your n8n workflows by registering a webhook URL.
            </p>
          </div>
        ) : (
          webhooks.map((w) => (
            <div key={w.id} className="p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1.5 min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-xs font-semibold text-white">{w.name}</h3>
                  <span className={`px-1.5 py-0.2 rounded text-[10px] font-mono border ${
                    w.is_active
                      ? 'bg-emerald-950/50 text-emerald-300 border-emerald-500/30'
                      : 'bg-gray-800 text-gray-400 border-gray-700'
                  }`}>
                    {w.is_active ? 'Active' : 'Disabled'}
                  </span>
                </div>

                <div className="text-xs text-gray-400 font-mono truncate max-w-xl">
                  {w.url}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {w.events.map((ev) => (
                    <span
                      key={ev}
                      className="px-2 py-0.5 rounded text-[10px] bg-[#1a1e28] text-blue-300 border border-blue-900/30 font-mono"
                    >
                      {ev}
                    </span>
                  ))}
                </div>
              </div>

              {/* Actions & Secret */}
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => handleCopySecret(w.id, w.secret)}
                  title="Copy HMAC Secret"
                  className="px-2.5 py-1.5 rounded-lg bg-[#0a0b0d] hover:bg-[#161922] border border-[#1e222b] text-xs text-gray-300 flex items-center gap-1.5 transition-colors"
                >
                  {copiedSecretId === w.id ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-400" />
                      <span className="text-emerald-400 font-mono text-[11px]">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3 text-gray-400" />
                      <span className="font-mono text-[11px]">Secret</span>
                    </>
                  )}
                </button>

                <button
                  onClick={() => handleTestWebhook(w.id)}
                  disabled={testingId === w.id}
                  className="px-2.5 py-1.5 rounded-lg bg-[#0a0b0d] hover:bg-blue-600/10 border border-[#1e222b] hover:border-blue-500/30 text-xs text-blue-400 flex items-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <Play className={`w-3 h-3 ${testingId === w.id ? 'animate-spin' : ''}`} />
                  <span>{testingId === w.id ? 'Pinging...' : 'Test'}</span>
                </button>

                <button
                  onClick={() => handleDeleteWebhook(w.id)}
                  title="Delete Webhook"
                  className="p-1.5 rounded-lg bg-[#0a0b0d] hover:bg-rose-950/30 border border-[#1e222b] hover:border-rose-500/30 text-gray-400 hover:text-rose-400 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Delivery Logs Table */}
      <div className="space-y-3">
        {(() => {
          const totalDeliveries = deliveries.length;
          const okCount = deliveries.filter(
            (d) => d.status_code !== null && d.status_code >= 200 && d.status_code < 300
          ).length;
          const errCount = totalDeliveries - okCount;
          const filteredDeliveries = deliveries.filter((d) => {
            const isOk = d.status_code !== null && d.status_code >= 200 && d.status_code < 300;
            if (deliveryFilter === 'ok') return isOk;
            if (deliveryFilter === 'errors') return !isOk;
            return true;
          });

          return (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3.5 rounded-xl bg-[#101013] border border-white/[0.08] tabular-nums">
                  <div className="text-[11px] text-zinc-400">Total Deliveries</div>
                  <div className="text-lg font-semibold text-white mt-0.5">{totalDeliveries}</div>
                </div>
                <div className="p-3.5 rounded-xl bg-[#101013] border border-white/[0.08] tabular-nums">
                  <div className="text-[11px] text-zinc-400">Succeeded (2xx)</div>
                  <div className="text-lg font-semibold text-emerald-400 mt-0.5">{okCount}</div>
                </div>
                <div className="p-3.5 rounded-xl bg-[#101013] border border-white/[0.08] tabular-nums">
                  <div className="text-[11px] text-zinc-400">Rate-Limited / Failed</div>
                  <div className="text-lg font-semibold text-amber-400 mt-0.5">{errCount}</div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300 flex items-center gap-2">
                  <Clock className="w-3.5 h-3.5 text-blue-400" />
                  <span>Recent Webhook Deliveries (Audit Log)</span>
                </h3>
                <div className="flex items-center gap-2">
                  <div className="inline-flex rounded-lg border border-white/[0.08] bg-[#101013] p-0.5 text-[11px]">
                    {(['all', 'ok', 'errors'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setDeliveryFilter(f)}
                        className={`px-2.5 py-1 rounded-md font-medium ${
                          deliveryFilter === f
                            ? 'bg-blue-600 text-white'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {f === 'ok' ? '2xx' : f === 'errors' ? 'Errors / 429' : 'All'}
                      </button>
                    ))}
                  </div>
                  <button
                    onClick={() => fetchDeliveries()}
                    disabled={isLoadingDeliveries}
                    className="p-1.5 rounded-lg bg-[#101013] border border-white/[0.08] text-zinc-400 hover:text-white transition-colors"
                    title="Refresh deliveries"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isLoadingDeliveries ? 'animate-spin text-blue-400' : ''}`} />
                  </button>
                </div>
              </div>

              <div className="bg-[#101013] border border-white/[0.08] rounded-xl overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#16161A] text-zinc-400 text-[10px] uppercase tracking-wider border-b border-white/[0.08]">
                    <tr>
                      <th className="p-3">Status</th>
                      <th className="p-3">Event Type</th>
                      <th className="p-3">Target Endpoint</th>
                      <th className="p-3">Delivered At</th>
                      <th className="p-3 text-right">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {filteredDeliveries.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="p-6 text-center text-zinc-500">
                          {deliveries.length === 0
                            ? 'No delivery records logged yet'
                            : 'No deliveries match the selected filter'}
                        </td>
                      </tr>
                    ) : (
                      filteredDeliveries.map((d) => {
                  const isOk = d.status_code && d.status_code >= 200 && d.status_code < 300;
                  const isSsrf = d.response_body?.includes('SSRF_BLOCKED') || d.status_code === 400;
                  const isExpanded = expandedDeliveryId === d.id;

                  return (
                    <React.Fragment key={d.id}>
                      <tr className="hover:bg-[#14161c] transition-colors">
                        <td className="p-3">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono border ${
                              isOk
                                ? 'bg-emerald-950/50 text-emerald-300 border-emerald-500/30'
                                : isSsrf
                                ? 'bg-rose-950/50 text-rose-300 border-rose-500/30 font-semibold'
                                : 'bg-amber-950/50 text-amber-300 border-amber-500/30'
                            }`}
                          >
                            {isSsrf ? 'SSRF BLOCKED' : d.status_code ? `HTTP ${d.status_code}` : 'TIMEOUT'}
                          </span>
                        </td>
                        <td className="p-3 font-mono text-gray-200">{d.event_type}</td>
                        <td className="p-3 font-mono text-gray-400 truncate max-w-xs">
                          {d.webhooks?.url || d.webhook_id}
                        </td>
                        <td className="p-3 text-gray-500 font-mono">
                          {new Date(d.delivered_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                        </td>
                        <td className="p-3 text-right">
                          <button
                            onClick={() => setExpandedDeliveryId(isExpanded ? null : d.id)}
                            className="p-1 rounded text-gray-400 hover:text-white"
                          >
                            {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          </button>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-[#0a0b0d]">
                          <td colSpan={5} className="p-4 border-t border-[#1e222b]">
                            <div className="space-y-2">
                              <span className="text-[11px] font-semibold text-gray-400">Payload Envelope:</span>
                              <pre className="p-3 bg-[#0d0f12] rounded-lg border border-[#1e222b] text-[11px] font-mono text-gray-300 overflow-x-auto max-h-48">
                                {JSON.stringify(d.payload, null, 2)}
                              </pre>
                              {d.response_body && (
                                <>
                                  <span className="text-[11px] font-semibold text-gray-400">Response / Error:</span>
                                  <pre className="p-2 bg-[#0d0f12] rounded-lg border border-[#1e222b] text-[11px] font-mono text-rose-400">
                                    {d.response_body}
                                  </pre>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
            </>
          );
        })()}
      </div>

      {/* Add Webhook Modal */}
      {addModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="bg-[#111318] border border-[#1e222b] rounded-xl w-full max-w-lg overflow-hidden shadow-2xl">
            <div className="p-4 border-b border-[#1e222b] flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-white flex items-center gap-2">
                <Webhook className="w-4 h-4 text-blue-400" />
                <span>Register Outbound Webhook</span>
              </h3>
              <button
                onClick={() => setAddModalOpen(false)}
                className="p-1 rounded text-gray-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateWebhook} className="p-5 space-y-4">
              {formError && (
                <div className="p-3 rounded-lg bg-rose-950/40 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0 text-rose-400" />
                  <span>{formError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-gray-300 mb-1">
                  Webhook Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Production n8n CRM Sync"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#0a0b0d] border border-[#1e222b] rounded-lg text-white placeholder-gray-600 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-300 mb-1">
                  Destination URL (SSRF Protected)
                </label>
                <input
                  type="url"
                  required
                  placeholder="https://n8n.yourdomain.com/webhook/..."
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#0a0b0d] border border-[#1e222b] rounded-lg text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 font-mono"
                />
                <span className="text-[10px] text-gray-500 mt-1 block">
                  Loopback, private RFC 1918 subnets, and cloud metadata hostnames are strictly blocked.
                </span>
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-300 mb-1">
                  Custom HMAC Secret (Optional)
                </label>
                <input
                  type="text"
                  placeholder="Leave empty to auto-generate a 48-char hex secret"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#0a0b0d] border border-[#1e222b] rounded-lg text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-300 mb-2">
                  Subscribed Trigger Events
                </label>
                <div className="space-y-2">
                  {AVAILABLE_EVENTS.map((ev) => {
                    const isChecked = selectedEvents.includes(ev.id);
                    return (
                      <div
                        key={ev.id}
                        onClick={() => {
                          if (!isChecked) {
                            setSelectedEvents([...selectedEvents, ev.id]);
                          } else {
                            setSelectedEvents(selectedEvents.filter((id) => id !== ev.id));
                          }
                        }}
                        className="flex items-start gap-2.5 p-2 rounded-lg bg-[#18181B] border border-[#27272A] cursor-pointer hover:border-zinc-600 transition-colors"
                      >
                        <Checkbox
                          checked={isChecked}
                          onCheckedChange={(checked) => {
                            if (checked) {
                              setSelectedEvents([...selectedEvents, ev.id]);
                            } else {
                              setSelectedEvents(selectedEvents.filter((id) => id !== ev.id));
                            }
                          }}
                          className="mt-0.5"
                          ariaLabel={ev.label}
                        />
                        <div>
                          <div className="text-xs font-medium text-white">{ev.label}</div>
                          <div className="text-[10px] text-gray-500">{ev.desc}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="pt-3 border-t border-[#1e222b] flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setAddModalOpen(false)}
                  className="px-3.5 py-1.5 rounded-lg border border-[#1e222b] hover:bg-[#161922] text-xs text-gray-300 font-medium transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  {isSubmitting ? 'Registering...' : 'Register Webhook'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      </>
      )}

      <ConfirmDialog
        open={Boolean(deleteWebhookId)}
        onOpenChange={(open) => {
          if (!open) setDeleteWebhookId(null);
        }}
        title="Delete Webhook Endpoint?"
        description="This stops real-time event deliveries to this URL immediately."
        confirmLabel="Delete Webhook"
        onConfirm={confirmDeleteWebhook}
      />
    </div>
  );
}
