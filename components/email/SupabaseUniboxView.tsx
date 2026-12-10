'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import DOMPurify from 'isomorphic-dompurify';
import { setUrlParams } from '@/lib/email/url-state';
import { ScalePodsTooltip, InfoTooltip } from '@/components/email/ui/Tooltip';
import { SkeletonBlock } from '@/components/email/ui';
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
    { bg: 'bg-orange-950/40', text: 'text-orange-400', border: 'border-orange-500/30' },
    { bg: 'bg-blue-950/40', text: 'text-blue-400', border: 'border-blue-500/30' },
    { bg: 'bg-emerald-950/40', text: 'text-emerald-400', border: 'border-emerald-500/30' },
    { bg: 'bg-purple-950/40', text: 'text-purple-400', border: 'border-purple-500/30' },
    { bg: 'bg-amber-950/40', text: 'text-amber-400', border: 'border-amber-500/30' },
    { bg: 'bg-rose-950/40', text: 'text-rose-400', border: 'border-rose-500/30' },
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
  lead: { label: 'Lead', color: 'text-zinc-300', bg: 'bg-zinc-800/60', border: 'border-white/[0.08]', icon: User },
  interested: { label: 'Interested', color: 'text-emerald-400', bg: 'bg-emerald-950/40', border: 'border-emerald-500/30', icon: ThumbsUp },
  meeting_booked: { label: 'Meeting Booked', color: 'text-blue-400', bg: 'bg-blue-950/40', border: 'border-blue-500/30', icon: CalendarCheck },
  meeting_completed: { label: 'Meeting Completed', color: 'text-cyan-400', bg: 'bg-cyan-950/40', border: 'border-cyan-500/30', icon: CalendarCheck2 },
  won: { label: 'Won', color: 'text-amber-400', bg: 'bg-amber-950/40', border: 'border-amber-500/30', icon: Trophy },
  out_of_office: { label: 'Out of Office', color: 'text-sky-400', bg: 'bg-sky-950/40', border: 'border-sky-500/30', icon: Plane },
  wrong_person: { label: 'Wrong Person', color: 'text-orange-400', bg: 'bg-orange-950/40', border: 'border-orange-500/30', icon: UserX },
  not_interested: { label: 'Not Interested', color: 'text-rose-400', bg: 'bg-rose-950/40', border: 'border-rose-500/30', icon: ThumbsDown },
  unsubscribe: { label: 'Unsubscribe', color: 'text-rose-400', bg: 'bg-rose-950/50', border: 'border-rose-500/40', icon: MailMinus },
  lost: { label: 'Lost', color: 'text-slate-400', bg: 'bg-slate-900/60', border: 'border-slate-500/30', icon: XCircle },
};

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

