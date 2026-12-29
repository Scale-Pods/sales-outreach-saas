'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Film,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  Send,
  X,
} from 'lucide-react';
import type { SupportAttachmentRef } from '@/lib/email/support-attachments';
import { SUPPORT_ACCEPT } from '@/lib/support/attachment-upload';
import { uploadSupportFile } from '@/lib/support/upload-client';
import { AdminWorkspaceInspector } from './AdminWorkspaceInspector';
import { TicketDiagnosisSnapshot } from './TicketDiagnosisSnapshot';
import { readTicketDiagnosis } from '@/lib/email/admin/ticket-diagnosis';

interface TicketDetail {
  id: string;
  ticket_number: number;
  workspace_id: string;
  user_email: string | null;
  subject: string;
  category: string;
  status: string;
  priority: string;
  assigned_admin_email: string | null;
  auto_context: Record<string, unknown>;
  context?: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

interface TicketMsg {
  id: string;
  sender_type: 'customer' | 'admin' | 'ai_agent';
  sender_label: string;
  body: string;
  attachments: SupportAttachmentRef[];
  created_at: string;
}

const SNIPPETS = [
  {
    label: 'Send OAuth Reconnect Link',
    text: 'We checked your inbox OAuth state and noticed an expired/revoked grant. Please open Settings → Email Accounts and click Reconnect on that mailbox, then let us know once done.',
  },
  {
    label: 'Schedule Window Adjusted',
    text: 'We adjusted your campaign schedule window safely per your request. Review the updated window in Campaigns and resume whenever you are ready.',
  },
  {
    label: 'Confirm Resolved',
    text: 'We verified the fix on our end and synced your workspace state. Let us know if anything else still looks off!',
  },
];

function formatTs(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function AdminTicketWorkbench({ ticketId }: { ticketId: string }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ticket, setTicket] = useState<TicketDetail | null>(null);
  const [messages, setMessages] = useState<TicketMsg[]>([]);
  const [replyBody, setReplyBody] = useState('');
  const [nextStatus, setNextStatus] = useState<'open' | 'in_progress' | 'waiting_customer' | 'resolved'>('waiting_customer');
  const [pendingAttachments, setPendingAttachments] = useState<SupportAttachmentRef[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadTicket = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const res = await fetch(`/api/email/admin/tickets/${encodeURIComponent(ticketId)}`, {
        cache: 'no-store',
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `Failed to load ticket (${res.status})`);
      }
      setTicket(json.ticket);
      setMessages(json.messages || []);
    } catch (err: any) {
      if (!silent) setError(err?.message || 'Unable to load ticket');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [ticketId]);

  // Poll for new customer messages only while this tab is visible, never two at once,
  // and fetch straight away when the admin comes back to the tab.
  const pollingRef = useRef(false);
  useEffect(() => {
    loadTicket();
    const poll = async () => {
      if (pollingRef.current || document.visibilityState !== 'visible') return;
      pollingRef.current = true;
      try {
        await loadTicket(true);
      } finally {
        pollingRef.current = false;
      }
    };
    const timer = setInterval(poll, 8000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void poll();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [loadTicket]);

  const handleStatusChange = async (status: string) => {
    if (!ticket) return;
    try {
      setUpdatingStatus(true);
      const res = await fetch(`/api/email/admin/tickets/${encodeURIComponent(ticketId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Failed updating status');
      }
      setTicket(json.ticket);
    } catch (err: any) {
      setError(err?.message || 'Status update failed');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    try {
      setUploading(true);
      setError(null);
      for (const f of files.slice(0, 4)) {
        const attachment = await uploadSupportFile(
          `/api/email/admin/tickets/${encodeURIComponent(ticketId)}/upload`,
          f
        );
        setPendingAttachments((prev) => [...prev, attachment].slice(0, 6));
      }
    } catch (err: any) {
      setError(err?.message || 'Upload failed');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyBody.trim() && pendingAttachments.length === 0) return;
    try {
      setSending(true);
      setError(null);
      const res = await fetch(`/api/email/admin/tickets/${encodeURIComponent(ticketId)}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          body: replyBody.trim(),
          attachments: pendingAttachments,
          nextStatus,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Reply failed');
      }
      setReplyBody('');
      setPendingAttachments([]);
      await loadTicket(true);
    } catch (err: any) {
      setError(err?.message || 'Failed sending reply');
    } finally {
      setSending(false);
    }
  };

  if (loading) {
    return (
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 animate-pulse min-w-0">
        <div className="xl:col-span-7 bg-surface border border-tint/[0.08] rounded-xl p-5 space-y-4">
          <div className="h-5 w-64 bg-surface-2 rounded" />
          <div className="h-40 bg-surface-2 rounded-lg" />
          <div className="h-24 bg-surface-2 rounded-lg" />
        </div>
        <div className="xl:col-span-5 bg-surface border border-tint/[0.08] rounded-xl p-5 space-y-4">
          <div className="h-5 w-40 bg-surface-2 rounded" />
          <div className="h-64 bg-surface-2 rounded-lg" />
        </div>
      </div>
    );
  }

  if (!ticket) {
    return (
      <div className="space-y-4">
        <Link href="/admin/email/tickets" className="inline-flex items-center gap-1.5 text-xs text-fg-3 hover:text-fg">
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Tickets
        </Link>
        <div className="bg-danger/10 border border-danger/20 text-danger text-xs rounded-lg p-4">
          {error || 'Ticket not found'}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 min-w-0">
      <div className="flex items-center justify-between gap-3 min-w-0">
        <Link
          href="/admin/email/tickets"
          className="inline-flex items-center gap-1.5 text-xs text-fg-3 hover:text-fg shrink-0"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          All Tickets
        </Link>
        <div className="text-[11px] font-mono text-fg-3 truncate">
          Ticket #{ticket.ticket_number} · {ticket.id}
        </div>
      </div>

      {/* a failed upload or reply says so here and leaves the ticket on screen */}
      {error && (
        <div role="alert" className="bg-danger/10 border border-danger/20 text-danger text-xs rounded-lg px-3 py-2">
          {error}
        </div>
      )}

      {/* Split-Pane Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start min-w-0">
        {/* LEFT PANE: Live Support Chat */}
        <div className="xl:col-span-5 bg-surface border border-tint/[0.08] rounded-xl flex flex-col h-[calc(100vh-145px)] min-h-[560px] min-w-0">
          <div className="p-4 border-b border-tint/[0.08] space-y-2 shrink-0">
            <div className="flex items-start justify-between gap-2 min-w-0">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-fg truncate">
                  #{ticket.ticket_number} · {ticket.subject}
                </h2>
                <p className="text-[11px] text-fg-3 truncate">
                  {ticket.user_email || 'Customer'} · {ticket.category} · {ticket.priority}
                </p>
              </div>
              <select
                value={ticket.status}
                title="open: new. in_progress: someone is on it. waiting_customer: waiting for their answer. resolved: done."
                disabled={updatingStatus}
                onChange={(e) => handleStatusChange(e.target.value)}
                className="min-w-0 truncate pr-8 bg-surface-2 border border-tint/[0.08] rounded-lg px-2 py-1 text-[11px] font-mono text-fg outline-none shrink-0"
              >
                <option value="open">open</option>
                <option value="in_progress">in_progress</option>
                <option value="waiting_customer">waiting_customer</option>
                <option value="resolved">resolved</option>
              </select>
            </div>

            {(() => {
              const diagnosis = readTicketDiagnosis(ticket);
              return diagnosis ? (
                <TicketDiagnosisSnapshot
                  diagnosis={diagnosis}
                  onUseMessage={(text) => setReplyBody((prev) => (prev ? `${prev}\n\n${text}` : text))}
                />
              ) : null;
            })()}

            {ticket.auto_context && Object.keys(ticket.auto_context).length > 0 && (
              <details className="text-[11px]">
                <summary className="cursor-pointer text-fg-3 hover:text-fg">
                  <span title="The page they were on and their setup when they raised the ticket">Captured Auto Context</span>
                </summary>
                <pre className="mt-1.5 p-2 rounded bg-canvas border border-tint/[0.08] font-mono text-[10px] text-fg-2 overflow-x-auto">
                  {JSON.stringify(ticket.auto_context, null, 2)}
                </pre>
              </details>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
            {messages.map((m) => {
              const isAdmin = m.sender_type === 'admin';
              return (
                <div
                  key={m.id}
                  className={`max-w-[90%] rounded-xl p-3 space-y-2 border ${
                    isAdmin
                      ? 'ml-auto bg-brand/15 border-brand/30 text-fg'
                      : 'mr-auto bg-surface-2 border-tint/[0.08] text-fg'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[10px] text-fg-3">
                    <span className="font-medium truncate">
                      {m.sender_label} ({m.sender_type})
                    </span>
                    <span className="tabular-nums shrink-0">{formatTs(m.created_at)}</span>
                  </div>
                  {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                  {Array.isArray(m.attachments) && m.attachments.length > 0 && (
                    <div className="space-y-2">
                      {m.attachments.map((att, idx) =>
                        att.kind === 'video' && att.signed_url ? (
                          <div key={idx} className="rounded-lg overflow-hidden border border-tint/[0.08] bg-black">
                            <video
                              src={att.signed_url}
                              controls
                              preload="metadata"
                              className="w-full max-h-56"
                            />
                          </div>
                        ) : att.signed_url ? (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setLightboxUrl(att.signed_url || null)}
                            className="block rounded-lg overflow-hidden border border-tint/[0.08] hover:border-brand/50"
                          >
                            <img
                              src={att.signed_url}
                              alt={att.file_name}
                              className="max-h-48 object-contain bg-black"
                            />
                          </button>
                        ) : null
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <form onSubmit={handleSendReply} className="p-3 border-t border-tint/[0.08] space-y-2 shrink-0">
            <div className="flex flex-wrap gap-1.5">
              {SNIPPETS.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => setReplyBody((prev) => (prev ? `${prev}\n\n${s.text}` : s.text))}
                  className="text-[10px] px-2 py-0.5 rounded bg-surface-2 hover:bg-tint/[0.06] border border-tint/[0.08] text-fg-2"
                >
                  + {s.label}
                </button>
              ))}
            </div>

            {pendingAttachments.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {pendingAttachments.map((att) => (
                  <span
                    key={att.id}
                    className="inline-flex items-center gap-1 text-[11px] bg-surface-2 border border-tint/[0.08] rounded px-2 py-0.5 text-fg-2"
                  >
                    {att.kind === 'video' ? (
                      <Film className="w-3 h-3 text-brand" />
                    ) : (
                      <ImageIcon className="w-3 h-3 text-brand" />
                    )}
                    <span className="max-w-[120px] truncate">{att.file_name}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingAttachments((prev) => prev.filter((x) => x.id !== att.id))
                      }
                      className="text-fg-3 hover:text-fg"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <div className="flex items-end gap-2">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={SUPPORT_ACCEPT}
                onChange={handleFileSelect}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                title="Attach an image or video (up to 25 MB)"
                className="p-2 rounded-lg bg-surface-2 border border-tint/[0.08] text-fg-2 hover:text-fg shrink-0"
              >
                {uploading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Paperclip className="w-4 h-4" />
                )}
              </button>
              <textarea
                rows={2}
                value={replyBody}
                onChange={(e) => setReplyBody(e.target.value)}
                placeholder="Reply to customer..."
                className="flex-1 bg-surface-2 border border-tint/[0.08] focus:border-brand rounded-lg px-3 py-2 text-xs text-fg outline-none resize-none"
              />
              <button
                type="submit"
                disabled={sending || (!replyBody.trim() && pendingAttachments.length === 0)}
                className="p-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover disabled:opacity-50 text-white shrink-0"
              >
                {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              </button>
            </div>

            <div className="flex items-center justify-between text-[11px] text-fg-3">
              <span title="The status the ticket gets when your reply is sent">After sending, set status to:</span>
              <select
                value={nextStatus}
                onChange={(e) => setNextStatus(e.target.value as any)}
                className="min-w-0 truncate pr-7 bg-surface-2 border border-tint/[0.08] rounded px-2 py-0.5 text-[11px] font-mono text-fg outline-none"
              >
                <option value="waiting_customer">waiting_customer</option>
                <option value="in_progress">in_progress</option>
                <option value="resolved">resolved</option>
                <option value="open">open</option>
              </select>
            </div>
          </form>
        </div>

        {/* RIGHT PANE: Full Workspace Inspector */}
        <div className="xl:col-span-7 min-w-0">
          {ticket.workspace_id ? (
            <AdminWorkspaceInspector
              workspaceId={ticket.workspace_id}
              defaultTicketId={ticket.id}
              compact
            />
          ) : (
            <div className="bg-surface border border-tint/[0.08] rounded-xl p-6 text-xs text-fg-3">
              No workspace linked to this ticket.
            </div>
          )}
        </div>
      </div>

      {/* Inline Lightbox Modal */}
      {lightboxUrl && (
        <div
          onClick={() => setLightboxUrl(null)}
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-6"
        >
          <img
            src={lightboxUrl}
            alt="Support screenshot preview"
            className="max-w-full max-h-full rounded-lg border border-tint/10"
          />
        </div>
      )}
    </div>
  );
}
