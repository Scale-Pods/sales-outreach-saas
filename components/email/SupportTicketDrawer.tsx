'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Film,
  Image as ImageIcon,
  LifeBuoy,
  Loader2,
  Paperclip,
  Plus,
  Send,
  X,
} from 'lucide-react';
import type { SupportAttachmentRef } from '@/lib/email/support-attachments';
import { FieldSelect } from '@/components/email/ui/FieldSelect';
import { SUPPORT_ACCEPT, supportFileProblem } from '@/lib/support/attachment-upload';
import { uploadSupportFile } from '@/lib/support/upload-client';

interface SupportTicket {
  id: string;
  ticket_number: number;
  subject: string;
  category: string;
  status: string;
  priority: string;
  assigned_admin_email?: string | null;
  auto_context?: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

interface SupportMessage {
  id: string;
  ticket_id: string;
  sender_type: 'customer' | 'admin' | 'ai_agent';
  sender_label: string;
  body: string;
  attachments: SupportAttachmentRef[];
  created_at: string;
}

interface SupportTicketDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  autoContext: Record<string, unknown>;
  prefill?: { subject?: string; message?: string; category?: string; priority?: string; at: number } | null;
}

const CATEGORIES = [
  { value: 'setup', label: 'Voice setup' },
  { value: 'calls', label: 'Calls & analysis' },
  { value: 'campaign', label: 'Campaigns' },
  { value: 'phone_numbers', label: 'Phone numbers' },
  { value: 'sending', label: 'Sending & Deliverability' },
  { value: 'oauth_inbox', label: 'OAuth / Inbox Connection' },
  { value: 'billing', label: 'Billing & Razorpay' },
  { value: 'bug', label: 'Bug Report / UI Error' },
  { value: 'general', label: 'General Question' },
];

