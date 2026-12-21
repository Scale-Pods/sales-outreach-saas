'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowUpRight,
  Building2,
  Inbox,
  LifeBuoy,
  Loader2,
  Megaphone,
  Search,
  User,
  UserRound,
  X,
} from 'lucide-react';
import type { AdminSearchResult, SearchHit, SearchKind } from '@/lib/email/admin/global-search';

const KIND_ORDER: SearchKind[] = ['workspace', 'user', 'ticket', 'inbox', 'campaign', 'lead'];

const KIND_LABEL: Record<SearchKind, string> = {
  workspace: 'Workspaces',
  user: 'People',
  ticket: 'Tickets',
  inbox: 'Sending mailboxes',
  campaign: 'Campaigns',
  lead: 'Leads',
};

const KIND_ICON: Record<SearchKind, React.ComponentType<{ className?: string }>> = {
  workspace: Building2,
  user: UserRound,
  ticket: LifeBuoy,
  inbox: Inbox,
  campaign: Megaphone,
  lead: User,
};

const DEBOUNCE_MS = 300;

/**
 * One box for the whole portal: workspace name or id, an account or mailbox email,
 * a lead, a campaign, or a ticket number like SP-12. Results open the right page.
 * Press / anywhere on the page to jump to it.
 */
export function AdminGlobalSearch() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [input, setInput] = useState('');
  const [result, setResult] = useState<AdminSearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const requestSeq = useRef(0);

  const flat = useMemo<SearchHit[]>(
    () => (result ? KIND_ORDER.flatMap((k) => result.groups[k] || []) : []),
    [result]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      e.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const run = async (q: string) => {
    const seq = ++requestSeq.current;
    const trimmed = q.trim();
    if (trimmed.length < 2 && !/^#?\d+$/.test(trimmed)) {
      setResult(null);
      setError(null);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setError(null);
      const res = await fetch(`/api/email/admin/search?q=${encodeURIComponent(trimmed)}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (seq !== requestSeq.current) return;
      if (!res.ok || !data.ok) throw new Error(data.error || `Search failed (${res.status})`);
      setResult(data.search as AdminSearchResult);
      setActive(0);
    } catch (err: any) {
      if (seq !== requestSeq.current) return;
      setError(err?.message || 'Search failed');
      setResult(null);
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(() => run(input), DEBOUNCE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && flat.length) {
      e.preventDefault();
      setActive((i) => (i + 1) % flat.length);
    } else if (e.key === 'ArrowUp' && flat.length) {
      e.preventDefault();
      setActive((i) => (i - 1 + flat.length) % flat.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const hit = flat[active];
      if (hit) router.push(hit.href);
      else run(input);
    } else if (e.key === 'Escape') {
      setInput('');
      setResult(null);
    }
  };

  const showPanel = Boolean(result || error);
  let index = -1;

  return (
    <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-3 min-w-0">
      <div className="relative min-w-0">
        <Search className="w-4 h-4 text-fg-3 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          ref={inputRef}
          type="search"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Search everything: workspace, person, mailbox, lead, campaign, or ticket (SP-12)"
          aria-label="Search the admin console"
          className="w-full pl-9 pr-16 py-2.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-sm text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand/40"
        />
        <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
          {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-fg-3" />}
          {input ? (
            <button
              type="button"
              onClick={() => {
                setInput('');
                setResult(null);
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="p-0.5 rounded text-fg-3 hover:text-fg"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : (
            <kbd className="text-[10px] text-fg-3 border border-tint/[0.12] rounded px-1.5 py-0.5">/</kbd>
          )}
        </div>
      </div>

      {showPanel && (
        <div className="min-w-0">
          {error && (
            <div className="text-xs rounded-lg px-3.5 py-2.5 border bg-danger/10 border-danger/20 text-danger">{error}</div>
          )}
          {result && result.total === 0 && !error && (
            <div className="py-4 text-center text-xs text-fg-3 border border-tint/[0.08] rounded-lg">
              Nothing matches “{result.query}”. Try a full email, a workspace id, or a ticket number like SP-12.
            </div>
          )}
          {result && result.total > 0 && (
            <div className="space-y-3">
              {KIND_ORDER.filter((k) => (result.groups[k] || []).length > 0).map((kind) => {
                const Icon = KIND_ICON[kind];
                return (
                  <div key={kind} className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-fg-3 uppercase tracking-wide mb-1">
                      <Icon className="w-3.5 h-3.5" />
                      {KIND_LABEL[kind]}
                      <span className="font-normal normal-case tracking-normal">({result.groups[kind].length})</span>
                    </div>
                    <ul className="divide-y divide-tint/[0.06] border border-tint/[0.08] rounded-lg">
                      {result.groups[kind].map((hit) => {
                        index += 1;
                        const isActive = index === active;
                        return (
                          <li key={`${hit.kind}-${hit.id}`}>
                            <Link
                              href={hit.href}
                              onMouseEnter={() => setActive(flat.indexOf(hit))}
                              className={`flex items-center gap-2 px-3 py-2 min-w-0 transition-colors ${
                                isActive ? 'bg-tint/[0.06]' : 'hover:bg-tint/[0.04]'
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-medium text-fg truncate">{hit.title}</div>
                                <div className="text-[10.5px] text-fg-3 truncate">{hit.subtitle}</div>
                              </div>
                              <ArrowUpRight className="w-3.5 h-3.5 text-fg-3 shrink-0" />
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
              {result.groups.lead.length > 0 && (
                <p className="text-[10.5px] text-fg-3">
                  Lead emails are masked. Open Trace a lead and paste the full email to see its history.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
