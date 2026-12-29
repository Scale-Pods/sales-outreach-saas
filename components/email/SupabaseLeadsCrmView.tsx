'use client';

import { VERIFY_CREDITS_LABEL } from '@/lib/email/guide/steps';
import { DateRangePicker, useDateRange } from "@/components/ui/date-range-picker";
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import {
  calculateReoonVerificationCredits,
  REOON_CACHE_WINDOW_DAYS,
  REOON_CONCLUSIVE_STATUSES,
} from '@/lib/credits/pricing';
import { Checkbox, Select, Popover, PopoverTrigger, PopoverContent, SkeletonBlock, InfoTooltip } from '@/components/email/ui';
import { EMAIL_HELP } from '@/lib/email/help-glossary';
import { ContactDrawer } from '@/components/email/ContactDrawer';
import { ScalePodsOrbitalLoader, ScalePodsEmptyEmblem } from '@/components/email/ui/animations';
import { LeadImportModal } from './LeadImportModal';
import { emitEmailSetupRefresh } from '@/lib/email/guide/guide-bus';
import { formatQuotaLimit } from '@/lib/email/billing/format';
import { ScalePodsTooltip } from '@/components/email/ui/Tooltip';
import { ScalePodsMicroLoader } from '@/components/email/ui/animations';
import {
  Search,
  Database,
  Plus,
  RefreshCw,
  FolderPlus,
  Send,
  Download,
  Ban,
  Users,
  Trash2,
  ShieldCheck,
  SlidersHorizontal,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Check,
  ArrowUp,
  ArrowDown,
  Zap,
  AlertCircle,
  CheckCircle2,
  UserCheck,
  Mail,
  MailOpen,
  MousePointerClick,
  CornerUpLeft,
  ListFilter,
  ThumbsUp,
  CalendarCheck,
  Trophy,
  Plane,
  UserX,
  ThumbsDown,
  XCircle,
} from 'lucide-react';
import { MAX } from '@/lib/validation/limits';
import { CreditCoin } from '@/components/platform/credit-coin';
import { FieldSelect } from '@/components/email/ui/FieldSelect';