function formatTs(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function SupportTicketDrawer({
  isOpen,
  onClose,
  autoContext,
  prefill,
}: SupportTicketDrawerProps) {
  const [view, setView] = useState<'list' | 'new' | 'thread'>('list');
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [activeTicket, setActiveTicket] = useState<SupportTicket | null>(null);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  // New ticket form
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState('sending');
  const [priority, setPriority] = useState<'low' | 'normal' | 'high' | 'urgent'>('normal');
  const [initialMessage, setInitialMessage] = useState('');
  const [queuedFiles, setQueuedFiles] = useState<File[]>([]);
  const [creating, setCreating] = useState(false);

  // Thread reply composer
  const [replyBody, setReplyBody] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<SupportAttachmentRef[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const newFileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const loadTickets = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetch('/api/email/support/tickets', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to load support tickets');
      }
      setTickets(data.tickets || []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load support tickets');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadThread = useCallback(async (ticketId: string, silent = false) => {
    try {
      if (!silent) setLoading(true);
      const res = await fetch(`/api/email/support/tickets/${encodeURIComponent(ticketId)}`, {
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to load ticket');
      }
      setActiveTicket(data.ticket);
      setMessages(data.messages || []);
    } catch (err: any) {
      if (!silent) setError(err?.message || 'Unable to load conversation');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  // opened from a page (setup guide, phone numbers…): start a new ticket with its text filled in
  useEffect(() => {
    if (!prefill) return;
    setView('new');
    setSubject(prefill.subject || '');
    setInitialMessage(prefill.message || '');
    setCategory(prefill.category || 'setup');
    if (prefill.priority) setPriority(prefill.priority as 'low' | 'normal' | 'high' | 'urgent');
  }, [prefill]);

  useEffect(() => {
    if (isOpen) {
      loadTickets();
    }
  }, [isOpen, loadTickets]);

  useEffect(() => {
    if (!isOpen || view !== 'thread' || !activeTicket?.id) return;
    const ticketId = activeTicket.id;
    let busy = false;
    const poll = async () => {
      if (busy || document.visibilityState !== 'visible') return;
      busy = true;
      try {
        await loadThread(ticketId, true);
      } finally {
        busy = false;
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
  }, [isOpen, view, activeTicket?.id, loadThread]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  if (!isOpen) return null;

  const uploadSingleFile = (ticketId: string, file: File) =>
    uploadSupportFile(`/api/email/support/tickets/${encodeURIComponent(ticketId)}/upload`, file);

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !initialMessage.trim()) return;
    try {
      setCreating(true);
      setError(null);
      const res = await fetch('/api/email/support/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject: subject.trim(),
          category,
          priority,
          message: initialMessage.trim(),
          auto_context: {
            ...autoContext,
            capturedAt: new Date().toISOString(),
            url: typeof window !== 'undefined' ? window.location.pathname + window.location.search : '',
          },
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to create ticket');
      }

      const createdTicket: SupportTicket = json.ticket;
      // the ticket exists from here on: a file that fails must not send them back to the form to file it twice
      const uploaded: SupportAttachmentRef[] = [];
      let uploadProblem: string | null = null;
      for (const f of queuedFiles.slice(0, 4)) {
        try {
          uploaded.push(await uploadSingleFile(createdTicket.id, f));
        } catch (err: any) {
          uploadProblem = err?.message || `“${f.name}” could not be uploaded.`;
        }
      }
      if (uploaded.length > 0) {
        await fetch(`/api/email/support/tickets/${encodeURIComponent(createdTicket.id)}/messages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            body: 'Attached diagnostic screenshot / screen recording.',
            attachments: uploaded,
          }),
        });
      }

      setSubject('');
      setInitialMessage('');
      setQueuedFiles([]);
      setView('thread');
      await loadThread(createdTicket.id);
      await loadTickets();
      // after the reloads, which clear the message
      if (uploadProblem) setError(`Your ticket was sent, but a file was not attached. ${uploadProblem}`);
    } catch (err: any) {
      setError(err?.message || 'Unable to submit support ticket');
    } finally {
      setCreating(false);
    }
  };

  const handleThreadFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length || !activeTicket) return;
    try {
      setUploading(true);
      setError(null);
      for (const f of files.slice(0, 4)) {
        const attachment = await uploadSingleFile(activeTicket.id, f);
        setPendingAttachments((prev) => [...prev, attachment].slice(0, 6));
      }
    } catch (err: any) {
      setError(err?.message || 'File upload failed');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTicket) return;
    if (!replyBody.trim() && pendingAttachments.length === 0) return;

    try {
      setSendingReply(true);
      setError(null);
      const res = await fetch(
        `/api/email/support/tickets/${encodeURIComponent(activeTicket.id)}/messages`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            body: replyBody.trim(),
            attachments: pendingAttachments,
          }),
        }
      );
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to send reply');
      }
      setReplyBody('');
      setPendingAttachments([]);
      await loadThread(activeTicket.id, true);
    } catch (err: any) {
      setError(err?.message || 'Unable to send reply');
    } finally {
      setSendingReply(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[320] bg-scrim flex justify-end">
      <div className="w-full max-w-lg bg-canvas border-l border-tint/[0.1] h-full flex flex-col">
        <header className="px-4 py-3.5 bg-surface border-b border-tint/[0.08] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {view !== 'list' && (
              <button
                type="button"
                onClick={() => {
                  setView('list');
                  setActiveTicket(null);
                  loadTickets();
                }}
                className="p-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-fg-2 hover:text-fg shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            )}
            <div className="w-7 h-7 rounded-lg bg-brand/15 border border-transparent flex items-center justify-center shrink-0">
              <LifeBuoy className="w-4 h-4 text-brand" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-fg truncate">
                {view === 'new'
                  ? 'New Support Ticket'
                  : view === 'thread' && activeTicket
                  ? `#${activeTicket.ticket_number} · ${activeTicket.subject}`
                  : 'ScalePods Support'}
              </h2>
              <p className="text-[11px] text-fg-3 truncate">
                Direct channel to engineering with screenshots & video support.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {view === 'list' && (
              <button
                type="button"
                onClick={() => setView('new')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-medium text-white"
              >
                <Plus className="w-3.5 h-3.5" />
                Raise Ticket
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-fg-3 hover:text-fg"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {error && (
          <div className="mx-4 mt-3 text-xs text-danger bg-danger/10 border border-transparent rounded-lg px-3 py-2">
            {error}
          </div>
        )}

        {/* LIST VIEW */}
        {view === 'list' && (
          <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
            {loading ? (
              <div className="py-12 flex items-center justify-center gap-2 text-xs text-fg-3">
                <Loader2 className="w-4 h-4 animate-spin" />
                Loading workspace tickets...
              </div>
            ) : tickets.length === 0 ? (
              <div className="bg-surface border border-tint/[0.08] rounded-xl p-6 text-center space-y-3">
                <p className="text-xs text-fg-3">
                  No support tickets yet for this workspace.
                </p>
                <button
                  type="button"
                  onClick={() => setView('new')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-medium text-white"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Raise Support Ticket
                </button>
              </div>
            ) : (
              tickets.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setView('thread');
                    loadThread(t.id);
                  }}
                  className="w-full text-left bg-surface hover:bg-surface-2 border border-tint/[0.08] rounded-xl p-3.5 space-y-1.5 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="text-xs font-semibold text-fg truncate">
                      #{t.ticket_number} · {t.subject}
                    </span>
                    <span className="text-[11px] font-medium capitalize px-2 py-0.5 rounded bg-surface-2 border border-tint/[0.08] text-fg-2 shrink-0">
                      {t.status}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-fg-3 tabular-nums">
                    <span className="font-mono">{t.category}</span>
                    <span>{formatTs(t.updated_at)}</span>
                  </div>
                </button>
              ))
            )}
          </div>
        )}

        {/* NEW TICKET FORM */}
        {view === 'new' && (
          <form onSubmit={handleCreateTicket} className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
            <div className="bg-surface border border-tint/[0.08] rounded-lg px-3 py-2 text-[11px] text-fg-3">
              Auto-captured context: Tab <span className="font-mono text-fg">{String(autoContext.currentView || 'fleet')}</span>
              {autoContext.activeCampaignId ? ` · Campaign ${String(autoContext.activeCampaignId).slice(0, 8)}` : ''}
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-fg-2">Subject</label>
              <input
                type="text"
                required
                maxLength={200}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Brief summary of the issue"
                className="w-full bg-surface-2 border border-tint/[0.08] focus:border-brand rounded-lg px-3 py-2 text-xs text-fg outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="min-w-0">
                <label className="block text-[11px] font-medium text-fg-2 mb-1">Category</label>
                <FieldSelect
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full min-w-0 truncate pr-8 bg-surface-2 border border-tint/[0.08] rounded-lg px-2.5 py-2 text-xs text-fg outline-none"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </FieldSelect>
              </div>
              <div className="min-w-0">
                <label className="block text-[11px] font-medium text-fg-2 mb-1">Priority</label>
                <FieldSelect
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as any)}
                  className="w-full min-w-0 truncate pr-8 bg-surface-2 border border-tint/[0.08] rounded-lg px-2.5 py-2 text-xs text-fg outline-none"
                >
                  <option value="low">Low</option>
                  <option value="normal">Normal</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </FieldSelect>
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-fg-2">Details</label>
              <textarea
                required
                rows={5}
                maxLength={8000}
                value={initialMessage}
                onChange={(e) => setInitialMessage(e.target.value)}
                placeholder="Describe steps to reproduce or what blocked your workflow..."
                className="w-full bg-surface-2 border border-tint/[0.08] focus:border-brand rounded-lg px-3 py-2 text-xs text-fg outline-none resize-y"
              />
            </div>

            <div className="space-y-2">
              <input
                ref={newFileInputRef}
                type="file"
                multiple
                accept={SUPPORT_ACCEPT}
                onChange={(e) => {
                  // say what can't be attached before the ticket is sent, not after
                  const chosen = Array.from(e.target.files || []).slice(0, 4);
                  setError(chosen.map(supportFileProblem).find(Boolean) || null);
                  setQueuedFiles(chosen.filter((f) => !supportFileProblem(f)));
                  e.target.value = '';
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => newFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-tint/[0.06] border border-tint/[0.08] text-xs text-fg"
              >
                <Paperclip className="w-3.5 h-3.5" />
                Attach Screenshot / Video (max 25 MB)
              </button>
              {queuedFiles.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {queuedFiles.map((f, i) => (
                    <span
                      key={i}
                      className="text-[11px] bg-surface-2 border border-tint/[0.08] rounded px-2 py-1 text-fg-2"
                    >
                      {f.name}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setView('list')}
                className="px-3.5 py-2 rounded-lg bg-surface-2 border border-tint/[0.08] text-fg-2"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover disabled:opacity-50 font-medium text-white"
              >
                {creating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Submit Ticket
              </button>
            </div>
          </form>
        )}

        {/* THREAD VIEW */}
        {view === 'thread' && activeTicket && (
          <>
            <div className="px-4 py-2 bg-surface border-b border-tint/[0.08] flex items-center justify-between text-[11px]">
              <span className="font-mono text-fg-3">Status: {activeTicket.status}</span>
              {activeTicket.status === 'resolved' && (
                <span className="inline-flex items-center gap-1 text-success">
                  <CheckCircle2 className="w-3 h-3" />
                  Resolved
                </span>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
              {messages.map((m) => {
                const isCust = m.sender_type === 'customer';
                return (
                  <div
                    key={m.id}
                    className={`max-w-[88%] rounded-xl p-3 space-y-2 border ${
                      isCust
                        ? 'ml-auto bg-brand/15 border-transparent text-fg'
                        : 'mr-auto bg-surface border-tint/[0.08] text-fg'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3 text-[10px] text-fg-3">
                      <span className="font-medium truncate">
                        {isCust ? 'You' : `${m.sender_label} (Support)`}
                      </span>
                      <span className="tabular-nums shrink-0">{formatTs(m.created_at)}</span>
                    </div>
                    {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                    {Array.isArray(m.attachments) && m.attachments.length > 0 && (
                      <div className="space-y-2 pt-1">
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
                              className="block rounded-lg overflow-hidden border border-tint/[0.08] hover:border-brand/50 transition-colors"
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
              <div ref={messagesEndRef} />
            </div>

            <form
              onSubmit={handleSendReply}
              className="p-3 bg-surface border-t border-tint/[0.08] space-y-2 shrink-0"
            >
              {pendingAttachments.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {pendingAttachments.map((att) => (
                    <span
                      key={att.id}
                      className="inline-flex items-center gap-1.5 text-[11px] bg-surface-2 border border-tint/[0.08] rounded px-2 py-0.5 text-fg-2"
                    >
                      {att.kind === 'video' ? (
                        <Film className="w-3 h-3 text-brand" />
                      ) : (
                        <ImageIcon className="w-3 h-3 text-brand" />
                      )}
                      <span className="max-w-[140px] truncate">{att.file_name}</span>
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
                  onChange={handleThreadFileSelect}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                  title="Attach image or video (max 25MB)"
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
                  maxLength={8000}
                  onChange={(e) => setReplyBody(e.target.value)}
                  placeholder="Write a reply to engineering..."
                  className="flex-1 bg-surface-2 border border-tint/[0.08] focus:border-brand rounded-lg px-3 py-2 text-xs text-fg outline-none resize-none"
                />
                <button
                  type="submit"
                  disabled={sendingReply || (!replyBody.trim() && pendingAttachments.length === 0)}
                  className="p-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover disabled:opacity-50 text-white shrink-0"
                >
                  {sendingReply ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                </button>
              </div>
            </form>
          </>
        )}

        {/* Inline Lightbox */}
        {lightboxUrl && (
          <div
            onClick={() => setLightboxUrl(null)}
            className="fixed inset-0 z-[330] bg-black/85 flex items-center justify-center p-6"
          >
            <img
              src={lightboxUrl}
              alt="Support attachment preview"
              className="max-w-full max-h-full rounded-lg border border-tint/10"
            />
          </div>
        )}
      </div>
    </div>
  );
}
