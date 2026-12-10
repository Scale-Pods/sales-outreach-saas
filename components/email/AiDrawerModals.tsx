'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Database,
  ExternalLink,
  LifeBuoy,
  Loader2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { SafeAiMarkdown } from '@/components/email/SafeAiMarkdown';
import { sanitizeMarkdownHref } from '@/lib/ai/ui/markdown-safety';

export interface DrawerSourceItem {
  type: 'help_article' | 'workspace_data' | 'live_data';
  slug?: string;
  title: string;
  subtitle?: string;
  category?: string;
  url?: string;
}

interface HelpArticleDetail {
  slug: string;
  title: string;
  category: string;
  summary: string;
  content_md: string;
  app_route?: string | null;
}

/**
 * Shared accessible focus-trap hook for drawer modals.
 * Traps Tab / Shift+Tab inside containerRef, closes on Escape, and restores focus to triggerRef.
 */
function useFocusTrapModal(
  isOpen: boolean,
  containerRef: React.RefObject<HTMLDivElement | null>,
  onClose: () => void,
  triggerRef?: React.RefObject<HTMLElement | null>
) {
  const prevFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    prevFocusRef.current = (triggerRef?.current || document.activeElement) as HTMLElement | null;

    const getFocusable = () => {
      const root = containerRef.current;
      if (!root) return [] as HTMLElement[];
      return Array.from(
        root.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      );
    };

    const focusTimer = window.setTimeout(() => {
      const items = getFocusable();
      items[0]?.focus();
    }, 10);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = getFocusable();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKeyDown);
      prevFocusRef.current?.focus?.();
    };
  }, [isOpen, containerRef, onClose, triggerRef]);
}

