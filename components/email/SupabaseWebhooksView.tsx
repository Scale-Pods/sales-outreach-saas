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
import ApiKeysPanel from '@/components/email/ApiKeysPanel';
import { MAX } from '@/lib/validation/limits';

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
  attempt?: number | null;
  next_retry_at?: string | null;
  retry_state?: 'scheduled' | 'retrying' | 'retried' | 'gave_up' | null;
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
  { id: 'whatsapp.replied', label: 'WhatsApp Reply', desc: 'Fires when someone replies to you on WhatsApp' },
  { id: 'whatsapp.unsubscribed', label: 'WhatsApp Opt-out', desc: 'Fires when someone asks to stop WhatsApp messages' },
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
  const [togglingId, setTogglingId] = useState<string | null>(null);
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

  // Turn a webhook on or off (also how a webhook paused after repeated failures is resumed)
  const handleToggleWebhook = async (id: string, nextActive: boolean) => {
    try {
      setTogglingId(id);
      const res = await fetch('/api/email/webhooks', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, is_active: nextActive }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setWebhooks((prev) => prev.map((w) => (w.id === id ? { ...w, is_active: nextActive } : w)));
        setToast({ type: 'success', message: nextActive ? 'Webhook turned on' : 'Webhook turned off' });
      } else {
        setToast({ type: 'error', message: data.error || 'Could not change the webhook' });
      }
      setTimeout(() => setToast(null), 3000);
    } catch (err: any) {
      setToast({ type: 'error', message: err.message || 'Could not change the webhook' });
    } finally {
      setTogglingId(null);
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
              ? 'bg-success/10 border-transparent text-success'
              : 'bg-danger/10 border-transparent text-danger'
          }`}
        >
          <div className="flex items-center gap-2">
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-danger shrink-0" />
            )}
            <span>{toast.message}</span>
          </div>
          <button onClick={() => setToast(null)} className="p-1 hover:text-fg">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-medium r text-fg flex items-center gap-2">
            <Webhook className="w-4 h-4 text-brand" />
            <span>Outbound Webhooks</span>
          </h2>
          <p className="text-xs text-fg-3 mt-1">
            Send events, like a new reply or a bounce, to your own app as they happen. Each event is signed so you can
            check it came from us (header `X-Scalepods-Signature-256`). If your app doesn&apos;t answer or returns a 5xx, 408 or
            429, we try again up to 5 more times over about 9 hours with the same `X-Scalepods-Event-Id`.
          </p>
        </div>

        {canManageWebhooks ? (
          <button
            onClick={() => setAddModalOpen(true)}
            className="px-3.5 py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white text-xs font-semibold flex items-center gap-2 transition-colors self-start sm:self-auto shadow-sm"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Webhook</span>
          </button>
        ) : (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-2 border border-line text-xs text-fg-3 self-start sm:self-auto">
            Role: <strong className="text-fg capitalize">{workspaceRole}</strong>
            <InfoTooltip content="Requires Workspace Admin or Owner permission" />
          </span>
        )}
      </div>

      {!canManageWebhooks ? (
        <div className="bg-surface border border-line rounded-xl p-8 text-center space-y-2">
          <Webhook className="w-7 h-7 text-fg-3 mx-auto" />
          <p className="text-xs font-semibold text-fg">
            Only admins can manage webhooks
          </p>
          <p className="text-xs text-fg-3 max-w-md mx-auto">
            Viewing or modifying workspace webhooks requires <strong className="text-fg">Admin</strong> or{' '}
            <strong className="text-fg">Owner</strong> permission.
          </p>
        </div>
      ) : (
      <>
      {/* Webhooks List */}
      <div className="bg-surface border border-line rounded-xl overflow-hidden divide-y divide-line">
        {isLoading ? (
          <div className="p-8 text-center text-xs text-fg-3">Loading webhooks...</div>
        ) : webhooks.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <Webhook className="w-8 h-8 text-fg-4 mx-auto" />
            <h4 className="text-xs font-semibold text-fg-2">No webhooks configured</h4>
            <p className="text-xs text-fg-3 max-w-sm mx-auto">
              Connect external CRMs, Slack alerts, or your n8n workflows by registering a webhook URL.
            </p>
          </div>
        ) : (
          webhooks.map((w) => (
            <div key={w.id} className="p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1.5 min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-xs font-semibold text-fg">{w.name}</h3>
                  <span className={`px-1.5 py-0.2 rounded text-[10px] font-mono border ${
                    w.is_active
                      ? 'bg-success/10 text-success border-transparent'
                      : 'bg-surface-3 text-fg-3 border-tint/[0.16]'
                  }`}>
                    {w.is_active ? 'Active' : 'Off'}
                  </span>
                </div>

                <div className="text-xs text-fg-3 font-mono truncate max-w-xl">
                  {w.url}
                </div>

                {!w.is_active && (() => {
                  const last = deliveries.find((d) => d.webhook_id === w.id);
                  const lastFailed =
                    last && !(last.status_code !== null && last.status_code >= 200 && last.status_code < 300);
                  return lastFailed ? (
                    <p className="text-xs text-warning">
                      Turned off after its deliveries kept failing. Fix the receiving end, press Test, then turn it on.
                    </p>
                  ) : null;
                })()}

                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {w.events.map((ev) => (
                    <span
                      key={ev}
                      className="px-2 py-0.5 rounded text-[10px] bg-surface-3 text-brand border border-brand/30 font-mono"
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
                  className="px-2.5 py-1.5 rounded-lg bg-canvas hover:bg-surface-2 border border-line text-xs text-fg-2 flex items-center gap-1.5 transition-colors"
                >
                  {copiedSecretId === w.id ? (
                    <>
                      <Check className="w-3 h-3 text-success" />
                      <span className="text-success font-mono text-[11px]">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3 text-fg-3" />
                      <span className="font-mono text-[11px]">Secret</span>
                    </>
                  )}
                </button>

                <button
                  onClick={() => handleToggleWebhook(w.id, !w.is_active)}
                  disabled={togglingId === w.id}
                  className="px-2.5 py-1.5 rounded-lg bg-canvas hover:bg-surface-2 border border-line text-xs text-fg-2 transition-colors disabled:opacity-50"
                >
                  {togglingId === w.id ? 'Saving...' : w.is_active ? 'Turn off' : 'Turn on'}
                </button>

                <button
                  onClick={() => handleTestWebhook(w.id)}
                  disabled={testingId === w.id}
                  className="px-2.5 py-1.5 rounded-lg bg-canvas hover:bg-brand/10 border border-line hover:border-brand/30 text-xs text-brand flex items-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <Play className={`w-3 h-3 ${testingId === w.id ? 'animate-spin' : ''}`} />
                  <span>{testingId === w.id ? 'Pinging...' : 'Test'}</span>
                </button>

                <button
                  onClick={() => handleDeleteWebhook(w.id)}
                  title="Delete Webhook"
                  className="p-1.5 rounded-lg bg-canvas hover:bg-danger/10 border border-line hover:border-danger/30 text-fg-3 hover:text-danger transition-colors"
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
                <div className="p-3.5 rounded-xl bg-surface border border-tint/[0.08] tabular-nums">
                  <div className="text-[11px] text-fg-3">Total Deliveries</div>
                  <div className="text-lg font-semibold text-fg mt-0.5">{totalDeliveries}</div>
                </div>
                <div className="p-3.5 rounded-xl bg-surface border border-tint/[0.08] tabular-nums">
                  <div className="text-[11px] text-fg-3">Succeeded (2xx)</div>
                  <div className="text-lg font-semibold text-success mt-0.5">{okCount}</div>
                </div>
                <div className="p-3.5 rounded-xl bg-surface border border-tint/[0.08] tabular-nums">
                  <div className="text-[11px] text-fg-3">Rate-Limited / Failed</div>
                  <div className="text-lg font-semibold text-warning mt-0.5">{errCount}</div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <h3 className="text-xs font-medium r text-fg-2 flex items-center gap-2">
                  <Clock className="w-3.5 h-3.5 text-brand" />
                  <span>Recent Webhook Deliveries (Audit Log)</span>
                </h3>
                <div className="flex items-center gap-2">
                  <div className="inline-flex rounded-lg border border-tint/[0.08] bg-surface p-0.5 text-[11px]">
                    {(['all', 'ok', 'errors'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setDeliveryFilter(f)}
                        className={`px-2.5 py-1 rounded-md font-medium ${
                          deliveryFilter === f
                            ? 'bg-brand-solid text-white'
                            : 'text-fg-3 hover:text-fg'
                        }`}
                      >
                        {f === 'ok' ? '2xx' : f === 'errors' ? 'Errors / 429' : 'All'}
                      </button>
                    ))}
                  </div>
                  <button
                    onClick={() => fetchDeliveries()}
                    disabled={isLoadingDeliveries}
                    className="p-1.5 rounded-lg bg-surface border border-tint/[0.08] text-fg-3 hover:text-fg transition-colors"
                    title="Refresh deliveries"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isLoadingDeliveries ? 'animate-spin text-brand' : ''}`} />
                  </button>
                </div>
              </div>

              <div className="bg-surface border border-tint/[0.08] rounded-xl overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-surface-2 text-fg-3 text-[11.5px] r border-b border-tint/[0.08]">
                    <tr>
                      <th className="p-3">Status</th>
                      <th className="p-3">Event Type</th>
                      <th className="p-3">Target Endpoint</th>
                      <th className="p-3">Delivered At</th>
                      <th className="p-3 text-right">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-tint/[0.06]">
                    {filteredDeliveries.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="p-6 text-center text-fg-3">
                          {deliveries.length === 0
                            ? 'No delivery records logged yet'
                            : 'No deliveries match the selected filter'}
                        </td>
                      </tr>
                    ) : (
                      filteredDeliveries.map((d) => {
                  const isOk = d.status_code && d.status_code >= 200 && d.status_code < 300;
                  const isSsrf = Boolean(d.response_body?.includes('SSRF_BLOCKED'));
                  const attempt = Number(d.attempt) || 1;
                  const retryNote =
                    !isOk && (d.retry_state === 'scheduled' || d.retry_state === 'retrying') && d.next_retry_at
                      ? `Next try ${new Date(d.next_retry_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                      : !isOk && d.retry_state === 'retried'
                      ? 'Sent again'
                      : !isOk && d.retry_state === 'gave_up'
                      ? 'No more tries'
                      : null;
                  const isExpanded = expandedDeliveryId === d.id;

                  return (
                    <React.Fragment key={d.id}>
                      <tr className="hover:bg-surface-2 transition-colors">
                        <td className="p-3">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono border ${
                              isOk
                                ? 'bg-success/10 text-success border-transparent'
                                : isSsrf
                                ? 'bg-danger/10 text-danger border-transparent font-semibold'
                                : 'bg-warning/10 text-warning border-transparent'
                            }`}
                          >
                            {isSsrf ? 'SSRF BLOCKED' : d.status_code ? `HTTP ${d.status_code}` : 'TIMEOUT'}
                          </span>
                          {(attempt > 1 || retryNote) && (
                            <div className="mt-1 text-[10px] text-fg-3">
                              {attempt > 1 ? `Try ${attempt}` : ''}
                              {attempt > 1 && retryNote ? ' · ' : ''}
                              {retryNote}
                            </div>
                          )}
                        </td>
                        <td className="p-3 font-mono text-fg">{d.event_type}</td>
                        <td className="p-3 font-mono text-fg-3 truncate max-w-xs">
                          {d.webhooks?.url || d.webhook_id}
                        </td>
                        <td className="p-3 text-fg-3 font-mono">
                          {new Date(d.delivered_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                        </td>
                        <td className="p-3 text-right">
                          <button
                            onClick={() => setExpandedDeliveryId(isExpanded ? null : d.id)}
                            className="p-1 rounded text-fg-3 hover:text-fg"
                          >
                            {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          </button>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-canvas">
                          <td colSpan={5} className="p-4 border-t border-line">
                            <div className="space-y-2">
                              <span className="text-[11px] font-semibold text-fg-3">Payload Envelope:</span>
                              <pre className="p-3 bg-surface rounded-lg border border-line text-[11px] font-mono text-fg-2 overflow-x-auto max-h-48">
                                {JSON.stringify(d.payload, null, 2)}
                              </pre>
                              {d.response_body && (
                                <>
                                  <span className="text-[11px] font-semibold text-fg-3">Response / Error:</span>
                                  <pre className="p-2 bg-surface rounded-lg border border-line text-[11px] font-mono text-danger">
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
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-scrim">
          <div className="bg-surface border border-line rounded-xl w-full max-w-lg overflow-hidden shadow-2xl">
            <div className="p-4 border-b border-line flex items-center justify-between">
              <h3 className="text-xs font-medium r text-fg flex items-center gap-2">
                <Webhook className="w-4 h-4 text-brand" />
                <span>Register Outbound Webhook</span>
              </h3>
              <button
                onClick={() => setAddModalOpen(false)}
                className="p-1 rounded text-fg-3 hover:text-fg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateWebhook} className="p-5 space-y-4">
              {formError && (
                <div className="p-3 rounded-lg bg-danger/10 border border-transparent text-danger text-xs flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0 text-danger" />
                  <span>{formError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-fg-2 mb-1">
                  Webhook Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Production n8n CRM Sync"
                  value={name} maxLength={MAX.name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-canvas border border-line rounded-lg text-fg placeholder-fg-4 focus:outline-none focus:border-brand"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-fg-2 mb-1">
                  Destination URL (SSRF Protected)
                </label>
                <input
                  type="url"
                  required
                  placeholder="https://n8n.yourdomain.com/webhook/..."
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-canvas border border-line rounded-lg text-fg placeholder-fg-4 focus:outline-none focus:border-brand font-mono"
                />
                <span className="text-[10px] text-fg-3 mt-1 block">
                  Loopback, private RFC 1918 subnets, and cloud metadata hostnames are strictly blocked.
                </span>
              </div>

              <div>
                <label className="block text-xs font-medium text-fg-2 mb-1">
                  Custom HMAC Secret (Optional)
                </label>
                <input
                  type="text"
                  placeholder="Leave empty to auto-generate a 48-char hex secret"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-canvas border border-line rounded-lg text-fg placeholder-fg-4 focus:outline-none focus:border-brand font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-fg-2 mb-2">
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
                        className="flex items-start gap-2.5 p-2 rounded-lg bg-surface-2 border border-line cursor-pointer hover:border-tint/[0.16] transition-colors"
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
                          <div className="text-xs font-medium text-fg">{ev.label}</div>
                          <div className="text-[10px] text-fg-3">{ev.desc}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="pt-3 border-t border-line flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setAddModalOpen(false)}
                  className="px-3.5 py-1.5 rounded-lg border border-line hover:bg-surface-2 text-xs text-fg-2 font-medium transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  {isSubmitting ? 'Registering...' : 'Register Webhook'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ApiKeysPanel />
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