export function SupabaseLeadsCrmView() {
  const [leads, setLeads] = useState<any[]>([]);
  const [lists, setLists] = useState<any[]>([]);
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeContactLeadId, setActiveContactLeadId] = useState<string | null>(null);

  const { query: dateQuery } = useDateRange();
  const [search, setSearch] = useState('');
  const [espFilter, setEspFilter] = useState('all');
  const [verificationFilter, setVerificationFilter] = useState('all');
  const [crmFilter, setCrmFilter] = useState('all');
  const [listFilter, setListFilter] = useState('all');
  const [engOpened, setEngOpened] = useState(false);
  const [engClicked, setEngClicked] = useState(false);
  const [engReplied, setEngReplied] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filterCat, setFilterCat] = useState<'crm_status' | 'verification' | 'esp' | 'engagement'>('crm_status');
  const [sortOpen, setSortOpen] = useState(false);
  const [sortField, setSortField] = useState<'created_at' | 'first_name' | 'last_name' | 'email' | 'company' | 'esp_type' | 'crm_status'>('created_at');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [sortHoverField, setSortHoverField] = useState<'created_at' | 'first_name' | 'last_name' | 'email' | 'company' | 'esp_type' | 'crm_status'>('first_name');
  const [summary, setSummary] = useState<{
    total: number;
    verified_safe: number;
    interested: number;
    bounced: number;
    completed: number;
    reached_out: number;
  } | null>(null);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [pagination, setPagination] = useState<{
    page: number;
    limit: number;
    total: number;
    total_pages: number;
    has_more: boolean;
  }>({ page: 1, limit: 50, total: 0, total_pages: 1, has_more: false });

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [newListName, setNewListName] = useState('');
  const [targetListId, setTargetListId] = useState('');
  const [targetCampaignId, setTargetCampaignId] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [cleanupNotice, setCleanupNotice] = useState<{ due: number; removeOn: string; retentionDays: number; planEnded?: boolean } | null>(null);

  // Leads not in a campaign or list that the plan's storage period is about to remove.
  useEffect(() => {
    let cancelled = false;
    fetch('/api/email/leads/cleanup-notice')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!cancelled) setCleanupNotice(j?.notice && Number(j.notice.due) > 0 ? j.notice : null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  const [isScoringLeads, setIsScoringLeads] = useState(false);
  const [isAddLeadsModalOpen, setIsAddLeadsModalOpen] = useState(false);
  const [quota, setQuota] = useState<{ current_leads: number; max_leads: number; remaining_leads: number } | null>(null);
  const [creditBalance, setCreditBalance] = useState<number | null>(null);
  const [creditShortfall, setCreditShortfall] = useState<{ required: number; available: number } | null>(null);

  const fetchCreditsBalance = useCallback(async () => {
    try {
      const res = await fetch('/api/ai/credits', { cache: 'no-store' });
      const data = await res.json();
      if (res.ok && data?.success && typeof data?.balance?.available === 'number') {
        setCreditBalance(data.balance.available);
      }
    } catch {
      // non-fatal
    }
  }, []);

  const fetchAll = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        search,
        espType: espFilter,
        verificationStatus: verificationFilter,
        crmStatus: crmFilter,
        listId: listFilter,
        page: String(page),
        limit: String(pageSize),
      });
      const [leadsRes, listsRes, campRes] = await Promise.all([
        fetch(`/api/email/leads?${params.toString()}&${dateQuery}`, { signal }),
        fetch('/api/email/lead-lists', { signal }),
        fetch('/api/email/campaigns', { signal }),
      ]);
      const [leadsJson, listsJson, campJson] = await Promise.all([
        leadsRes.json(),
        listsRes.json(),
        campRes.json(),
      ]);
      if (leadsJson.success) {
        setLeads(leadsJson.leads || []);
        setSummary(leadsJson.summary || null);
        if (leadsJson.quota) setQuota(leadsJson.quota);
        if (leadsJson.pagination) {
          setPagination(leadsJson.pagination);
        } else {
          const total = Number(leadsJson.total || (leadsJson.leads || []).length);
          setPagination({
            page,
            limit: pageSize,
            total,
            total_pages: Math.max(1, Math.ceil(total / pageSize)),
            has_more: page * pageSize < total,
          });
        }
      }
      if (listsJson.success) setLists(listsJson.lists || []);
      if (campJson.success) setCampaigns(campJson.campaigns || []);
      void fetchCreditsBalance();
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        console.error('Failed loading Master Leads CRM:', err);
      }
    } finally {
      setLoading(false);
    }
  }, [search, espFilter, verificationFilter, crmFilter, listFilter, page, pageSize, dateQuery]);

  useEffect(() => {
    setPage(1);
  }, [search, espFilter, verificationFilter, crmFilter, listFilter, pageSize, dateQuery]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      if (detail.source === 'leads_crm_local') return;
      fetchAll();
    };
    window.addEventListener('scalepods:data-mutated', handler);
    return () => window.removeEventListener('scalepods:data-mutated', handler);
  }, [fetchAll]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetchAll(controller.signal);
    }, search.trim() ? 300 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [fetchAll, search]);

  const showNotice = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  const selectedVerificationPreview = useMemo(() => {
    if (selectedIds.length === 0) {
      return { uncachedCount: 0, cachedCount: 0, creditsRequired: 0 };
    }
    const nowMs = Date.now();
    const maxAgeMs = REOON_CACHE_WINDOW_DAYS * 86_400_000;
    const selectedSet = new Set(selectedIds);
    let cachedCount = 0;
    let uncachedCount = 0;

    for (const lead of leads) {
      if (!selectedSet.has(lead.id)) continue;
      const status = String(lead.verification_status || '').toLowerCase().trim();
      const verifiedMs = lead.verified_at ? Date.parse(lead.verified_at) : NaN;
      const isRecentConclusive =
        REOON_CONCLUSIVE_STATUSES.has(status) &&
        !Number.isNaN(verifiedMs) &&
        nowMs - verifiedMs <= maxAgeMs;
      if (isRecentConclusive) {
        cachedCount += 1;
      } else {
        uncachedCount += 1;
      }
    }

    return {
      uncachedCount,
      cachedCount,
      creditsRequired: calculateReoonVerificationCredits(uncachedCount).creditsRequired,
    };
  }, [leads, selectedIds]);

  const handleScoreLeads = async () => {
    setIsScoringLeads(true);
    try {
      const res = await fetch('/api/email/leads/score', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leadIds: selectedIds.length > 0 ? selectedIds.slice(0, 50) : undefined,
          limit: 50,
          force: selectedIds.length > 0,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showNotice(data.error || 'Failed to score leads');
        return;
      }
      if (Array.isArray(data.results) && data.results.length > 0) {
        const scoreMap = new Map<string, any>(data.results.map((r: any) => [r.id, r]));
        setLeads((prev) =>
          prev.map((l) => {
            const match = scoreMap.get(l.id);
            return match
              ? {
                  ...l,
                  buyer_role: match.buyer_role,
                  icp_fit_score: match.icp_fit_score,
                  scored_at: match.scored_at,
                }
              : l;
          })
        );
      }
      showNotice(
        data.scored > 0
          ? `Scored ${data.scored} lead(s) via Gemini Decision 1`
          : data.message || 'All workspace leads already scored'
      );
      fetchAll();
    } catch {
      showNotice('Network error while scoring leads');
    } finally {
      setIsScoringLeads(false);
    }
  };

  const handleCreateList = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newListName.trim()) return;
    const res = await fetch('/api/email/lead-lists', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newListName.trim() }),
    });
    const data = await res.json();
    if (data.success) {
      setNewListName('');
      showNotice(`Created list "${data.list.name}"`);
      fetchAll();
    }
  };

  const handleDeleteList = async (id: string) => {
    await fetch(`/api/email/lead-lists?id=${id}`, { method: 'DELETE' });
    if (listFilter === id) setListFilter('all');
    fetchAll();
  };

  const handleBulkAddToList = async () => {
    if (!targetListId || selectedIds.length === 0) return;
    const res = await fetch(`/api/email/lead-lists/${targetListId}/members`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ leadIds: selectedIds }),
    });
    const data = await res.json();
    if (data.success) {
      showNotice(`Added ${selectedIds.length} lead(s) to list`);
      setSelectedIds([]);
      fetchAll();
    }
  };

  const handleBulkEnrollCampaign = async () => {
    if (!targetCampaignId || selectedIds.length === 0) return;
    const selectedLeads = leads.filter((l) => selectedIds.includes(l.id));
    const res = await fetch(`/api/email/campaigns/${targetCampaignId}/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        leads: selectedLeads.map((l) => ({
          email: l.email,
          first_name: l.first_name,
          last_name: l.last_name,
          company: l.company,
          job_title: l.job_title,
          phone: l.phone,
          website: l.website,
          custom_variables: l.custom_variables || {},
        })),
      }),
    });
    const data = await res.json();
    if (data.success) {
      showNotice(
        `Enrolled ${data.imported} lead(s) (${data.duplicates || 0} duplicates, ${data.skipped_other_campaign || 0} skipped cross-campaign)`
      );
      setSelectedIds([]);
      await fetchAll();
      window.dispatchEvent(
        new CustomEvent('scalepods:data-mutated', {
          detail: { scope: 'campaigns', source: 'leads_crm_local' },
        })
      );
    } else if (data.error) {
      showNotice(data.error);
    }
  };

  const handleBulkBlocklist = async () => {
    if (selectedIds.length === 0) return;
    const selectedLeads = leads.filter((l) => selectedIds.includes(l.id));
    for (const l of selectedLeads) {
      await fetch('/api/email/blocklist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: l.email, type: 'email', reason: 'manual' }),
      });
    }
    showNotice(`Added ${selectedLeads.length} lead(s) to your blocklist`);
    setSelectedIds([]);
    window.dispatchEvent(
      new CustomEvent('scalepods:data-mutated', {
        detail: { scope: 'leads', source: 'leads_crm_local' },
      })
    );
  };

  const handleExportCsv = () => {
    const rows = selectedIds.length > 0 ? leads.filter((l) => selectedIds.includes(l.id)) : leads;
    const csvCell = (v: unknown) => {
      const s = v === null || v === undefined ? '' : String(v);
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const header = ['Email', 'First Name', 'Last Name', 'Company', 'ESP', 'Verification', 'CRM Status'];
    const lines = [
      header.map(csvCell).join(','),
      ...rows.map((l) =>
        [l.email, l.first_name, l.last_name, l.company, l.esp_type, l.verification_status, l.crm_status]
          .map(csvCell)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `scalepods-master-leads-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="w-full max-w-full min-w-0 grid grid-cols-1 lg:grid-cols-12 gap-5 animate-tab-enter overflow-x-hidden">
      {/* Left Rail: Reusable Lead Lists */}
      <aside className="sp-block lg:col-span-3 space-y-4 h-fit">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-fg">Lists</h3>
          <span className="text-[11px] text-fg-3 tabular-nums">{lists.length}</span>
        </div>

        <form onSubmit={handleCreateList} className="flex items-center gap-1.5">
          <input
            type="text"
            value={newListName} maxLength={MAX.name}
            onChange={(e) => setNewListName(e.target.value)}
            placeholder="New list name..."
            className="min-w-0 flex-1 px-2.5 py-1.5 rounded-lg bg-surface-2 border border-line text-xs text-fg focus:outline-none focus:border-brand"
          />
          <button
            type="submit"
            className="shrink-0 p-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white"
            title="Create List"
            aria-label="Create list"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </form>

        <div className="space-y-1">
          <button
            type="button"
            onClick={() => setListFilter('all')}
            className={`w-full px-3 py-2 rounded-lg text-xs flex items-center justify-between transition-colors ${
              listFilter === 'all'
                ? 'bg-brand/10 text-brand font-medium'
                : 'text-fg-3 hover:text-fg hover:bg-surface-2'
            }`}
          >
            <span className="flex items-center gap-2">
              <Users className="w-3.5 h-3.5" />
              All leads
            </span>
          </button>

          {lists.map((lst) => (
            <div
              key={lst.id}
              className={`group/list px-3 py-2 rounded-lg text-xs flex items-center justify-between transition-colors ${
                listFilter === lst.id
                  ? 'bg-brand/10 text-brand font-medium'
                  : 'text-fg-3 hover:text-fg hover:bg-surface-2'
              }`}
            >
              <button
                type="button"
                onClick={() => setListFilter(lst.id)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                <span className="truncate">{lst.name}</span>
                <span className="ml-auto text-[11px] text-fg-3 tabular-nums">{lst.member_count}</span>
              </button>
              <button
                type="button"
                onClick={() => handleDeleteList(lst.id)}
                className="text-fg-3 hover:text-danger ml-2 opacity-0 group-hover/list:opacity-100 focus:opacity-100 transition-opacity"
                title="Delete list"
                aria-label={`Delete list ${lst.name}`}
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      </aside>

      {/* Main Master Leads Directory */}
      <div className="lg:col-span-9 min-w-0 space-y-4">
        {cleanupNotice && (
          <div className="p-3 rounded-lg bg-warning/10 border border-transparent text-xs text-fg flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-warning shrink-0 mt-0.5" />
            <span>
              {cleanupNotice.due.toLocaleString()} {cleanupNotice.due === 1 ? 'lead that isn\'t' : 'leads that aren\'t'} in a campaign or list
              will be removed on{' '}
              {new Date(cleanupNotice.removeOn).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}.{' '}
              {cleanupNotice.planEnded
                ? `Your paid plan has ended, and these are kept for ${cleanupNotice.retentionDays} days after it. Subscribe again to keep everything.`
                : `Free keeps leads outside a campaign or list for ${cleanupNotice.retentionDays} days. Nothing is removed on a paid plan.`}{' '}
              Add them to a campaign or a list to keep them. Leads with a deal, a task, a conversation or a call are always kept.
            </span>
          </div>
        )}
        {toast && (
          <div className="p-3 rounded-lg bg-success/10 border border-transparent text-xs text-success">
            {toast}
          </div>
        )}

        {/* Inline Analytics & Outreach Completion Progress Bar */}
        {(() => {
          const stats = summary || {
            total: leads.length,
            verified_safe: leads.filter((l) => l.verification_status === 'safe' || l.verification_status === 'valid').length,
            interested: leads.filter((l) => ['interested', 'meeting_booked', 'meeting_completed', 'won'].includes(l.crm_status)).length,
            bounced: leads.filter((l) => l.bounced).length,
            completed: leads.filter((l) => l.completed).length,
            reached_out: leads.filter((l) => l.reached_out).length,
          };
          const reachPct = stats.total > 0 ? Math.min(100, Math.round((stats.reached_out / stats.total) * 100)) : 0;
          return (
            <div className="sp-panel flex flex-col 2xl:flex-row 2xl:items-stretch overflow-hidden">
              <div className="grid flex-1 grid-cols-2 sm:grid-cols-3 2xl:grid-flow-col 2xl:auto-cols-fr gap-px bg-line border-b 2xl:border-b-0 2xl:border-r border-line min-w-0">
                <ScalePodsTooltip content="Every lead saved in this workspace, each counted once.">
                  <div className="bg-surface px-3.5 py-2.5 cursor-default min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] text-fg-3"><Users className="w-3 h-3 text-fg-3" />Leads</div>
                    <div className="mt-0.5 text-[17px] font-semibold tabular-nums truncate text-fg">{stats.total}</div>
                  </div>
                </ScalePodsTooltip>
                <ScalePodsTooltip content="Addresses that passed our checks and are safe to send to.">
                  <div className="bg-surface px-3.5 py-2.5 cursor-default min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] text-fg-3"><ShieldCheck className="w-3 h-3 text-success" />Verified safe</div>
                    <div className="mt-0.5 text-[17px] font-semibold tabular-nums truncate text-success">{stats.verified_safe}</div>
                  </div>
                </ScalePodsTooltip>
                <ScalePodsTooltip content="Positive replies classified Interested, Meeting Booked, Meeting Completed, or Won.">
                  <div className="bg-surface px-3.5 py-2.5 cursor-default min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] text-fg-3"><Zap className="w-3 h-3 text-warning" />Interested</div>
                    <div className="mt-0.5 text-[17px] font-semibold tabular-nums truncate text-warning">{stats.interested}</div>
                  </div>
                </ScalePodsTooltip>
                <ScalePodsTooltip content="Leads with one or more hard bounces across campaigns.">
                  <div className="bg-surface px-3.5 py-2.5 cursor-default min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] text-fg-3"><AlertCircle className="w-3 h-3 text-danger" />Bounced</div>
                    <div className="mt-0.5 text-[17px] font-semibold tabular-nums truncate text-danger">{stats.bounced}</div>
                  </div>
                </ScalePodsTooltip>
                <ScalePodsTooltip content="Leads that finished every step across enrolled outreach sequences.">
                  <div className="bg-surface px-3.5 py-2.5 cursor-default min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] text-fg-3"><CheckCircle2 className="w-3 h-3 text-brand" />Completed</div>
                    <div className="mt-0.5 text-[17px] font-semibold tabular-nums truncate text-brand">{stats.completed}</div>
                  </div>
                </ScalePodsTooltip>
                {quota && (
                  <div className="bg-surface px-3.5 py-2.5 cursor-default min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] text-fg-3"><Database className="w-3 h-3 text-fg-3" />Plan quota</div>
                    <div className="mt-0.5 text-[17px] font-semibold tabular-nums truncate text-fg">{quota.current_leads.toLocaleString()} / {formatQuotaLimit(quota.max_leads)}</div>
                  </div>
                )}
              </div>
              <div className="w-full 2xl:w-60 shrink-0 space-y-1.5 px-4 py-3 self-center">
                <div className="flex items-center justify-between text-[11px] tabular-nums">
                  <span className="font-medium text-fg-2">{reachPct}% reached out</span>
                  <span className="text-fg-3">{stats.reached_out} of {stats.total}</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-surface-3 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      reachPct >= 100 ? 'bg-success' : 'bg-brand'
                    }`}
                    style={{ width: `${reachPct}%` }}
                  />
                </div>
              </div>
            </div>
          );
        })()}

        {/* Filter Bar */}
        {(() => {
          const activeCount =
            (crmFilter !== 'all' ? 1 : 0) +
            (espFilter !== 'all' ? 1 : 0) +
            (verificationFilter !== 'all' ? 1 : 0) +
            (engOpened ? 1 : 0) +
            (engClicked ? 1 : 0) +
            (engReplied ? 1 : 0);

          return (
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
                <div className="relative flex-1 min-w-[200px] max-w-sm">
                  <Search className="w-3.5 h-3.5 text-fg-3 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search leads"
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-surface-2 border border-line text-xs text-fg focus:outline-none focus:border-brand"
                  />
                </div>

                {/* Portaled 2-Pane Filters Popover */}
                <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className={`px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                        activeCount > 0
                          ? 'bg-brand/10 border-transparent text-brand'
                          : 'bg-surface-2 border-line hover:border-tint/[0.16] text-fg'
                      }`}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span>Filters</span>
                      {activeCount > 0 && (
                        <span className="px-1.5 py-0.2 rounded-full bg-brand-solid text-white text-[10px] font-mono tabular-nums">
                          {activeCount}
                        </span>
                      )}
                      <ChevronDown className="w-3 h-3 text-fg-3" />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent align="start" sideOffset={6} className="w-[440px] max-w-[92vw] p-0 overflow-hidden">
                    <div className="grid grid-cols-12 min-h-[240px]">
                      <div className="col-span-5 bg-canvas border-r border-tint/[0.08] p-2 space-y-1">
                        {[
                          { id: 'crm_status', label: 'CRM Status', icon: UserCheck, active: crmFilter !== 'all' },
                          { id: 'verification', label: 'Verification', icon: ShieldCheck, active: verificationFilter !== 'all' },
                          { id: 'esp', label: 'Lead mail host', icon: Mail, active: espFilter !== 'all' },
                          { id: 'engagement', label: 'Engagement', icon: MailOpen, active: engOpened || engClicked || engReplied },
                        ].map((cat) => {
                          const CatIcon = cat.icon;
                          const isSelected = filterCat === cat.id;
                          return (
                            <button
                              key={cat.id}
                              type="button"
                              onClick={() => setFilterCat(cat.id as any)}
                              className={`w-full px-2.5 py-2 rounded-lg text-xs flex items-center justify-between transition-colors ${
                                isSelected ? 'bg-surface-2 text-fg font-medium' : 'text-fg-3 hover:text-fg hover:bg-surface-2'
                              }`}
                            >
                              <span className="flex items-center gap-2 truncate">
                                <CatIcon className="w-3.5 h-3.5 text-fg-3 shrink-0" />
                                <span className="truncate">{cat.label}</span>
                              </span>
                              <span className="flex items-center gap-1 shrink-0">
                                {cat.active && <span className="w-1.5 h-1.5 rounded-full bg-brand" />}
                                <ChevronRight className="w-3 h-3 text-fg-4" />
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      <div className="col-span-7 p-2.5 max-h-[260px] overflow-y-auto space-y-1">
                        {filterCat === 'crm_status' &&
                          [
                            { value: 'all', label: 'All CRM', icon: ListFilter, color: 'text-fg-3' },
                            { value: 'lead', label: 'Lead', icon: Users, color: 'text-fg-2' },
                            { value: 'interested', label: 'Interested', icon: ThumbsUp, color: 'text-success' },
                            { value: 'meeting_booked', label: 'Meeting Booked', icon: CalendarCheck, color: 'text-brand' },
                            { value: 'won', label: 'Won', icon: Trophy, color: 'text-warning' },
                            { value: 'out_of_office', label: 'Out of Office', icon: Plane, color: 'text-brand' },
                            { value: 'wrong_person', label: 'Wrong Person', icon: UserX, color: 'text-warning' },
                            { value: 'not_interested', label: 'Not Interested', icon: ThumbsDown, color: 'text-danger' },
                            { value: 'unsubscribe', label: 'Unsubscribed', icon: Ban, color: 'text-warning' },
                            { value: 'lost', label: 'Lost', icon: XCircle, color: 'text-fg-3' },
                          ].map((opt) => {
                            const Icon = opt.icon;
                            const selected = crmFilter === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => setCrmFilter(opt.value)}
                                className={`w-full px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors ${
                                  selected ? 'bg-brand/15 text-fg font-medium' : 'text-fg-2 hover:bg-surface-2'
                                }`}
                              >
                                <span className="flex items-center gap-2">
                                  <Icon className={`w-3.5 h-3.5 ${opt.color}`} />
                                  <span>{opt.label}</span>
                                </span>
                                {selected && <Check className="w-3.5 h-3.5 text-brand" />}
                              </button>
                            );
                          })}

                        {filterCat === 'verification' &&
                          [
                            { value: 'all', label: 'All Verification' },
                            { value: 'safe', label: 'Deliverable (Safe)' },
                            { value: 'valid', label: 'Valid' },
                            { value: 'catch_all', label: 'Catch-All' },
                            { value: 'role_account', label: 'Role Account' },
                            { value: 'invalid', label: 'Invalid' },
                            { value: 'disposable', label: 'Disposable' },
                            { value: 'spamtrap', label: 'Spamtrap' },
                            { value: 'unknown', label: 'Unknown' },
                            { value: 'unverified', label: 'Unverified' },
                          ].map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => setVerificationFilter(opt.value)}
                              className={`w-full px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors ${
                                verificationFilter === opt.value ? 'bg-brand/15 text-fg font-medium' : 'text-fg-2 hover:bg-surface-2'
                              }`}
                            >
                              <span className="flex items-center gap-2">
                                <ShieldCheck className={`w-3.5 h-3.5 ${opt.value === 'safe' || opt.value === 'valid' ? 'text-success' : 'text-fg-3'}`} />
                                <span>{opt.label}</span>
                              </span>
                              {verificationFilter === opt.value && <Check className="w-3.5 h-3.5 text-brand" />}
                            </button>
                          ))}

                        {filterCat === 'esp' &&
                          [
                            { value: 'all', label: 'All ESPs' },
                            { value: 'google', label: 'Google' },
                            { value: 'microsoft', label: 'Microsoft' },
                            { value: 'other', label: 'Other' },
                          ].map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => setEspFilter(opt.value)}
                              className={`w-full px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors ${
                                espFilter === opt.value ? 'bg-brand/15 text-fg font-medium' : 'text-fg-2 hover:bg-surface-2'
                              }`}
                            >
                              <span className="flex items-center gap-2">
                                <Mail className="w-3.5 h-3.5 text-brand" />
                                <span>{opt.label}</span>
                              </span>
                              {espFilter === opt.value && <Check className="w-3.5 h-3.5 text-brand" />}
                            </button>
                          ))}

                        {filterCat === 'engagement' && (
                          <div className="space-y-1.5 pt-1">
                            {[
                              { label: 'Email opened', icon: MailOpen, checked: engOpened, toggle: () => setEngOpened((v) => !v) },
                              { label: 'Link clicked', icon: MousePointerClick, checked: engClicked, toggle: () => setEngClicked((v) => !v) },
                              { label: 'Reply received', icon: CornerUpLeft, checked: engReplied, toggle: () => setEngReplied((v) => !v) },
                            ].map((item) => {
                              const EngIcon = item.icon;
                              return (
                                <button
                                  key={item.label}
                                  type="button"
                                  onClick={item.toggle}
                                  className={`w-full px-2.5 py-2 rounded-lg text-xs flex items-center justify-between transition-colors ${
                                    item.checked ? 'bg-brand/15 text-fg font-medium' : 'text-fg-2 hover:bg-surface-2'
                                  }`}
                                >
                                  <span className="flex items-center gap-2">
                                    <EngIcon className="w-3.5 h-3.5 text-brand" />
                                    <span>{item.label}</span>
                                  </span>
                                  {item.checked && <Check className="w-3.5 h-3.5 text-brand" />}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                    {activeCount > 0 && (
                      <div className="border-t border-tint/[0.08] bg-canvas px-3 py-2 flex items-center justify-between text-xs">
                        <span className="text-fg-3">Active filters: {activeCount}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setCrmFilter('all');
                            setEspFilter('all');
                            setVerificationFilter('all');
                            setEngOpened(false);
                            setEngClicked(false);
                            setEngReplied(false);
                          }}
                          className="text-brand hover:text-brand font-medium"
                        >
                          Clear all
                        </button>
                      </div>
                    )}
                  </PopoverContent>
                </Popover>

                {/* Portaled 2-Pane Sort Popover */}
                <Popover open={sortOpen} onOpenChange={setSortOpen}>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className="px-3 py-1.5 rounded-lg bg-surface-2 border border-line hover:border-tint/[0.16] text-xs font-medium text-fg inline-flex items-center gap-1.5 transition-colors"
                    >
                      <ArrowUpDown className="w-3.5 h-3.5 text-fg-3" />
                      <span>Sort</span>
                      <ChevronDown className="w-3 h-3 text-fg-3" />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent align="start" sideOffset={6} className="w-[380px] max-w-[92vw] p-0 overflow-hidden">
                    <div className="grid grid-cols-12">
                      <div className="col-span-6 border-r border-tint/[0.08] p-2 space-y-0.5">
                        {[
                          { field: 'first_name', label: 'First Name' },
                          { field: 'last_name', label: 'Last Name' },
                          { field: 'email', label: 'Email' },
                          { field: 'company', label: 'Company' },
                          { field: 'esp_type', label: 'Email Provider' },
                          { field: 'crm_status', label: 'CRM Status' },
                          { field: 'created_at', label: 'Created Date' },
                        ].map((opt) => (
                          <button
                            key={opt.field}
                            type="button"
                            onMouseEnter={() => setSortHoverField(opt.field as any)}
                            onClick={() => {
                              setSortHoverField(opt.field as any);
                              setSortField(opt.field as any);
                            }}
                            className={`w-full px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors ${
                              sortHoverField === opt.field || sortField === opt.field
                                ? 'bg-surface-2 text-fg font-medium'
                                : 'text-fg-3 hover:text-fg hover:bg-surface-2'
                            }`}
                          >
                            <span>{opt.label}</span>
                            <ChevronRight className={`w-3 h-3 ${sortField === opt.field ? 'text-brand' : 'text-fg-4'}`} />
                          </button>
                        ))}
                      </div>
                      <div className="col-span-6 p-2 bg-canvas space-y-1 flex flex-col justify-center">
                        <div className="px-2 py-1 text-[11.5px] font-medium r text-fg-3">
                          Direction
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSortField(sortHoverField);
                            setSortDir('asc');
                            setSortOpen(false);
                          }}
                          className={`w-full px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors ${
                            sortField === sortHoverField && sortDir === 'asc'
                              ? 'bg-brand/15 text-brand font-medium'
                              : 'text-fg-2 hover:bg-surface-2'
                          }`}
                        >
                          <span className="flex items-center gap-1.5">
                            <ArrowUp className="w-3.5 h-3.5" />
                            Ascending (A → Z)
                          </span>
                          {sortField === sortHoverField && sortDir === 'asc' && <Check className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSortField(sortHoverField);
                            setSortDir('desc');
                            setSortOpen(false);
                          }}
                          className={`w-full px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors ${
                            sortField === sortHoverField && sortDir === 'desc'
                              ? 'bg-brand/15 text-brand font-medium'
                              : 'text-fg-2 hover:bg-surface-2'
                          }`}
                        >
                          <span className="flex items-center gap-1.5">
                            <ArrowDown className="w-3.5 h-3.5" />
                            Descending (Z → A)
                          </span>
                          {sortField === sortHoverField && sortDir === 'desc' && <Check className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  </PopoverContent>
                </Popover>
              </div>

              <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                <DateRangePicker />
                <button
                  type="button"
                  data-guide="email-add-leads"
                  onClick={() => setIsAddLeadsModalOpen(true)}
                  className="px-3 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors shadow-sm"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Leads</span>
                </button>

                <span
                  className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface border border-tint/[0.08] text-[11px] text-fg-2 tabular-nums"
                  title={`${VERIFY_CREDITS_LABEL} credits per new email check. Emails checked in the last 30 days are free.`}
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-success shrink-0" />
                  <span>{VERIFY_CREDITS_LABEL} cr per new email · rechecks free</span>
                  {creditBalance !== null && (
                    <span className="font-mono font-semibold text-fg">
                      · <CreditCoin size={14} className="mx-0.5" /> {creditBalance.toFixed(2)} cr
                    </span>
                  )}
                </span>

                <button
                  type="button"
                  onClick={handleScoreLeads}
                  disabled={isScoringLeads}
                  className="px-3 py-1.5 rounded-lg bg-brand/15 border border-transparent hover:bg-brand/25 text-xs text-brand inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Zap className={`w-3.5 h-3.5 ${isScoringLeads ? 'animate-pulse' : ''}`} />
                  {isScoringLeads ? 'Scoring...' : 'Score Leads'}
                </button>

                {process.env.NEXT_PUBLIC_ENABLE_LEAD_WATERFALL === 'true' && (
                  <a
                    href="/dashboard/leads/discover"
                    className="px-3 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    Discover Leads
                  </a>
                )}

                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="px-3 py-1.5 rounded-lg bg-surface-2 border border-line hover:border-tint/[0.16] text-xs text-fg inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export CSV
                </button>

                <button
                  type="button"
                  onClick={() => fetchAll()}
                  className="p-1.5 rounded-lg bg-surface-2 border border-line text-fg-2 hover:text-fg"
                  aria-label="Refresh leads"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-brand' : ''}`} />
                </button>
              </div>
            </div>
          );
        })()}

        {/* Bulk Action Bar */}
        {selectedIds.length > 0 && (
          <div className="rounded-xl border border-brand/30 bg-surface p-3 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-medium text-fg">{selectedIds.length} lead(s) selected</span>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                <div className="w-40">
                  <Select
                    value={targetListId}
                    onValueChange={setTargetListId}
                    options={[
                      { value: '', label: 'Select list...' },
                      ...lists.map((l) => ({ value: l.id, label: l.name })),
                    ]}
                  />
                </div>
                <button
                  type="button"
                  onClick={handleBulkAddToList}
                  disabled={!targetListId}
                  className="px-2.5 py-1.5 rounded-lg bg-surface-2 border border-line text-xs text-fg hover:text-fg disabled:opacity-50 inline-flex items-center gap-1"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  Add to List
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <div className="w-44">
                  <Select
                    value={targetCampaignId}
                    onValueChange={setTargetCampaignId}
                    options={[
                      { value: '', label: 'Select campaign...' },
                      ...campaigns.map((c) => ({ value: c.id, label: c.name })),
                    ]}
                  />
                </div>
                <button
                  type="button"
                  onClick={handleBulkEnrollCampaign}
                  disabled={!targetCampaignId}
                  className="px-2.5 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs text-white disabled:opacity-50 inline-flex items-center gap-1"
                >
                  <Send className="w-3.5 h-3.5" />
                  Enroll
                </button>
              </div>

              <button
                type="button"
                data-guide="email-verify-leads"
                onClick={async () => {
                  setCreditShortfall(null);
                  const res = await fetch('/api/email/verification/jobs', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ leadIds: selectedIds }),
                  });
                  const data = await res.json();
                  if (res.status === 402 || data.code === 'INSUFFICIENT_CREDITS') {
                    setCreditShortfall({
                      required: Number(data.requiredCredits ?? data.required ?? selectedVerificationPreview.creditsRequired),
                      available: Number(data.availableCredits ?? data.available ?? creditBalance ?? 0),
                    });
                    return;
                  }
                  if (!res.ok || !data.success) {
                    showNotice(data.error || 'Failed starting verification');
                    return;
                  }
                  if (typeof data.balanceAfter === 'number') {
                    setCreditBalance(data.balanceAfter);
                  }
                  showNotice(
                    data.alreadyVerified
                      ? 'Selected leads were already verified in the last 30 days (0 cr).'
                      : `Verified/queued ${data.summary?.verifiedCount ?? data.job?.total_emails ?? selectedVerificationPreview.uncachedCount} new (${data.summary?.creditsCharged ?? selectedVerificationPreview.creditsRequired} cr) · ${data.summary?.cachedCount ?? selectedVerificationPreview.cachedCount} cached (0 cr)`
                  );
                  window.dispatchEvent(new CustomEvent('scalepods:data-mutated'));
                  setSelectedIds([]);
                  fetchAll();
                }}
                className="px-2.5 py-1.5 rounded-lg bg-success/15 border border-transparent hover:bg-success/25 text-xs text-success inline-flex items-center gap-1 tabular-nums"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>
                  Verify Selected ({selectedVerificationPreview.uncachedCount} new ·{' '}
                  {selectedVerificationPreview.creditsRequired.toFixed(1)} cr
                  {selectedVerificationPreview.cachedCount > 0
                    ? ` · ${selectedVerificationPreview.cachedCount} cached 0 cr`
                    : ''}
                  )
                </span>
              </button>

              <button
                type="button"
                onClick={handleBulkBlocklist}
                className="px-2.5 py-1.5 rounded-lg bg-danger/10 border border-transparent text-xs text-danger inline-flex items-center gap-1"
              >
                <Ban className="w-3.5 h-3.5" />
                Blocklist
              </button>
            </div>
          </div>
        )}

        {creditShortfall && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-danger/10 border border-transparent px-4 py-2.5 text-xs text-danger tabular-nums"
          >
            <span>
              <CreditCoin size={14} className="mr-1.5" />
              Insufficient workspace credits: <strong>{creditShortfall.required.toFixed(2)} cr</strong>{' '}
              required, <strong>{creditShortfall.available.toFixed(2)} cr</strong> available.
            </span>
            <div className="flex items-center gap-2">
              <Link
                href="/dashboard/billing"
                className="px-3 py-1 rounded-lg bg-rose-500 hover:bg-rose-400 text-white font-semibold transition-colors"
              >
                Upgrade / Top up
              </Link>
              <button
                type="button"
                onClick={() => setCreditShortfall(null)}
                className="text-danger hover:text-fg px-1.5 py-1"
                aria-label="Dismiss credit warning"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Table */}
        <div className="sp-panel sp-table w-full max-w-full">
          <div className="w-full overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line text-fg-3">
                <tr>
                  <th className="px-2.5 py-2.5 w-9 sticky left-0 z-10 bg-canvas">
                    <Checkbox
                      checked={leads.length > 0 && leads.every((l) => selectedIds.includes(l.id))}
                      onCheckedChange={(checked) =>
                        setSelectedIds(checked ? leads.map((l) => l.id) : [])
                      }
                    />
                  </th>
                  <th className="px-2.5 py-2.5 font-medium sticky left-9 z-10 bg-canvas border-r border-line min-w-[130px] whitespace-nowrap">Email / phone</th>
                  <th className="px-2.5 py-2.5 font-medium">Name</th>
                  <th className="px-2.5 py-2.5 font-medium">Company</th>
                  <th className="px-2.5 py-2.5 font-medium whitespace-nowrap">
                    <span className="inline-flex items-center gap-1">
                      Role
                      <InfoTooltip label="About role" content={EMAIL_HELP.leadIcpRole} side="bottom" />
                    </span>
                  </th>
                  <th className="px-2.5 py-2.5 font-medium">
                    <span className="inline-flex items-center gap-1">
                      Stage
                      <InfoTooltip label="About stage" content={EMAIL_HELP.leadCrmStage} side="bottom" />
                    </span>
                  </th>
                  <th className="px-2.5 py-2.5 font-medium">
                    <span className="inline-flex items-center gap-1">
                      ESP
                      <InfoTooltip label="About esp" content={EMAIL_HELP.leadEsp} side="bottom" />
                    </span>
                  </th>
                  <th className="px-2.5 py-2.5 font-medium">
                    <span className="inline-flex items-center gap-1">
                      Verified
                      <InfoTooltip label="About verified" content={EMAIL_HELP.leadVerified} side="bottom" />
                    </span>
                  </th>
                  <th className="px-2.5 py-2.5 font-medium text-right whitespace-nowrap">
                    <span className="inline-flex items-center gap-1">
                      Campaigns
                      <InfoTooltip label="About campaigns" content={EMAIL_HELP.leadCampaigns} side="bottom" />
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {loading && leads.length === 0 ? (
                  Array.from({ length: 8 }).map((_, idx) => (
                    <tr key={idx}>
                      <td colSpan={9} className="px-4 py-3">
                        <div className="flex items-center gap-4">
                          <SkeletonBlock className="h-4 w-48" />
                          <SkeletonBlock className="h-4 w-28" />
                          <SkeletonBlock className="h-4 w-24" />
                          <SkeletonBlock className="h-4 flex-1" />
                          <SkeletonBlock className="h-4 w-16" />
                        </div>
                      </td>
                    </tr>
                  ))
                ) : (() => {
                  const visibleLeads = leads
                    .filter(
                      (l) =>
                        (!engOpened || Boolean(l.opened)) &&
                        (!engClicked || Boolean(l.clicked)) &&
                        (!engReplied || Boolean(l.replied))
                    )
                    .sort((a, b) => {
                      const dir = sortDir === 'asc' ? 1 : -1;
                      if (sortField === 'created_at') {
                        return (new Date(a.created_at).getTime() - new Date(b.created_at).getTime()) * dir;
                      }
                      const valA = String((a as any)[sortField] || '').toLowerCase();
                      const valB = String((b as any)[sortField] || '').toLowerCase();
                      return valA.localeCompare(valB) * dir;
                    });
                  return visibleLeads.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-12 text-center">
                      <div className="flex flex-col items-center gap-2.5">
                        <ScalePodsEmptyEmblem size={44} icon={<Users className="w-4 h-4 text-fg-3" />} />
                        <span className="text-fg-3 font-medium">No leads match the current filters.</span>
                      </div>
                    </td>
                  </tr>
                ) : (
                  visibleLeads.map((lead) => (
                    <tr
                      key={lead.id}
                      onClick={() => setActiveContactLeadId(lead.id)}
                      className="group hover:bg-surface-2/60 cursor-pointer transition-colors"
                    >
                      <td
                        className="px-2.5 py-2.5 w-9 sticky left-0 z-10 bg-canvas group-hover:bg-surface-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Checkbox
                          checked={selectedIds.includes(lead.id)}
                          onCheckedChange={() =>
                            setSelectedIds((prev) =>
                              prev.includes(lead.id) ? prev.filter((x) => x !== lead.id) : [...prev, lead.id]
                            )
                          }
                        />
                      </td>
                      <td className="px-2.5 py-2.5 font-mono text-fg min-w-[180px] max-w-[185px] truncate sticky left-9 z-10 bg-canvas group-hover:bg-surface-2 border-r border-line" title={lead.email || lead.phone || ''}>
                        {lead.email || lead.phone || '-'}
                      </td>
                      <td className="px-2.5 py-2.5 text-fg-2 max-w-[120px] truncate">
                        {[lead.first_name, lead.last_name].filter(Boolean).join(' ') || '-'}
                      </td>
                      <td className="px-2.5 py-2.5 text-fg-3 max-w-[130px] truncate" title={lead.company || ''}>
                        {lead.company || '-'}
                      </td>
                      <td className="px-2.5 py-2.5 whitespace-nowrap">
                        {lead.buyer_role ? (
                          <div className="flex items-center gap-1">
                            <span className="px-1.5 py-0.5 rounded bg-brand/10 border border-transparent text-[10px] font-medium text-brand capitalize">
                              {String(lead.buyer_role).replace('_', ' ')}
                            </span>
                            {typeof lead.icp_fit_score === 'number' && (
                              <span className="text-[10px] font-mono text-success tabular-nums">
                                {Math.round(lead.icp_fit_score * 100)}%
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] text-fg-4">-</span>
                        )}
                      </td>
                      <td className="px-2.5 py-2.5 whitespace-nowrap">
                        {lead.is_unsubscribed || lead.crm_status === 'unsubscribe' ? (
                          <ScalePodsTooltip
                            content={`Source: ${(lead.suppression_source || 'manual').replace(/_/g, ' ')}${
                              lead.unsubscribed_at
                                ? ` · ${new Date(lead.unsubscribed_at).toLocaleString()}`
                                : ''
                            }`}
                          >
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-warning/10 border border-transparent text-[10px] font-medium text-warning cursor-help">
                              <Ban className="w-2.5 h-2.5" />
                              Unsubscribed
                            </span>
                          </ScalePodsTooltip>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded bg-surface-2 border border-line text-[10px] text-fg-2 capitalize">
                            {(lead.crm_status || 'lead').replace('_', ' ')}
                          </span>
                        )}
                      </td>
                      <td className="px-2.5 py-2.5 text-fg-3 capitalize whitespace-nowrap">{lead.esp_type}</td>
                      <td className="px-2.5 py-2.5 text-fg-2 capitalize whitespace-nowrap">{lead.verification_status}</td>
                      <td className="px-2.5 py-2.5 text-right tabular-nums text-fg-3">
                        {lead.campaigns_count}
                      </td>
                    </tr>
                  ))
                );
                })()}
              </tbody>
            </table>
          </div>
          {pagination.total > 0 && (
            <div className="pr-24 py-2.5 border-t border-line flex flex-wrap items-center justify-between gap-2 text-xs text-fg-3">
              <div className="tabular-nums">
                Showing{' '}
                <strong className="text-fg">
                  {Math.min((pagination.page - 1) * pagination.limit + 1, pagination.total)}
                </strong>
                –
                <strong className="text-fg">
                  {Math.min((pagination.page - 1) * pagination.limit + leads.length, pagination.total)}
                </strong>{' '}
                of <strong className="text-fg">{pagination.total.toLocaleString()}</strong> leads
              </div>
              <div className="flex items-center gap-2">
                <FieldSelect
                  aria-label="Rows per page"
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value) || 50)}
                  className="bg-surface-2 border border-line rounded-lg px-2 py-1 text-xs text-fg focus:outline-none focus:border-brand"
                >
                  <option value={25}>25 / page</option>
                  <option value={50}>50 / page</option>
                  <option value={100}>100 / page</option>
                </FieldSelect>
                <button
                  type="button"
                  disabled={page <= 1 || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 rounded-lg bg-surface-2 border border-line hover:border-tint/[0.16] text-xs text-fg disabled:opacity-40"
                >
                  Previous
                </button>
                <span className="text-xs font-mono tabular-nums text-fg-2 px-1">
                  Page {pagination.page} / {pagination.total_pages}
                </span>
                <button
                  type="button"
                  disabled={!pagination.has_more || page >= pagination.total_pages || loading}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-2.5 py-1 rounded-lg bg-surface-2 border border-line hover:border-tint/[0.16] text-xs text-fg disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <LeadImportModal
        open={isAddLeadsModalOpen}
        onOpenChange={setIsAddLeadsModalOpen}
        mode="workspace"
        onToast={(_type, msg) => showNotice(msg)}
        onImported={async () => {
          await fetchAll();
          emitEmailSetupRefresh();
          window.dispatchEvent(
            new CustomEvent('scalepods:data-mutated', {
              detail: { scope: 'leads', source: 'leads_crm_local' },
            })
          );
        }}
      />

      <ContactDrawer
        leadId={activeContactLeadId}
        onClose={() => setActiveContactLeadId(null)}
        onUpdated={() => {
          fetchAll();
          window.dispatchEvent(
            new CustomEvent('scalepods:data-mutated', {
              detail: { scope: 'leads', source: 'contact_drawer' },
            })
          );
        }}
      />
    </div>
  );
}