export function SourcesAndArticleModal({
  sources,
  onClose,
  onNavigateRoute,
  triggerRef,
}: {
  sources: DrawerSourceItem[];
  onClose: () => void;
  onNavigateRoute: (route: string) => void;
  triggerRef?: React.RefObject<HTMLElement | null>;
}) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [activeArticle, setActiveArticle] = useState<HelpArticleDetail | null>(null);
  const [loadingSlug, setLoadingSlug] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useFocusTrapModal(true, dialogRef, onClose, triggerRef);

  const helpSources = sources.filter((s) => s.type === 'help_article');
  const workspaceSources = sources.filter((s) => s.type !== 'help_article');

  const extractSlug = (src: DrawerSourceItem): string | null => {
    if (src.slug && src.slug.trim()) return src.slug.trim();
    if (src.url && src.url.startsWith('/help/')) {
      return src.url.slice('/help/'.length).split('?')[0].trim() || null;
    }
    return null;
  };

  const handleOpenHelpArticle = async (src: DrawerSourceItem) => {
    const slug = extractSlug(src);
    if (!slug) {
      if (src.url) {
        const safe = sanitizeMarkdownHref(src.url);
        if (safe.safe) onNavigateRoute(safe.href);
      }
      return;
    }
    setLoadingSlug(slug);
    setLoadError(null);
    try {
      const res = await fetch(`/api/email/help-articles?slug=${encodeURIComponent(slug)}`);
      const data = await res.json();
      if (!res.ok || !data.ok || !data.article) {
        throw new Error(data.error || 'Failed to load Help Center article');
      }
      setActiveArticle(data.article);
    } catch (err: any) {
      setLoadError(err?.message || 'Unable to load article');
    } finally {
      setLoadingSlug(null);
    }
  };

  const validAppRoute =
    activeArticle?.app_route && sanitizeMarkdownHref(activeArticle.app_route).safe
      ? sanitizeMarkdownHref(activeArticle.app_route).href
      : null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-sources-modal-title"
        className="w-full max-w-lg max-h-[82vh] flex flex-col rounded-xl border border-white/[0.08] bg-[#101013] shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-white/[0.08] bg-[#09090B] flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            {activeArticle ? (
              <button
                type="button"
                onClick={() => setActiveArticle(null)}
                className="inline-flex items-center gap-1.5 text-xs text-blue-400 hover:text-blue-300 mb-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to sources
              </button>
            ) : null}
            <h3 id="ai-sources-modal-title" className="text-sm font-semibold text-white">
              {activeArticle
                ? activeArticle.title
                : 'Sources — What ScalePods AI looked at for this reply'}
            </h3>
            {!activeArticle && (
              <p className="text-xs text-zinc-400 mt-0.5">
                Verified server-side from executed Help Center searches and workspace reads.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sources modal"
            className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-[#16161A]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {loadError && (
            <div className="p-2.5 rounded-lg border border-rose-500/30 bg-rose-950/30 text-xs text-rose-300">
              {loadError}
            </div>
          )}

          {activeArticle ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                <span className="px-2 py-0.5 rounded bg-[#16161A] border border-white/[0.08] text-[10px] font-mono text-zinc-400 uppercase">
                  {activeArticle.category}
                </span>
                {validAppRoute && (
                  <button
                    type="button"
                    onClick={() => {
                      onNavigateRoute(validAppRoute);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#2563EB] hover:bg-blue-500 text-xs font-medium text-white"
                  >
                    <span>Open in ScalePods</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <SafeAiMarkdown
                content={activeArticle.content_md}
                onNavigateInternal={(route) => {
                  onNavigateRoute(route);
                  onClose();
                }}
              />
            </div>
          ) : sources.length === 0 ? (
            <div className="text-xs text-zinc-400 py-4 text-center">
              No Help Center articles or workspace tables were queried for this reply.
            </div>
          ) : (
            <>
              {helpSources.length > 0 && (
                <section className="space-y-2">
                  <h4 className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                    Help center articles
                  </h4>
                  <div className="space-y-1.5">
                    {helpSources.map((src, idx) => {
                      const slug = extractSlug(src);
                      return (
                        <button
                          key={`${src.title}-${idx}`}
                          type="button"
                          onClick={() => handleOpenHelpArticle(src)}
                          className="w-full flex items-center justify-between gap-3 p-3 rounded-lg bg-[#16161A] border border-white/[0.08] hover:border-blue-500/40 text-left text-xs transition-colors"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <BookOpen className="w-4 h-4 text-blue-400 shrink-0" />
                            <div className="min-w-0">
                              <div className="text-zinc-100 font-medium truncate">{src.title}</div>
                              {src.category && (
                                <div className="text-[10px] text-zinc-500 font-mono truncate">
                                  {src.category}
                                </div>
                              )}
                            </div>
                          </div>
                          <span className="text-[11px] text-blue-400 inline-flex items-center gap-1 shrink-0 font-mono">
                            {loadingSlug === slug ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <>
                                <span>Read</span>
                                <ArrowRight className="w-3 h-3" />
                              </>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {workspaceSources.length > 0 && (
                <section className="space-y-2">
                  <h4 className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                    Workspace data
                  </h4>
                  <div className="space-y-1.5">
                    {workspaceSources.map((src, idx) => {
                      const navTarget =
                        src.url && sanitizeMarkdownHref(src.url).safe
                          ? sanitizeMarkdownHref(src.url).href
                          : null;
                      return (
                        <button
                          key={`${src.title}-${idx}`}
                          type="button"
                          disabled={!navTarget}
                          onClick={() => {
                            if (navTarget) {
                              onNavigateRoute(navTarget);
                              onClose();
                            }
                          }}
                          className="w-full flex items-center justify-between gap-3 p-3 rounded-lg bg-[#16161A] border border-white/[0.08] hover:border-white/20 text-left text-xs transition-colors disabled:cursor-default"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Database className="w-4 h-4 text-emerald-400 shrink-0" />
                            <div className="min-w-0">
                              <div className="text-zinc-100 font-medium truncate">{src.title}</div>
                              {(src.subtitle || src.url) && (
                                <div className="text-[10px] text-zinc-500 font-mono truncate">
                                  {src.subtitle || src.url}
                                </div>
                              )}
                            </div>
                          </div>
                          {navTarget && <ExternalLink className="w-3.5 h-3.5 text-zinc-400 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function SupportConsentModal({
  initialSubject,
  initialRedactedBody,
  autoContext,
  onClose,
  onSubmitted,
}: {
  initialSubject: string;
  initialRedactedBody: string;
  autoContext: Record<string, any>;
  onClose: () => void;
  onSubmitted: (ticketNumber: string | number) => void;
}) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [subject, setSubject] = useState(initialSubject);
  const [message, setMessage] = useState(initialRedactedBody);
  const [approved, setApproved] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useFocusTrapModal(true, dialogRef, onClose);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approved || !subject.trim() || !message.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/email/support/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject: subject.trim().slice(0, 200),
          message: message.trim().slice(0, 8000),
          category: 'ai_copilot',
          priority: 'normal',
          auto_context: autoContext,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to submit support ticket');
      }
      onSubmitted(data.ticket?.ticket_number || 'Submitted');
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed submitting support ticket');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/75 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-support-consent-title"
        className="w-full max-w-lg rounded-xl border border-white/[0.08] bg-[#101013] shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-white/[0.08] bg-[#09090B] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <LifeBuoy className="w-4 h-4 text-blue-400" />
            <h3 id="ai-support-consent-title" className="text-sm font-semibold text-white">
              Send Redacted Excerpt to Support
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close support modal"
            className="p-1 rounded-lg text-zinc-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          <div className="flex items-start gap-2 p-2.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-zinc-300">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              Emails, phone numbers, JWTs, and API keys are automatically redacted. Review and edit
              below before sending.
            </span>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-zinc-400">Subject</label>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              maxLength={200}
              required
              className="w-full px-3 py-2 rounded-lg bg-[#09090B] border border-white/[0.08] text-white focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-zinc-400">Redacted Excerpt</label>
            <textarea
              rows={7}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={8000}
              required
              className="w-full px-3 py-2 rounded-lg bg-[#09090B] border border-white/[0.08] text-zinc-200 font-mono text-[11px] focus:outline-none focus:border-blue-500 resize-y"
            />
          </div>

          <label className="flex items-start gap-2.5 cursor-pointer select-none text-zinc-200">
            <input
              type="checkbox"
              checked={approved}
              onChange={(e) => setApproved(e.target.checked)}
              className="mt-0.5 rounded border-white/20 bg-[#09090B] text-[#2563EB] focus:ring-[#2563EB]"
            />
            <span>I approve sharing this redacted excerpt with ScalePods Support</span>
          </label>

          {error && (
            <div className="p-2.5 rounded-lg border border-rose-500/30 bg-rose-950/30 text-rose-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg bg-[#16161A] border border-white/[0.08] text-zinc-300 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!approved || !subject.trim() || !message.trim() || submitting}
              className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-blue-500 text-white font-medium inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5" />
              )}
              <span>Submit Ticket</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
