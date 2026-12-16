'use client';

import { DateRangePicker, useDateRange } from "@/components/ui/date-range-picker";
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { getUrlParam, setUrlParams } from '@/lib/email/url-state';
import { ScalePodsTooltip, InfoTooltip } from '@/components/email/ui/Tooltip';
import { SkeletonBlock } from '@/components/email/ui';
import { UniboxMessageBody } from '@/components/email/UniboxMessageBody';
import {
  Inbox,
  Search,
  RefreshCw,
  Send,
  Mail,
  User,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  UserX,
  Ban,
  Trophy,
  Filter,
  FileText,
  ChevronDown,
  ChevronUp,
  AlertCircle,
  Sparkles,
  Star,
  MoreHorizontal,
  Phone,
  MessageSquare,
  CornerUpLeft,
  CornerUpRight,
  Info,
  Check,
  Copy,
  Bot,
  Wand2,
  X,
  Sliders,
  ArrowRight,
  CornerDownLeft,
  ThumbsUp,
  ThumbsDown,
  CalendarCheck,
  CalendarCheck2,
  Plane,
  XCircle,
  MailMinus,
  SlidersHorizontal,
  ArrowUpDown,
  ListFilter,
} from 'lucide-react';
import { Select, Popover, PopoverTrigger, PopoverContent } from '@/components/email/ui';
import {
  ScalePodsOrbitalLoader,
  ScalePodsMicroLoader,
  ScalePodsSignalRadar,
  ScalePodsStatusBeacon,
  ScalePodsEmptyEmblem,
  ScalePodsNeuralPulse,
} from '@/components/email/ui/animations';

function getAvatarColor(name: string): { bg: string; text: string; border: string } {
  const colors = [
    { bg: 'bg-warning/10', text: 'text-warning', border: 'border-orange-500/30' },
    { bg: 'bg-brand/10', text: 'text-brand', border: 'border-blue-500/30' },
    { bg: 'bg-success/10', text: 'text-success', border: 'border-emerald-500/30' },
    { bg: 'bg-violet2/10', text: 'text-violet2', border: 'border-purple-500/30' },
    { bg: 'bg-warning/10', text: 'text-warning', border: 'border-amber-500/30' },
    { bg: 'bg-danger/10', text: 'text-danger', border: 'border-rose-500/30' },
  ];
  let hash = 0;
  for (let i = 0; i < (name || '').length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return colors[Math.abs(hash) % colors.length];
}

interface ThreadSummary {
  thread_key: string;
  threadKey: string;
  has_inbound?: boolean;
  last_inbound_message?: {
    id: string;
    from_email: string;
    subject: string;
    snippet: string;
    received_at: string;
    is_read: boolean;
  } | null;
  latest_message: {
    id: string;
    direction: 'inbound' | 'outbound';
    from_email: string;
    to_email: string;
    subject: string;
    snippet: string;
    received_at: string;
    is_read: boolean;
  };
  unread_count: number;
  total_messages: number;
  lead: {
    id?: string;
    email: string;
    name: string;
    first_name?: string;
    last_name?: string;
    company?: string;
    esp_type?: string;
  };
  lead_status?: string | null;
  campaign: {
    id: string;
    name: string;
    status?: string;
  } | null;
  account: {
    id: string;
    email: string;
    display_name?: string;
  } | null;
  account_needs_reconnect?: boolean;
  crm_status: string;
  crm_notes: string | null;
  assigned_to_user_id?: string | null;
  assigned_to_name?: string | null;
  assigned_to_email?: string | null;
  has_ai_draft?: boolean;
  ai_confidence?: number | null;
  detected_intent?: string | null;
  urgency_score?: number | null;
  classifier_model?: string | null;
  triaged_at?: string | null;
  is_active_campaign?: boolean;
}

interface ThreadMessage {
  id: string;
  thread_key: string;
  direction: 'inbound' | 'outbound';
  from_email: string;
  to_email: string;
  subject: string;
  body_text: string | null;
  body_html: string | null;
  message_id: string;
  in_reply_to: string | null;
  is_read: boolean;
  received_at: string;
  sent_by_user_id?: string | null;
  sent_by_name?: string | null;
  email_accounts?: {
    id: string;
    email: string;
    display_name?: string;
  } | null;
}

const CRM_STATUS_CONFIG: Record<
  string,
  { label: string; color: string; bg: string; border: string; icon: React.ElementType }
> = {
  lead: { label: 'Lead', color: 'text-fg-2', bg: 'bg-surface-3/60', border: 'border-tint/[0.08]', icon: User },
  interested: { label: 'Interested', color: 'text-success', bg: 'bg-success/10', border: 'border-emerald-500/30', icon: ThumbsUp },
  meeting_booked: { label: 'Meeting Booked', color: 'text-brand', bg: 'bg-brand/10', border: 'border-blue-500/30', icon: CalendarCheck },
  meeting_completed: { label: 'Meeting Completed', color: 'text-brand', bg: 'bg-brand/10', border: 'border-cyan-500/30', icon: CalendarCheck2 },
  won: { label: 'Won', color: 'text-warning', bg: 'bg-warning/10', border: 'border-amber-500/30', icon: Trophy },
  out_of_office: { label: 'Out of Office', color: 'text-brand', bg: 'bg-brand/10', border: 'border-sky-500/30', icon: Plane },
  wrong_person: { label: 'Wrong Person', color: 'text-warning', bg: 'bg-warning/10', border: 'border-orange-500/30', icon: UserX },
  not_interested: { label: 'Not Interested', color: 'text-danger', bg: 'bg-danger/10', border: 'border-rose-500/30', icon: ThumbsDown },
  unsubscribe: { label: 'Unsubscribe', color: 'text-danger', bg: 'bg-danger/10', border: 'border-rose-500/40', icon: MailMinus },
  lost: { label: 'Lost', color: 'text-fg-3', bg: 'bg-surface/60', border: 'border-tint/[0.16]', icon: XCircle },
};

const INTENT_LABELS: Record<string, string> = {
  interested: 'Interested',
  meeting_booked: 'Meeting booked',
  question: 'Question',
  objection: 'Objection',
  out_of_office: 'Out of office',
  not_interested: 'Not interested',
  unsubscribe: 'Unsubscribe',
  wrong_person: 'Wrong person',
  no_longer_at_company: 'No longer at company',
  newsletter_or_system: 'System notice',
  lead: 'Needs review',
};

function intentLabel(value: string | null | undefined): string {
  if (!value) return '';
  return INTENT_LABELS[value] || String(value).replace(/_/g, ' ');
}

function formatRelativeTime(dateString: string): string {
  try {
    const date = new Date(dateString);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMins / 60);
    const diffDays = Math.floor(diffHours / 24);

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays === 1) return 'Yesterday';
    if (diffDays < 7) return `${diffDays}d ago`;
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

function highlightMatch(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q || !text) return text;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="bg-blue-500/25 text-fg rounded px-0.5">{text.slice(idx, idx + q.length)}</mark>
      {text.slice(idx + q.length)}
    </>
  );
}