export function SupabaseUniboxView({
  onActiveThreadChange,
}: {
  onActiveThreadChange?: (threadKey: string | null) => void;
} = {}) {
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [isLoadingThreads, setIsLoadingThreads] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMoreThreads, setHasMoreThreads] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [totalThreadsCount, setTotalThreadsCount] = useState<number>(0);
  const [serverFolderCounts, setServerFolderCounts] = useState<Record<string, number> | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  // Filters & Sorting
  const [selectedFolder, setSelectedFolder] = useState<string>('all');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'campaign' | 'organic'>('all');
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

  // AI Copilot State (default closed on viewports < 1440px so thread pane stays wide)
  const [aiPanelOpen, setAiPanelOpen] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth >= 1440) {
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
    fetch('/api/email/email-accounts')
      .then((r) => r.json())
      .then((d) => {
        if (d.success && Array.isArray(d.accounts)) {
          setAccountOptions(d.accounts.map((a: any) => ({ id: a.id, email: a.email })));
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

  const buildThreadParams = useCallback(
    (cursorVal?: string | null) => {
      const params = new URLSearchParams();
      params.set('limit', '50');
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
      return params;
    },
    [selectedFolder, scopeFilter, selectedCampaignId, selectedAccountId, espFilter, unreadOnlyToggle, hasAiDraftOnly, sortBy, searchQuery]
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

      if (data.success) {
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

        // Decrement unread count locally in threads list AND left-rail folderCounts
        let wasUnread = false;
        setThreads((prev) =>
          prev.map((t) => {
            if (t.thread_key === key && t.unread_count > 0) {
              wasUnread = true;
              return { ...t, unread_count: 0 };
            }
            return t;
          })
        );
        setServerFolderCounts((prev) => {
          if (!prev || !wasUnread) return prev;
          return {
            ...prev,
            unread: Math.max(0, Number(prev.unread || 0) - 1),
          };
        });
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
      fetchThreadDetail(selectedThreadKey);
      fetchAiDraft(selectedThreadKey);
    } else {
      setThreadMessages([]);
      setThreadContext(null);
      setPendingDraft(null);
    }
  }, [selectedThreadKey, fetchThreadDetail, fetchAiDraft]);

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
      const res = await fetch('/api/email/sync/replies', { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        await fetchThreads(undefined, true);
        if (selectedThreadKey) {
          await fetchThreadDetail(selectedThreadKey);
        }
      }
    } catch (err) {
      console.error('Sync failed:', err);
    } finally {
      setIsSyncing(false);
    }
  };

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

  // 6. Send reply from Unibox (with optimistic concurrency / Reply Collision Guard)
  const handleSendReply = async (forceSend = false) => {
    if (!selectedThreadKey || !replyBody.trim() || replySendLockRef.current) return;
    replySendLockRef.current = true;

    try {
      setIsSendingReply(true);
      setReplyNotification(null);
      const encoded = encodeURIComponent(selectedThreadKey);
      const expectedLastMessageId =
        threadMessages[threadMessages.length - 1]?.id ||
        threadContext?.latest_message_id ||
        null;
      const res = await fetch(`/api/email/unibox/threads/${encoded}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bodyText: replyBody.trim(),
          expected_last_message_id: expectedLastMessageId,
          expected_message_count: threadMessages.length,
          ...(forceSend ? { force_send: true } : {}),
        }),
      });

      const data = await res.json();
      if (res.status === 409 && data?.code === 'THREAD_CONFLICT') {
        // Preserve user's unsent draft text while refreshing thread inline
        setReplyCollision({
          message:
            'A teammate (or new inbound message) updated this thread just now. Review the latest message above before sending.',
          latestMessage: data.latest_message || null,
        });
        await fetchThreadDetail(selectedThreadKey);
        await fetchThreads(undefined, true);
        return;
      }

      if (data.success) {
        try {
          sessionStorage.removeItem(`scalepods_unibox_draft_${selectedThreadKey}`);
        } catch {}
        setReplyBody('');
        setOriginalUserDraft(null);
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
        setReplyNotification({ type: 'error', message: data.error || 'Failed to dispatch reply' });
      }
    } catch (err: any) {
      setReplyNotification({ type: 'error', message: err.message || 'Error dispatching reply' });
    } finally {
      replySendLockRef.current = false;
      setIsSendingReply(false);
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
              ? `Triaged ${data.triaged} campaign thread(s) with gemini-decision-1.`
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

  return (
    <div className="h-[calc(100vh-80px)] flex flex-col bg-[#0a0b0d] rounded-xl border border-[#1e222b] overflow-hidden text-gray-200">
      {/* Main 3-Pane View */}
      <div className="flex-1 flex overflow-hidden">
        {/* ========================================================= */}
        {/* PANE 1: LEFT STATUS & FOLDER FILTER RAIL (210px)          */}
        {/* ========================================================= */}
        <aside className="hidden lg:flex w-[196px] xl:w-[204px] bg-[#0d0f12] border-r border-[#1e222b] flex-col shrink-0">
          {/* Top Bar: Title + Sync Action */}
          <div
            data-guide="email-unibox-ai"
            className="p-3 border-b border-[#1e222b] flex items-center justify-between"
          >
            <div className="flex items-center gap-2">
              <Inbox className="w-4 h-4 text-blue-400" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-white">Unibox</h2>
            </div>
            <ScalePodsTooltip content="Fetch latest replies & classify with gemini-decision-1" side="right">
              <button
                onClick={handleSyncNow}
                disabled={isSyncing}
                aria-label="Sync inboxes now"
                className="p-1 rounded text-gray-400 hover:text-white hover:bg-[#161922] transition-colors disabled:opacity-50"
              >
                {isSyncing ? (
                  <ScalePodsSignalRadar size={15} fast className="text-blue-400" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
              </button>
            </ScalePodsTooltip>
          </div>

          {/* Folder Filter Nav */}
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            <button
              onClick={() => setSelectedFolder('all')}
              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                selectedFolder === 'all'
                  ? 'bg-blue-600/10 text-blue-400 border border-blue-500/20'
                  : 'text-gray-400 hover:text-white hover:bg-[#121418]'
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
                  ? 'bg-blue-600/10 text-blue-400 border border-blue-500/20'
                  : 'text-gray-400 hover:text-white hover:bg-[#121418]'
              }`}
            >
              <div className="flex items-center gap-2">
                <div className="w-2 h-2 rounded-full bg-blue-500" />
                <span>Unread</span>
              </div>
              <span className="text-[10px] font-mono text-blue-400">{folderCounts.unread || 0}</span>
            </button>

            <button
              onClick={() => setSelectedFolder('assigned_to_me')}
              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                selectedFolder === 'assigned_to_me'
                  ? 'bg-blue-600/10 text-blue-400 border border-blue-500/20'
                  : 'text-gray-400 hover:text-white hover:bg-[#121418]'
              }`}
            >
              <div className="flex items-center gap-2">
                <User className="w-3.5 h-3.5 text-emerald-400" />
                <span>Assigned to Me</span>
              </div>
            </button>

            <div className="pt-2 pb-1 px-2.5 text-[10px] uppercase font-semibold text-gray-500 tracking-wider">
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
                      ? 'bg-blue-600/10 text-blue-400 border border-blue-500/20'
                      : 'text-gray-400 hover:text-white hover:bg-[#121418]'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <Icon className={`w-3.5 h-3.5 ${config.color}`} />
                    <span className="truncate">{config.label}</span>
                  </div>
                  {count > 0 && (
                    <span className="text-[10px] font-mono px-1 rounded bg-[#1e222b] text-gray-300">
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
        <section className={`${selectedThreadKey ? 'hidden lg:flex' : 'flex'} w-full lg:w-[285px] xl:w-[295px] min-w-0 bg-[#111318] border-r border-[#1e222b] flex-col shrink-0`}>
          {/* Channel Tab + Quick Filter/Sort Controls */}
          <div className="flex items-center justify-between border-b border-[#1e222b] bg-[#0d0f12] px-3 pt-2 pb-1.5 gap-2">
            <button className="flex items-center gap-1.5 pb-1 text-xs font-semibold text-white border-b-2 border-blue-500">
              <Mail className="w-3.5 h-3.5 text-blue-400" />
              <span>Email</span>
            </button>
            <div className="flex items-center gap-1.5">
              {/* Batch Triage Campaign Untriaged Replies */}
              <button
                type="button"
                onClick={handleBatchTriageUntriaged}
                disabled={isBatchTriaging}
                title="Triage untriaged campaign replies via Gemini Decision 1"
                className="px-2 py-1 rounded-md border border-emerald-500/30 bg-emerald-950/30 hover:bg-emerald-950/50 text-emerald-300 text-[10px] font-medium inline-flex items-center gap-1 transition-colors disabled:opacity-50"
              >
                {isBatchTriaging ? (
                  <ScalePodsMicroLoader variant="pulse" size={11} className="text-emerald-400" />
                ) : (
                  <Sparkles className="w-2.5 h-2.5 text-emerald-400" />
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
                        ? 'bg-blue-600/15 border-blue-500/40 text-blue-300'
                        : 'bg-[#14161c] border-[#1e222b] hover:border-zinc-600 text-zinc-300'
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
                  <div className="flex items-center justify-between border-b border-white/[0.08] pb-2">
                    <span className="text-xs font-semibold text-white">Filter Conversations</span>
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
                        className="text-[11px] text-blue-400 hover:text-blue-300 font-medium"
                      >
                        Reset
                      </button>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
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
                    <label className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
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
                    <label className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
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

                  <div className="space-y-1.5 pt-1 border-t border-white/[0.08]">
                    {[
                      { label: 'Unread only', checked: unreadOnlyToggle, toggle: () => setUnreadOnlyToggle((v) => !v) },
                      { label: 'Has AI Copilot Draft', checked: hasAiDraftOnly, toggle: () => setHasAiDraftOnly((v) => !v) },
                      { label: 'Starred only', checked: starredOnly, toggle: () => setStarredOnly((v) => !v) },
                    ].map((t) => (
                      <button
                        key={t.label}
                        type="button"
                        onClick={t.toggle}
                        className={`w-full px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors ${
                          t.checked ? 'bg-blue-600/15 text-white font-medium' : 'text-zinc-300 hover:bg-[#16161A]'
                        }`}
                      >
                        <span>{t.label}</span>
                        {t.checked && <Check className="w-3.5 h-3.5 text-blue-400" />}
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
                    className="px-2 py-1 rounded-md bg-[#14161c] border border-[#1e222b] hover:border-zinc-600 text-[11px] font-medium text-zinc-300 inline-flex items-center gap-1 transition-colors"
                  >
                    <ArrowUpDown className="w-3 h-3 text-zinc-400" />
                    <span>Sort</span>
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" sideOffset={6} className="w-52 p-1.5 space-y-0.5">
                  {[
                    { value: 'newest', label: 'Newest first' },
                    { value: 'oldest', label: 'Oldest first' },
                    { value: 'highest_confidence', label: 'Highest AI Confidence' },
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
                          ? 'bg-blue-600/15 text-white font-medium'
                          : 'text-zinc-300 hover:bg-[#16161A]'
                      }`}
                    >
                      <span>{opt.label}</span>
                      {sortBy === opt.value && <Check className="w-3.5 h-3.5 text-blue-400" />}
                    </button>
                  ))}
                </PopoverContent>
              </Popover>
            </div>
          </div>

          {/* Scope Pill Bar (Campaign Leads vs All Mail vs Other / Non-Campaign) */}
          <div className="flex items-center gap-1 px-3 py-1.5 border-b border-[#1e222b] bg-[#0b0d10]">
            {[
              { value: 'all', label: 'All Mail' },
              { value: 'campaign', label: 'Campaign Leads' },
              { value: 'organic', label: 'Other / Non-Campaign' },
            ].map((sc) => (
              <button
                key={sc.value}
                type="button"
                onClick={() => setScopeFilter(sc.value as 'all' | 'campaign' | 'organic')}
                className={`px-2 py-1 rounded-md text-[10px] font-medium transition-colors whitespace-nowrap ${
                  scopeFilter === sc.value
                    ? 'bg-blue-600/20 text-blue-300 border border-blue-500/40'
                    : 'text-zinc-400 hover:text-white hover:bg-[#14161c] border border-transparent'
                }`}
              >
                {sc.label}
              </button>
            ))}
          </div>

          {/* Search Bar + Active Filters Summary */}
          <div className="p-3 border-b border-[#1e222b] space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-gray-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search prospect, subject, campaign..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#0a0b0d] border border-[#1e222b] rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
              />
            </div>
            {(activeFilterCount > 0 || searchQuery || selectedFolder !== 'all') && (
              <div className="flex items-center justify-between text-[11px] text-zinc-400 tabular-nums">
                <span>
                  Showing {displayedThreads.length} thread{displayedThreads.length === 1 ? '' : 's'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedFolder('all');
                    setSelectedCampaignId('all');
                    setSelectedAccountId('all');
                    setEspFilter('all');
                    setUnreadOnlyToggle(false);
                    setHasAiDraftOnly(false);
                    setStarredOnly(false);
                    setSearchQuery('');
                    setSortBy('newest');
                  }}
                  className="text-blue-400 hover:text-blue-300 font-medium"
                >
                  Reset
                </button>
              </div>
            )}
          </div>

          {/* Thread Cards List */}
          <div className="flex-1 overflow-y-auto divide-y divide-[#1e222b]/50">
            {isLoadingThreads ? (
              <div className="p-3 space-y-2">
                {Array.from({ length: 7 }).map((_, i) => (
                  <div key={i} className="p-3 rounded-lg bg-[#16161A]/60 border border-white/[0.05] space-y-2">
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
              <div className="p-8 text-center space-y-2.5">
                <ScalePodsEmptyEmblem size={44} icon={<Inbox className="w-5 h-5 text-zinc-400" />} />
                <p className="text-xs text-gray-400 font-medium">No threads in this view</p>
                <p className="text-[11px] text-gray-600">
                  Adjust filters or wait for new prospect replies.
                </p>
              </div>
            ) : (
              displayedThreads.map((t) => {
                const isSelected = selectedThreadKey === t.thread_key;
                const statusConfig = CRM_STATUS_CONFIG[t.crm_status] || CRM_STATUS_CONFIG.lead;
                const leadName = t.lead.name || t.lead.email || 'Prospect';
                const avatarStyle = getAvatarColor(leadName);
                const isStarred = starredKeys.includes(t.thread_key);

                return (
                  <div
                    key={t.thread_key}
                    onClick={() => setSelectedThreadKey(t.thread_key)}
                    className={`p-3 cursor-pointer transition-colors relative flex items-start gap-2.5 ${
                      isSelected
                        ? 'bg-[#161a22] border-l-2 border-l-blue-500'
                        : 'hover:bg-[#14161c]'
                    }`}
                  >
                    {/* Instantly Initial Avatar */}
                    <div className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs shrink-0 border ${avatarStyle.bg} ${avatarStyle.text} ${avatarStyle.border}`}>
                      {leadName.charAt(0).toUpperCase()}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-1.5 mb-0.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {t.unread_count > 0 && (
                            <span className="w-2 h-2 rounded-full bg-blue-500 shrink-0" />
                          )}
                          <span className={`text-xs truncate ${t.unread_count > 0 ? 'font-bold text-white' : 'font-medium text-gray-300'}`}>
                            {leadName}
                          </span>
                          {isStarred && (
                            <Star className="w-3 h-3 text-amber-400 fill-amber-400 shrink-0" />
                          )}
                        </div>
                        <span className="text-[10px] text-zinc-500 shrink-0 tabular-nums">
                          {formatRelativeTime(t.latest_message.received_at)}
                        </span>
                      </div>

                      <p className={`text-xs truncate mb-0.5 ${t.unread_count > 0 ? 'text-zinc-200 font-semibold' : 'text-zinc-400'}`}>
                        {t.latest_message.subject || 'No Subject'}
                      </p>

                      <p className="text-[11px] text-zinc-500 line-clamp-1 mb-1.5">
                        {t.latest_message.snippet || 'No preview available'}
                      </p>

                      <div className="flex flex-wrap items-center justify-between gap-1 text-[10px]">
                        <div className="flex flex-wrap items-center gap-1 min-w-0">
                          <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium border ${statusConfig.bg} ${statusConfig.color} ${statusConfig.border}`}>
                            {React.createElement(statusConfig.icon, { className: 'w-3 h-3 shrink-0' })}
                            <span>{statusConfig.label}</span>
                          </span>
                          {t.has_ai_draft ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-blue-950/50 text-blue-300 border border-blue-500/30">
                              <Sparkles className="w-2.5 h-2.5" />
                              AI Draft
                            </span>
                          ) : t.detected_intent && typeof t.ai_confidence === 'number' ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono bg-emerald-950/30 text-emerald-300 border border-emerald-500/25">
                              {Math.round(t.ai_confidence * 100)}%
                            </span>
                          ) : null}
                          {t.assigned_to_user_id ? (
                            <span
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] bg-[#18181B] border border-white/[0.08] text-zinc-300 max-w-[120px] truncate"
                              title={`Assigned to ${t.assigned_to_name || t.assigned_to_email || 'Teammate'}`}
                            >
                              <span className="w-3.5 h-3.5 rounded-full bg-blue-600/25 border border-blue-500/40 text-blue-300 text-[8px] font-bold flex items-center justify-center shrink-0">
                                {(t.assigned_to_name || t.assigned_to_email || 'A').charAt(0).toUpperCase()}
                              </span>
                              <span className="truncate">{t.assigned_to_name || t.assigned_to_email}</span>
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded text-[10px] bg-[#101013] border border-white/[0.06] text-zinc-500">
                              Unassigned
                            </span>
                          )}
                        </div>
                        {t.total_messages > 1 && (
                          <span className="text-zinc-500 tabular-nums text-[10px] shrink-0">
                            {t.total_messages} msgs
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
            {hasMoreThreads && (
              <div className="p-3 bg-[#0d0f12] border-t border-[#1e222b] text-center space-y-1.5">
                <div className="text-[10px] text-zinc-500 tabular-nums">
                  Loaded {threads.length} of {totalThreadsCount.toLocaleString()} threads
                </div>
                <button
                  type="button"
                  onClick={loadMoreThreads}
                  disabled={isLoadingMore}
                  className="w-full py-1.5 px-3 rounded-lg bg-[#161a22] hover:bg-[#1e2430] border border-[#27272A] text-xs font-medium text-blue-300 transition-colors disabled:opacity-50"
                >
                  {isLoadingMore ? 'Loading more threads...' : 'Load More Threads'}
                </button>
              </div>
            )}
          </div>
        </section>

        {/* ========================================================= */}
        {/* PANE 3: RIGHT CONVERSATION & REPLY COMPOSER PANE          */}
        {/* ========================================================= */}
        <main className={`${selectedThreadKey ? 'flex' : 'hidden lg:flex'} flex-1 min-w-0 bg-[#09090B] flex-col overflow-hidden`}>
          {selectedThreadKey && threadContext ? (
            <>
              {/* Sticky Conversation Header */}
              <header className="px-3.5 py-3 bg-[#111113] border-b border-[#27272A] flex flex-wrap items-center justify-between gap-2.5 shrink-0 min-w-0">
                <div className="flex items-center gap-2.5 min-w-0 flex-1 basis-[220px]">
                  <button
                    type="button"
                    onClick={() => setSelectedThreadKey(null)}
                    aria-label="Back to Threads"
                    className="lg:hidden px-2.5 py-1 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-zinc-200 hover:text-white shrink-0"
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
                      <h3 className="text-sm font-semibold text-white truncate max-w-[240px]">
                        {threadContext.lead?.name || threadContext.lead?.email}
                      </h3>
                      <button title="View lead details" aria-label="View lead details" className="text-gray-500 hover:text-gray-300 shrink-0">
                        <Info className="w-3.5 h-3.5" />
                      </button>
                      {threadContext.lead?.company && (
                        <span className="text-xs text-gray-400 flex items-center gap-1 truncate max-w-[160px]">
                          <Building2 className="w-3 h-3 text-gray-500 shrink-0" />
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
                      className="p-1.5 rounded-lg border border-[#1e222b] text-gray-400 hover:text-blue-300 hover:border-blue-500/40 transition-colors bg-[#0a0b0d]"
                    >
                      <Mail className="w-3.5 h-3.5" />
                    </button>
                  </ScalePodsTooltip>

                  <button
                    type="button"
                    onClick={() => selectedThreadKey && toggleStarThread(selectedThreadKey)}
                    aria-label={selectedThreadKey && starredKeys.includes(selectedThreadKey) ? 'Unstar thread' : 'Star thread'}
                    title={selectedThreadKey && starredKeys.includes(selectedThreadKey) ? 'Unstar thread' : 'Star thread'}
                    className={`p-1.5 rounded-lg border transition-all duration-150 active:scale-95 bg-[#0a0b0d] ${
                      selectedThreadKey && starredKeys.includes(selectedThreadKey)
                        ? 'border-amber-500/40 text-amber-400'
                        : 'border-[#1e222b] text-gray-400 hover:text-amber-400 hover:border-amber-500/40'
                    }`}
                  >
                    <Star
                      className={`w-3.5 h-3.5 transition-transform duration-150 ${
                        selectedThreadKey && starredKeys.includes(selectedThreadKey)
                          ? 'fill-amber-400 sp-star-pop'
                          : 'hover:scale-110'
                      }`}
                    />
                  </button>

                  <button
                    title="More options"
                    className="p-1.5 rounded-lg border border-[#1e222b] text-gray-400 hover:text-white transition-colors bg-[#0a0b0d]"
                  >
                    <MoreHorizontal className="w-3.5 h-3.5" />
                  </button>

                  <button
                    onClick={() => setNotesDrawerOpen(!notesDrawerOpen)}
                    className={`px-2 py-1 text-xs font-medium rounded-lg border transition-colors flex items-center gap-1 whitespace-nowrap ${
                      notesDrawerOpen || threadContext.campaign_lead?.crm_notes
                        ? 'bg-blue-600/10 border-blue-500/30 text-blue-300'
                        : 'bg-[#18181B] border-[#27272A] text-gray-400 hover:text-white'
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
                          ? 'bg-blue-600/15 border-blue-500/40 text-blue-300'
                          : 'bg-[#18181B] border-[#27272A] text-gray-400 hover:text-white'
                      }`}
                    >
                      <Sparkles className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                      <span>AI Copilot</span>
                    </button>
                  </ScalePodsTooltip>
                </div>
              </header>

              {/* Sub-Header Metadata Bar: From, To, Campaign */}
              <div className="px-4 py-2 bg-[#101013] border-b border-white/[0.08] text-[11px] text-zinc-400 flex flex-wrap items-center justify-between gap-2 min-w-0">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 min-w-0">
                  <div className="min-w-0 truncate max-w-xs">
                    <span className="text-zinc-500">From: </span>
                    <span className="text-zinc-200">{threadContext.lead?.email}</span>
                  </div>
                  <div className="min-w-0 truncate max-w-xs">
                    <span className="text-zinc-500">To: </span>
                    <span className="text-blue-400">{threadContext.account?.email || 'Assigned Inbox'}</span>
                  </div>
                </div>
                {threadContext.campaign?.name && (
                  <div className="text-xs text-gray-500 whitespace-nowrap">
                    <span>Campaign: </span>
                    <span className="text-gray-300 font-medium">{threadContext.campaign.name}</span>
                  </div>
                )}
              </div>

              {/* Collapsible CRM Notes & Internal Team Notes Drawer */}
              {notesDrawerOpen && (
                <div className="p-3 bg-[#0d0f14] border-b border-[#1e222b] flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-gray-300">Lead CRM Notes</span>
                    <button
                      onClick={handleSaveNotes}
                      disabled={isSavingCrm}
                      className="px-2 py-0.5 text-[11px] rounded bg-blue-600 hover:bg-blue-500 text-white font-medium disabled:opacity-50"
                    >
                      {isSavingCrm ? 'Saving...' : 'Save Notes'}
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    value={notesDraft}
                    onChange={(e) => setNotesDraft(e.target.value)}
                    placeholder="Add qualitative notes, objection info, or deal context..."
                    className="w-full p-2 text-xs bg-[#0a0b0d] border border-[#1e222b] rounded-lg text-white placeholder-gray-600 focus:outline-none focus:border-blue-500"
                  />

                  <div className="pt-2 border-t border-[#1e222b] space-y-2">
                    <div className="text-[11px] font-semibold text-amber-300">
                      Internal Team Notes (Never sent to prospect)
                    </div>
                    {internalNotes.length > 0 && (
                      <div className="space-y-1.5 max-h-28 overflow-y-auto">
                        {internalNotes.map((n) => (
                          <div
                            key={n.id}
                            className="p-2 rounded-lg bg-amber-950/30 border border-amber-500/30 text-xs text-amber-100"
                          >
                            <div className="text-[10px] text-amber-300/80 font-mono mb-0.5">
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
                        className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#0a0b0d] border border-amber-500/30 text-xs text-white focus:outline-none focus:border-amber-400"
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
                {isLoadingDetail ? (
                  <div className="py-16 flex items-center justify-center">
                    <ScalePodsOrbitalLoader
                      size="md"
                      label="Loading conversation..."
                      className="text-blue-400"
                    />
                  </div>
                ) : (
                  threadMessages.map((msg) => {
                    const isInbound = msg.direction === 'inbound';
                    const cleanHtml = msg.body_html
                      ? DOMPurify.sanitize(msg.body_html, {
                          ALLOWED_TAGS: ['b', 'i', 'em', 'strong', 'a', 'p', 'br', 'ul', 'ol', 'li', 'span', 'blockquote', 'div'],
                          ALLOWED_ATTR: ['href', 'target', 'rel', 'style'],
                        })
                      : null;

                    return (
                      <div
                        key={msg.id}
                        className={`w-full max-w-3xl rounded-xl p-4 border transition-colors overflow-hidden ${
                          isInbound
                            ? 'bg-[#101013] border-white/[0.08] mr-auto'
                            : 'bg-[#16161A] border-blue-500/20 ml-auto'
                        }`}
                      >
                        {/* Message Header */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-3 border-b border-white/[0.06] min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs min-w-0">
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium uppercase shrink-0 ${
                              isInbound ? 'bg-emerald-950/50 text-emerald-300 border border-emerald-500/20' : 'bg-blue-950/50 text-blue-300 border border-blue-500/20'
                            }`}>
                              {isInbound ? 'Prospect' : 'You'}
                            </span>
                            <span className="font-medium text-white truncate max-w-[240px] sm:max-w-none">
                              {msg.from_email}
                            </span>
                            {(() => {
                              const msgStatusKey =
                                threadContext?.crm_status ||
                                threadContext?.campaign_lead?.crm_status ||
                                'lead';
                              const msgCfg = CRM_STATUS_CONFIG[msgStatusKey] || CRM_STATUS_CONFIG.lead;
                              const MsgStatusIcon = msgCfg.icon;
                              return (
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border shrink-0 ${msgCfg.bg} ${msgCfg.color} ${msgCfg.border}`}
                                >
                                  <MsgStatusIcon className="w-3 h-3 shrink-0" />
                                  <span>{msgCfg.label}</span>
                                </span>
                              );
                            })()}
                          </div>
                          <span className="text-[11px] text-zinc-500 tabular-nums shrink-0">
                            {new Date(msg.received_at).toLocaleString(undefined, {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>

                        {/* Subject */}
                        {msg.subject && (
                          <div className="text-xs font-semibold text-gray-300 mb-2">
                            {msg.subject}
                          </div>
                        )}

                        {/* Body Render (contrast-safe light frame for external HTML emails) */}
                        {cleanHtml ? (
                          <div className="bg-white text-zinc-900 rounded-lg p-5 shadow-sm overflow-x-auto border border-zinc-200/80">
                            <div
                              className="unibox-email-html break-words"
                              dangerouslySetInnerHTML={{ __html: cleanHtml }}
                            />
                          </div>
                        ) : (
                          <div className="text-xs text-zinc-200 whitespace-pre-wrap leading-relaxed break-words font-sans">
                            {msg.body_text || '(Empty message body)'}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {/* Bottom Reply Composer */}
              <div className="p-4 bg-[#111318] border-t border-[#1e222b] shrink-0 space-y-3">
                {replyCollision && (
                  <div
                    role="alert"
                    className="p-3 rounded-xl border border-amber-500/40 bg-amber-950/35 text-amber-200 space-y-2"
                  >
                    <div className="flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="text-xs font-semibold text-amber-300">
                          Reply Collision Guard
                        </div>
                        <p className="text-[11px] text-amber-100/90 leading-relaxed">
                          {replyCollision.message}
                        </p>
                        {replyCollision.latestMessage?.body_preview && (
                          <p className="text-[11px] text-zinc-200 bg-[#09090B]/70 border border-amber-500/20 rounded-lg px-2.5 py-1.5 truncate">
                            <span className="font-semibold text-amber-300 mr-1.5">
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
                        className="px-2.5 py-1 rounded-lg bg-[#18181B] border border-white/[0.1] text-[11px] font-medium text-zinc-200 hover:text-white"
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
                        ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-300'
                        : 'bg-rose-950/40 border-rose-500/30 text-rose-300'
                    }`}
                  >
                    <span>{replyNotification.message}</span>
                  </div>
                )}

                {/* AI Draft Banner in Composer */}
                {pendingDraft && (
                  <div className="p-3 rounded-lg border border-blue-500/30 bg-[#0c121e] flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="p-1 rounded bg-blue-500/20 text-blue-400">
                          <Sparkles className="w-3.5 h-3.5" />
                        </span>
                        <span className="text-xs font-semibold text-white">AI Copilot Draft Ready</span>
                        {pendingDraft.detected_intent && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono uppercase bg-emerald-950/40 text-emerald-300 border border-emerald-500/30">
                            {pendingDraft.detected_intent}
                            {typeof pendingDraft.confidence_score === 'number'
                              ? ` · ${(pendingDraft.confidence_score * 100).toFixed(0)}% confidence`
                              : ''}
                          </span>
                        )}
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-blue-950/40 text-blue-300 border border-blue-500/25">
                          {pendingDraft.classifier_model || 'gemini-decision-1'}
                        </span>
                        {pendingDraft.draft_model && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-zinc-900 text-zinc-300 border border-white/[0.08]">
                            Draft: {pendingDraft.draft_model}
                          </span>
                        )}
                        <span className="text-[10px] text-gray-400 font-mono">
                          Tone: {pendingDraft.tone || selectedTone}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={handleInsertDraft}
                          className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-medium flex items-center gap-1 transition-colors shadow-sm"
                        >
                          <CornerDownLeft className="w-3 h-3" />
                          <span>Insert Draft</span>
                        </button>
                        <button
                          onClick={() => handleGenerateDraft(selectedTone)}
                          disabled={isGeneratingDraft}
                          className="p-1 rounded text-gray-400 hover:text-white hover:bg-[#161922] transition-colors"
                          aria-label="Regenerate draft"
                          title="Regenerate draft"
                        >
                          {isGeneratingDraft ? (
                            <ScalePodsMicroLoader variant="orbit" size={14} className="text-blue-400" />
                          ) : (
                            <RefreshCw className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          onClick={handleDiscardDraft}
                          className="p-1 rounded text-gray-400 hover:text-rose-400 hover:bg-[#161922] transition-colors"
                          aria-label="Discard draft"
                          title="Discard draft"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="text-xs text-gray-300 font-sans line-clamp-2 italic bg-[#08090d] p-2 rounded border border-[#1e222b]">
                      "{pendingDraft.suggested_body || pendingDraft.reply_body}"
                    </p>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-400">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <Mail className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                    <span className="whitespace-nowrap">Replying via:</span>
                    <strong className="text-white font-mono truncate">{threadContext.account?.email || 'Assigned Inbox'}</strong>
                  </span>
                  <span className="text-[11px] text-gray-500 whitespace-nowrap">Press Ctrl+Enter to send</span>
                </div>

                <div className="relative">
                  <textarea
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
                        handleSendReply();
                      }
                    }}
                    placeholder={`Reply to ${threadContext.lead?.email}...`}
                    className="w-full p-3 text-xs bg-[#18181B] border border-[#27272A] rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none font-sans"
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
                        className="px-2.5 py-1.5 rounded-lg border border-blue-500/30 bg-blue-600/10 hover:bg-blue-600/20 text-blue-300 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-50"
                      >
                        {isGeneratingDraft ? (
                          <ScalePodsMicroLoader variant="pulse" size={14} className="text-blue-400 shrink-0" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                        )}
                        <span>{isGeneratingDraft ? 'Drafting...' : 'AI Draft'}</span>
                        <ChevronDown className="w-3 h-3 text-blue-400 shrink-0" />
                      </button>

                      {isToneMenuOpen && (
                        <div className="absolute left-0 bottom-full mb-1 w-52 rounded-xl bg-[#111318] border border-[#1e222b] shadow-2xl py-1 z-30 text-xs">
                          <div className="px-3 py-1 text-[10px] uppercase font-semibold text-gray-500 tracking-wider">
                            Choose Tone & Style
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedTone('concise');
                              setIsToneMenuOpen(false);
                              handleGenerateDraft('concise');
                            }}
                            className="w-full text-left px-3 py-1.5 hover:bg-[#161922] flex items-center justify-between text-gray-200"
                          >
                            <div>
                              <div className="font-medium text-white">Concise</div>
                              <div className="text-[10px] text-gray-500">Direct, professional, 2-3 sentences</div>
                            </div>
                            {selectedTone === 'concise' && <Check className="w-3.5 h-3.5 text-blue-400" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedTone('push_for_call');
                              setIsToneMenuOpen(false);
                              handleGenerateDraft('push_for_call');
                            }}
                            className="w-full text-left px-3 py-1.5 hover:bg-[#161922] flex items-center justify-between text-gray-200"
                          >
                            <div>
                              <div className="font-medium text-white">Push for Call</div>
                              <div className="text-[10px] text-gray-500">Propose time + calendar link</div>
                            </div>
                            {selectedTone === 'push_for_call' && <Check className="w-3.5 h-3.5 text-blue-400" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedTone('handle_objection');
                              setIsToneMenuOpen(false);
                              handleGenerateDraft('handle_objection');
                            }}
                            className="w-full text-left px-3 py-1.5 hover:bg-[#161922] flex items-center justify-between text-gray-200"
                          >
                            <div>
                              <div className="font-medium text-white">Handle Objection</div>
                              <div className="text-[10px] text-gray-500">Empathic, value-driven pivot</div>
                            </div>
                            {selectedTone === 'handle_objection' && <Check className="w-3.5 h-3.5 text-blue-400" />}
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
                        className="px-2.5 py-1.5 rounded-lg border border-white/[0.08] bg-[#16161A] hover:border-zinc-600 text-zinc-200 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                        title="Polish or refine your typed draft"
                      >
                        {isPolishing ? (
                          <ScalePodsMicroLoader variant="tick" size={14} className="text-emerald-400 shrink-0" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        )}
                        <span>{isPolishing ? 'Polishing...' : 'Polish'}</span>
                        <ChevronDown className="w-3 h-3 text-zinc-400 shrink-0" />
                      </button>

                      {isPolishMenuOpen && (
                        <div className="absolute left-0 bottom-full mb-1 w-48 rounded-xl bg-[#111318] border border-white/[0.08] shadow-2xl py-1 z-30 text-xs">
                          <div className="px-3 py-1 text-[10px] uppercase font-semibold text-zinc-500 tracking-wider">
                            Refine Draft
                          </div>
                          {(['polish', 'formalize', 'elaborate', 'shorten'] as const).map((mode) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => handlePolishDraft(mode)}
                              className="w-full text-left px-3 py-1.5 hover:bg-[#161922] text-zinc-200 capitalize flex items-center justify-between"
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
                        className="px-2.5 py-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 text-xs font-medium whitespace-nowrap transition-colors"
                      >
                        Revert to original
                      </button>
                    )}
                  </div>

                  <button
                    onClick={() => handleSendReply(false)}
                    disabled={isSendingReply || !replyBody.trim()}
                    className="group/send px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isSendingReply ? (
                      <ScalePodsMicroLoader variant="orbit" size={14} className="text-white shrink-0" />
                    ) : (
                      <Send className="w-3.5 h-3.5 shrink-0 transition-transform duration-150 ease-out group-hover/send:translate-x-0.5 group-hover/send:-translate-y-0.5" />
                    )}
                    <span>{isSendingReply ? 'Sending...' : 'Send Reply'}</span>
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3 text-gray-500">
              <ScalePodsEmptyEmblem size={48} icon={<Inbox className="w-5 h-5 text-zinc-400" />} />
              <h4 className="text-sm font-semibold text-gray-300">Select a thread to view</h4>
              <p className="text-xs text-gray-500 max-w-sm">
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
          <aside className="xl:relative absolute right-0 top-0 bottom-0 z-30 w-[320px] xl:w-[310px] 2xl:w-[340px] bg-[#111113] border-l border-[#27272A] flex flex-col shrink-0 overflow-hidden shadow-2xl xl:shadow-none">
            {/* Instantly AI Panel Header */}
            <div className="p-3.5 border-b border-[#1e222b] flex items-center justify-between bg-[#111318]">
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-lg bg-blue-600/20 border border-blue-500/30 flex items-center justify-center text-blue-400">
                  <Sparkles className="w-3.5 h-3.5" />
                </div>
                <div>
                  <h3 className="text-xs font-semibold text-white tracking-tight flex items-center gap-1.5">
                    <span>ScalePods AI</span>
                    <ScalePodsStatusBeacon active color="emerald" />
                  </h3>
                </div>
              </div>
              <button
                onClick={() => setAiPanelOpen(false)}
                className="p-1 rounded-lg text-gray-400 hover:text-white hover:bg-[#161922] transition-colors"
                title="Collapse AI panel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Copilot Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
              {/* Section 1: Lead Triage & Intelligence */}
              <div className="p-3 rounded-xl bg-[#111318] border border-[#1e222b] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">
                    Prospect Intelligence
                  </span>
                  {(threadContext.crm_status || threadContext.campaign_lead?.crm_status) && (
                    <span className="px-2 py-0.5 rounded text-[10px] font-semibold uppercase font-mono bg-blue-950/40 text-blue-300 border border-blue-500/30">
                      {threadContext.crm_status || threadContext.campaign_lead?.crm_status}
                    </span>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-gray-300">
                    <span className="text-gray-500">Contact:</span>
                    <span className="font-medium text-white truncate max-w-[190px]">
                      {threadContext.lead?.name || threadContext.lead?.email}
                    </span>
                  </div>
                  {threadContext.lead?.company && (
                    <div className="flex items-center justify-between text-gray-300">
                      <span className="text-gray-500">Company:</span>
                      <span className="text-gray-200">{threadContext.lead.company}</span>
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
                      (confVal !== null ? 'gemini-decision-1' : null);
                    const isCampaignLinked =
                      threadContext.is_campaign_linked ??
                      Boolean(threadContext.campaign || threadContext.campaign_lead);

                    return (
                      <div className="mt-2 pt-2 border-t border-white/[0.06] space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                            Stage 1 Triage
                          </span>
                          <button
                            type="button"
                            onClick={() => handleAnalyzeThread(Boolean(intentVal))}
                            disabled={isTriagingThread || !isCampaignLinked}
                            title={
                              isCampaignLinked
                                ? 'Analyze thread via Gemini Decision 1'
                                : 'Campaign-linked lead required for AI triage'
                            }
                            className="px-2 py-0.5 rounded bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/30 text-blue-300 text-[10px] font-medium inline-flex items-center gap-1 transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                          >
                            {isTriagingThread ? (
                              <ScalePodsMicroLoader variant="pulse" size={11} className="text-blue-400" />
                            ) : (
                              <Sparkles className="w-2.5 h-2.5" />
                            )}
                            <span>{intentVal ? 'Re-analyze' : 'Analyze Now'}</span>
                          </button>
                        </div>

                        {!isCampaignLinked && !intentVal && (
                          <p className="text-[10px] text-zinc-500 leading-snug">
                            Campaign-linked lead required for AI triage (conserves credits).
                          </p>
                        )}

                        {triageError && (
                          <p className="text-[10px] text-amber-400 leading-snug">{triageError}</p>
                        )}

                        {intentVal && (
                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-gray-500">Intent:</span>
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-mono uppercase bg-emerald-950/40 text-emerald-300 border border-emerald-500/25">
                                {String(intentVal).replace(/_/g, ' ')}
                              </span>
                            </div>
                            {confVal !== null && (
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <span className="text-gray-500">Confidence:</span>
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-emerald-950/40 text-emerald-300 border border-emerald-500/25">
                                  {Math.round(confVal * 100)}% conf · {modelVal || 'gemini-decision-1'}
                                </span>
                              </div>
                            )}
                            {urgVal !== null && (
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-gray-500">Urgency:</span>
                                <span className="font-mono text-[10px] text-zinc-300">
                                  {urgVal >= 0.75 ? 'High' : urgVal >= 0.4 ? 'Medium' : 'Low'} ({Math.round(urgVal * 100)}%)
                                </span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {pendingDraft?.draft_model && (
                    <div className="flex items-center justify-between gap-2 text-gray-300">
                      <span className="text-gray-500 shrink-0">Stage 2 Drafter:</span>
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-blue-950/40 text-blue-300 border border-blue-500/25 truncate">
                        {pendingDraft.draft_model}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Section 2: AI Generated Reply Draft */}
              <div className="p-3.5 rounded-xl bg-[#111318] border border-[#1e222b] space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-500 inline-flex items-center gap-1">
                    Suggested Reply
                    <InfoTooltip
                      label="Suggested reply info"
                      content="AI drafts are calibrated with your Reply Agent knowledge base and classified intent."
                    />
                  </span>
                  <div className="flex items-center gap-1 bg-[#0a0b0d] p-0.5 rounded-lg border border-[#1e222b]">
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
                            : 'text-gray-400 hover:text-white'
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
                      className="text-blue-400"
                    />
                  </div>
                ) : (pendingDraft?.suggested_body || pendingDraft?.reply_body) ? (
                  <div className="space-y-2.5">
                    <div className="p-3 rounded-lg bg-[#0a0b0d] border border-[#1e222b] text-gray-200 text-xs leading-relaxed whitespace-pre-wrap font-sans">
                      {pendingDraft.suggested_body || pendingDraft.reply_body}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={handleInsertDraft}
                        className="flex-1 py-1.5 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors shadow-sm"
                      >
                        <CornerDownLeft className="w-3.5 h-3.5" />
                        <span>Insert in Reply</span>
                      </button>

                      <button
                        onClick={handleCopyDraft}
                        className="p-1.5 rounded-lg border border-[#1e222b] text-gray-400 hover:text-white hover:bg-[#161922] transition-colors"
                        title="Copy draft"
                      >
                        {copiedDraft ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>

                      <button
                        onClick={() => handleGenerateDraft(selectedTone)}
                        disabled={isGeneratingDraft}
                        className="p-1.5 rounded-lg border border-[#1e222b] text-gray-400 hover:text-white hover:bg-[#161922] transition-colors disabled:opacity-50"
                        title="Regenerate draft"
                      >
                        {isGeneratingDraft ? (
                          <ScalePodsMicroLoader variant="orbit" size={14} className="text-blue-400" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="py-6 text-center space-y-2">
                    <Bot className="w-6 h-6 text-gray-600 mx-auto" />
                    <p className="text-xs text-gray-400">No active draft</p>
                    <button
                      onClick={() => handleGenerateDraft(selectedTone)}
                      className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Generate Draft</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Section 3: Instantly-Style Quick Playbook Prompts */}
              <div className="space-y-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">Quick Actions</span>
                <div className="flex flex-col gap-1.5">
                  <button
                    onClick={() => handleGenerateDraft('push_for_call', 'Propose a quick 15-minute introductory meeting and share booking link')}
                    className="w-full text-left p-2 rounded-lg bg-[#18181B] hover:bg-zinc-800 border border-[#27272A] text-[11px] text-gray-300 transition-colors flex items-center justify-between group"
                  >
                    <span>Propose 15-min calendar link</span>
                    <ArrowRight className="w-3 h-3 text-gray-600 group-hover:text-blue-400 transition-colors" />
                  </button>
                  <button
                    onClick={() => handleGenerateDraft('handle_objection', 'Acknowledge budget concern, explain ROI and propose a pilot')}
                    className="w-full text-left p-2 rounded-lg bg-[#18181B] hover:bg-zinc-800 border border-[#27272A] text-[11px] text-gray-300 transition-colors flex items-center justify-between group"
                  >
                    <span>Address pricing &amp; show ROI</span>
                    <ArrowRight className="w-3 h-3 text-gray-600 group-hover:text-blue-400 transition-colors" />
                  </button>
                  <button
                    onClick={() => handleGenerateDraft('concise', 'Politely acknowledge they are away and confirm checking in next month')}
                    className="w-full text-left p-2 rounded-lg bg-[#18181B] hover:bg-zinc-800 border border-[#27272A] text-[11px] text-gray-300 transition-colors flex items-center justify-between group"
                  >
                    <span>Out-of-Office polite touch</span>
                    <ArrowRight className="w-3 h-3 text-gray-600 group-hover:text-blue-400 transition-colors" />
                  </button>
                </div>
              </div>

              {/* Section 4: Previous Copilot Interaction Stream */}
              {copilotHistory.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-[#1e222b]">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">Copilot Session</span>
                  <div className="space-y-2">
                    {copilotHistory.slice(-4).map((item, idx) => (
                      <div
                        key={idx}
                        className={`p-2 rounded-lg text-[11px] leading-relaxed ${
                          item.role === 'user'
                            ? 'bg-blue-950/30 border border-blue-500/20 text-blue-200'
                            : 'bg-[#0a0b0d] border border-[#1e222b] text-gray-300 whitespace-pre-wrap'
                        }`}
                      >
                        <div className="text-[9px] text-gray-500 font-mono mb-1">{item.time} · {item.role}</div>
                        {item.text}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Bottom Prompt Input: Ask AI Copilot... (with bottom clearance for floating Help/AI launcher) */}
            <div className="p-3 pb-20 border-t border-[#1e222b] bg-[#111318]">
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
                  className="w-full pl-3 pr-9 py-2 text-xs bg-[#0a0b0d] border border-[#1e222b] rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
                />
                <button
                  type="submit"
                  disabled={!aiPromptInput.trim() || isGeneratingDraft}
                  className="absolute right-1.5 p-1 rounded-md bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-40 transition-colors"
                  title="Submit instruction"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