export function SupabaseUniboxView({
  onActiveThreadChange,
}: {
  onActiveThreadChange?: (threadKey: string | null) => void;
} = {}) {
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  // Latest thread list for the background poll, so marking a thread read doesn't restart its timer.
  const threadsRef = useRef<ThreadSummary[]>([]);
  threadsRef.current = threads;
  const [isLoadingThreads, setIsLoadingThreads] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMoreThreads, setHasMoreThreads] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [totalThreadsCount, setTotalThreadsCount] = useState<number>(0);
  const [serverFolderCounts, setServerFolderCounts] = useState<Record<string, number> | null>(null);
  const [viewCounts, setViewCounts] = useState<{
    needs_attention: number;
    replies: number;
    all: number;
    sent_no_reply: number;
  }>({ needs_attention: 0, replies: 0, all: 0, sent_no_reply: 0 });
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [engineDownSince, setEngineDownSince] = useState<string | null>(null);
  const [pendingPolledThreads, setPendingPolledThreads] = useState<{ count: number; threads: ThreadSummary[] } | null>(null);
  const [accountStatuses, setAccountStatuses] = useState<Array<{
    id: string;
    email: string;
    last_synced_at?: string | null;
    last_sync_error?: string | null;
    last_error?: string | null;
    connection_status?: string | null;
  }>>([]);
  const opportunisticSyncRanRef = useRef(false);

  // Filters & Sorting (persisted per user in localStorage)
  const [primaryView, setPrimaryView] = useState<'needs_attention' | 'replies' | 'all' | 'sent_no_reply'>(() => {
    if (typeof window === 'undefined') return 'replies';
    try {
      const saved = JSON.parse(window.localStorage.getItem('scalepods:unibox:v2:prefs') || '{}');
      return ['needs_attention', 'replies', 'all', 'sent_no_reply'].includes(saved.primaryView)
        ? saved.primaryView
        : 'replies';
    } catch {
      return 'replies';
    }
  });
  const [dateRangeChoice, setDateRangeChoice] = useState<'30d' | '7d' | 'all'>(() => {
    if (typeof window === 'undefined') return '30d';
    try {
      const saved = JSON.parse(window.localStorage.getItem('scalepods:unibox:v2:prefs') || '{}');
      return ['30d', '7d', 'all'].includes(saved.dateRangeChoice) ? saved.dateRangeChoice : '30d';
    } catch {
      return '30d';
    }
  });
  const [density, setDensity] = useState<'comfortable' | 'compact'>(() => {
    if (typeof window === 'undefined') return 'comfortable';
    try {
      const saved = JSON.parse(window.localStorage.getItem('scalepods:unibox:v2:prefs') || '{}');
      return saved.density === 'compact' ? 'compact' : 'comfortable';
    } catch {
      return 'comfortable';
    }
  });
  const [listPaneWidth, setListPaneWidth] = useState<number>(() => {
    if (typeof window === 'undefined') return 340;
    try {
      const saved = JSON.parse(window.localStorage.getItem('scalepods:unibox:v2:prefs') || '{}');
      const w = Number(saved.listPaneWidth);
      return Number.isFinite(w) && w >= 280 && w <= 520 ? w : 340;
    } catch {
      return 340;
    }
  });
  const [mobileRailOpen, setMobileRailOpen] = useState(false);
  const [selectedThreadKeys, setSelectedThreadKeys] = useState<string[]>([]);
  const [showAllMessagesInThread, setShowAllMessagesInThread] = useState(false);
  const [confirmSuppressedSend, setConfirmSuppressedSend] = useState(false);
  const [suppressionBusy, setSuppressionBusy] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [quickActionsOpen, setQuickActionsOpen] = useState(false);
  const [pendingUndoSend, setPendingUndoSend] = useState<{
    bodyText: string;
    forceSend: boolean;
    secondsLeft: number;
  } | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  const [selectedFolder, setSelectedFolder] = useState<string>('all');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'campaign' | 'organic'>(() => {
    if (typeof window === 'undefined') return 'campaign';
    try {
      const saved = JSON.parse(window.localStorage.getItem('scalepods:unibox:v2:prefs') || '{}');
      return ['all', 'campaign', 'organic'].includes(saved.scopeFilter) ? saved.scopeFilter : 'campaign';
    } catch {
      return 'campaign';
    }
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>('all');
  const [selectedAccountId, setSelectedAccountId] = useState<string>('all');
  const [espFilter, setEspFilter] = useState<'all' | 'google' | 'microsoft' | 'other'>('all');
  const [unreadOnlyToggle, setUnreadOnlyToggle] = useState<boolean>(false);
  const [hasAiDraftOnly, setHasAiDraftOnly] = useState<boolean>(false);
  const [starredOnly, setStarredOnly] = useState<boolean>(false);
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'highest_confidence' | 'unread_first'>('newest');
  const [filterPopoverOpen, setFilterPopoverOpen] = useState<boolean>(false);
  const [sortPopoverOpen, setSortPopoverOpen] = useState<boolean>(false);
  const [campaignOptions, setCampaignOptions] = useState<Array<{ id: string; name: string }>>([]);
  const [accountOptions, setAccountOptions] = useState<Array<{ id: string; email: string }>>([]);
  const [starredKeys, setStarredKeys] = useState<string[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem('scalepods:unibox:starred');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const toggleStarThread = (threadKey: string) => {
    setStarredKeys((prev) => {
      const next = prev.includes(threadKey)
        ? prev.filter((k) => k !== threadKey)
        : [...prev, threadKey];
      try {
        window.localStorage.setItem('scalepods:unibox:starred', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const searchParams = useSearchParams();
  // Selected thread & detail (persisted in URL across refreshes)
  const [selectedThreadKey, setSelectedThreadKey] = useState<string | null>(() =>
    searchParams.get('thread')
  );
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(() =>
    searchParams.get('message') || getUrlParam('message')
  );
  const [threadDetailError, setThreadDetailError] = useState<{
    status: number;
    message: string;
  } | null>(null);
  const selectedThreadKeyRef = useRef<string | null>(selectedThreadKey);
  selectedThreadKeyRef.current = selectedThreadKey;
  const threadDetailCacheRef = useRef<
    Map<string, { messages: ThreadMessage[]; context: any; notes: any[] }>
  >(new Map());

  useEffect(() => {
    onActiveThreadChange?.(selectedThreadKey);
    setUrlParams({ thread: selectedThreadKey });
    setReplyCollision(null);
  }, [selectedThreadKey, onActiveThreadChange]);

  useEffect(() => {
    const paramThread = searchParams.get('thread');
    const paramMsg = searchParams.get('message');
    if (paramThread && paramThread !== selectedThreadKeyRef.current) {
      setSelectedThreadKey(paramThread);
    }
    if (paramMsg !== null) {
      setHighlightedMessageId(paramMsg);
    }
  }, [searchParams]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      if (detail.source === 'unibox') return;
      fetchThreads(undefined, true);
    };
    window.addEventListener('scalepods:data-mutated', handler);
    return () => window.removeEventListener('scalepods:data-mutated', handler);
  }, []);
  const [threadMessages, setThreadMessages] = useState<ThreadMessage[]>([]);
  const [threadContext, setThreadContext] = useState<any>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);

  // CRM status & notes editing
  const [isSavingCrm, setIsSavingCrm] = useState(false);
  const [notesDrawerOpen, setNotesDrawerOpen] = useState(false);
  const [notesDraft, setNotesDraft] = useState('');
  const [teamMembers, setTeamMembers] = useState<any[]>([]);
  const [internalNotes, setInternalNotes] = useState<any[]>([]);
  const [internalNoteInput, setInternalNoteInput] = useState('');
  const [isSavingInternalNote, setIsSavingInternalNote] = useState(false);

  // Reply Composer
  const [replyBody, setReplyBody] = useState('');
  const [originalUserDraft, setOriginalUserDraft] = useState<string | null>(null);
  const [isPolishing, setIsPolishing] = useState(false);
  const [isPolishMenuOpen, setIsPolishMenuOpen] = useState(false);
  const [isSendingReply, setIsSendingReply] = useState(false);
  const replySendLockRef = useRef(false);

  // Persist unsaved Unibox reply draft across navigation or expired-session re-auth
  useEffect(() => {
    if (!selectedThreadKey) return;
    try {
      const saved = sessionStorage.getItem(`scalepods_unibox_draft_${selectedThreadKey}`);
      if (saved !== null) {
        setReplyBody(saved);
      }
    } catch {}
  }, [selectedThreadKey]);

  useEffect(() => {
    if (!selectedThreadKey) return;
    try {
      const storageKey = `scalepods_unibox_draft_${selectedThreadKey}`;
      if (replyBody) {
        sessionStorage.setItem(storageKey, replyBody);
      } else {
        sessionStorage.removeItem(storageKey);
      }
    } catch {}
  }, [selectedThreadKey, replyBody]);
  const [replyNotification, setReplyNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [replyCollision, setReplyCollision] = useState<{
    message: string;
    latestMessage: {
      id: string;
      direction: string;
      from_email: string;
      body_preview: string;
      sent_at: string;
      sent_by_name?: string | null;
    } | null;
  } | null>(null);

  // AI Copilot State (default closed on viewports < 1600px so thread pane stays wide)
  const [aiPanelOpen, setAiPanelOpen] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        'scalepods:unibox:v2:prefs',
        JSON.stringify({ primaryView, dateRangeChoice, scopeFilter, density, listPaneWidth })
      );
    } catch {
      // ignore storage errors
    }
  }, [primaryView, dateRangeChoice, scopeFilter, density, listPaneWidth]);

  useEffect(() => {
    setShowAllMessagesInThread(false);
    setConfirmSuppressedSend(false);
  }, [selectedThreadKey]);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth >= 1600) {
      setAiPanelOpen(true);
    }
    fetch('/api/email/workspace/team')
      .then((r) => r.json())
      .then((d) => {
        if (d.success) setTeamMembers(d.members || []);
      })
      .catch(() => {});
    fetch('/api/email/campaigns')
      .then((r) => r.json())
      .then((d) => {
        if (d.success && Array.isArray(d.campaigns)) {
          setCampaignOptions(d.campaigns.map((c: any) => ({ id: c.id, name: c.name })));
        }
      })
      .catch(() => {});
    fetch('/api/email/email-accounts', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (d.success && Array.isArray(d.accounts)) {
          setAccountOptions(d.accounts.map((a: any) => ({ id: a.id, email: a.email })));
          setAccountStatuses(d.accounts);
          const activeAccs = d.accounts.filter((a: any) => a.is_active && a.connection_status !== 'needs_reconnect');
          const syncedTimes = activeAccs
            .map((a: any) => (a.last_synced_at ? new Date(a.last_synced_at).getTime() : 0))
            .filter((t: number) => Number.isFinite(t) && t > 0);
          if (syncedTimes.length > 0) {
            setLastSyncedAt(new Date(Math.max(...syncedTimes)).toISOString());
          }
          const hasStaleAccount = activeAccs.some(
            (a: any) => !a.last_synced_at || Date.now() - new Date(a.last_synced_at).getTime() > 3 * 60_000
          );
          if (hasStaleAccount && !opportunisticSyncRanRef.current) {
            opportunisticSyncRanRef.current = true;
            fetch('/api/email/sync/replies', { method: 'POST' })
              .then((sr) => (sr.ok ? sr.json() : null))
              .then((sd) => {
                if (sd?.success) {
                  setLastSyncedAt(new Date().toISOString());
                  const n = Number(sd.newMessages ?? (Number(sd.repliesFound || 0) + Number(sd.bouncesFound || 0)));
                  if (n > 0) {
                    setSyncNotice(`${n} new repl${n === 1 ? 'y' : 'ies'} synced`);
                    fetchThreads(undefined, true);
                  }
                }
              })
              .catch(() => {});
          }
        }
      })
      .catch(() => {});
    fetch('/api/email/health', { cache: 'no-store' })
      .then((r) => r.json())
      .then((h) => {
        if (h?.status === 'down' && h?.details) {
          setEngineDownSince(h.details.last_seen_at || 'unknown');
        } else {
          setEngineDownSince(null);
        }
      })
      .catch(() => {});
  }, []);
  const [pendingDraft, setPendingDraft] = useState<any>(null);
  const [isLoadingDraft, setIsLoadingDraft] = useState(false);
  const [isGeneratingDraft, setIsGeneratingDraft] = useState(false);
  const [isTriagingThread, setIsTriagingThread] = useState(false);
  const [isBatchTriaging, setIsBatchTriaging] = useState(false);
  const [triageError, setTriageError] = useState<string | null>(null);
  const [selectedTone, setSelectedTone] = useState<'concise' | 'push_for_call' | 'handle_objection'>('concise');
  const [aiPromptInput, setAiPromptInput] = useState('');
  const [copiedDraft, setCopiedDraft] = useState(false);
  const [isToneMenuOpen, setIsToneMenuOpen] = useState(false);
  const [copilotHistory, setCopilotHistory] = useState<Array<{ role: 'user' | 'assistant'; text: string; time: string }>>([]);

  const { query: dateQuery } = useDateRange();
  const buildThreadParams = useCallback(
    (cursorVal?: string | null) => {
      const params = new URLSearchParams();
      params.set('limit', '50');
      params.set('view', primaryView);
      params.set('range', dateRangeChoice);
      if (cursorVal) params.set('cursor', cursorVal);
      if (selectedFolder === 'unread') {
        params.set('unread_only', 'true');
      } else if (selectedFolder === 'assigned_to_me') {
        params.set('assignedToMe', 'true');
      } else if (selectedFolder !== 'all') {
        params.set('crm_status', selectedFolder);
      }
      if (scopeFilter !== 'all') params.set('scope', scopeFilter);
      if (selectedCampaignId !== 'all') params.set('campaign_id', selectedCampaignId);
      if (selectedAccountId !== 'all') params.set('account_id', selectedAccountId);
      if (espFilter !== 'all') params.set('esp_type', espFilter);
      if (unreadOnlyToggle) params.set('unread_only', 'true');
      if (hasAiDraftOnly) params.set('has_ai_draft', 'true');
      if (sortBy !== 'newest') params.set('sort', sortBy);
      if (searchQuery.trim()) params.set('search', searchQuery.trim());
      if (dateRangeChoice !== '30d' && dateRangeChoice !== '7d' && dateRangeChoice !== 'all') {
        new URLSearchParams(dateQuery).forEach((v, k) => params.set(k, v));
      }
      return params;
    },
    [primaryView, dateRangeChoice, selectedFolder, scopeFilter, selectedCampaignId, selectedAccountId, espFilter, unreadOnlyToggle, hasAiDraftOnly, sortBy, searchQuery, dateQuery]
  );

  // 1. Fetch thread summaries (paginated 50/page with server counts & AbortController cleanup)
  const fetchThreads = useCallback(async (signal?: AbortSignal, silent = false) => {
    try {
      if (!silent) setIsLoadingThreads(true);
      const params = buildThreadParams(null);
      const res = await fetch(`/api/email/unibox/threads?${params.toString()}`, { signal });
      const data = await res.json();
      if (data.success) {
        setThreads(data.threads || []);
        setHasMoreThreads(Boolean(data.has_more));
        setNextCursor(data.next_cursor || null);
        setTotalThreadsCount(Number(data.total_threads ?? (data.threads || []).length));
        if (data.folder_counts) setServerFolderCounts(data.folder_counts);
        if (data.view_counts) setViewCounts(data.view_counts);
        // Auto-select first thread on desktop if none selected (via ref so thread clicks never re-trigger fetchThreads)
        if (!selectedThreadKeyRef.current && data.threads?.length > 0 && typeof window !== 'undefined' && window.innerWidth >= 1024) {
          setSelectedThreadKey(data.threads[0].thread_key);
        }
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        console.error('Failed to load threads:', err);
      }
    } finally {
      setIsLoadingThreads(false);
    }
  }, [buildThreadParams]);

  const loadMoreThreads = async () => {
    if (isLoadingMore || !hasMoreThreads || !nextCursor) return;
    try {
      setIsLoadingMore(true);
      const params = buildThreadParams(nextCursor);
      const res = await fetch(`/api/email/unibox/threads?${params.toString()}`);
      const data = await res.json();
      if (data.success) {
        setThreads((prev) => {
          const seen = new Set(prev.map((t) => t.thread_key));
          const extra = (data.threads || []).filter((t: ThreadSummary) => !seen.has(t.thread_key));
          return [...prev, ...extra];
        });
        setHasMoreThreads(Boolean(data.has_more));
        setNextCursor(data.next_cursor || null);
        setTotalThreadsCount(Number(data.total_threads ?? totalThreadsCount));
        if (data.folder_counts) setServerFolderCounts(data.folder_counts);
      }
    } catch (err) {
      console.error('Failed loading more threads:', err);
    } finally {
      setIsLoadingMore(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetchThreads(controller.signal);
    }, searchQuery.trim() ? 300 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [fetchThreads, searchQuery]);

  // 2. Fetch selected thread detail (instant memory cache hit + background refresh)
  const fetchThreadDetail = useCallback(async (key: string) => {
    const cached = threadDetailCacheRef.current.get(key);
    if (cached) {
      setThreadMessages(cached.messages);
      setThreadContext(cached.context);
      setNotesDraft(cached.context?.campaign_lead?.crm_notes || '');
      setInternalNotes(cached.notes);
      setIsLoadingDetail(false);
    } else {
      setIsLoadingDetail(true);
    }

    try {
      const encoded = encodeURIComponent(key);
      const [detailRes, notesRes] = await Promise.all([
        fetch(`/api/email/unibox/threads/${encoded}`),
        fetch(`/api/email/unibox/threads/${encoded}/notes`).catch(() => null),
      ]);
      const data = await detailRes.json();
      const notesJson = notesRes ? await notesRes.json().catch(() => null) : null;
      const nextNotes = notesJson?.success ? notesJson.notes || [] : cached?.notes || [];

      if (detailRes.ok && data.success) {
        setThreadDetailError(null);
        const nextContext = {
          lead: data.lead,
          campaign: data.campaign,
          account: data.account,
          campaign_lead: data.campaign_lead,
          crm_status: data.crm_status || data.campaign_lead?.crm_status || 'lead',
          crm_notes: data.crm_notes ?? data.campaign_lead?.crm_notes ?? '',
          latest_triage: data.latest_triage || null,
          is_active_campaign:
            typeof data.is_active_campaign === 'boolean'
              ? data.is_active_campaign
              : data.campaign?.status === 'active',
          is_campaign_linked:
            typeof data.is_campaign_linked === 'boolean'
              ? data.is_campaign_linked
              : Boolean(data.campaign || data.campaign_lead),
        };
        const nextMessages = data.messages || [];
        threadDetailCacheRef.current.set(key, {
          messages: nextMessages,
          context: nextContext,
          notes: nextNotes,
        });

        if (selectedThreadKeyRef.current === key) {
          setThreadMessages(nextMessages);
          setThreadContext(nextContext);
          setTriageError(null);
          setNotesDraft(data.crm_notes ?? data.campaign_lead?.crm_notes ?? '');
          setInternalNotes(nextNotes);
        }

        // Ensure archived/filtered/off-page deep-linked threads appear in the rail and decrement unread cleanly
        const latestMsg = nextMessages[nextMessages.length - 1];
        let wasUnread = false;
        setThreads((prev) => {
          const exists = prev.some((t) => t.thread_key === key);
          const mapped = prev.map((t) => {
            if (t.thread_key === key && t.unread_count > 0) {
              wasUnread = true;
              return { ...t, unread_count: 0 };
            }
            return t;
          });
          if (exists || !latestMsg) return mapped;
          const syntheticSummary: ThreadSummary = {
            thread_key: key,
            threadKey: key,
            latest_message: {
              id: latestMsg.id,
              direction: latestMsg.direction,
              from_email: latestMsg.from_email,
              to_email: latestMsg.to_email,
              subject: latestMsg.subject || '(No subject)',
              snippet: (latestMsg.body_text || '').slice(0, 140),
              received_at: latestMsg.received_at,
              is_read: true,
            },
            unread_count: 0,
            total_messages: nextMessages.length,
            lead: {
              id: data.lead?.id,
              email: data.lead?.email || latestMsg.from_email,
              name: data.lead?.name || data.lead?.email || latestMsg.from_email,
              first_name: data.lead?.first_name,
              last_name: data.lead?.last_name,
              company: data.lead?.company,
            },
            campaign: data.campaign || null,
            account: data.account || null,
            crm_status: nextContext.crm_status || 'lead',
            crm_notes: nextContext.crm_notes || null,
          };
          return [syntheticSummary, ...mapped];
        });
        setServerFolderCounts((prev) => {
          if (!prev || !wasUnread) return prev;
          return {
            ...prev,
            unread: Math.max(0, Number(prev.unread || 0) - 1),
          };
        });
      } else {
        if (selectedThreadKeyRef.current === key) {
          setThreadMessages([]);
          setThreadContext(null);
          setThreadDetailError({
            status: detailRes.status || 404,
            message:
              detailRes.status === 404
                ? 'This conversation could not be found in the current workspace.'
                : data?.error || 'Could not load conversation.',
          });
        }
      }
    } catch (err) {
      console.error('Failed to load thread detail:', err);
    } finally {
      if (selectedThreadKeyRef.current === key) {
        setIsLoadingDetail(false);
      }
    }
  }, []);

  // Fetch pending AI draft for selected thread
  const fetchAiDraft = useCallback(async (key: string) => {
    try {
      setIsLoadingDraft(true);
      const encoded = encodeURIComponent(key);
      const res = await fetch(`/api/email/unibox/threads/${encoded}/ai-draft`);
      const data = await res.json();
      if (data.success && data.draft) {
        setPendingDraft(data.draft);
      } else {
        setPendingDraft(null);
      }
    } catch (err) {
      console.error('Failed to load AI draft:', err);
      setPendingDraft(null);
    } finally {
      setIsLoadingDraft(false);
    }
  }, []);

  useEffect(() => {
    if (selectedThreadKey) {
      setThreadDetailError(null);
      fetchThreadDetail(selectedThreadKey);
      fetchAiDraft(selectedThreadKey);
    } else {
      setThreadMessages([]);
      setThreadContext(null);
      setThreadDetailError(null);
      setPendingDraft(null);
    }
  }, [selectedThreadKey, fetchThreadDetail, fetchAiDraft]);

  // Scroll deep-linked message (?message=...) into view and highlight it
  useEffect(() => {
    if (!highlightedMessageId || threadMessages.length === 0 || typeof document === 'undefined') return;
    const match = threadMessages.find(
      (m: any) => m.id === highlightedMessageId || m.message_id === highlightedMessageId
    );
    if (!match) return;
    const el = document.querySelector(`[data-message-id="${CSS.escape(match.id)}"]`);
    if (el && typeof el.scrollIntoView === 'function') {
      requestAnimationFrame(() => {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
  }, [highlightedMessageId, threadMessages]);

  // AI draft generators and actions
  const handleGenerateDraft = async (
    tone: 'concise' | 'push_for_call' | 'handle_objection' = selectedTone,
    customInstruction?: string
  ) => {
    if (!selectedThreadKey) return;
    try {
      setIsGeneratingDraft(true);
      const encoded = encodeURIComponent(selectedThreadKey);
      const res = await fetch(`/api/email/unibox/threads/${encoded}/ai-draft`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tone, customInstruction }),
      });
      const data = await res.json();
      if (data.success && data.draft) {
        setPendingDraft(data.draft);
        if (customInstruction) {
          const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          setCopilotHistory((prev) => [
            ...prev,
            { role: 'user', text: customInstruction, time },
            {
              role: 'assistant',
              text: `Draft generated with "${tone}" tone:\n\n"${data.draft.suggested_body || data.draft.reply_body}"`,
              time,
            },
          ]);
          setAiPromptInput('');
        }
      } else if (data.error) {
        setReplyNotification({ type: 'error', message: data.error });
      }
    } catch (err) {
      console.error('Failed to generate draft:', err);
    } finally {
      setIsGeneratingDraft(false);
    }
  };

  const handleInsertDraft = () => {
    const bodyToInsert = pendingDraft?.suggested_body || pendingDraft?.reply_body;
    if (bodyToInsert) {
      setReplyBody(bodyToInsert);
      if (pendingDraft.id) {
        fetch(`/api/email/ai/drafts/${pendingDraft.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'approved' }),
        }).catch(console.error);
      }
    }
  };

  const handleDiscardDraft = () => {
    if (pendingDraft?.id) {
      fetch(`/api/email/ai/drafts/${pendingDraft.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'discarded' }),
      }).catch(console.error);
    }
    setPendingDraft(null);
  };

  const handleCopyDraft = () => {
    const textToCopy = pendingDraft?.suggested_body || pendingDraft?.reply_body;
    if (textToCopy) {
      navigator.clipboard.writeText(textToCopy);
      setCopiedDraft(true);
      setTimeout(() => setCopiedDraft(false), 2000);
    }
  };

  // 3. Trigger Inbound Sync Pass
  const handleSyncNow = async () => {
    try {
      setIsSyncing(true);
      setSyncNotice(null);
      const res = await fetch('/api/email/sync/replies', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.status === 429) {
        setSyncNotice(data.error || 'Wait 20s before syncing again');
        return;
      }
      if (data.success) {
        setLastSyncedAt(new Date().toISOString());
        const newCount = Number(data.newMessages ?? (Number(data.repliesFound || 0) + Number(data.bouncesFound || 0)));
        setSyncNotice(newCount > 0 ? `${newCount} new message${newCount === 1 ? '' : 's'}` : 'Up to date');
        setPendingPolledThreads(null);
        await fetchThreads(undefined, true);
        if (selectedThreadKey) {
          await fetchThreadDetail(selectedThreadKey);
        }
      }
    } catch (err) {
      console.error('Sync failed:', err);
      setSyncNotice('Sync failed');
    } finally {
      setIsSyncing(false);
    }
  };

  // 3b. Visibility-aware background poll (35s) that surfaces an "N new replies" pill instead of jumping the list
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    let inFlight = false;
    let cancelled = false;
    const pollOnce = async () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (inFlight) return;
      inFlight = true;
      try {
        const params = buildThreadParams(null);
        const res = await fetch(`/api/email/unibox/threads?${params.toString()}`, { cache: 'no-store' });
        const data = await res.json().catch(() => null);
        if (cancelled || !data?.success || !Array.isArray(data.threads)) return;
        const incoming: ThreadSummary[] = data.threads;
        const existingMap = new Map(threadsRef.current.map((t) => [t.thread_key, t.latest_message?.id]));
        let newCount = 0;
        for (const t of incoming) {
          const prevMsgId = existingMap.get(t.thread_key);
          if (!prevMsgId || prevMsgId !== t.latest_message?.id) {
            newCount++;
          }
        }
        if (newCount > 0) {
          setPendingPolledThreads({ count: newCount, threads: incoming });
        }
      } catch {
        // ignore background poll errors
      } finally {
        inFlight = false;
      }
    };
    const startPolling = () => {
      if (timer) clearInterval(timer);
      timer = setInterval(pollOnce, 35_000);
    };
    const onVisChange = () => {
      if (document.visibilityState === 'visible') {
        pollOnce();
        startPolling();
      } else if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };
    startPolling();
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisChange);
    };
    // Restarts only when the filters change (buildThreadParams); threads come from threadsRef.
  }, [buildThreadParams]);

  // 4. Update CRM status (optimistic update with clean rollback)
  const handleCrmStatusChange = async (newStatus: string) => {
    if (!selectedThreadKey) return;
    const targetKey = selectedThreadKey;
    const prevStatus =
      threadContext?.crm_status || threadContext?.campaign_lead?.crm_status || 'lead';
    if (prevStatus === newStatus) return;

    const applyStatusLocally = (statusToApply: string) => {
      setThreadContext((prev: any) => {
        if (!prev) return prev;
        const next = {
          ...prev,
          crm_status: statusToApply,
          campaign_lead: prev.campaign_lead
            ? { ...prev.campaign_lead, crm_status: statusToApply }
            : prev.campaign_lead,
        };
        const cached = threadDetailCacheRef.current.get(targetKey);
        if (cached) {
          threadDetailCacheRef.current.set(targetKey, { ...cached, context: next });
        }
        return next;
      });
      setThreads((prev) =>
        prev.map((t) =>
          t.thread_key === targetKey ? { ...t, crm_status: statusToApply } : t
        )
      );
    };

    applyStatusLocally(newStatus);
    setServerFolderCounts((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        [prevStatus]: Math.max(0, Number(prev[prevStatus] || 0) - 1),
        [newStatus]: Number(prev[newStatus] || 0) + 1,
      };
    });

    try {
      setIsSavingCrm(true);
      const res = await fetch(`/api/email/unibox/threads/${encodeURIComponent(targetKey)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ crm_status: newStatus }),
      });
      const data = await res.json();
      if (data.success) {
        const appliedStatus = data.crm_status || newStatus;
        if (appliedStatus !== newStatus) {
          applyStatusLocally(appliedStatus);
        }
        await fetchThreads(undefined, true);
        window.dispatchEvent(
          new CustomEvent('scalepods:data-mutated', {
            detail: { scope: 'leads', source: 'unibox' },
          })
        );
      } else {
        applyStatusLocally(prevStatus);
        setServerFolderCounts((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            [newStatus]: Math.max(0, Number(prev[newStatus] || 0) - 1),
            [prevStatus]: Number(prev[prevStatus] || 0) + 1,
          };
        });
        setReplyNotification({
          type: 'error',
          message: data.error || 'Failed to update CRM status',
        });
      }
    } catch (err) {
      console.error('Failed to update CRM status:', err);
      applyStatusLocally(prevStatus);
      setServerFolderCounts((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          [newStatus]: Math.max(0, Number(prev[newStatus] || 0) - 1),
          [prevStatus]: Number(prev[prevStatus] || 0) + 1,
        };
      });
      setReplyNotification({ type: 'error', message: 'Network error updating CRM status' });
    } finally {
      setIsSavingCrm(false);
    }
  };

  // 4b. Mark thread unread explicitly
  const handleMarkThreadUnread = async () => {
    if (!selectedThreadKey) return;
    try {
      const res = await fetch(`/api/email/unibox/threads/${encodeURIComponent(selectedThreadKey)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_read: false }),
      });
      const data = await res.json();
      if (data.success) {
        let alreadyUnread = false;
        setThreads((prev) =>
          prev.map((t) => {
            if (t.thread_key === selectedThreadKey) {
              alreadyUnread = t.unread_count > 0;
              return { ...t, unread_count: Math.max(1, t.unread_count) };
            }
            return t;
          })
        );
        setServerFolderCounts((prev) => {
          if (!prev || alreadyUnread) return prev;
          return { ...prev, unread: Number(prev.unread || 0) + 1 };
        });
        setReplyNotification({ type: 'success', message: 'Marked thread as unread.' });
      }
    } catch (err) {
      console.error('Failed to mark thread unread:', err);
    }
  };

  // 5. Save CRM notes (supports campaign-linked AND organic threads)
  const handleSaveNotes = async () => {
    if (!selectedThreadKey) return;

    try {
      setIsSavingCrm(true);
      const res = await fetch(`/api/email/unibox/threads/${encodeURIComponent(selectedThreadKey)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ crm_notes: notesDraft }),
      });
      const data = await res.json();
      if (data.success) {
        setThreadContext((prev: any) =>
          prev
            ? {
                ...prev,
                crm_notes: notesDraft,
                campaign_lead: prev.campaign_lead
                  ? { ...prev.campaign_lead, crm_notes: notesDraft }
                  : prev.campaign_lead,
              }
            : prev
        );
      }
    } catch (err) {
      console.error('Failed to save notes:', err);
    } finally {
      setIsSavingCrm(false);
    }
  };

  // 6. Send reply from Unibox (with 5s Undo + suppressed confirm + Reply Collision Guard)
  const handleSendReply = async (forceSend = false, overrideBody?: string) => {
    const bodyToSend = (overrideBody ?? replyBody).trim();
    if (!selectedThreadKey || !bodyToSend || replySendLockRef.current) return;
    if (threadContext?.is_suppressed && !forceSend && !confirmSuppressedSend) {
      setConfirmSuppressedSend(true);
      return;
    }
    replySendLockRef.current = true;
    const sendKey = selectedThreadKey;
    // The undo flow empties the composer before sending; put the text back if the
    // send doesn't go through, so nothing the user wrote is lost.
    const restoreDraft = () => {
      if (selectedThreadKeyRef.current !== sendKey) {
        try {
          sessionStorage.setItem(`scalepods_unibox_draft_${sendKey}`, bodyToSend);
        } catch {}
        return;
      }
      setReplyBody((current) => (current.trim() ? current : bodyToSend));
    };

    try {
      setIsSendingReply(true);
      setReplyNotification(null);
      setConfirmSuppressedSend(false);
      const encoded = encodeURIComponent(selectedThreadKey);
      const expectedLastMessageId =
        threadMessages[threadMessages.length - 1]?.id ||
        threadContext?.latest_message_id ||
        null;
      const res = await fetch(`/api/email/unibox/threads/${encoded}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bodyText: bodyToSend,
          expected_last_message_id: expectedLastMessageId,
          expected_message_count: threadMessages.length,
          ...(forceSend ? { force_send: true } : {}),
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data?.code === 'THREAD_CONFLICT') {
        // Preserve user's unsent draft text while refreshing thread inline
        setReplyCollision({
          message:
            'A teammate (or new inbound message) updated this thread just now. Review the latest message above before sending.',
          latestMessage: data.latest_message || null,
        });
        restoreDraft();
        await fetchThreadDetail(selectedThreadKey);
        await fetchThreads(undefined, true);
        return;
      }

      if (data.success) {
        try {
          sessionStorage.removeItem(`scalepods_unibox_draft_${sendKey}`);
        } catch {}
        if (selectedThreadKeyRef.current === sendKey) {
          setReplyBody((current) => (current.trim() === bodyToSend ? '' : current));
          setOriginalUserDraft(null);
        }
        setReplyCollision(null);
        setReplyNotification({ type: 'success', message: 'Reply sent successfully' });
        await fetchThreadDetail(selectedThreadKey);
        await fetchThreads(undefined, true);
        window.dispatchEvent(
          new CustomEvent('scalepods:data-mutated', {
            detail: { scope: 'unibox_reply', source: 'unibox' },
          })
        );
        setTimeout(() => setReplyNotification(null), 4000);
      } else {
        restoreDraft();
        setReplyNotification({ type: 'error', message: data.error || "Your reply wasn't sent. Your text is still in the box." });
      }
    } catch (err: any) {
      restoreDraft();
      setReplyNotification({ type: 'error', message: err.message || "Your reply wasn't sent. Your text is still in the box." });
    } finally {
      replySendLockRef.current = false;
      setIsSendingReply(false);
    }
  };

  const cancelUndoSend = useCallback(() => {
    if (undoTimerRef.current) {
      clearInterval(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    setPendingUndoSend((prev) => {
      if (prev) setReplyBody(prev.bodyText);
      return null;
    });
  }, []);

  const scheduleSendWithUndo = (forceSend = false) => {
    const bodyToSend = replyBody.trim();
    if (!selectedThreadKey || !bodyToSend || isSendingReply || pendingUndoSend) return;
    if (threadContext?.is_suppressed && !forceSend && !confirmSuppressedSend) {
      setConfirmSuppressedSend(true);
      return;
    }
    setConfirmSuppressedSend(false);
    setReplyBody('');
    setPendingUndoSend({ bodyText: bodyToSend, forceSend, secondsLeft: 5 });
    let secs = 5;
    if (undoTimerRef.current) clearInterval(undoTimerRef.current);
    undoTimerRef.current = setInterval(() => {
      secs -= 1;
      if (secs <= 0) {
        if (undoTimerRef.current) {
          clearInterval(undoTimerRef.current);
          undoTimerRef.current = null;
        }
        setPendingUndoSend(null);
        void handleSendReply(forceSend, bodyToSend);
      } else {
        setPendingUndoSend((prev) => (prev ? { ...prev, secondsLeft: secs } : null));
      }
    }, 1000);
  };

  const handleAddToSuppressionList = async () => {
    const leadEmail = threadContext?.lead?.email;
    if (!leadEmail || suppressionBusy) return;
    setSuppressionBusy(true);
    try {
      const res = await fetch('/api/email/blocklist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          value: leadEmail,
          type: 'email',
          reason: 'manual_unibox_opt_out',
          source: 'manual',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success !== false) {
        setThreadContext((prev: any) =>
          prev ? { ...prev, is_suppressed: true, suppression_reason: 'manual_unibox_opt_out' } : prev
        );
        setReplyNotification({ type: 'success', message: `${leadEmail} added to suppression list` });
        await handleCrmStatusChange('unsubscribe');
      } else {
        setReplyNotification({ type: 'error', message: data.error || 'Failed to suppress lead' });
      }
    } catch {
      setReplyNotification({ type: 'error', message: 'Network error adding to suppression list' });
    } finally {
      setSuppressionBusy(false);
    }
  };

  const handleBulkAction = async (
    action: 'mark_read' | 'archive' | 'set_interested'
  ) => {
    if (selectedThreadKeys.length === 0) return;
    const keys = [...selectedThreadKeys];
    const prevThreads = [...threads];

    // Optimistic update
    if (action === 'mark_read') {
      setThreads((prev) =>
        prev.map((t) => (keys.includes(t.thread_key) ? { ...t, unread_count: 0 } : t))
      );
    } else if (action === 'archive') {
      setThreads((prev) => prev.filter((t) => !keys.includes(t.thread_key)));
    } else if (action === 'set_interested') {
      setThreads((prev) =>
        prev.map((t) => (keys.includes(t.thread_key) ? { ...t, crm_status: 'interested' } : t))
      );
    }
    setSelectedThreadKeys([]);

    try {
      await Promise.all(
        keys.map((k) =>
          fetch(`/api/email/unibox/threads/${encodeURIComponent(k)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(
              action === 'mark_read'
                ? { is_read: true }
                : action === 'archive'
                ? { crm_status: 'lost' }
                : { crm_status: 'interested' }
            ),
          })
        )
      );
      await fetchThreads(undefined, true);
    } catch {
      setThreads(prevThreads);
      setReplyNotification({ type: 'error', message: 'Bulk update failed — rolled back' });
    }
  };

  const handlePolishDraft = async (mode: 'polish' | 'formalize' | 'elaborate' | 'shorten') => {
    const trimmed = replyBody.trim();
    if (!trimmed || isPolishing) return;

    try {
      setIsPolishing(true);
      setIsPolishMenuOpen(false);
      setReplyNotification(null);
      if (originalUserDraft === null) {
        setOriginalUserDraft(replyBody);
      }
      const res = await fetch('/api/email/unibox/polish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          draftText: trimmed,
          mode,
          threadKey: selectedThreadKey || undefined,
        }),
      });
      const data = await res.json();
      if (data.success && data.polishedText) {
        setReplyBody(data.polishedText);
      } else {
        setReplyNotification({ type: 'error', message: data.error || 'Failed to polish draft' });
      }
    } catch (err: any) {
      setReplyNotification({ type: 'error', message: err?.message || 'Error polishing draft' });
    } finally {
      setIsPolishing(false);
    }
  };

  const handleRevertToOriginal = () => {
    if (originalUserDraft !== null) {
      setReplyBody(originalUserDraft);
      setOriginalUserDraft(null);
    }
  };

  const handleAnalyzeThread = async (force = false) => {
    if (!selectedThreadKey) return;
    setIsTriagingThread(true);
    setTriageError(null);
    try {
      const res = await fetch('/api/email/unibox/triage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ threadKey: selectedThreadKey, force }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setTriageError(data.error || 'Unable to triage thread');
        return;
      }

      const triage = data.triage;
      const updatedStatus = data.updated_crm_status;

      setThreadContext((prev: any) => {
        if (!prev) return prev;
        const next = {
          ...prev,
          latest_triage: triage,
          campaign_lead:
            updatedStatus && prev.campaign_lead
              ? { ...prev.campaign_lead, crm_status: updatedStatus }
              : prev.campaign_lead,
        };
        const cached = threadDetailCacheRef.current.get(selectedThreadKey);
        if (cached) {
          threadDetailCacheRef.current.set(selectedThreadKey, { ...cached, context: next });
        }
        return next;
      });

      setThreads((prev) =>
        prev.map((t) =>
          t.thread_key === selectedThreadKey
            ? {
                ...t,
                detected_intent: triage.detected_intent,
                ai_confidence: triage.ai_confidence,
                urgency_score: triage.urgency_score,
                classifier_model: triage.classifier_model,
                triaged_at: triage.triaged_at,
                crm_status: updatedStatus || t.crm_status,
              }
            : t
        )
      );
    } catch {
      setTriageError('Network error while analyzing thread');
    } finally {
      setIsTriagingThread(false);
    }
  };

  const handleBatchTriageUntriaged = async () => {
    setIsBatchTriaging(true);
    try {
      const res = await fetch('/api/email/unibox/triage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'untriaged_batch', limit: 50 }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setReplyNotification({
          type: 'success',
          message:
            data.triaged > 0
              ? `Sorted ${data.triaged} campaign repl${data.triaged === 1 ? 'y' : 'ies'} with AI.`
              : data.message || 'All campaign replies are already triaged.',
        });
        fetchThreads(undefined, true);
      } else {
        setReplyNotification({ type: 'error', message: data.error || 'Batch triage failed' });
      }
    } catch {
      setReplyNotification({ type: 'error', message: 'Network error during batch triage' });
    } finally {
      setIsBatchTriaging(false);
    }
  };

  // Counts for status filters (prefers accurate DB RPC totals when available)
  const folderCounts = useMemo(() => {
    if (serverFolderCounts) {
      return serverFolderCounts;
    }
    const counts: Record<string, number> = {
      all: threads.length,
      unread: threads.filter((t) => t.unread_count > 0).length,
    };
    for (const key of Object.keys(CRM_STATUS_CONFIG)) {
      counts[key] = threads.filter((t) => t.crm_status === key).length;
    }
    return counts;
  }, [serverFolderCounts, threads]);

  const activeFilterCount =
    (selectedCampaignId !== 'all' ? 1 : 0) +
    (selectedAccountId !== 'all' ? 1 : 0) +
    (espFilter !== 'all' ? 1 : 0) +
    (unreadOnlyToggle ? 1 : 0) +
    (hasAiDraftOnly ? 1 : 0) +
    (starredOnly ? 1 : 0);

  const displayedThreads = useMemo(() => {
    const filtered = threads.filter((t) => {
      if (espFilter !== 'all' && (t.lead?.esp_type || 'other') !== espFilter) return false;
      if (unreadOnlyToggle && t.unread_count <= 0) return false;
      if (hasAiDraftOnly && !t.has_ai_draft) return false;
      if (starredOnly && !starredKeys.includes(t.thread_key)) return false;
      return true;
    });

    return filtered.sort((a, b) => {
      if (sortBy === 'oldest') {
        return (
          new Date(a.latest_message.received_at).getTime() -
          new Date(b.latest_message.received_at).getTime()
        );
      }
      if (sortBy === 'highest_confidence') {
        const diff = (b.ai_confidence ?? -1) - (a.ai_confidence ?? -1);
        if (diff !== 0) return diff;
      }
      if (sortBy === 'unread_first') {
        const aUnread = a.unread_count > 0 ? 1 : 0;
        const bUnread = b.unread_count > 0 ? 1 : 0;
        if (bUnread !== aUnread) return bUnread - aUnread;
      }
      return (
        new Date(b.latest_message.received_at).getTime() -
        new Date(a.latest_message.received_at).getTime()
      );
    });
  }, [threads, espFilter, unreadOnlyToggle, hasAiDraftOnly, starredOnly, starredKeys, sortBy]);

  // Keyboard navigation shortcuts (j/k move, Enter open, r reply, e archive, Shift+U mark unread, / search, ? help)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        setShowShortcutsModal(false);
        setMobileRailOpen(false);
        return;
      }
      if (isTyping) return;

      if (e.key === '?') {
        e.preventDefault();
        setShowShortcutsModal((v) => !v);
      } else if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'j' || e.key === 'k') {
        if (displayedThreads.length === 0) return;
        e.preventDefault();
        const curIdx = displayedThreads.findIndex((t) => t.thread_key === selectedThreadKey);
        const nextIdx =
          e.key === 'j'
            ? Math.min(displayedThreads.length - 1, curIdx + 1)
            : Math.max(0, curIdx <= 0 ? 0 : curIdx - 1);
        setSelectedThreadKey(displayedThreads[nextIdx].thread_key);
      } else if (e.key === 'Enter' && !selectedThreadKey && displayedThreads.length > 0) {
        e.preventDefault();
        setSelectedThreadKey(displayedThreads[0].thread_key);
      } else if (e.key === 'r' && selectedThreadKey) {
        e.preventDefault();
        composerRef.current?.focus();
      } else if (e.key === 'e' && selectedThreadKey) {
        e.preventDefault();
        void handleCrmStatusChange('lost');
      } else if (e.shiftKey && (e.key === 'U' || e.key === 'u') && selectedThreadKey) {
        e.preventDefault();
        void handleMarkThreadUnread();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [displayedThreads, selectedThreadKey]);

  const clearAllFilters = () => {
    setPrimaryView('replies');
    setDateRangeChoice('30d');
    setScopeFilter('campaign');
    setSelectedFolder('all');
    setSelectedCampaignId('all');
    setSelectedAccountId('all');
    setEspFilter('all');
    setUnreadOnlyToggle(false);
    setHasAiDraftOnly(false);
    setStarredOnly(false);
    setSearchQuery('');
    setSortBy('newest');
  };

  return (
    <div className="h-[calc(100vh-80px)] flex flex-col bg-canvas rounded-xl border border-line overflow-hidden text-fg">
      <div className="sr-only" aria-live="polite">
        {pendingPolledThreads ? `${pendingPolledThreads.count} new replies available` : syncNotice || ''}
      </div>
      {engineDownSince !== null && (
        <div className="px-4 py-2 bg-rose-500/10 border-b border-rose-500/30 text-xs text-danger flex items-center justify-between gap-2">
          <span>
            Automatic reply sync hasn&apos;t run since{' '}
            {engineDownSince === 'unknown' ? 'unknown time' : new Date(engineDownSince).toLocaleString()}.
          </span>
          <button
            type="button"
            onClick={handleSyncNow}
            disabled={isSyncing}
            className="px-2.5 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 text-[11px] font-semibold transition-colors"
          >
            {isSyncing ? 'Syncing...' : 'Sync now'}
          </button>
        </div>
      )}
      {/* Main 3-Pane View */}
      <div className="flex-1 flex overflow-hidden">
        {/* ========================================================= */}
        {/* PANE 1: LEFT STATUS & FOLDER FILTER RAIL (210px)          */}
        {/* ========================================================= */}
        <aside className="hidden lg:flex w-[56px] xl:w-[204px] bg-surface border-r border-line flex-col shrink-0 transition-all">
          {/* Top Bar: Title + Sync Action */}
          <div
            data-guide="email-unibox-ai"
            className="p-2.5 xl:p-3 border-b border-line space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Inbox className="w-4 h-4 text-brand shrink-0" />
                <h2 className="hidden xl:block text-xs font-medium text-fg truncate">Unibox</h2>
              </div>
              <div className="hidden xl:flex items-center gap-1 shrink-0">
                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      title="Per-inbox sync status"
                      aria-label="Per-inbox sync status"
                      className="p-1 rounded text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors"
                    >
                      <Info className="w-3.5 h-3.5" />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent align="start" sideOffset={6} className="w-72 p-3 space-y-2">
                    <div className="text-xs font-semibold text-fg border-b border-line pb-1.5">
                      Connected Inboxes ({accountStatuses.length})
                    </div>
                    <div className="max-h-56 overflow-y-auto space-y-2">
                      {accountStatuses.length === 0 ? (
                        <p className="text-[11px] text-fg-3">No active inboxes</p>
                      ) : (
                        accountStatuses.map((acc) => {
                          const needsReconn = acc.connection_status === 'needs_reconnect';
                          const err = acc.last_sync_error || acc.last_error;
                          return (
                            <div key={acc.id} className="text-[11px] space-y-0.5 border-b border-line/50 pb-1.5 last:border-b-0">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-medium text-fg truncate">{acc.email}</span>
                                <span className={`text-[10px] shrink-0 ${needsReconn ? 'text-warning' : 'text-fg-3'} tabular-nums`}>
                                  {needsReconn
                                    ? 'Needs reconnect'
                                    : acc.last_synced_at
                                    ? formatRelativeTime(acc.last_synced_at)
                                    : 'Never'}
                                </span>
                              </div>
                              {err && <p className="text-[10px] text-danger truncate">{err}</p>}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </PopoverContent>
                </Popover>
                <ScalePodsTooltip content="Check for new replies now (you can do this every 20 seconds)" side="right">
                  <button
                    type="button"
                    onClick={handleSyncNow}
                    disabled={isSyncing}
                    aria-label="Sync inboxes now"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-surface-2 border border-line text-fg-2 hover:text-fg transition-colors disabled:opacity-50 shrink-0"
                  >
                    {isSyncing ? (
                      <ScalePodsSignalRadar size={13} fast className="text-brand" />
                    ) : (
                      <RefreshCw className="w-3 h-3" />
                    )}
                    <span>Sync now</span>
                  </button>
                </ScalePodsTooltip>
              </div>
            </div>
            <div className="hidden xl:flex items-center justify-between text-[10px] text-fg-3 tabular-nums">
              <span>
                {lastSyncedAt
                  ? `Last synced ${formatRelativeTime(lastSyncedAt)}`
                  : 'Not synced yet'}
              </span>
              {syncNotice && <span className="text-brand truncate max-w-[100px]">{syncNotice}</span>}
            </div>
          </div>

          {/* Folder Filter Nav */}
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            <button
              onClick={() => setSelectedFolder('all')}
              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                selectedFolder === 'all'
                  ? 'bg-blue-600/10 text-brand border border-blue-500/20'
                  : 'text-fg-3 hover:text-fg hover:bg-surface'
              }`}
            >
              <div className="flex items-center gap-2">
                <Inbox className="w-3.5 h-3.5" />
                <span>All Inboxes</span>
              </div>
              <span className="text-[10px] font-mono opacity-80">{folderCounts.all || 0}</span>
            </button>

            <button
              onClick={() => setSelectedFolder('unread')}
              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                selectedFolder === 'unread'
                  ? 'bg-blue-600/10 text-brand border border-blue-500/20'
                  : 'text-fg-3 hover:text-fg hover:bg-surface'
              }`}
            >
              <div className="flex items-center gap-2">
                <div className="w-2 h-2 rounded-full bg-blue-500" />
                <span>Unread</span>
              </div>
              <span className="text-[10px] font-mono text-brand">{folderCounts.unread || 0}</span>
            </button>

            <button
              onClick={() => setSelectedFolder('assigned_to_me')}
              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                selectedFolder === 'assigned_to_me'
                  ? 'bg-blue-600/10 text-brand border border-blue-500/20'
                  : 'text-fg-3 hover:text-fg hover:bg-surface'
              }`}
            >
              <div className="flex items-center gap-2">
                <User className="w-3.5 h-3.5 text-success" />
                <span>Assigned to Me</span>
              </div>
            </button>

            <div className="pt-2 pb-1 px-2.5 text-[11.5px] font-medium text-fg-3 r">
              Lead CRM Status
            </div>

            {Object.entries(CRM_STATUS_CONFIG).map(([statusKey, config]) => {
              const Icon = config.icon;
              const count = folderCounts[statusKey] || 0;
              const isSelected = selectedFolder === statusKey;

              return (
                <button
                  key={statusKey}
                  onClick={() => setSelectedFolder(statusKey)}
                  className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    isSelected
                      ? 'bg-blue-600/10 text-brand border border-blue-500/20'
                      : 'text-fg-3 hover:text-fg hover:bg-surface'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <Icon className={`w-3.5 h-3.5 ${config.color}`} />
                    <span className="truncate">{config.label}</span>
                  </div>
                  {count > 0 && (
                    <span className="text-[10px] font-mono px-1 rounded bg-surface-3 text-fg-2">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </aside>

        {/* ========================================================= */}
        {/* PANE 2: MIDDLE THREAD LIST (330px on lg, full on mobile)  */}
        {/* ========================================================= */}
        <section
          style={{ ['--list-w' as any]: `${listPaneWidth}px` }}
          className={`${selectedThreadKey ? 'hidden md:flex' : 'flex'} w-full md:w-[var(--list-w)] min-w-0 bg-surface border-r border-line flex-col shrink-0 relative`}
        >
          {/* Mobile/Tablet Sync + View Header */}
          <div className="border-b border-line px-3 py-2 flex items-center justify-between gap-2 bg-surface">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setMobileRailOpen((v) => !v)}
                className="lg:hidden px-2 py-1 rounded-md border border-line bg-surface-2 text-[11px] text-fg-2"
              >
                Folders
              </button>
              <div className="inline-flex rounded-md border border-line bg-canvas p-0.5">
                {(
                  [
                    { id: '30d', label: '30d' },
                    { id: '7d', label: '7d' },
                    { id: 'all', label: 'All time' },
                  ] as const
                ).map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setDateRangeChoice(d.id)}
                    className={`px-2 py-0.5 rounded text-[10.5px] font-medium transition-colors ${
                      dateRangeChoice === d.id
                        ? 'bg-blue-600/20 text-brand'
                        : 'text-fg-3 hover:text-fg'
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setDensity((d) => (d === 'compact' ? 'comfortable' : 'compact'))}
                title={`Switch to ${density === 'compact' ? 'comfortable' : 'compact'} density`}
                className="px-2 py-1 rounded-md border border-line bg-surface-2 text-[10.5px] text-fg-3 hover:text-fg"
              >
                {density === 'compact' ? 'Compact' : 'Comfort'}
              </button>
              <button
                type="button"
                onClick={() => setShowShortcutsModal(true)}
                title="Keyboard shortcuts (?)"
                className="px-1.5 py-1 rounded-md border border-line bg-surface-2 text-[10.5px] font-mono text-fg-3 hover:text-fg"
              >
                ?
              </button>
            </div>
          </div>

          {/* Primary Segmented View Control */}
          <div className="grid grid-cols-4 gap-1 px-2.5 py-2 border-b border-line bg-canvas/50">
            {(
              [
                { id: 'needs_attention', label: 'Attention', count: viewCounts.needs_attention, help: 'Conversations worth your time now: unread replies, replies with an AI draft waiting, and people marked Interested or Meeting booked.' },
                { id: 'replies', label: 'Replies', count: viewCounts.replies, help: 'Every conversation where the person has written back at least once.' },
                { id: 'all', label: 'All mail', count: viewCounts.all, help: 'Every conversation, including ones with no reply yet.' },
                { id: 'sent_no_reply', label: 'Sent', count: viewCounts.sent_no_reply, help: 'Emails you sent that have not had a reply yet.' },
              ] as const
            ).map((v) => (
              <ScalePodsTooltip key={v.id} content={v.help} side="bottom">
              <button
                type="button"
                onClick={() => setPrimaryView(v.id)}
                className={`px-1.5 py-1 rounded-md text-[10.5px] font-medium transition-colors flex items-center justify-center gap-1 truncate ${
                  primaryView === v.id
                    ? 'bg-blue-600/20 text-brand border border-blue-500/40'
                    : 'text-fg-3 hover:text-fg hover:bg-surface-2 border border-transparent'
                }`}
              >
                <span className="truncate">{v.label}</span>
                <span className="text-[9.5px] font-mono opacity-80 tabular-nums">{v.count}</span>
              </button>
              </ScalePodsTooltip>
            ))}
          </div>
          {/* Channel Tab + Quick Filter/Sort Controls */}
          <div className="flex items-center justify-between border-b border-line bg-surface px-3 pt-2 pb-1.5 gap-2">
            <button className="flex items-center gap-1.5 pb-1 text-xs font-semibold text-fg border-b-2 border-blue-500">
              <Mail className="w-3.5 h-3.5 text-brand" />
              <span>Email</span>
            </button>
            <div className="flex items-center gap-1.5">
              {/* Batch Triage Campaign Untriaged Replies */}
              <button
                type="button"
                onClick={handleBatchTriageUntriaged}
                disabled={isBatchTriaging}
                title="Use AI to sort campaign replies that have no label yet"
                className="px-2 py-1 rounded-md border border-emerald-500/30 bg-success/10 hover:bg-success/10 text-success text-[10px] font-medium inline-flex items-center gap-1 transition-colors disabled:opacity-50"
              >
                {isBatchTriaging ? (
                  <ScalePodsMicroLoader variant="pulse" size={11} className="text-success" />
                ) : (
                  <Sparkles className="w-2.5 h-2.5 text-success" />
                )}
                <span className="hidden xl:inline">Triage</span>
              </button>
              {/* Filter Popover */}
              <Popover open={filterPopoverOpen} onOpenChange={setFilterPopoverOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className={`px-2 py-1 rounded-md border text-[11px] font-medium inline-flex items-center gap-1 transition-colors ${
                      activeFilterCount > 0
                        ? 'bg-blue-600/15 border-blue-500/40 text-brand'
                        : 'bg-surface-2 border-line hover:border-tint/[0.16] text-fg-2'
                    }`}
                  >
                    <SlidersHorizontal className="w-3 h-3" />
                    <span>Filter</span>
                    {activeFilterCount > 0 && (
                      <span className="px-1 rounded-full bg-blue-500 text-white text-[9px] font-mono tabular-nums">
                        {activeFilterCount}
                      </span>
                    )}
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" sideOffset={6} className="w-72 p-3 space-y-3">
                  <div className="flex items-center justify-between border-b border-tint/[0.08] pb-2">
                    <span className="text-xs font-semibold text-fg">Filter Conversations</span>
                    {activeFilterCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCampaignId('all');
                          setSelectedAccountId('all');
                          setEspFilter('all');
                          setUnreadOnlyToggle(false);
                          setHasAiDraftOnly(false);
                          setStarredOnly(false);
                        }}
                        className="text-[11px] text-brand hover:text-brand font-medium"
                      >
                        Reset
                      </button>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11.5px] font-medium r text-fg-3">
                      Campaign
                    </label>
                    <Select
                      value={selectedCampaignId}
                      onValueChange={setSelectedCampaignId}
                      options={[
                        { value: 'all', label: 'All Campaigns' },
                        ...campaignOptions.map((c) => ({ value: c.id, label: c.name })),
                      ]}
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11.5px] font-medium r text-fg-3">
                      Sending Inbox
                    </label>
                    <Select
                      value={selectedAccountId}
                      onValueChange={setSelectedAccountId}
                      options={[
                        { value: 'all', label: 'All Sending Inboxes' },
                        ...accountOptions.map((a) => ({ value: a.id, label: a.email })),
                      ]}
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11.5px] font-medium r text-fg-3">
                      Lead ESP
                    </label>
                    <Select
                      value={espFilter}
                      onValueChange={(v) => setEspFilter(v as any)}
                      options={[
                        { value: 'all', label: 'All Providers' },
                        { value: 'google', label: 'Google Workspace' },
                        { value: 'microsoft', label: 'Microsoft 365' },
                        { value: 'other', label: 'Other / Custom SMTP' },
                      ]}
                    />
                  </div>

                  <div className="space-y-1.5 pt-1 border-t border-tint/[0.08]">
                    {[
                      { label: 'Unread only', checked: unreadOnlyToggle, toggle: () => setUnreadOnlyToggle((v) => !v) },
                      { label: 'Has an AI draft ready', checked: hasAiDraftOnly, toggle: () => setHasAiDraftOnly((v) => !v) },
                      { label: 'Starred only', checked: starredOnly, toggle: () => setStarredOnly((v) => !v) },
                    ].map((t) => (
                      <button
                        key={t.label}
                        type="button"
                        onClick={t.toggle}
                        className={`w-full px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors ${
                          t.checked ? 'bg-blue-600/15 text-fg font-medium' : 'text-fg-2 hover:bg-surface-2'
                        }`}
                      >
                        <span>{t.label}</span>
                        {t.checked && <Check className="w-3.5 h-3.5 text-brand" />}
                      </button>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>

              {/* Sort Popover */}
              <Popover open={sortPopoverOpen} onOpenChange={setSortPopoverOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="px-2 py-1 rounded-md bg-surface-2 border border-line hover:border-tint/[0.16] text-[11px] font-medium text-fg-2 inline-flex items-center gap-1 transition-colors"
                  >
                    <ArrowUpDown className="w-3 h-3 text-fg-3" />
                    <span>Sort</span>
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" sideOffset={6} className="w-52 p-1.5 space-y-0.5">
                  {[
                    { value: 'newest', label: 'Newest first' },
                    { value: 'oldest', label: 'Oldest first' },
                    { value: 'highest_confidence', label: 'Most confident AI sort first' },
                    { value: 'unread_first', label: 'Unread first' },
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setSortBy(opt.value as any);
                        setSortPopoverOpen(false);
                      }}
                      className={`w-full px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors ${
                        sortBy === opt.value
                          ? 'bg-blue-600/15 text-fg font-medium'
                          : 'text-fg-2 hover:bg-surface-2'
                      }`}
                    >
                      <span>{opt.label}</span>
                      {sortBy === opt.value && <Check className="w-3.5 h-3.5 text-brand" />}
                    </button>
                  ))}
                </PopoverContent>
              </Popover>
            </div>
          </div>

          {/* Scope Pill Bar (All / Campaign Leads / Other) */}
          <div className="flex items-center gap-1 px-3 py-1.5 border-b border-line bg-surface">
            {[
              { value: 'all', label: 'All' },
              { value: 'campaign', label: 'Campaign leads' },
              { value: 'organic', label: 'Other' },
            ].map((sc) => (
              <button
                key={sc.value}
                type="button"
                onClick={() => setScopeFilter(sc.value as 'all' | 'campaign' | 'organic')}
                className={`px-2 py-1 rounded-md text-[10px] font-medium transition-colors whitespace-nowrap ${
                  scopeFilter === sc.value
                    ? 'bg-blue-600/20 text-brand border border-blue-500/40'
                    : 'text-fg-3 hover:text-fg hover:bg-surface-2 border border-transparent'
                }`}
              >
                {sc.label}
              </button>
            ))}
          </div>

          {/* Search Bar + Active Filters Summary */}
          <div className="p-3 border-b border-line space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-fg-3 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                ref={searchInputRef}
                type="text"
                placeholder="Search prospect, subject, campaign, body... (/)"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-canvas border border-line rounded-lg text-fg placeholder-fg-3 focus:outline-none focus:border-blue-500"
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-fg-3 tabular-nums gap-2">
              <span className="truncate">
                {primaryView === 'needs_attention'
                  ? 'Needs attention'
                  : primaryView === 'replies'
                  ? 'Replies'
                  : primaryView === 'sent_no_reply'
                  ? 'Sent, no reply'
                  : 'All mail'}{' '}
                · {dateRangeChoice === '30d' ? 'Last 30 days' : dateRangeChoice === '7d' ? 'Last 7 days' : 'All time'} ·{' '}
                {displayedThreads.length} thread{displayedThreads.length === 1 ? '' : 's'}
              </span>
              {(activeFilterCount > 0 || searchQuery || selectedFolder !== 'all' || primaryView !== 'replies' || dateRangeChoice !== '30d') && (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="text-brand hover:underline font-medium shrink-0"
                >
                  Clear filters
                </button>
              )}
            </div>
          </div>

          {/* Bulk Actions Bar */}
          {selectedThreadKeys.length > 0 && (
            <div className="px-3 py-2 bg-blue-600/10 border-b border-blue-500/30 flex items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold text-brand tabular-nums">
                {selectedThreadKeys.length} selected
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleBulkAction('mark_read')}
                  className="px-2 py-0.5 rounded bg-surface border border-line text-fg hover:text-brand"
                >
                  Mark read
                </button>
                <button
                  type="button"
                  onClick={() => handleBulkAction('set_interested')}
                  className="px-2 py-0.5 rounded bg-surface border border-line text-success"
                >
                  Interested
                </button>
                <button
                  type="button"
                  onClick={() => handleBulkAction('archive')}
                  className="px-2 py-0.5 rounded bg-surface border border-line text-fg-3 hover:text-fg"
                >
                  Archive
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedThreadKeys([])}
                  className="p-0.5 text-fg-3 hover:text-fg"
                  aria-label="Clear selection"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Thread Cards List */}
          <div className="flex-1 overflow-y-auto divide-y divide-line/50">
            {pendingPolledThreads && pendingPolledThreads.count > 0 && (
              <div className="sticky top-0 z-10 p-2 bg-surface/95 backdrop-blur-xs border-b border-line flex justify-center">
                <button
                  type="button"
                  onClick={() => {
                    setThreads(pendingPolledThreads.threads);
                    setPendingPolledThreads(null);
                  }}
                  className="px-3 py-1 rounded-full bg-blue-600/20 border border-blue-500/40 text-[11px] font-semibold text-brand hover:bg-blue-600/30 transition-colors tabular-nums"
                >
                  {pendingPolledThreads.count} new repl{pendingPolledThreads.count === 1 ? 'y' : 'ies'}
                </button>
              </div>
            )}
            {isLoadingThreads ? (
              <div className="p-3 space-y-2">
                {Array.from({ length: 7 }).map((_, i) => (
                  <div key={i} className="p-3 rounded-lg bg-surface-2/60 border border-tint/[0.05] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <SkeletonBlock className="h-3.5 w-32" />
                      <SkeletonBlock className="h-3 w-12" />
                    </div>
                    <SkeletonBlock className="h-3 w-48" />
                    <SkeletonBlock className="h-2.5 w-full" />
                  </div>
                ))}
              </div>
            ) : displayedThreads.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <ScalePodsEmptyEmblem size={44} icon={<Inbox className="w-5 h-5 text-fg-3" />} />
                <div className="space-y-1">
                  {scopeFilter === 'organic' &&
                  accountStatuses.length > 0 &&
                  accountStatuses.every((a: any) => a.sync_scope === 'campaign_only') ? (
                    <>
                      <p className="text-xs text-fg font-medium">
                        This workspace stores campaign conversations only
                      </p>
                      <p className="text-[11px] text-fg-3 leading-relaxed">
                        This workspace stores campaign conversations only. You can change this in Email accounts.
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="text-xs text-fg font-medium">No replies match these filters</p>
                      <p className="text-[11px] text-fg-3 leading-relaxed">
                        Replies appear here automatically.{' '}
                        {lastSyncedAt ? `Last synced ${formatRelativeTime(lastSyncedAt)}.` : 'Not synced yet.'}
                      </p>
                    </>
                  )}
                </div>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={handleSyncNow}
                    disabled={isSyncing}
                    className="px-2.5 py-1 rounded-md bg-blue-600/20 border border-blue-500/30 text-[11px] font-medium text-brand hover:bg-blue-600/30"
                  >
                    {isSyncing ? 'Syncing...' : 'Sync now'}
                  </button>
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="px-2.5 py-1 rounded-md bg-surface-2 border border-line text-[11px] font-medium text-fg-2 hover:text-fg"
                  >
                    Clear filters
                  </button>
                </div>
              </div>
            ) : (
              displayedThreads.map((t) => {
                const isSelected = selectedThreadKey === t.thread_key;
                const isChecked = selectedThreadKeys.includes(t.thread_key);
                const statusConfig = CRM_STATUS_CONFIG[t.crm_status] || CRM_STATUS_CONFIG.lead;
                const leadName = t.lead.name || t.lead.email || 'Prospect';
                const avatarStyle = getAvatarColor(leadName);
                const isStarred = starredKeys.includes(t.thread_key);
                const displaySnippet = t.last_inbound_message?.snippet
                  ? t.last_inbound_message.snippet
                  : t.latest_message.direction === 'outbound'
                  ? `You: ${t.latest_message.snippet || ''}`
                  : t.latest_message.snippet || 'No preview available';
                const showMeaningfulStatus =
                  t.crm_status && t.crm_status !== 'lead' && t.crm_status !== 'unsubscribe';
                const isUnsubscribed = t.lead_status === 'unsubscribed' || t.crm_status === 'unsubscribe';

                return (
                  <div
                    key={t.thread_key}
                    onClick={() => setSelectedThreadKey(t.thread_key)}
                    className={`${density === 'compact' ? 'px-3 py-2' : 'p-3'} cursor-pointer transition-colors relative flex items-start gap-2.5 ${
                      isSelected
                        ? 'bg-surface-2 border-l-2 border-l-blue-500'
                        : 'hover:bg-surface-2'
                    }`}
                  >
                    <button
                      type="button"
                      aria-label={`Select ${leadName}`}
                      aria-pressed={isChecked}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedThreadKeys((prev) =>
                          prev.includes(t.thread_key)
                            ? prev.filter((k) => k !== t.thread_key)
                            : [...prev, t.thread_key]
                        );
                      }}
                      className={`mt-1 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                        isChecked
                          ? 'bg-blue-600 border-blue-500 text-white'
                          : 'border-line bg-canvas hover:border-fg-3'
                      }`}
                    >
                      {isChecked && <Check className="w-2.5 h-2.5" />}
                    </button>

                    {/* Initial Avatar */}
                    <div className={`${density === 'compact' ? 'w-7 h-7' : 'w-8 h-8'} rounded-full flex items-center justify-center font-bold text-xs shrink-0 border ${avatarStyle.bg} ${avatarStyle.text} ${avatarStyle.border}`}>
                      {leadName.charAt(0).toUpperCase()}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-1.5 mb-0.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {t.unread_count > 0 && (
                            <span className="w-2 h-2 rounded-full bg-blue-500 shrink-0" />
                          )}
                          <span className={`text-xs truncate ${t.unread_count > 0 ? 'font-bold text-fg' : 'font-medium text-fg-2'}`}>
                            {highlightMatch(leadName, searchQuery)}
                          </span>
                          {t.lead.company && density !== 'compact' && (
                            <span className="text-[10.5px] text-fg-3 truncate max-w-[90px]">
                              · {highlightMatch(t.lead.company, searchQuery)}
                            </span>
                          )}
                          {isStarred && (
                            <Star className="w-3 h-3 text-warning fill-warning shrink-0" />
                          )}
                        </div>
                        <span
                          title={new Date(t.latest_message.received_at).toLocaleString()}
                          className="text-[10px] text-fg-3 shrink-0 tabular-nums"
                        >
                          {formatRelativeTime(t.latest_message.received_at)}
                        </span>
                      </div>

                      <p className={`text-xs truncate mb-0.5 ${t.unread_count > 0 ? 'text-fg font-semibold' : 'text-fg-3'}`}>
                        {highlightMatch(t.latest_message.subject || 'No Subject', searchQuery)}
                      </p>

                      <p className="text-[11px] text-fg-3 line-clamp-1 mb-1">
                        {highlightMatch(displaySnippet, searchQuery)}
                      </p>

                      {(showMeaningfulStatus || t.has_ai_draft || t.assigned_to_user_id || isUnsubscribed || t.account_needs_reconnect) && (
                        <div className="flex flex-wrap items-center justify-between gap-1 text-[10px]">
                          <div className="flex flex-wrap items-center gap-1 min-w-0">
                            {showMeaningfulStatus && (
                              <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium border ${statusConfig.bg} ${statusConfig.color} ${statusConfig.border}`}>
                                {React.createElement(statusConfig.icon, { className: 'w-3 h-3 shrink-0' })}
                                <span>{statusConfig.label}</span>
                              </span>
                            )}
                            {isUnsubscribed && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-danger/10 text-danger border border-rose-500/35">
                                Unsubscribed
                              </span>
                            )}
                            {t.has_ai_draft && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-brand/10 text-brand border border-blue-500/30">
                                <Sparkles className="w-2.5 h-2.5" />
                                AI draft ready
                              </span>
                            )}
                            {t.account_needs_reconnect && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-warning/10 text-warning border border-amber-500/35">
                                Needs reconnect
                              </span>
                            )}
                            {t.assigned_to_user_id && (
                              <span
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] bg-surface-2 border border-tint/[0.08] text-fg-2 max-w-[120px] truncate"
                                title={`Assigned to ${t.assigned_to_name || t.assigned_to_email || 'Teammate'}`}
                              >
                                <span className="truncate">Assigned to {t.assigned_to_name || t.assigned_to_email}</span>
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            {hasMoreThreads && (
              <div className="p-3 bg-surface border-t border-line text-center space-y-1.5">
                <div className="text-[10px] text-fg-3 tabular-nums">
                  Loaded {threads.length} of {totalThreadsCount.toLocaleString()} threads
                </div>
                <button
                  type="button"
                  onClick={loadMoreThreads}
                  disabled={isLoadingMore}
                  className="w-full py-1.5 px-3 rounded-lg bg-surface-2 hover:bg-surface-3 border border-line text-xs font-medium text-brand transition-colors disabled:opacity-50"
                >
                  {isLoadingMore ? 'Loading more threads...' : 'Load More Threads'}
                </button>
              </div>
            )}
          </div>
          {/* Resizable Pane Handle (desktop) */}
          <div
            role="separator"
            aria-orientation="vertical"
            title="Drag to resize thread list"
            onMouseDown={(e) => {
              e.preventDefault();
              const startX = e.clientX;
              const startW = listPaneWidth;
              const onMove = (ev: MouseEvent) => {
                const nextW = Math.min(520, Math.max(280, startW + (ev.clientX - startX)));
                setListPaneWidth(nextW);
              };
              const onUp = () => {
                window.removeEventListener('mousemove', onMove);
                window.removeEventListener('mouseup', onUp);
              };
              window.addEventListener('mousemove', onMove);
              window.addEventListener('mouseup', onUp);
            }}
            className="hidden md:block absolute right-0 top-0 bottom-0 w-1 cursor-col-resize hover:bg-blue-500/40 transition-colors z-20"
          />
        </section>

        {/* ========================================================= */}
        {/* PANE 3: RIGHT CONVERSATION & REPLY COMPOSER PANE          */}
        {/* ========================================================= */}
        <main className={`${selectedThreadKey ? 'flex' : 'hidden md:flex'} flex-1 min-w-0 bg-canvas flex-col overflow-hidden`}>
          {selectedThreadKey && threadContext ? (
            <>
              {/* Sticky Conversation Header */}
              <header className="px-3.5 py-3 bg-surface border-b border-line flex flex-wrap items-center justify-between gap-2.5 shrink-0 min-w-0">
                <div className="flex items-center gap-2.5 min-w-0 flex-1 basis-[220px]">
                  <button
                    type="button"
                    onClick={() => setSelectedThreadKey(null)}
                    aria-label="Back to Threads"
                    className="lg:hidden px-2.5 py-1 rounded-lg bg-surface-2 border border-line text-xs text-fg hover:text-fg shrink-0"
                  >
                    &larr; Back to Threads
                  </button>
                  {(() => {
                    const leadDisplayName = threadContext.lead?.name || threadContext.lead?.email || 'Prospect';
                    const avatarStyle = getAvatarColor(leadDisplayName);
                    return (
                      <div className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs shrink-0 border ${avatarStyle.bg} ${avatarStyle.text} ${avatarStyle.border}`}>
                        {leadDisplayName.charAt(0).toUpperCase()}
                      </div>
                    );
                  })()}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <h3 className="text-sm font-semibold text-fg truncate max-w-[240px]">
                        {threadContext.lead?.name || threadContext.lead?.email}
                      </h3>
                      <button title="View lead details" aria-label="View lead details" className="text-fg-3 hover:text-fg-2 shrink-0">
                        <Info className="w-3.5 h-3.5" />
                      </button>
                      {threadContext.lead?.company && (
                        <span className="text-xs text-fg-3 flex items-center gap-1 truncate max-w-[160px]">
                          <Building2 className="w-3 h-3 text-fg-3 shrink-0" />
                          <span className="truncate">{threadContext.lead.company}</span>
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right Header Actions: Assignee, CRM Status Select, Notes */}
                <div className="flex flex-wrap items-center gap-1.5 min-w-0 shrink-0">
                  <div className="w-36 min-w-0 hidden sm:block">
                    <Select
                      value={threadContext.campaign_lead?.assigned_to_user_id || ''}
                      onValueChange={async (val) => {
                        if (!selectedThreadKey) return;
                        const res = await fetch(
                          `/api/email/unibox/threads/${encodeURIComponent(selectedThreadKey)}/assign`,
                          {
                            method: 'PATCH',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ assigned_to_user_id: val || null }),
                          }
                        );
                        if (res.ok) {
                          setThreadContext((prev: any) =>
                            prev
                              ? {
                                  ...prev,
                                  campaign_lead: {
                                    ...prev.campaign_lead,
                                    assigned_to_user_id: val || null,
                                  },
                                }
                              : prev
                          );
                          fetchThreads(undefined, true);
                        }
                      }}
                      options={[
                        { value: '', label: 'Unassigned' },
                        ...teamMembers.map((m) => ({ value: m.user_id, label: m.email })),
                      ]}
                    />
                  </div>
                  <div className="relative flex items-center">
                    {(() => {
                      const activeCrmStatus =
                        threadContext.crm_status || threadContext.campaign_lead?.crm_status || 'lead';
                      const curCfg = CRM_STATUS_CONFIG[activeCrmStatus] || CRM_STATUS_CONFIG.lead;
                      return (
                        <Select
                          value={activeCrmStatus}
                          disabled={isSavingCrm}
                          onValueChange={(val) => handleCrmStatusChange(val)}
                          align="right"
                          triggerClassName={`px-3 py-1 text-xs font-semibold rounded-full border cursor-pointer disabled:opacity-50 transition-colors flex items-center gap-1.5 whitespace-nowrap ${curCfg.bg} ${curCfg.color} ${curCfg.border}`}
                          options={Object.entries(CRM_STATUS_CONFIG).map(([k, cfg]) => ({
                            value: k,
                            label: cfg.label,
                          }))}
                        />
                      );
                    })()}
                  </div>

                  <ScalePodsTooltip content="Mark as Unread" side="bottom">
                    <button
                      type="button"
                      onClick={handleMarkThreadUnread}
                      aria-label="Mark as Unread"
                      title="Mark as Unread"
                      className="p-1.5 rounded-lg border border-line text-fg-3 hover:text-brand hover:border-blue-500/40 transition-colors bg-canvas"
                    >
                      <Mail className="w-3.5 h-3.5" />
                    </button>
                  </ScalePodsTooltip>

                  <button
                    type="button"
                    onClick={() => selectedThreadKey && toggleStarThread(selectedThreadKey)}
                    aria-label={selectedThreadKey && starredKeys.includes(selectedThreadKey) ? 'Unstar thread' : 'Star thread'}
                    title={selectedThreadKey && starredKeys.includes(selectedThreadKey) ? 'Unstar thread' : 'Star thread'}
                    className={`p-1.5 rounded-lg border transition-all duration-150 active:scale-95 bg-canvas ${
                      selectedThreadKey && starredKeys.includes(selectedThreadKey)
                        ? 'border-amber-500/40 text-warning'
                        : 'border-line text-fg-3 hover:text-warning hover:border-amber-500/40'
                    }`}
                  >
                    <Star
                      className={`w-3.5 h-3.5 transition-transform duration-150 ${
                        selectedThreadKey && starredKeys.includes(selectedThreadKey)
                          ? 'fill-warning sp-star-pop'
                          : 'hover:scale-110'
                      }`}
                    />
                  </button>

                  <button
                    title="More options"
                    className="p-1.5 rounded-lg border border-line text-fg-3 hover:text-fg transition-colors bg-canvas"
                  >
                    <MoreHorizontal className="w-3.5 h-3.5" />
                  </button>

                  <button
                    onClick={() => setNotesDrawerOpen(!notesDrawerOpen)}
                    className={`px-2 py-1 text-xs font-medium rounded-lg border transition-colors flex items-center gap-1 whitespace-nowrap ${
                      notesDrawerOpen || threadContext.campaign_lead?.crm_notes
                        ? 'bg-blue-600/10 border-blue-500/30 text-brand'
                        : 'bg-surface-2 border-line text-fg-3 hover:text-fg'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5 shrink-0" />
                    <span>Notes</span>
                    {notesDrawerOpen ? <ChevronUp className="w-3 h-3 shrink-0" /> : <ChevronDown className="w-3 h-3 shrink-0" />}
                  </button>

                  <ScalePodsTooltip content="Toggle Reply Agent drafting & prospect intelligence panel" side="bottom">
                    <button
                      onClick={() => setAiPanelOpen(!aiPanelOpen)}
                      className={`px-2 py-1 text-xs font-medium rounded-lg border transition-colors flex items-center gap-1 whitespace-nowrap ${
                        aiPanelOpen
                          ? 'bg-blue-600/15 border-blue-500/40 text-brand'
                          : 'bg-surface-2 border-line text-fg-3 hover:text-fg'
                      }`}
                    >
                      <Sparkles className="w-3.5 h-3.5 text-brand shrink-0" />
                      <span>AI Copilot</span>
                    </button>
                  </ScalePodsTooltip>
                </div>
              </header>

              {/* Sub-Header Metadata Bar: From, To, Campaign */}
              <div className="px-4 py-2 bg-surface border-b border-tint/[0.08] text-[11px] text-fg-3 flex flex-wrap items-center justify-between gap-2 min-w-0">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 min-w-0">
                  <div className="min-w-0 truncate max-w-xs">
                    <span className="text-fg-3">From: </span>
                    <span className="text-fg">{threadContext.lead?.email}</span>
                  </div>
                  <div className="min-w-0 truncate max-w-xs">
                    <span className="text-fg-3">To: </span>
                    <span className="text-brand">{threadContext.account?.email || 'Assigned Inbox'}</span>
                  </div>
                </div>
                {threadContext.campaign?.name && (
                  <div className="text-xs text-fg-3 whitespace-nowrap">
                    <span>Campaign: </span>
                    <span className="text-fg-2 font-medium">{threadContext.campaign.name}</span>
                  </div>
                )}
              </div>

              {/* Collapsible CRM Notes & Internal Team Notes Drawer */}
              {notesDrawerOpen && (
                <div className="p-3 bg-surface border-b border-line flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-fg-2">Lead CRM Notes</span>
                    <button
                      onClick={handleSaveNotes}
                      disabled={isSavingCrm}
                      className="px-2 py-0.5 text-[11px] rounded bg-brand-solid hover:bg-brand-solid-hover text-white font-medium disabled:opacity-50"
                    >
                      {isSavingCrm ? 'Saving...' : 'Save Notes'}
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    value={notesDraft}
                    onChange={(e) => setNotesDraft(e.target.value)}
                    placeholder="Add qualitative notes, objection info, or deal context..."
                    className="w-full p-2 text-xs bg-canvas border border-line rounded-lg text-fg placeholder-fg-4 focus:outline-none focus:border-blue-500"
                  />

                  <div className="pt-2 border-t border-line space-y-2">
                    <div className="text-[11px] font-semibold text-warning">
                      Internal Team Notes (Never sent to prospect)
                    </div>
                    {internalNotes.length > 0 && (
                      <div className="space-y-1.5 max-h-28 overflow-y-auto">
                        {internalNotes.map((n) => (
                          <div
                            key={n.id}
                            className="p-2 rounded-lg bg-warning/10 border border-amber-500/30 text-xs text-warning"
                          >
                            <div className="text-[10px] text-warning/80 font-mono mb-0.5">
                              {n.author_email} · {new Date(n.created_at).toLocaleString()}
                            </div>
                            <div>{n.body}</div>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={internalNoteInput}
                        onChange={(e) => setInternalNoteInput(e.target.value)}
                        placeholder="Leave an internal note for teammates..."
                        className="flex-1 px-2.5 py-1.5 rounded-lg bg-canvas border border-amber-500/30 text-xs text-fg focus:outline-none focus:border-amber-400"
                      />
                      <button
                        type="button"
                        disabled={isSavingInternalNote || !internalNoteInput.trim() || !selectedThreadKey}
                        onClick={async () => {
                          if (!selectedThreadKey || !internalNoteInput.trim()) return;
                          setIsSavingInternalNote(true);
                          try {
                            const res = await fetch(
                              `/api/email/unibox/threads/${encodeURIComponent(selectedThreadKey)}/notes`,
                              {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ body: internalNoteInput.trim() }),
                              }
                            );
                            const data = await res.json();
                            if (data.success && data.note) {
                              setInternalNotes((prev) => [...prev, data.note]);
                              setInternalNoteInput('');
                            }
                          } finally {
                            setIsSavingInternalNote(false);
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs font-medium text-white disabled:opacity-50"
                      >
                        Add Note
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Message Thread History */}
              <div className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-6 space-y-4 min-w-0">
                {threadContext.is_suppressed && (
                  <div className="p-3 rounded-xl border border-rose-500/35 bg-danger/10 text-xs text-danger flex items-center justify-between gap-2">
                    <span>This lead unsubscribed{threadContext.suppression_reason ? ` (${threadContext.suppression_reason})` : ''}. Sending replies is blocked unless explicitly confirmed.</span>
                  </div>
                )}
                {!threadContext.is_suppressed &&
                  (threadContext.latest_triage?.detected_intent === 'unsubscribe' ||
                    threadContext.latest_triage?.detected_intent === 'not_interested') && (
                    <div className="p-3 rounded-xl border border-amber-500/35 bg-warning/10 text-xs text-warning flex flex-wrap items-center justify-between gap-2">
                      <span>AI classified this reply as an opt-out ({threadContext.latest_triage.detected_intent}).</span>
                      <button
                        type="button"
                        disabled={suppressionBusy}
                        onClick={handleAddToSuppressionList}
                        className="px-2.5 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-[11px] font-semibold text-warning transition-colors"
                      >
                        {suppressionBusy ? 'Adding...' : 'Add to suppression list'}
                      </button>
                    </div>
                  )}
                {isLoadingDetail ? (
                  <div className="py-16 flex items-center justify-center">
                    <ScalePodsOrbitalLoader
                      size="md"
                      label="Loading conversation..."
                      className="text-brand"
                    />
                  </div>
                ) : (
                  <>
                    {threadMessages.length > 3 && !showAllMessagesInThread && (
                      <div className="flex justify-center">
                        <button
                          type="button"
                          onClick={() => setShowAllMessagesInThread(true)}
                          className="px-3 py-1 rounded-full bg-surface-2 border border-line text-[11px] font-medium text-fg-2 hover:text-fg transition-colors"
                        >
                          Show {threadMessages.length - 3} earlier message{threadMessages.length - 3 === 1 ? '' : 's'}
                        </button>
                      </div>
                    )}
                    {(threadMessages.length > 3 && !showAllMessagesInThread
                      ? threadMessages.slice(-3)
                      : threadMessages
                    ).map((msg) => {
                      const isInbound = msg.direction === 'inbound';
                      const isHighlighted = Boolean(
                        highlightedMessageId &&
                          (msg.id === highlightedMessageId ||
                            (msg as any).message_id === highlightedMessageId)
                      );

                      return (
                        <div
                          key={msg.id}
                          data-message-id={msg.id}
                          className={`w-full rounded-xl p-4 border transition-all overflow-hidden ${
                            isHighlighted
                              ? 'ring-2 ring-brand/60 border-brand bg-brand/[0.05]'
                              : isInbound
                              ? 'bg-surface border-tint/[0.08]'
                              : 'bg-surface-2/60 border-tint/[0.08]'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-3 border-b border-tint/[0.06] min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs min-w-0">
                              <span className={`px-1.5 py-0.5 rounded text-[11px] font-medium shrink-0 ${
                                isInbound ? 'bg-success/10 text-success border border-emerald-500/20' : 'bg-brand/10 text-brand border border-blue-500/20'
                              }`}>
                                {isInbound ? 'Prospect' : 'You'}
                              </span>
                              <span className="font-medium text-fg truncate max-w-[240px] sm:max-w-none">
                                {msg.from_email}
                              </span>
                              <span className="text-[11px] text-fg-3 truncate">
                                to {msg.to_email}
                              </span>
                              {!isInbound && (
                                <span className="px-1.5 py-0.5 rounded text-[10px] bg-surface border border-line text-fg-3">
                                  {(msg as any).delivery_status || 'sent'}
                                </span>
                              )}
                            </div>
                            <span
                              title={new Date(msg.received_at).toLocaleString()}
                              className="text-[11px] text-fg-3 tabular-nums shrink-0"
                            >
                              {new Date(msg.received_at).toLocaleString(undefined, {
                                month: 'short',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>

                          {msg.subject && (
                            <div className="text-xs font-semibold text-fg-2 mb-2">
                              {msg.subject}
                            </div>
                          )}

                          <UniboxMessageBody
                            bodyHtml={msg.body_html}
                            bodyText={msg.body_text}
                            direction={msg.direction}
                          />
                        </div>
                      );
                    })}
                  </>
                )}
              </div>

              {/* Bottom Reply Composer */}
              <div className="p-4 bg-surface border-t border-line shrink-0 space-y-3">
                {replyCollision && (
                  <div
                    role="alert"
                    className="p-3 rounded-xl border border-amber-500/40 bg-warning/10 text-warning space-y-2"
                  >
                    <div className="flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-warning shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="text-xs font-semibold text-warning">
                          Reply Collision Guard
                        </div>
                        <p className="text-[11px] text-warning/90 leading-relaxed">
                          {replyCollision.message}
                        </p>
                        {replyCollision.latestMessage?.body_preview && (
                          <p className="text-[11px] text-fg bg-canvas/70 border border-amber-500/20 rounded-lg px-2.5 py-1.5 truncate">
                            <span className="font-semibold text-warning mr-1.5">
                              {replyCollision.latestMessage.sent_by_name ||
                                replyCollision.latestMessage.from_email}:
                            </span>
                            {replyCollision.latestMessage.body_preview}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setReplyCollision(null)}
                        className="px-2.5 py-1 rounded-lg bg-surface-2 border border-tint/[0.1] text-[11px] font-medium text-fg hover:text-fg"
                      >
                        Dismiss &amp; Edit
                      </button>
                      <button
                        type="button"
                        disabled={isSendingReply}
                        onClick={() => handleSendReply(true)}
                        className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-[11px] font-semibold text-white disabled:opacity-50"
                      >
                        Send Anyway
                      </button>
                    </div>
                  </div>
                )}

                {replyNotification && (
                  <div
                    className={`p-2.5 rounded-lg border text-xs flex items-center justify-between ${
                      replyNotification.type === 'success'
                        ? 'bg-success/10 border-emerald-500/30 text-success'
                        : 'bg-danger/10 border-rose-500/30 text-danger'
                    }`}
                  >
                    <span>{replyNotification.message}</span>
                  </div>
                )}

                {/* AI Draft Banner in Composer */}
                {pendingDraft && (
                  <div className="p-3 rounded-lg border border-blue-500/30 bg-surface flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="p-1 rounded bg-blue-500/20 text-brand">
                          <Sparkles className="w-3.5 h-3.5" />
                        </span>
                        <span className="text-xs font-semibold text-fg">AI Copilot Draft Ready</span>
                        {pendingDraft.detected_intent && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono uppercase bg-success/10 text-success border border-emerald-500/30">
                            {intentLabel(pendingDraft.detected_intent)}
                            {typeof pendingDraft.confidence_score === 'number'
                              ? ` · ${(pendingDraft.confidence_score * 100).toFixed(0)}% confidence`
                              : ''}
                          </span>
                        )}
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-brand/10 text-brand border border-blue-500/25">
                          {pendingDraft.classifier_model || 'AI'}
                        </span>
                        {pendingDraft.draft_model && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-surface text-fg-2 border border-tint/[0.08]">
                            Draft: {pendingDraft.draft_model}
                          </span>
                        )}
                        <span className="text-[10px] text-fg-3 font-mono">
                          Tone: {pendingDraft.tone || selectedTone}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={handleInsertDraft}
                          className="px-2.5 py-1 rounded bg-brand-solid hover:bg-brand-solid-hover text-white text-[11px] font-medium flex items-center gap-1 transition-colors shadow-sm"
                        >
                          <CornerDownLeft className="w-3 h-3" />
                          <span>Insert Draft</span>
                        </button>
                        <button
                          onClick={() => handleGenerateDraft(selectedTone)}
                          disabled={isGeneratingDraft}
                          className="p-1 rounded text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors"
                          aria-label="Regenerate draft"
                          title="Regenerate draft"
                        >
                          {isGeneratingDraft ? (
                            <ScalePodsMicroLoader variant="orbit" size={14} className="text-brand" />
                          ) : (
                            <RefreshCw className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          onClick={handleDiscardDraft}
                          className="p-1 rounded text-fg-3 hover:text-danger hover:bg-surface-2 transition-colors"
                          aria-label="Discard draft"
                          title="Discard draft"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="text-xs text-fg-2 font-sans line-clamp-2 italic bg-canvas p-2 rounded border border-line">
                      "{pendingDraft.suggested_body || pendingDraft.reply_body}"
                    </p>
                  </div>
                )}

                {threadContext.account_needs_reconnect && (
                  <div className="p-2.5 rounded-lg border border-amber-500/35 bg-warning/10 text-xs text-warning">
                    Sending inbox {threadContext.account?.email} needs reconnect before replies can be delivered.
                  </div>
                )}

                {confirmSuppressedSend && (
                  <div className="p-2.5 rounded-lg border border-rose-500/35 bg-danger/10 text-xs text-danger flex flex-wrap items-center justify-between gap-2">
                    <span>This lead unsubscribed. Send anyway?</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setConfirmSuppressedSend(false)}
                        className="px-2 py-1 rounded bg-surface border border-line text-fg-2 text-[11px]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => scheduleSendWithUndo(true)}
                        className="px-2 py-1 rounded bg-danger/20 border border-rose-500/40 text-danger text-[11px] font-semibold"
                      >
                        Confirm Send
                      </button>
                    </div>
                  </div>
                )}

                {pendingUndoSend && (
                  <div className="p-2.5 rounded-lg border border-blue-500/35 bg-blue-600/10 text-xs text-fg flex items-center justify-between gap-2">
                    <span className="tabular-nums">Sending in {pendingUndoSend.secondsLeft}s...</span>
                    <button
                      type="button"
                      onClick={cancelUndoSend}
                      className="px-2.5 py-1 rounded bg-surface border border-line text-brand font-semibold text-[11px]"
                    >
                      Undo
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-3">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <Mail className="w-3.5 h-3.5 text-brand shrink-0" />
                    <span className="whitespace-nowrap">Replying via:</span>
                    <strong className="text-fg font-mono truncate">{threadContext.account?.email || 'Assigned Inbox'}</strong>
                  </span>
                  <span className="text-[11px] text-fg-3 whitespace-nowrap">Press Ctrl+Enter to send</span>
                </div>

                <div className="relative">
                  <textarea
                    ref={composerRef}
                    rows={4}
                    value={replyBody}
                    onChange={(e) => {
                      const val = e.target.value;
                      setReplyBody(val);
                      if (!val.trim()) setOriginalUserDraft(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                        e.preventDefault();
                        scheduleSendWithUndo();
                      }
                    }}
                    placeholder={`Reply to ${threadContext.lead?.email}...`}
                    className="w-full p-3 text-xs bg-surface-2 border border-line rounded-lg text-fg placeholder-fg-3 focus:outline-none focus:border-blue-500 resize-none font-sans"
                  />
                </div>

                <div
                  className={`flex items-center justify-between gap-2 flex-wrap ${
                    aiPanelOpen ? 'pb-20 xl:pb-0' : 'pb-20'
                  }`}
                >
                  <div className="flex items-center gap-2 flex-wrap">
                    {/* AI Quick Draft Selector */}
                    <div className="relative shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setIsPolishMenuOpen(false);
                          setIsToneMenuOpen(!isToneMenuOpen);
                        }}
                        disabled={isGeneratingDraft}
                        className="px-2.5 py-1.5 rounded-lg border border-blue-500/30 bg-blue-600/10 hover:bg-blue-600/20 text-brand text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-50"
                      >
                        {isGeneratingDraft ? (
                          <ScalePodsMicroLoader variant="pulse" size={14} className="text-brand shrink-0" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5 text-brand shrink-0" />
                        )}
                        <span>{isGeneratingDraft ? 'Drafting...' : 'AI Draft'}</span>
                        <ChevronDown className="w-3 h-3 text-brand shrink-0" />
                      </button>

                      {isToneMenuOpen && (
                        <div className="absolute left-0 bottom-full mb-1 w-52 rounded-xl bg-surface border border-line shadow-2xl py-1 z-30 text-xs">
                          <div className="px-3 py-1 text-[11.5px] font-medium text-fg-3 r">
                            Choose Tone & Style
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedTone('concise');
                              setIsToneMenuOpen(false);
                              handleGenerateDraft('concise');
                            }}
                            className="w-full text-left px-3 py-1.5 hover:bg-surface-2 flex items-center justify-between text-fg"
                          >
                            <div>
                              <div className="font-medium text-fg">Concise</div>
                              <div className="text-[10px] text-fg-3">Direct, professional, 2-3 sentences</div>
                            </div>
                            {selectedTone === 'concise' && <Check className="w-3.5 h-3.5 text-brand" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedTone('push_for_call');
                              setIsToneMenuOpen(false);
                              handleGenerateDraft('push_for_call');
                            }}
                            className="w-full text-left px-3 py-1.5 hover:bg-surface-2 flex items-center justify-between text-fg"
                          >
                            <div>
                              <div className="font-medium text-fg">Push for Call</div>
                              <div className="text-[10px] text-fg-3">Propose time + calendar link</div>
                            </div>
                            {selectedTone === 'push_for_call' && <Check className="w-3.5 h-3.5 text-brand" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedTone('handle_objection');
                              setIsToneMenuOpen(false);
                              handleGenerateDraft('handle_objection');
                            }}
                            className="w-full text-left px-3 py-1.5 hover:bg-surface-2 flex items-center justify-between text-fg"
                          >
                            <div>
                              <div className="font-medium text-fg">Handle Objection</div>
                              <div className="text-[10px] text-fg-3">Empathic, value-driven pivot</div>
                            </div>
                            {selectedTone === 'handle_objection' && <Check className="w-3.5 h-3.5 text-brand" />}
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Gmail-Style Polish / Refine Toolbar */}
                    <div className="relative shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setIsToneMenuOpen(false);
                          setIsPolishMenuOpen((prev) => !prev);
                        }}
                        disabled={isPolishing || !replyBody.trim()}
                        className="px-2.5 py-1.5 rounded-lg border border-tint/[0.08] bg-surface-2 hover:border-tint/[0.16] text-fg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                        title="Polish or refine your typed draft"
                      >
                        {isPolishing ? (
                          <ScalePodsMicroLoader variant="tick" size={14} className="text-success shrink-0" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5 text-success shrink-0" />
                        )}
                        <span>{isPolishing ? 'Polishing...' : 'Polish'}</span>
                        <ChevronDown className="w-3 h-3 text-fg-3 shrink-0" />
                      </button>

                      {isPolishMenuOpen && (
                        <div className="absolute left-0 bottom-full mb-1 w-48 rounded-xl bg-surface border border-tint/[0.08] shadow-2xl py-1 z-30 text-xs">
                          <div className="px-3 py-1 text-[11.5px] font-medium text-fg-3 r">
                            Refine Draft
                          </div>
                          {(['polish', 'formalize', 'elaborate', 'shorten'] as const).map((mode) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => handlePolishDraft(mode)}
                              className="w-full text-left px-3 py-1.5 hover:bg-surface-2 text-fg capitalize flex items-center justify-between"
                            >
                              <span>{mode}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {originalUserDraft !== null && (
                      <button
                        type="button"
                        onClick={handleRevertToOriginal}
                        className="px-2.5 py-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-warning text-xs font-medium whitespace-nowrap transition-colors"
                      >
                        Revert to original
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => scheduleSendWithUndo(false)}
                    disabled={isSendingReply || !replyBody.trim() || Boolean(pendingUndoSend)}
                    className="group/send px-4 py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isSendingReply ? (
                      <ScalePodsMicroLoader variant="orbit" size={14} className="text-fg shrink-0" />
                    ) : (
                      <Send className="w-3.5 h-3.5 shrink-0 transition-transform duration-150 ease-out group-hover/send:translate-x-0.5 group-hover/send:-translate-y-0.5" />
                    )}
                    <span>{isSendingReply ? 'Sending...' : 'Send Reply'}</span>
                  </button>
                </div>
              </div>
            </>
          ) : selectedThreadKey && isLoadingDetail ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8">
              <ScalePodsOrbitalLoader
                size="md"
                label="Loading conversation..."
                className="text-brand"
              />
            </div>
          ) : selectedThreadKey && threadDetailError ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3 text-fg-3">
              <ScalePodsEmptyEmblem size={48} icon={<AlertCircle className="w-5 h-5 text-warning" />} />
              <h4 className="text-sm font-semibold text-fg">
                {threadDetailError.status === 404 ? 'Conversation not found' : 'Unable to open thread'}
              </h4>
              <p className="text-xs text-fg-3 max-w-sm leading-relaxed">
                {threadDetailError.message}
              </p>
              <button
                type="button"
                onClick={() => {
                  setThreadDetailError(null);
                  setHighlightedMessageId(null);
                  setUrlParams({ thread: null, message: null });
                  setSelectedThreadKey(null);
                }}
                className="px-4 py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-semibold text-white transition-colors"
              >
                Back to Unibox
              </button>
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3 text-fg-3">
              <ScalePodsEmptyEmblem size={48} icon={<Inbox className="w-5 h-5 text-fg-3" />} />
              <h4 className="text-sm font-semibold text-fg-2">Select a thread to view</h4>
              <p className="text-xs text-fg-3 max-w-sm">
                Choose a conversation from the middle list to view message history, update CRM status,
                or send a direct reply via the prospect's assigned inbox.
              </p>
            </div>
          )}
        </main>

        {/* ========================================================= */}
        {/* PANE 4: SCALEPODS AI SIDE PANEL (Slide-over <xl, docked xl+) */}
        {/* ========================================================= */}
        {selectedThreadKey && threadContext && aiPanelOpen && (
          <aside className="xl:relative absolute right-0 top-0 bottom-0 z-30 w-[320px] xl:w-[310px] 2xl:w-[340px] bg-surface border-l border-line flex flex-col shrink-0 overflow-hidden shadow-2xl xl:shadow-none">
            {/* Instantly AI Panel Header */}
            <div className="p-3.5 border-b border-line flex items-center justify-between bg-surface">
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-lg bg-blue-600/20 border border-blue-500/30 flex items-center justify-center text-brand">
                  <Sparkles className="w-3.5 h-3.5" />
                </div>
                <div>
                  <h3 className="text-xs font-semibold text-fg tracking-tight flex items-center gap-1.5">
                    <span>ScalePods AI</span>
                    <ScalePodsStatusBeacon active color="emerald" />
                  </h3>
                </div>
              </div>
              <button
                onClick={() => setAiPanelOpen(false)}
                className="p-1 rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors"
                title="Collapse AI panel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Copilot Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
              {/* Section 1: Lead Triage & Intelligence */}
              <div className="p-3 rounded-xl bg-surface border border-line space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11.5px] font-medium r text-fg-3">
                    Prospect Intelligence
                  </span>
                  {(threadContext.crm_status || threadContext.campaign_lead?.crm_status) && (
                    <span className="px-2 py-0.5 rounded text-[10px] font-semibold uppercase font-mono bg-brand/10 text-brand border border-blue-500/30">
                      {threadContext.crm_status || threadContext.campaign_lead?.crm_status}
                    </span>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-fg-2">
                    <span className="text-fg-3">Contact:</span>
                    <span className="font-medium text-fg truncate max-w-[190px]">
                      {threadContext.lead?.name || threadContext.lead?.email}
                    </span>
                  </div>
                  {threadContext.lead?.company && (
                    <div className="flex items-center justify-between text-fg-2">
                      <span className="text-fg-3">Company:</span>
                      <span className="text-fg">{threadContext.lead.company}</span>
                    </div>
                  )}

                  {/* Stage 1 Decision Engine Telemetry Card */}
                  {(() => {
                    const triage = threadContext.latest_triage;
                    const intentVal = triage?.detected_intent || pendingDraft?.detected_intent || null;
                    const confVal =
                      typeof triage?.ai_confidence === 'number'
                        ? triage.ai_confidence
                        : typeof pendingDraft?.confidence_score === 'number'
                        ? pendingDraft.confidence_score
                        : null;
                    const urgVal =
                      typeof triage?.urgency_score === 'number' ? triage.urgency_score : null;
                    const modelVal =
                      triage?.classifier_model ||
                      pendingDraft?.classifier_model ||
                      null;
                    const isCampaignLinked =
                      threadContext.is_campaign_linked ??
                      Boolean(threadContext.campaign || threadContext.campaign_lead);

                    return (
                      <div className="mt-2 pt-2 border-t border-tint/[0.06] space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11.5px] font-medium r text-fg-3">
                            Stage 1 Triage
                          </span>
                          <button
                            type="button"
                            onClick={() => handleAnalyzeThread(Boolean(intentVal))}
                            disabled={isTriagingThread || !isCampaignLinked}
                            title={
                              isCampaignLinked
                                ? 'Ask AI to label this reply (interested, out of office, unsubscribe and so on)'
                                : 'Campaign-linked lead required for AI triage'
                            }
                            className="px-2 py-0.5 rounded bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/30 text-brand text-[10px] font-medium inline-flex items-center gap-1 transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                          >
                            {isTriagingThread ? (
                              <ScalePodsMicroLoader variant="pulse" size={11} className="text-brand" />
                            ) : (
                              <Sparkles className="w-2.5 h-2.5" />
                            )}
                            <span>{intentVal ? 'Re-analyze' : 'Analyze Now'}</span>
                          </button>
                        </div>

                        {!isCampaignLinked && !intentVal && (
                          <p className="text-[10px] text-fg-3 leading-snug">
                            Campaign-linked lead required for AI triage (conserves credits).
                          </p>
                        )}

                        {triageError && (
                          <p className="text-[10px] text-warning leading-snug">{triageError}</p>
                        )}

                        {intentVal && (
                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-fg-3">Intent:</span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-medium border ${
                                  intentVal === 'newsletter_or_system'
                                    ? 'bg-surface-3/60 text-fg-3 border-tint/[0.12]'
                                    : 'bg-success/10 text-success border-emerald-500/25'
                                }`}
                                title={
                                  intentVal === 'newsletter_or_system'
                                    ? 'Sent by a system (bounce, account or security alert, or no-reply notice), not by the prospect. No draft is written and the lead is not changed.'
                                    : intentVal === 'no_longer_at_company'
                                    ? 'The contact has left the company. The lead is marked Wrong person so the sequence stops.'
                                    : undefined
                                }
                              >
                                {intentLabel(String(intentVal))}
                              </span>
                            </div>
                            {confVal !== null && (
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <span className="text-fg-3">Confidence:</span>
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-success/10 text-success border border-emerald-500/25">
                                  {Math.round(confVal * 100)}% sure{modelVal ? ` · ${modelVal}` : ''}
                                </span>
                              </div>
                            )}
                            {urgVal !== null && (
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-fg-3">Urgency:</span>
                                <span className="font-mono text-[10px] text-fg-2">
                                  {urgVal >= 0.75 ? 'High' : urgVal >= 0.4 ? 'Medium' : 'Low'} ({Math.round(urgVal * 100)}%)
                                </span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {threadContext.latest_agent_run && (
                    <div className="mt-2 pt-2 border-t border-tint/[0.06] space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-fg-3">Reply Agent</span>
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-surface-2 border border-line text-fg-2">
                          {threadContext.latest_agent_run.outcome}
                        </span>
                      </div>
                      {threadContext.latest_agent_run.summary && (
                        <p className="text-[10.5px] text-fg-3 leading-snug">
                          {threadContext.latest_agent_run.summary}
                        </p>
                      )}
                    </div>
                  )}

                  {pendingDraft?.draft_model && (
                    <div className="flex items-center justify-between gap-2 text-fg-2">
                      <span className="text-fg-3 shrink-0">Stage 2 Drafter:</span>
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-brand/10 text-brand border border-blue-500/25 truncate">
                        {pendingDraft.draft_model}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Section 2: AI Generated Reply Draft (hidden when empty to avoid clutter) */}
              {(isLoadingDraft || isGeneratingDraft || Boolean(pendingDraft?.suggested_body || pendingDraft?.reply_body)) ? (
                <div className="p-3.5 rounded-xl bg-surface border border-line space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11.5px] font-medium text-fg-3 inline-flex items-center gap-1">
                      Suggested Reply
                      <InfoTooltip
                        label="Suggested reply info"
                        content="AI drafts are calibrated with your Reply Agent knowledge base and classified intent."
                      />
                    </span>
                    <div className="flex items-center gap-1 bg-canvas p-0.5 rounded-lg border border-line">
                      {(['concise', 'push_for_call', 'handle_objection'] as const).map((tone) => (
                        <button
                          key={tone}
                          onClick={() => {
                            setSelectedTone(tone);
                            handleGenerateDraft(tone);
                          }}
                          className={`px-2 py-0.5 text-[10px] rounded font-medium transition-colors ${
                            selectedTone === tone
                              ? 'bg-blue-600 text-white'
                              : 'text-fg-3 hover:text-fg'
                          }`}
                        >
                          {tone === 'concise' ? 'Concise' : tone === 'push_for_call' ? 'Call' : 'Objection'}
                        </button>
                      ))}
                    </div>
                  </div>

                  {isLoadingDraft || isGeneratingDraft ? (
                    <div className="py-7 flex items-center justify-center">
                      <ScalePodsNeuralPulse
                        size={38}
                        label="Drafting tailored response..."
                        className="text-brand"
                      />
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="p-3 rounded-lg bg-canvas border border-line text-fg text-xs leading-relaxed whitespace-pre-wrap font-sans">
                        {pendingDraft.suggested_body || pendingDraft.reply_body}
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          onClick={handleInsertDraft}
                          className="flex-1 py-1.5 px-3 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors shadow-sm"
                        >
                          <CornerDownLeft className="w-3.5 h-3.5" />
                          <span>Insert &amp; Edit</span>
                        </button>

                        <button
                          onClick={handleCopyDraft}
                          className="p-1.5 rounded-lg border border-line text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors"
                          title="Copy draft"
                        >
                          {copiedDraft ? <Check className="w-3.5 h-3.5 text-success" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>

                        <button
                          onClick={handleDiscardDraft}
                          className="p-1.5 rounded-lg border border-line text-fg-3 hover:text-danger hover:bg-surface-2 transition-colors"
                          title="Discard draft"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => handleGenerateDraft(selectedTone)}
                  className="w-full py-2 px-3 rounded-xl bg-blue-600/15 hover:bg-blue-600/25 border border-blue-500/30 text-brand text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Generate AI Draft</span>
                </button>
              )}

              {/* Section 3: Collapsible Contextual Quick Actions */}
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setQuickActionsOpen((v) => !v)}
                  className="w-full flex items-center justify-between text-[11.5px] font-medium text-fg-3 hover:text-fg"
                >
                  <span>Quick Actions</span>
                  {quickActionsOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
                {quickActionsOpen && (
                  <div className="flex flex-col gap-1.5">
                    <button
                      onClick={() => handleGenerateDraft('push_for_call', 'Propose a quick 15-minute introductory meeting and share booking link')}
                      className="w-full text-left p-2 rounded-lg bg-surface-2 hover:bg-surface-3 border border-line text-[11px] text-fg-2 transition-colors flex items-center justify-between group"
                    >
                      <span>Propose 15-min calendar link</span>
                      <ArrowRight className="w-3 h-3 text-fg-4 group-hover:text-brand transition-colors" />
                    </button>
                    <button
                      onClick={() => handleGenerateDraft('handle_objection', 'Acknowledge budget concern, explain ROI and propose a pilot')}
                      className="w-full text-left p-2 rounded-lg bg-surface-2 hover:bg-surface-3 border border-line text-[11px] text-fg-2 transition-colors flex items-center justify-between group"
                    >
                      <span>Address pricing &amp; show ROI</span>
                      <ArrowRight className="w-3 h-3 text-fg-4 group-hover:text-brand transition-colors" />
                    </button>
                    <button
                      onClick={() => handleGenerateDraft('concise', 'Politely acknowledge they are away and confirm checking in next month')}
                      className="w-full text-left p-2 rounded-lg bg-surface-2 hover:bg-surface-3 border border-line text-[11px] text-fg-2 transition-colors flex items-center justify-between group"
                    >
                      <span>Out-of-Office polite touch</span>
                      <ArrowRight className="w-3 h-3 text-fg-4 group-hover:text-brand transition-colors" />
                    </button>
                  </div>
                )}
              </div>

              {/* Section 4: Previous Copilot Interaction Stream */}
              {copilotHistory.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-line">
                  <span className="text-[11.5px] font-medium r text-fg-3">Copilot Session</span>
                  <div className="space-y-2">
                    {copilotHistory.slice(-4).map((item, idx) => (
                      <div
                        key={idx}
                        className={`p-2 rounded-lg text-[11px] leading-relaxed ${
                          item.role === 'user'
                            ? 'bg-brand/10 border border-blue-500/20 text-brand'
                            : 'bg-canvas border border-line text-fg-2 whitespace-pre-wrap'
                        }`}
                      >
                        <div className="text-[9px] text-fg-3 font-mono mb-1">{item.time} · {item.role}</div>
                        {item.text}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Bottom Prompt Input: Ask AI Copilot... (with bottom clearance for floating Help/AI launcher) */}
            <div className="p-3 pb-20 border-t border-line bg-surface">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!aiPromptInput.trim() || isGeneratingDraft) return;
                  handleGenerateDraft(selectedTone, aiPromptInput.trim());
                }}
                className="relative flex items-center"
              >
                <input
                  type="text"
                  value={aiPromptInput}
                  onChange={(e) => setAiPromptInput(e.target.value)}
                  placeholder="Ask ScalePods AI... (e.g. emphasize SOC2)"
                  className="w-full pl-3 pr-9 py-2 text-xs bg-canvas border border-line rounded-lg text-fg placeholder-fg-3 focus:outline-none focus:border-blue-500"
                />
                <button
                  type="submit"
                  disabled={!aiPromptInput.trim() || isGeneratingDraft}
                  className="absolute right-1.5 p-1 rounded-md bg-brand-solid hover:bg-brand-solid-hover text-white disabled:opacity-40 transition-colors"
                  title="Submit instruction"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            </div>
          </aside>
        )}
      </div>

      {showShortcutsModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowShortcutsModal(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-surface border border-line p-5 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-fg">Unibox Keyboard Shortcuts</h3>
              <button
                type="button"
                onClick={() => setShowShortcutsModal(false)}
                className="p-1 rounded text-fg-3 hover:text-fg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1.5 text-xs">
              {[
                ['j / k', 'Next / previous thread'],
                ['Enter', 'Open first thread'],
                ['r', 'Focus reply composer'],
                ['Ctrl + Enter', 'Send reply (with 5s undo)'],
                ['e', 'Archive thread'],
                ['Shift + U', 'Mark read / unread'],
                ['/', 'Focus search'],
                ['?', 'Toggle this help'],
              ].map(([key, desc]) => (
                <div key={key} className="flex items-center justify-between py-1 border-b border-line/50 last:border-b-0">
                  <span className="text-fg-2">{desc}</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-surface-2 border border-line font-mono text-[10.5px] text-fg">
                    {key}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
