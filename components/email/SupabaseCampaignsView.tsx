'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { setUrlParams } from '@/lib/email/url-state';
import { useDebouncedValue } from '@/lib/email/hooks';
import { ConfirmDialog } from '@/components/email/ui';
import {
  Send,
  Plus,
  RefreshCw,
  Trash2,
  CheckCircle2,
  AlertCircle,
  X,
  Play,
  Pause,
  ArrowLeft,
  Clock,
  Calendar,
  Layers,
  Mail,
  Shield,
  ShieldCheck,
  Sliders,
  ChevronRight,
  Eye,
  Dice5,
  Sparkles,
  Info,
  Check,
  AlertTriangle,
  Users,
  Settings as SettingsIcon,
  BarChart3,
  FileText,
  Upload,
  Search,
  Zap,
  CheckSquare,
  FileSpreadsheet,
  ThumbsUp,
  ThumbsDown,
  Globe,
  Linkedin,
  ArrowRight,
  Pencil,
  SlidersHorizontal,
  ArrowUpDown,
  ChevronDown,
  MailOpen,
  MousePointerClick,
  CornerUpLeft,
  ArrowUp,
  ArrowDown,
  FileEdit,
  ListFilter,
  UserCheck,
  CalendarCheck,
  Trophy,
  UserX,
  Plane,
  XCircle,
  Ban,
} from 'lucide-react';
import {
  DEFAULT_BUSINESS_DAYS,
  DEFAULT_WINDOW_END,
  DEFAULT_WINDOW_START,
  detectStepWindowConflict,
  formatStepScheduleBadge,
  inspectExactStepGlobalWindow,
  ScheduleMode,
  validateCampaignSettings,
} from '@/lib/email/schedule-engine';
import { formatLiveClockInTimezone } from '@/lib/email/timezones';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { parseSpintax, renderTemplatePreview } from '@/lib/email/spintax';
import { LeadImportModal } from './LeadImportModal';
import { SupabaseEmailAccount } from '@/lib/email/types';
import type { ActiveCampaignSummary } from '@/lib/email/ai-ops-agent';
import {
  Checkbox,
  Select,
  TimePicker,
  DateTimePicker,
  TimezonePicker,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  Popover,
  PopoverTrigger,
  PopoverContent,
  ScalePodsTooltip,
  InfoTooltip,
} from '@/components/email/ui';
import {
  ScalePodsOrbitalLoader,
  ScalePodsMicroLoader,
  ScalePodsCheckDraw,
  ScalePodsStatusBeacon,
  ScalePodsEmptyEmblem,
  ScalePodsCampaignIgnition,
  ScalePodsHeroReveal,
} from '@/components/email/ui/animations';

/**
 * Controlled integer input that strips leading zeros cleanly when typing (e.g. 0 -> 15, never 015).
 */
function NumericField({
  value,
  min = 0,
  max = 999,
  placeholder,
  onCommit,
  className = '',
}: {
  value: number;
  min?: number;
  max?: number;
  placeholder?: string;
  onCommit: (next: number) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState(String(value ?? min));
  const [isFocused, setIsFocused] = useState(false);

  useEffect(() => {
    if (!isFocused) {
      setDraft(String(value ?? min));
    }
  }, [value, min, isFocused]);

  return (
    <input
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      placeholder={placeholder}
      value={draft}
      onFocus={(e) => {
        setIsFocused(true);
        if (draft === '0') {
          e.target.select();
        }
      }}
      onChange={(e) => {
        const digitsOnly = e.target.value.replace(/[^\d]/g, '');
        const stripped = digitsOnly.replace(/^0+(?=\d)/, '');
        setDraft(stripped);
        if (stripped !== '') {
          const parsed = Math.max(min, Math.min(max, parseInt(stripped, 10) || 0));
          onCommit(parsed);
        }
      }}
      onBlur={() => {
        setIsFocused(false);
        const parsed = Math.max(min, Math.min(max, parseInt(draft, 10) || min));
        setDraft(String(parsed));
        onCommit(parsed);
      }}
      className={className}
    />
  );
}

export type SupabaseCampaignStatus = 'draft' | 'active' | 'paused' | 'completed';

export interface SupabaseStepVariant {
  id: string;
  name: string;
  subject: string;
  body: string;
  weight: number;
}

export interface SupabaseCampaignStep {
  id: string;
  campaign_id: string;
  workspace_id: string;
  step_order: number;
  schedule_mode: ScheduleMode;
  delay_days: number;
  delay_hours: number;
  delay_minutes?: number;
  allowed_days?: string[] | null;
  window_start?: string | null;
  window_end?: string | null;
  exact_send_at?: string | null;
  respect_global_window?: boolean | null;
  text_only: boolean;
  variants: SupabaseStepVariant[];
  created_at: string;
  updated_at: string;
}

export interface SupabaseCampaign {
  id: string;
  workspace_id: string;
  created_by: string;
  name: string;
  status: SupabaseCampaignStatus;
  timezone: string;
  send_days: string[];
  send_window_start: string;
  send_window_end: string;
  min_delay_seconds: number;
  max_delay_seconds: number;
  max_delay_jitter_seconds?: number;
  stop_on_reply: boolean;
  insert_unsubscribe_header: boolean;
  include_physical_address?: boolean;
  auto_pause_bounce_rate: number;
  auto_pause_on_high_bounce?: boolean;
  bounce_rate_threshold?: number;
  min_sends_before_bounce_check?: number;
  pause_reason?: string | null;
  enable_esp_matching?: boolean;
  skip_invalid_leads?: boolean;
  skip_if_in_other_campaign?: boolean;
  track_opens?: boolean;
  track_clicks?: boolean;
  text_only_first_touch?: boolean;
  auto_suppress_crm_statuses?: string[];
  auto_blocklist_on_suppress?: boolean;
  stop_on_auto_reply?: boolean;
  stop_company_on_reply?: boolean;
  daily_limit?: number | null;
  start_date?: string | null;
  end_date?: string | null;
  copy_readiness_score?: number | null;
  copy_warnings?: string[];
  copy_checked_at?: string | null;
  created_at: string;
  updated_at: string;
  steps_count?: number;
  assigned_account_ids?: string[];
  assigned_inboxes_count?: number;
  leads_count?: number;
  sequence_started?: number;
  completed_leads?: number;
  progress_pct?: number;
  sent_count?: number;
  open_count?: number;
  click_count?: number;
  reply_count?: number;
  open_rate?: number;
  click_rate?: number;
  reply_rate?: number;
  opportunities_count?: number;
  steps?: SupabaseCampaignStep[];
  assigned_accounts?: Array<{
    id: string;
    email: string;
    display_name: string | null;
    provider: string;
    daily_send_limit: number;
    is_active: boolean;
    status: string;
  }>;
}

export interface SupabaseCampaignLeadItem {
  id: string;
  campaign_id: string;
  lead_id: string;
  status: 'pending' | 'queued' | 'sent' | 'replied' | 'bounced' | 'unsubscribed' | 'completed' | 'paused' | 'failed';
  crm_status?: string;
  crm_notes?: string;
  current_step_order: number;
  next_send_at: string | null;
  assigned_account_id: string | null;
  assigned_account_email: string | null;
  assigned_account_name: string | null;
  last_error: string | null;
  sent_at: string | null;
  replied_at?: string | null;
  opened?: boolean;
  clicked?: boolean;
  replied?: boolean;
  created_at: string;
  email: string;
  first_name: string;
  last_name: string;
  company: string;
  phone: string;
  job_title: string;
  website: string;
  custom_fields: Record<string, any>;
  esp_type?: 'google' | 'microsoft' | 'other' | null;
  verification_status?: string;
  verified_at?: string | null;
}

function stripHtmlPreview(raw: string | null | undefined): string {
  if (!raw) return '';
  return String(raw)
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6])>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

const WEEKDAY_OPTIONS = [
  { key: 'mon', label: 'Mon' },
  { key: 'tue', label: 'Tue' },
  { key: 'wed', label: 'Wed' },
  { key: 'thu', label: 'Thu' },
  { key: 'fri', label: 'Fri' },
  { key: 'sat', label: 'Sat' },
  { key: 'sun', label: 'Sun' },
];

export interface ActiveCampaignContextPayload {
  campaignId: string | null;
  campaignName: string | null;
  campaignStatus: string | null;
  subTab: 'editor' | 'settings' | 'leads' | 'subsequences' | 'analytics' | null;
  stepOrder: number | null;
  campaignSummary?: ActiveCampaignSummary | null;
}

interface SupabaseCampaignsViewProps {
  onRefreshStats?: () => void;
  onActiveCampaignChange?: (campaignId: string | null) => void;
  onActiveCampaignContextChange?: (ctx: ActiveCampaignContextPayload) => void;
}

export function SupabaseCampaignsView({
  onRefreshStats,
  onActiveCampaignChange,
  onActiveCampaignContextChange,
}: SupabaseCampaignsViewProps) {
  // Campaign list state
  const [campaigns, setCampaigns] = useState<SupabaseCampaign[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | SupabaseCampaignStatus | 'error'>('all');
  const [campaignSort, setCampaignSort] = useState<'newest' | 'oldest' | 'name_asc' | 'highest_sent' | 'highest_reply'>('newest');
  const [campaignStatusPopoverOpen, setCampaignStatusPopoverOpen] = useState(false);
  const [campaignSortPopoverOpen, setCampaignSortPopoverOpen] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    onConfirm: () => Promise<void> | void;
  } | null>(null);

  const searchParams = useSearchParams();
  // Selected campaign detail state (persisted in URL query params across refreshes)
  const [selectedCampaignId, setSelectedCampaignId] = useState<string | null>(() =>
    searchParams.get('campaignId')
  );
  const [currentCampaign, setCurrentCampaign] = useState<SupabaseCampaign | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [isCheckingCopy, setIsCheckingCopy] = useState(false);
  const [copyAuditMeta, setCopyAuditMeta] = useState<{
    readiness_score: number;
    readiness_tier: string;
    warnings: string[];
    model: string;
  } | null>(null);
  const [activeTab, setActiveTab] = useState<'editor' | 'settings' | 'leads' | 'subsequences' | 'analytics'>(() => {
    const ctab = searchParams.get('ctab');
    if (ctab && ['editor', 'settings', 'leads', 'subsequences', 'analytics'].includes(ctab)) {
      return ctab as 'editor' | 'settings' | 'leads' | 'subsequences' | 'analytics';
    }
    return 'editor';
  });

  useEffect(() => {
    onActiveCampaignChange?.(selectedCampaignId);
    setUrlParams({
      campaignId: selectedCampaignId,
      ctab: selectedCampaignId ? activeTab : null,
    });
  }, [selectedCampaignId, activeTab, onActiveCampaignChange]);

  // Step editor & subsequence state
  const [selectedStepIndex, setSelectedStepIndex] = useState<number>(0);
  const [subsequences, setSubsequences] = useState<any[]>([]);

  useEffect(() => {
    onActiveCampaignContextChange?.({
      campaignId: selectedCampaignId,
      campaignName: selectedCampaignId ? currentCampaign?.name || null : null,
      campaignStatus: selectedCampaignId ? currentCampaign?.status || null : null,
      subTab: selectedCampaignId ? activeTab : null,
      stepOrder:
        selectedCampaignId && activeTab === 'editor'
          ? currentCampaign?.steps?.[selectedStepIndex]?.step_order ?? selectedStepIndex + 1
          : null,
      campaignSummary:
        selectedCampaignId && currentCampaign
          ? {
              status: currentCampaign.status,
              timezone: currentCampaign.timezone,
              send_days: currentCampaign.send_days,
              send_window_start: currentCampaign.send_window_start,
              send_window_end: currentCampaign.send_window_end,
              step_count: currentCampaign.steps?.length || 0,
              subsequence_names: subsequences.map((s: any) => s.name).filter(Boolean),
              auto_suppress_crm_statuses: currentCampaign.auto_suppress_crm_statuses || ['unsubscribe'],
              auto_blocklist_on_suppress: currentCampaign.auto_blocklist_on_suppress !== false,
              stop_on_auto_reply: !!currentCampaign.stop_on_auto_reply,
              stop_company_on_reply: !!currentCampaign.stop_company_on_reply,
            }
          : null,
    });
  }, [
    selectedCampaignId,
    currentCampaign,
    subsequences,
    activeTab,
    selectedStepIndex,
    onActiveCampaignContextChange,
  ]);
  const [ignitingCampaignId, setIgnitingCampaignId] = useState<string | null>(null);
  const [activeVariantIndex, setActiveVariantIndex] = useState<number>(0);
  const [isSavingStep, setIsSavingStep] = useState(false);
  const [isStepDirty, setIsStepDirty] = useState(false);
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [previewRollCounter, setPreviewRollCounter] = useState(0);
  const [previewLeadId, setPreviewLeadId] = useState<string>('sample');
  const [previewSenderId, setPreviewSenderId] = useState<string>('');

  // Settings tab state
  const [availableAccounts, setAvailableAccounts] = useState<SupabaseEmailAccount[]>([]);
  const [isLoadingAccounts, setIsLoadingAccounts] = useState(false);
  const [isSavingSettings, setIsSavingSettings] = useState(false);

  // Bounce & Deliverability Breakdown UI state
  const [bouncePanelOpen, setBouncePanelOpen] = useState(true);
  const [bounceSearch, setBounceSearch] = useState('');
  const [bounceTypeFilter, setBounceTypeFilter] = useState<'all' | 'hard' | 'soft' | 'unknown'>('all');

  // Leads tab state
  const [campaignLeads, setCampaignLeads] = useState<SupabaseCampaignLeadItem[]>([]);
  const [leadSummary, setLeadSummary] = useState<{
    total: number;
    verified_safe: number;
    interested: number;
    bounced: number;
    completed: number;
    reached_out: number;
  } | null>(null);
  const [customVariableKeys, setCustomVariableKeys] = useState<string[]>([]);
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [isLoadingLeads, setIsLoadingLeads] = useState(false);
  const [leadPage, setLeadPage] = useState(1);
  const [leadPageSize, setLeadPageSize] = useState(50);
  const [leadPagination, setLeadPagination] = useState<{
    page: number;
    limit: number;
    total: number;
    total_pages: number;
    has_more: boolean;
  }>({ page: 1, limit: 50, total: 0, total_pages: 1, has_more: false });
  const [leadSearchQuery, setLeadSearchQuery] = useState('');
  const debouncedLeadSearchQuery = useDebouncedValue(leadSearchQuery, 300);
  const [leadStatusFilter, setLeadStatusFilter] = useState<string>('all');
  const [leadCrmFilter, setLeadCrmFilter] = useState<string>('all');
  const [leadVerificationFilter, setLeadVerificationFilter] = useState<string>('all');
  const [leadEspFilter, setLeadEspFilter] = useState<string>('all');
  const [leadEngOpened, setLeadEngOpened] = useState<boolean>(false);
  const [leadEngClicked, setLeadEngClicked] = useState<boolean>(false);
  const [leadEngReplied, setLeadEngReplied] = useState<boolean>(false);
  const [leadFilterCategory, setLeadFilterCategory] = useState<'lead_status' | 'crm_status' | 'verification' | 'esp' | 'engagement'>('lead_status');
  const [leadFiltersOpen, setLeadFiltersOpen] = useState<boolean>(false);
  const [leadSortField, setLeadSortField] = useState<'created_at' | 'first_name' | 'last_name' | 'email' | 'company' | 'esp_type' | 'crm_status'>('created_at');
  const [leadSortDir, setLeadSortDir] = useState<'asc' | 'desc'>('desc');
  const [leadSortHoverField, setLeadSortHoverField] = useState<'created_at' | 'first_name' | 'last_name' | 'email' | 'company' | 'esp_type' | 'crm_status'>('first_name');
  const [leadSortOpen, setLeadSortOpen] = useState<boolean>(false);
  const [verifyOnUpload, setVerifyOnUpload] = useState<boolean>(false);
  const [creditBalance, setCreditBalance] = useState<number | null>(null);
  const [isDispatching, setIsDispatching] = useState(false);
  const [isVerifyingLeads, setIsVerifyingLeads] = useState(false);

  // Subsequences tab state
  const [isLoadingSubsequences, setIsLoadingSubsequences] = useState(false);
  const [isCreatingSubseq, setIsCreatingSubseq] = useState(false);
  const [editingSubseqId, setEditingSubseqId] = useState<string | null>(null);
  const [complianceNoteDismissed, setComplianceNoteDismissed] = useState(false);
  const [newSubseqForm, setNewSubseqForm] = useState({
    name: '',
    trigger_type: 'crm_status' as 'crm_status' | 'keyword' | 'ooo_resume' | 'click',
    trigger_crm_status: 'interested',
    trigger_keywords: '',
    delay_days: 0,
    delay_hours: 0,
    delay_minutes: 5,
    subject: '',
    body: '',
  });

  // Add Leads Modal state (managed by shared <LeadImportModal />)
  const [isAddLeadsModalOpen, setIsAddLeadsModalOpen] = useState(false);

  // Edit Customer / Lead Modal state
  const [editingLead, setEditingLead] = useState<SupabaseCampaignLeadItem | null>(null);
  const [editLeadForm, setEditLeadForm] = useState({
    email: '',
    first_name: '',
    last_name: '',
    company: '',
    phone: '',
    job_title: '',
    website: '',
    status: 'pending',
    crm_status: 'lead',
    crm_notes: '',
  });
  const [isSavingLead, setIsSavingLead] = useState(false);
  const [isSavingName, setIsSavingName] = useState(false);

  // Create Campaign Modal state
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [newCampaignName, setNewCampaignName] = useState('');
  const [newCampaignTimezone, setNewCampaignTimezone] = useState('Asia/Kolkata');
  const [isCreatingCampaign, setIsCreatingCampaign] = useState(false);

  // Analytics state
  const [analyticsData, setAnalyticsData] = useState<any>(null);
  const [isLoadingAnalytics, setIsLoadingAnalytics] = useState(false);

  const fetchAnalytics = useCallback(async (campaignId: string) => {
    try {
      setIsLoadingAnalytics(true);
      const res = await fetch(`/api/email/campaigns/${campaignId}/analytics`);
      const data = await res.json();
      if (data.success) {
        setAnalyticsData(data);
      }
    } catch (err) {
      console.error('Failed to load analytics:', err);
    } finally {
      setIsLoadingAnalytics(false);
    }
  }, []);

  // Show Toast
  const showToast = (type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 4500);
  };

  // 1. Fetch campaigns list
  const fetchCampaigns = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/email/campaigns');
      const data = await res.json();
      if (data.success) {
        setCampaigns(data.campaigns || []);
      } else {
        showToast('error', data.error || 'Failed to load campaigns');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Network error loading campaigns');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      const scope = detail.scope || detail.affected?.scope;
      if (
        !scope ||
        scope === 'campaigns' ||
        scope === 'campaign_steps' ||
        scope === 'campaign_settings' ||
        scope === 'campaign_subsequences' ||
        scope === 'all'
      ) {
        fetchCampaigns();
        if (detail.campaignId && detail.campaignId !== selectedCampaignId && scope === 'campaigns') {
          setSelectedCampaignId(detail.campaignId);
        }
      }
    };
    window.addEventListener('scalepods:data-mutated', handler);
    return () => window.removeEventListener('scalepods:data-mutated', handler);
  }, [fetchCampaigns, selectedCampaignId]);

  useEffect(() => {
    fetchCampaigns();
  }, [fetchCampaigns]);

  // 2. Fetch single campaign detail
  const fetchCampaignDetail = useCallback(async (id: string, preserveStepSelection = false) => {
    if (!preserveStepSelection) setIsLoadingDetail(true);
    try {
      const res = await fetch(`/api/email/campaigns/${id}`);
      const data = await res.json();
      if (data.success && data.campaign) {
        setCurrentCampaign(data.campaign);
        if (!preserveStepSelection) {
          setSelectedStepIndex(0);
          setActiveVariantIndex(0);
        }
      } else {
        showToast('error', data.error || 'Failed to load campaign detail');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Network error loading campaign');
    } finally {
      if (!preserveStepSelection) setIsLoadingDetail(false);
    }
  }, []);

  // 3. Fetch workspace email accounts for rotation settings
  const fetchAvailableAccounts = useCallback(async () => {
    setIsLoadingAccounts(true);
    try {
      const res = await fetch('/api/email/email-accounts');
      const data = await res.json();
      if (data.success) {
        setAvailableAccounts(data.accounts || []);
      }
    } catch (err) {
      console.error('Failed to load email accounts for rotation:', err);
    } finally {
      setIsLoadingAccounts(false);
    }
  }, []);

  // 4. Fetch Campaign Leads (paginated server-side)
  const fetchCampaignLeads = useCallback(
    async (campaignId: string, pageOverride?: number, limitOverride?: number) => {
      setIsLoadingLeads(true);
      try {
        const targetPage = pageOverride ?? leadPage;
        const targetLimit = limitOverride ?? leadPageSize;
        const params = new URLSearchParams({
          page: String(targetPage),
          limit: String(targetLimit),
        });
        if (debouncedLeadSearchQuery.trim()) params.set('search', debouncedLeadSearchQuery.trim());
        if (leadStatusFilter !== 'all') params.set('status', leadStatusFilter);
        const res = await fetch(`/api/email/campaigns/${campaignId}/leads?${params.toString()}`);
        const data = await res.json();
        if (data.success) {
          setCampaignLeads(data.leads || []);
          setLeadSummary(data.summary || null);
          if (data.pagination) {
            setLeadPagination(data.pagination);
          } else {
            const total = Number(data.total ?? data.summary?.total ?? (data.leads || []).length);
            setLeadPagination({
              page: targetPage,
              limit: targetLimit,
              total,
              total_pages: Math.max(1, Math.ceil(total / targetLimit)),
              has_more: targetPage * targetLimit < total,
            });
          }
          setCustomVariableKeys(Array.isArray(data.custom_variable_keys) ? data.custom_variable_keys : []);
          setSelectedLeadIds([]);
        } else {
          showToast('error', data.error || 'Failed to load campaign leads');
        }
      } catch (err: any) {
        showToast('error', err?.message || 'Network error loading leads');
      } finally {
        setIsLoadingLeads(false);
      }
    },
    [leadPage, leadPageSize, debouncedLeadSearchQuery, leadStatusFilter]
  );

  useEffect(() => {
    setLeadPage(1);
  }, [selectedCampaignId, debouncedLeadSearchQuery, leadStatusFilter, leadPageSize]);

  useEffect(() => {
    if (!selectedCampaignId) return;
    fetchCampaignLeads(selectedCampaignId, leadPage, leadPageSize);
  }, [selectedCampaignId, leadPage, leadPageSize, fetchCampaignLeads]);

  const fetchSubsequences = useCallback(async (campaignId: string) => {
    setIsLoadingSubsequences(true);
    try {
      const res = await fetch(`/api/email/campaigns/${campaignId}/subsequences`);
      const data = await res.json();
      if (data.success) {
        setSubsequences(data.subsequences || []);
      }
    } catch (err) {
      console.error('Failed to load subsequences:', err);
    } finally {
      setIsLoadingSubsequences(false);
    }
  }, []);

  useEffect(() => {
    if (!isAddLeadsModalOpen) return;
    fetch('/api/email/credits')
      .then((r) => r.json())
      .then((d) => {
        if (d.success && d.wallet) setCreditBalance(d.wallet.balance);
      })
      .catch(() => {});
  }, [isAddLeadsModalOpen]);

  useEffect(() => {
    if (selectedCampaignId) {
      setCopyAuditMeta(null);
      fetchCampaignDetail(selectedCampaignId);
      fetchAvailableAccounts();
      fetchCampaignLeads(selectedCampaignId);
      fetchSubsequences(selectedCampaignId);
      fetchAnalytics(selectedCampaignId);
    }
  }, [selectedCampaignId, fetchCampaignDetail, fetchAvailableAccounts, fetchCampaignLeads, fetchSubsequences, fetchAnalytics]);

  const handleCheckCopyScore = async () => {
    if (!currentCampaign) return;
    setIsCheckingCopy(true);
    try {
      const res = await fetch(`/api/email/campaigns/${currentCampaign.id}/copy-check`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast('error', data.error || 'Copy readiness check failed');
        return;
      }
      const audit = data.audit;
      setCopyAuditMeta({
        readiness_score: audit.readiness_score,
        readiness_tier: audit.readiness_tier,
        warnings: audit.warnings || [],
        model: audit.model || 'gemini-decision-1',
      });
      setCurrentCampaign((prev) =>
        prev
          ? {
              ...prev,
              copy_readiness_score: audit.readiness_score,
              copy_warnings: audit.warnings || [],
              copy_checked_at: audit.checked_at,
            }
          : prev
      );
      showToast(
        'success',
        `Copy Readiness: ${audit.readiness_score}/100 (${audit.readiness_tier}) via ${audit.model}`
      );
    } catch (err: any) {
      showToast('error', err?.message || 'Network error checking copy score');
    } finally {
      setIsCheckingCopy(false);
    }
  };

  useEffect(() => {
    if (!selectedCampaignId) return;
    const onMutated = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      if (detail.source === 'campaigns_leads_local') return;
      const scope = detail.scope || detail.affected?.scope;
      const matchesCampaign = !detail.campaignId || detail.campaignId === selectedCampaignId;
      if (!scope || scope === 'email_accounts' || scope === 'all') {
        fetchAvailableAccounts();
      }
      if (!matchesCampaign) return;
      if (!scope || scope === 'leads' || scope === 'campaign_leads' || scope === 'campaigns' || scope === 'all') {
        fetchCampaignLeads(selectedCampaignId);
        fetchAnalytics(selectedCampaignId);
      }
      if (!scope || scope === 'campaign_subsequences' || scope === 'campaigns' || scope === 'all') {
        fetchSubsequences(selectedCampaignId);
      }
      if (!scope || scope === 'campaign_steps' || scope === 'campaign_settings' || scope === 'campaigns' || scope === 'all') {
        if (scope === 'campaign_steps' || scope === 'campaigns' || !scope) {
          setCopyAuditMeta(null);
        }
        fetchCampaignDetail(selectedCampaignId, true);
      }
    };
    window.addEventListener('scalepods:data-mutated', onMutated);
    return () => window.removeEventListener('scalepods:data-mutated', onMutated);
  }, [selectedCampaignId, fetchCampaignLeads, fetchAnalytics, fetchAvailableAccounts, fetchSubsequences, fetchCampaignDetail]);

  // Handle Create Campaign
  const handleCreateCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCampaignName.trim()) {
      showToast('error', 'Campaign name is required');
      return;
    }

    setIsCreatingCampaign(true);
    try {
      const res = await fetch('/api/email/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newCampaignName.trim(),
          timezone: newCampaignTimezone,
        }),
      });

      const data = await res.json();
      if (data.success && data.campaign) {
        showToast('success', `Campaign "${data.campaign.name}" created successfully`);
        setIsCreateModalOpen(false);
        setNewCampaignName('');
        await fetchCampaigns();
        setSelectedCampaignId(data.campaign.id);
      } else {
        showToast('error', data.error || 'Failed to create campaign');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Network error creating campaign');
    } finally {
      setIsCreatingCampaign(false);
    }
  };

  // Handle Toggle Campaign Status (Start / Pause)
  const handleToggleStatus = async (campaign: SupabaseCampaign, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const action = campaign.status === 'active' ? 'pause' : 'start';
    if (action === 'start') {
      setIgnitingCampaignId(campaign.id);
    }

    try {
      const res = await fetch(`/api/email/campaigns/${campaign.id}/${action}`, {
        method: 'POST',
      });
      const data = await res.json();
      if (data.success) {
        showToast('success', `Campaign ${action === 'start' ? 'activated' : 'paused'} successfully`);
        if (action === 'start') {
          setTimeout(() => {
            setIgnitingCampaignId((prev) => (prev === campaign.id ? null : prev));
          }, 1400);
        }
        setCampaigns((prev) =>
          prev.map((c) =>
            c.id === campaign.id
              ? { ...c, status: action === 'start' ? 'active' : 'paused' }
              : c
          )
        );
        if (currentCampaign && currentCampaign.id === campaign.id) {
          setCurrentCampaign({
            ...currentCampaign,
            status: action === 'start' ? 'active' : 'paused',
          });
        }
      } else {
        setIgnitingCampaignId(null);
        showToast('error', data.error || `Failed to ${action} campaign`);
      }
    } catch (err: any) {
      setIgnitingCampaignId(null);
      showToast('error', err?.message || `Failed to ${action} campaign`);
    }
  };

  // Handle Delete Campaign
  const handleDeleteCampaign = (campaignId: string, campaignName: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setConfirmState({
      title: 'Delete Campaign?',
      description: `Are you sure you want to permanently delete "${campaignName}"? All steps, schedules, and analytics will be removed.`,
      confirmLabel: 'Delete Campaign',
      onConfirm: async () => {
        try {
          const res = await fetch(`/api/email/campaigns/${campaignId}`, {
            method: 'DELETE',
          });
          const data = await res.json();
          if (data.success) {
            showToast('success', `Campaign "${campaignName}" deleted`);
            if (selectedCampaignId === campaignId) {
              setSelectedCampaignId(null);
              setCurrentCampaign(null);
            }
            await fetchCampaigns();
          } else {
            showToast('error', data.error || 'Failed to delete campaign');
          }
        } catch (err: any) {
          showToast('error', err?.message || 'Network error deleting campaign');
        }
      },
    });
  };

  // Handle Add Step to Sequence
  const handleAddStep = async () => {
    if (!currentCampaign) return;

    try {
      const res = await fetch(`/api/email/campaigns/${currentCampaign.id}/steps`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          schedule_mode: 'relative',
          delay_days: 2,
          delay_hours: 0,
          text_only: false,
          variants: [
            {
              id: 'a',
              name: 'Variant A',
              subject: 'Follow up: {{company}}',
              body: 'Hi {{first_name}},\n\nWanted to quickly bump this to the top of your inbox. Did you get a chance to review my previous note?\n\nBest,\nAlex',
              weight: 100,
            },
          ],
        }),
      });

      const data = await res.json();
      if (data.success && data.step) {
        showToast('success', `Step ${(currentCampaign.steps?.length || 0) + 1} added`);
        const updatedSteps = [...(currentCampaign.steps || []), data.step];
        setCurrentCampaign({
          ...currentCampaign,
          steps: updatedSteps,
          steps_count: updatedSteps.length,
        });
        setCampaigns((prev) =>
          prev.map((c) =>
            c.id === currentCampaign.id ? { ...c, steps_count: updatedSteps.length } : c
          )
        );
        setSelectedStepIndex(updatedSteps.length - 1);
        setActiveVariantIndex(0);
        window.dispatchEvent(new CustomEvent('scalepods:data-mutated', { detail: { scope: 'campaigns_steps', source: 'campaigns' } }));
      } else {
        showToast('error', data.error || 'Failed to add step');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Network error adding step');
    }
  };

  // Handle Delete Step
  const handleDeleteStep = (stepId: string, stepOrder: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!currentCampaign) return;
    if ((currentCampaign.steps?.length || 0) <= 1) {
      showToast('error', 'Campaigns must contain at least 1 sequence step.');
      return;
    }

    setConfirmState({
      title: `Delete Step ${stepOrder}?`,
      description: `This removes Step ${stepOrder} and its A/B variants from "${currentCampaign.name}".`,
      confirmLabel: 'Delete Step',
      onConfirm: async () => {
        try {
          const res = await fetch(`/api/email/campaigns/${currentCampaign.id}/steps/${stepId}`, {
            method: 'DELETE',
          });
          const data = await res.json();
          if (data.success) {
            showToast('success', `Step ${stepOrder} deleted`);
            await Promise.all([
              fetchCampaignDetail(currentCampaign.id),
              fetchCampaigns(),
            ]);
            window.dispatchEvent(new CustomEvent('scalepods:data-mutated', { detail: { scope: 'campaigns_steps', source: 'campaigns' } }));
          } else {
            showToast('error', data.error || 'Failed to delete step');
          }
        } catch (err: any) {
          showToast('error', err?.message || 'Network error deleting step');
        }
      },
    });
  };

  // Core Step Saver (reused by manual Save, Blur Auto-Save, Step Switch, and Ctrl+S)
  const saveStepPayload = useCallback(
    async (
      campaignId: string,
      step: SupabaseCampaignStep,
      stepIdx: number,
      opts: { showSuccessToast?: boolean } = {}
    ) => {
      setIsSavingStep(true);
      setAutoSaveStatus('saving');
      try {
        const res = await fetch(`/api/email/campaigns/${campaignId}/steps/${step.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            schedule_mode: step.schedule_mode,
            delay_days: step.delay_days,
            delay_hours: step.delay_hours,
            delay_minutes: step.delay_minutes || 0,
            allowed_days: step.allowed_days,
            window_start: step.window_start,
            window_end: step.window_end,
            exact_send_at: step.exact_send_at,
            respect_global_window: step.respect_global_window !== false,
            text_only: step.text_only,
            variants: step.variants,
          }),
        });

        const data = await res.json();
        if (data.success && data.step) {
          setIsStepDirty(false);
          setAutoSaveStatus('saved');
          setCurrentCampaign((prev) => {
            if (!prev || prev.id !== campaignId || !prev.steps) return prev;
            const nextSteps = [...prev.steps];
            if (nextSteps[stepIdx]?.id === step.id) {
              // Preserve local edits if user kept typing while saving, else sync normalized server copy
              nextSteps[stepIdx] = data.step;
            }
            return { ...prev, steps: nextSteps };
          });
          if (opts.showSuccessToast) {
            showToast('success', `Step ${step.step_order} saved`);
          }
        } else {
          setAutoSaveStatus('error');
          if (opts.showSuccessToast) showToast('error', data.error || 'Failed to save step');
        }
      } catch (err: any) {
        setAutoSaveStatus('error');
        if (opts.showSuccessToast) showToast('error', err?.message || 'Network error saving step');
      } finally {
        setIsSavingStep(false);
      }
    },
    []
  );

  // Handle Save Current Step (manual button or Ctrl+S)
  const handleSaveStep = useCallback(async () => {
    if (!currentCampaign || !currentCampaign.steps) return;
    const step = currentCampaign.steps[selectedStepIndex];
    if (!step) return;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    await saveStepPayload(currentCampaign.id, step, selectedStepIndex, { showSuccessToast: true });
  }, [currentCampaign, selectedStepIndex, saveStepPayload]);

  // Debounced auto-save when step is dirty on Editor tab
  useEffect(() => {
    if (!isStepDirty || activeTab !== 'editor' || !currentCampaign?.steps?.[selectedStepIndex]) return;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    const campId = currentCampaign.id;
    const step = currentCampaign.steps[selectedStepIndex];
    const idx = selectedStepIndex;
    autoSaveTimerRef.current = setTimeout(() => {
      saveStepPayload(campId, step, idx, { showSuccessToast: false });
    }, 650);
    return () => {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, [isStepDirty, activeTab, currentCampaign, selectedStepIndex, saveStepPayload]);

  // Ctrl+S / Cmd+S shortcut inside Editor panel
  useEffect(() => {
    if (activeTab !== 'editor' || !currentCampaign) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveStep();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, currentCampaign, handleSaveStep]);

  // Handle Save Settings Tab
  const handleSaveSettings = async () => {
    if (!currentCampaign) return;

    const validation = validateCampaignSettings({
      timezone: currentCampaign.timezone,
      send_days: currentCampaign.send_days,
      send_window_start: currentCampaign.send_window_start,
      send_window_end: currentCampaign.send_window_end,
      min_delay_seconds: currentCampaign.min_delay_seconds ?? 60,
      max_delay_seconds: currentCampaign.max_delay_seconds ?? 180,
      max_delay_jitter_seconds: currentCampaign.max_delay_jitter_seconds ?? 180,
    });
    if (!validation.valid) {
      showToast('error', validation.error || 'Invalid campaign schedule settings');
      return;
    }

    setIsSavingSettings(true);
    try {
      const res = await fetch(`/api/email/campaigns/${currentCampaign.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: currentCampaign.name,
          timezone: currentCampaign.timezone,
          send_days: currentCampaign.send_days,
          send_window_start: currentCampaign.send_window_start,
          send_window_end: currentCampaign.send_window_end,
          min_delay_seconds: currentCampaign.min_delay_seconds,
          max_delay_seconds: currentCampaign.max_delay_seconds,
          max_delay_jitter_seconds: currentCampaign.max_delay_jitter_seconds ?? 180,
          stop_on_reply: currentCampaign.stop_on_reply,
          insert_unsubscribe_header: currentCampaign.insert_unsubscribe_header,
          include_physical_address: !!currentCampaign.include_physical_address,
          auto_pause_bounce_rate: currentCampaign.auto_pause_bounce_rate,
          auto_pause_on_high_bounce: currentCampaign.auto_pause_on_high_bounce !== false,
          bounce_rate_threshold: currentCampaign.bounce_rate_threshold ?? 2.0,
          min_sends_before_bounce_check: currentCampaign.min_sends_before_bounce_check ?? 50,
          enable_esp_matching: !!currentCampaign.enable_esp_matching,
          skip_invalid_leads: currentCampaign.skip_invalid_leads !== false,
          skip_if_in_other_campaign: !!currentCampaign.skip_if_in_other_campaign,
          track_opens: currentCampaign.track_opens !== false,
          track_clicks: !!currentCampaign.track_clicks,
          text_only_first_touch: !!currentCampaign.text_only_first_touch,
          auto_suppress_crm_statuses: currentCampaign.auto_suppress_crm_statuses || ['unsubscribe'],
          auto_blocklist_on_suppress: currentCampaign.auto_blocklist_on_suppress !== false,
          stop_on_auto_reply: !!currentCampaign.stop_on_auto_reply,
          stop_company_on_reply: !!currentCampaign.stop_company_on_reply,
          daily_limit:
            currentCampaign.daily_limit !== undefined && currentCampaign.daily_limit !== null && Number(currentCampaign.daily_limit) > 0
              ? Number(currentCampaign.daily_limit)
              : null,
          start_date: currentCampaign.start_date || null,
          end_date: currentCampaign.end_date || null,
          account_ids: currentCampaign.assigned_account_ids || [],
        }),
      });

      const data = await res.json();
      if (data.success && data.campaign) {
        showToast('success', 'Campaign settings saved successfully');
        setCurrentCampaign((prev) => (prev ? { ...prev, ...data.campaign } : null));
        await fetchCampaigns();
      } else {
        showToast('error', data.error || 'Failed to save settings');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Network error saving settings');
    } finally {
      setIsSavingSettings(false);
    }
  };

  // Step editing helper updates in local memory & flags dirty for auto-save
  const updateCurrentStep = (updates: Partial<SupabaseCampaignStep>) => {
    if (!currentCampaign || !currentCampaign.steps) return;
    const steps = [...currentCampaign.steps];
    steps[selectedStepIndex] = { ...steps[selectedStepIndex], ...updates };
    setCurrentCampaign({ ...currentCampaign, steps });
    setIsStepDirty(true);
  };

  // Variant editing helper updates in local memory
  const updateCurrentVariant = (updates: Partial<SupabaseStepVariant>) => {
    if (!currentCampaign || !currentCampaign.steps) return;
    const currentStep = currentCampaign.steps[selectedStepIndex];
    if (!currentStep) return;
    const variants = [...currentStep.variants];
    variants[activeVariantIndex] = { ...variants[activeVariantIndex], ...updates };
    updateCurrentStep({ variants });
  };

  // Add Variant (A/B testing)
  const handleAddVariant = () => {
    if (!currentCampaign || !currentCampaign.steps) return;
    const currentStep = currentCampaign.steps[selectedStepIndex];
    if (!currentStep) return;

    const currentVariants = currentStep.variants || [];
    const charCode = 65 + currentVariants.length;
    const letter = String.fromCharCode(charCode);

    const newWeight = Math.floor(100 / (currentVariants.length + 1));
    const updatedVariants = currentVariants.map((v) => ({ ...v, weight: newWeight }));

    const newVariant: SupabaseStepVariant = {
      id: letter.toLowerCase(),
      name: `Variant ${letter}`,
      subject: currentVariants[0]?.subject || 'Quick question: {{company}}',
      body: currentVariants[0]?.body || 'Hi {{first_name}},\n\nWanted to test an alternate copy variation.',
      weight: 100 - newWeight * currentVariants.length,
    };

    updatedVariants.push(newVariant);
    updateCurrentStep({ variants: updatedVariants });
    setActiveVariantIndex(updatedVariants.length - 1);
  };

  // Remove Variant
  const handleRemoveVariant = (index: number) => {
    if (!currentCampaign || !currentCampaign.steps) return;
    const currentStep = currentCampaign.steps[selectedStepIndex];
    if (!currentStep || currentStep.variants.length <= 1) return;

    const updatedVariants = currentStep.variants.filter((_, i) => i !== index);
    const equalWeight = Math.floor(100 / updatedVariants.length);
    const rebalanced = updatedVariants.map((v, i) => ({
      ...v,
      weight: i === 0 ? 100 - equalWeight * (updatedVariants.length - 1) : equalWeight,
    }));

    updateCurrentStep({ variants: rebalanced });
    setActiveVariantIndex(Math.max(0, index - 1));
  };

  // Insert template tag into focused input
  const insertToken = (token: string, targetField: 'subject' | 'body') => {
    if (!currentCampaign || !currentCampaign.steps) return;
    const currentStep = currentCampaign.steps[selectedStepIndex];
    const currentVariant = currentStep?.variants?.[activeVariantIndex];
    if (!currentVariant) return;

    if (targetField === 'subject') {
      updateCurrentVariant({ subject: `${currentVariant.subject} ${token}` });
    } else {
      updateCurrentVariant({ body: `${currentVariant.body} ${token}` });
    }
  };

  // Remove lead from campaign
  const handleDeleteLead = (campaignLeadId: string, email: string) => {
    if (!currentCampaign) return;
    setConfirmState({
      title: 'Remove Lead from Campaign?',
      description: `"${email}" will stop receiving pending steps in "${currentCampaign.name}".`,
      confirmLabel: 'Remove Lead',
      onConfirm: async () => {
        try {
          const res = await fetch(`/api/email/campaigns/${currentCampaign.id}/leads/${campaignLeadId}`, {
            method: 'DELETE',
          });
          const data = await res.json();
          if (data.success) {
            showToast('success', `Removed ${email} from campaign`);
            setCampaignLeads((prev) => prev.filter((l) => l.id !== campaignLeadId));
            await Promise.all([
              fetchCampaignLeads(currentCampaign.id),
              fetchCampaigns(),
              fetchAnalytics(currentCampaign.id),
            ]);
            window.dispatchEvent(
              new CustomEvent('scalepods:data-mutated', {
                detail: { scope: 'leads', source: 'campaigns_leads_local', campaignId: currentCampaign.id },
              })
            );
          } else {
            showToast('error', data.error || 'Failed to remove lead');
          }
        } catch (err: any) {
          showToast('error', err?.message || 'Network error removing lead');
        }
      },
    });
  };

  // Bulk Lead Actions
  const handleToggleSelectLead = (id: string) => {
    setSelectedLeadIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleBulkExportLeadsCsv = () => {
    const selected = campaignLeads.filter((l) => selectedLeadIds.includes(l.id));
    if (selected.length === 0) return;
    const csvCell = (v: unknown) => {
      const s = v === null || v === undefined ? '' : String(v);
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const headers = ['Email', 'First Name', 'Last Name', 'Company', 'Status', 'CRM Status'];
    const lines = [
      headers.map(csvCell).join(','),
      ...selected.map((l) =>
        [l.email, l.first_name, l.last_name, l.company, l.status, l.crm_status || 'lead'].map(csvCell).join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `campaign-leads-export-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleBulkDeleteLeads = () => {
    if (!currentCampaign || selectedLeadIds.length === 0) return;
    const targetIds = [...selectedLeadIds];
    setConfirmState({
      title: `Remove ${targetIds.length} Selected Lead(s)?`,
      description: `Selected leads will be removed from "${currentCampaign.name}" and future scheduled sends cancelled.`,
      confirmLabel: 'Remove Selected',
      onConfirm: async () => {
        let deleted = 0;
        for (const id of targetIds) {
          const res = await fetch(`/api/email/campaigns/${currentCampaign.id}/leads/${id}`, { method: 'DELETE' });
          if (res.ok) deleted++;
        }
        setCampaignLeads((prev) => prev.filter((l) => !targetIds.includes(l.id)));
        setSelectedLeadIds([]);
        showToast('success', `Removed ${deleted} lead(s) from campaign.`);
        await Promise.all([
          fetchCampaignLeads(currentCampaign.id),
          fetchCampaigns(),
          fetchAnalytics(currentCampaign.id),
        ]);
        window.dispatchEvent(
          new CustomEvent('scalepods:data-mutated', {
            detail: { scope: 'leads', source: 'campaigns_leads_local', campaignId: currentCampaign.id },
          })
        );
      },
    });
  };

  const handleBulkBlocklistLeads = async () => {
    if (!currentCampaign || selectedLeadIds.length === 0) return;
    const selected = campaignLeads.filter((l) => selectedLeadIds.includes(l.id));
    let added = 0;
    for (const l of selected) {
      const res = await fetch('/api/email/blocklist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: l.email, type: 'email', reason: 'manual' }),
      });
      if (res.ok) added++;
    }
    setSelectedLeadIds([]);
    showToast('success', `Added ${added} lead(s) to Global Blocklist (DNC).`);
  };

  // Subsequences handlers
  const resetSubseqForm = () => {
    setEditingSubseqId(null);
    setNewSubseqForm({
      name: '',
      trigger_type: 'crm_status',
      trigger_crm_status: 'interested',
      trigger_keywords: '',
      delay_days: 0,
      delay_hours: 0,
      delay_minutes: 5,
      subject: '',
      body: '',
    });
  };

  const handleEditSubsequence = (sub: any) => {
    setEditingSubseqId(sub.id);
    setNewSubseqForm({
      name: sub.name || '',
      trigger_type: sub.trigger_type || 'crm_status',
      trigger_crm_status: sub.trigger_crm_statuses?.[0] || 'interested',
      trigger_keywords: Array.isArray(sub.trigger_keywords) ? sub.trigger_keywords.join('; ') : '',
      delay_days: Number(sub.delay_days || 0),
      delay_hours: Number(sub.delay_hours || 0),
      delay_minutes: Number(sub.delay_minutes || 0),
      subject: sub.subject || '',
      body: sub.body || '',
    });
  };

  const handleCreateSubsequence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentCampaign) return;
    setIsCreatingSubseq(true);
    const payload = {
      name: newSubseqForm.name,
      trigger_type: newSubseqForm.trigger_type,
      trigger_crm_statuses:
        newSubseqForm.trigger_type === 'crm_status' ? [newSubseqForm.trigger_crm_status] : [],
      trigger_keywords:
        newSubseqForm.trigger_type === 'keyword'
          ? newSubseqForm.trigger_keywords
              .split(';')
              .map((s) => s.trim())
              .filter(Boolean)
          : [],
      delay_days: newSubseqForm.delay_days,
      delay_hours: newSubseqForm.delay_hours,
      delay_minutes: newSubseqForm.delay_minutes,
      subject: newSubseqForm.subject,
      body: newSubseqForm.body,
    };

    try {
      if (editingSubseqId) {
        const res = await fetch(
          `/api/email/campaigns/${currentCampaign.id}/subsequences/${editingSubseqId}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          }
        );
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Failed to update subsequence');
        setSubsequences((prev) =>
          prev.map((s) => (s.id === editingSubseqId ? data.subsequence : s))
        );
        resetSubseqForm();
        showToast('success', 'Subsequence updated');
        await fetchSubsequences(currentCampaign.id);
      } else {
        const res = await fetch(`/api/email/campaigns/${currentCampaign.id}/subsequences`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Failed to create subsequence');
        setSubsequences((prev) => [data.subsequence, ...prev]);
        resetSubseqForm();
        showToast('success', 'Subsequence created');
        await fetchSubsequences(currentCampaign.id);
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to save subsequence');
    } finally {
      setIsCreatingSubseq(false);
    }
  };

  const handleToggleSubsequenceStatus = async (sub: any) => {
    if (!currentCampaign) return;
    const nextStatus = sub.status === 'active' ? 'paused' : 'active';
    setSubsequences((prev) =>
      prev.map((s) => (s.id === sub.id ? { ...s, status: nextStatus } : s))
    );
    const res = await fetch(`/api/email/campaigns/${currentCampaign.id}/subsequences/${sub.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: nextStatus }),
    });
    if (!res.ok) {
      await fetchSubsequences(currentCampaign.id);
    }
  };

  const handleDeleteSubsequence = async (subId: string) => {
    if (!currentCampaign) return;
    setSubsequences((prev) => prev.filter((s) => s.id !== subId));
    if (editingSubseqId === subId) resetSubseqForm();
    const res = await fetch(`/api/email/campaigns/${currentCampaign.id}/subsequences/${subId}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      showToast('success', 'Subsequence deleted');
      await fetchSubsequences(currentCampaign.id);
    } else {
      await fetchSubsequences(currentCampaign.id);
    }
  };

  // Trigger manual dispatch cycle
  const handleDispatchNow = async () => {
    if (!currentCampaign) return;
    setIsDispatching(true);

    try {
      const res = await fetch('/api/email/campaigns/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json();
      if (data.success) {
        showToast(
          'success',
          `Dispatch finished: ${data.sent || 0} sent, ${data.skipped || 0} skipped, ${data.failed || 0} failed`
        );
        await fetchCampaignLeads(currentCampaign.id);
      } else {
        showToast('error', data.error || 'Dispatch run failed');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Network error running dispatch');
    } finally {
      setIsDispatching(false);
    }
  };

  // Trigger batch MX & disposable lead verification
  const handleVerifyLeads = async () => {
    if (!currentCampaign) return;
    setIsVerifyingLeads(true);

    try {
      const res = await fetch(`/api/email/campaigns/${currentCampaign.id}/verify-leads`, {
        method: 'POST',
      });
      const data = await res.json();
      if (data.success) {
        showToast(
          'success',
          `Verified ${data.processed || 0} leads (${data.valid || 0} valid, ${data.invalid || 0} invalid, ${data.disposable || 0} disposable)`
        );
        await fetchCampaignLeads(currentCampaign.id);
      } else {
        showToast('error', data.error || 'Failed to verify leads');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Network error verifying leads');
    } finally {
      setIsVerifyingLeads(false);
    }
  };

  // Handle Resume from Auto-Pause Banner
  const handleResumeAutoPaused = async () => {
    if (!currentCampaign) return;
    setIsSavingSettings(true);
    try {
      const res = await fetch(`/api/email/campaigns/${currentCampaign.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'active', pause_reason: null }),
      });
      const data = await res.json();
      if (data.success && data.campaign) {
        setCurrentCampaign((prev) => (prev ? { ...prev, ...data.campaign } : null));
        showToast('success', 'Campaign resumed and pause alert cleared.');
        await fetchCampaigns();
      } else {
        showToast('error', data.error || 'Failed to resume campaign');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Network error resuming campaign');
    } finally {
      setIsSavingSettings(false);
    }
  };

  // Save edited Campaign Name inline
  const handleSaveCampaignName = async () => {
    if (!currentCampaign || !currentCampaign.name.trim()) return;
    setIsSavingName(true);
    try {
      const res = await fetch(`/api/email/campaigns/${currentCampaign.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: currentCampaign.name.trim() }),
      });
      const data = await res.json();
      if (data.success && data.campaign) {
        setCurrentCampaign((prev) => (prev ? { ...prev, name: data.campaign.name } : null));
        showToast('success', 'Campaign name saved.');
        fetchCampaigns();
      } else {
        showToast('error', data.error || 'Failed to update campaign name');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Network error updating name');
    } finally {
      setIsSavingName(false);
    }
  };

  // Open Edit Lead / Customer Details Modal
  const openEditLeadModal = (lead: SupabaseCampaignLeadItem) => {
    setEditingLead(lead);
    setEditLeadForm({
      email: lead.email || '',
      first_name: lead.first_name || '',
      last_name: lead.last_name || '',
      company: lead.company || '',
      phone: lead.phone || '',
      job_title: lead.job_title || '',
      website: lead.website || '',
      status: lead.status || 'pending',
      crm_status: lead.crm_status || 'lead',
      crm_notes: lead.crm_notes || '',
    });
  };

  // Save Edited Customer / Lead Details
  const handleSaveEditedLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentCampaign || !editingLead) return;
    setIsSavingLead(true);
    try {
      const res = await fetch(
        `/api/email/campaigns/${currentCampaign.id}/leads/${editingLead.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(editLeadForm),
        }
      );
      const data = await res.json();
      if (data.success && data.lead) {
        setCampaignLeads((prev) =>
          prev.map((item) => (item.id === editingLead.id ? { ...item, ...data.lead } : item))
        );
        setEditingLead(null);
        showToast('success', 'Customer details updated successfully.');
      } else {
        showToast('error', data.error || 'Failed to update customer details');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Network error updating customer details');
    } finally {
      setIsSavingLead(false);
    }
  };

  // Filtered & sorted campaigns
  const filteredCampaigns = campaigns
    .filter((c) => {
      const matchesSearch = c.name.toLowerCase().includes(searchQuery.toLowerCase());
      const matchesStatus =
        statusFilter === 'all' ||
        (statusFilter === 'error' ? Boolean(c.pause_reason) : c.status === statusFilter);
      return matchesSearch && matchesStatus;
    })
    .sort((a, b) => {
      switch (campaignSort) {
        case 'oldest':
          return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
        case 'name_asc':
          return a.name.localeCompare(b.name);
        case 'highest_sent':
          return (b.sent_count || 0) - (a.sent_count || 0);
        case 'highest_reply':
          return (b.reply_rate || 0) - (a.reply_rate || 0);
        case 'newest':
        default:
          return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      }
    });

  // Filtered & sorted campaign leads
  const activeLeadFilterCount =
    (leadStatusFilter !== 'all' ? 1 : 0) +
    (leadCrmFilter !== 'all' ? 1 : 0) +
    (leadVerificationFilter !== 'all' ? 1 : 0) +
    (leadEspFilter !== 'all' ? 1 : 0) +
    (leadEngOpened ? 1 : 0) +
    (leadEngClicked ? 1 : 0) +
    (leadEngReplied ? 1 : 0);

  const filteredLeads = campaignLeads
    .filter((l) => {
      const q = leadSearchQuery.toLowerCase();
      const matchesSearch =
        l.email.toLowerCase().includes(q) ||
        l.first_name.toLowerCase().includes(q) ||
        l.last_name.toLowerCase().includes(q) ||
        l.company.toLowerCase().includes(q);
      const matchesStatus = leadStatusFilter === 'all' || l.status === leadStatusFilter;
      const matchesCrm = leadCrmFilter === 'all' || (l.crm_status || 'lead') === leadCrmFilter;
      const vStatus = String(l.verification_status || 'unverified');
      const matchesVerif =
        leadVerificationFilter === 'all' ||
        (leadVerificationFilter === 'safe'
          ? vStatus === 'safe' || vStatus === 'valid'
          : vStatus === leadVerificationFilter);
      const matchesEsp = leadEspFilter === 'all' || (l.esp_type || 'other') === leadEspFilter;
      const matchesOpened = !leadEngOpened || Boolean(l.opened);
      const matchesClicked = !leadEngClicked || Boolean(l.clicked);
      const matchesReplied =
        !leadEngReplied || Boolean(l.replied) || l.status === 'replied';
      return (
        matchesSearch &&
        matchesStatus &&
        matchesCrm &&
        matchesVerif &&
        matchesEsp &&
        matchesOpened &&
        matchesClicked &&
        matchesReplied
      );
    })
    .sort((a, b) => {
      const dir = leadSortDir === 'asc' ? 1 : -1;
      if (leadSortField === 'created_at') {
        return (new Date(a.created_at).getTime() - new Date(b.created_at).getTime()) * dir;
      }
      const valA = String((a as any)[leadSortField] || '').toLowerCase();
      const valB = String((b as any)[leadSortField] || '').toLowerCase();
      return valA.localeCompare(valB) * dir;
    });

  const computedLeadStats = (() => {
    if (leadSummary && leadSummary.total >= campaignLeads.length) {
      return leadSummary;
    }
    const total = campaignLeads.length;
    const verified_safe = campaignLeads.filter(
      (l) => l.verification_status === 'safe' || l.verification_status === 'valid'
    ).length;
    const interested = campaignLeads.filter((l) =>
      ['interested', 'meeting_booked', 'meeting_completed', 'won'].includes(l.crm_status || '')
    ).length;
    const bounced = campaignLeads.filter((l) => l.status === 'bounced').length;
    const completed = campaignLeads.filter((l) => l.status === 'completed').length;
    const reached_out = campaignLeads.filter(
      (l) =>
        Boolean(l.sent_at) ||
        ['sent', 'replied', 'bounced', 'unsubscribed', 'completed'].includes(l.status)
    ).length;
    return { total, verified_safe, interested, bounced, completed, reached_out };
  })();

  const outreachPct =
    computedLeadStats.total > 0
      ? Math.min(100, Math.round((computedLeadStats.reached_out / computedLeadStats.total) * 100))
      : 0;

  // Current selected step and variant references
  const currentStep = currentCampaign?.steps?.[selectedStepIndex];
  const currentVariant = currentStep?.variants?.[activeVariantIndex];

  // =========================================================================
  // RENDER: CAMPAIGN DETAIL VIEW (Editor, Settings, Leads, Analytics Tabs)
  // =========================================================================
  if (selectedCampaignId && currentCampaign) {
    return (
      <div key={selectedCampaignId} className="space-y-6 animate-page-enter">
        {/* Floating Toast */}
        {toast && (
          <div
            className={`fixed top-5 right-5 z-50 p-3.5 rounded-lg border shadow-xl flex items-center gap-3 text-xs font-medium transition-all ${
              toast.type === 'success'
                ? 'bg-[#111318] border-emerald-500/40 text-emerald-300'
                : 'bg-[#111318] border-rose-500/40 text-rose-300'
            }`}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <span>{toast.message}</span>
            <button
              onClick={() => setToast(null)}
              className="text-gray-400 hover:text-white ml-2"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Top Detail Navigation Header */}
        <div className="bg-[#111318] border border-[#1e222b] rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 min-w-0">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <button
              onClick={() => {
                setSelectedCampaignId(null);
                setCurrentCampaign(null);
                fetchCampaigns();
              }}
              className="p-2 rounded-lg bg-[#0a0b0d] border border-[#1e222b] text-[#9ca3af] hover:text-white hover:border-[#2c313a] transition-colors shrink-0"
              title="Back to Campaigns"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <input
                  type="text"
                  value={currentCampaign.name}
                  onChange={(e) =>
                    setCurrentCampaign({ ...currentCampaign, name: e.target.value })
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSaveCampaignName();
                    }
                  }}
                  className="bg-transparent text-base font-semibold text-white focus:outline-none focus:border-b focus:border-blue-500 pb-0.5 border-b border-transparent hover:border-zinc-700 transition-colors min-w-0 max-w-full flex-1 sm:flex-initial"
                />
                <button
                  type="button"
                  onClick={handleSaveCampaignName}
                  disabled={isSavingName}
                  className="p-1 rounded-md bg-[#18181B] border border-[#27272A] text-zinc-400 hover:text-white hover:border-zinc-600 transition-colors"
                  title="Save Campaign Name"
                >
                  {isSavingName ? (
                    <RefreshCw className="w-3 h-3 animate-spin text-blue-400" />
                  ) : (
                    <Check className="w-3 h-3" />
                  )}
                </button>
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium uppercase tracking-wider border ${
                    currentCampaign.status === 'active'
                      ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-400'
                      : currentCampaign.status === 'paused'
                      ? 'bg-amber-950/40 border-amber-500/30 text-amber-400'
                      : 'bg-zinc-900 border-zinc-700 text-zinc-400'
                  }`}
                >
                  {(ignitingCampaignId === currentCampaign.id || currentCampaign.status === 'active') ? (
                    <ScalePodsCampaignIgnition
                      phase={ignitingCampaignId === currentCampaign.id ? 'igniting' : 'live'}
                      size={18}
                    />
                  ) : (
                    <ScalePodsStatusBeacon
                      active={false}
                      color={currentCampaign.status === 'paused' ? 'amber' : 'zinc'}
                    />
                  )}
                  <span>{currentCampaign.status}</span>
                </span>
              </div>
              <p className="text-xs text-[#9ca3af] font-mono mt-0.5">
                {currentCampaign.timezone} · {currentCampaign.steps?.length || 0} sequence touches ·{' '}
                {(currentCampaign.assigned_account_ids || []).length} assigned inboxes ·{' '}
                {leadSummary?.total ?? campaignLeads.length} enrolled leads
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              data-guide="email-launch-campaign"
              onClick={(e) => handleToggleStatus(currentCampaign, e)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 transition-colors ${
                currentCampaign.status === 'active'
                  ? 'bg-amber-950/30 border-amber-500/40 text-amber-300 hover:bg-amber-950/50'
                  : 'bg-emerald-950/30 border-emerald-500/40 text-emerald-300 hover:bg-emerald-950/50'
              }`}
            >
              {currentCampaign.status === 'active' ? (
                <>
                  <Pause className="w-3.5 h-3.5 text-amber-400" />
                  <span>Pause Campaign</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 text-emerald-400 fill-emerald-400" />
                  <span>Start Campaign</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Auto-Pause High Bounce Alert Banner */}
        {currentCampaign.status === 'paused' && currentCampaign.pause_reason && (
          <div className="p-3.5 rounded-xl bg-rose-950/30 border border-rose-500/30 text-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold text-white block">Deliverability Safeguard Triggered</span>
                <span className="text-rose-200/90">{currentCampaign.pause_reason}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={handleResumeAutoPaused}
              disabled={isSavingSettings}
              className="px-3.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5 fill-white" />
              <span>Resume Campaign</span>
            </button>
          </div>
        )}

        {/* Sub-Navigation Tabs */}
        <div className="border-b border-[#1e222b] flex items-center gap-1 overflow-x-auto max-w-full">
          <button
            onClick={() => setActiveTab('editor')}
            className={`px-3 sm:px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
              activeTab === 'editor'
                ? 'border-blue-500 text-white'
                : 'border-transparent text-[#9ca3af] hover:text-white'
            }`}
          >
            <Sliders className="w-3.5 h-3.5 text-blue-400" />
            <span>Editor</span>
          </button>

          <button
            onClick={() => setActiveTab('leads')}
            className={`px-3 sm:px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
              activeTab === 'leads'
                ? 'border-blue-500 text-white'
                : 'border-transparent text-[#9ca3af] hover:text-white'
            }`}
          >
            <Users className="w-3.5 h-3.5 text-blue-400" />
            <span>Leads</span>
            <span className="px-1.5 py-0.2 rounded text-[10px] font-mono bg-[#1e222b] text-gray-300">
              {leadSummary?.total ?? campaignLeads.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab('subsequences')}
            className={`px-3 sm:px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
              activeTab === 'subsequences'
                ? 'border-blue-500 text-white'
                : 'border-transparent text-[#9ca3af] hover:text-white'
            }`}
          >
            <Zap className="w-3.5 h-3.5 text-amber-400" />
            <span>Subsequences</span>
            <span className="px-1.5 py-0.2 rounded text-[10px] font-mono bg-[#1e222b] text-gray-300">
              {subsequences.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab('settings')}
            className={`px-3 sm:px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
              activeTab === 'settings'
                ? 'border-blue-500 text-white'
                : 'border-transparent text-[#9ca3af] hover:text-white'
            }`}
          >
            <SettingsIcon className="w-3.5 h-3.5 text-blue-400" />
            <span>Settings</span>
          </button>

          <button
            onClick={() => setActiveTab('analytics')}
            className={`px-3 sm:px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
              activeTab === 'analytics'
                ? 'border-blue-500 text-white'
                : 'border-transparent text-[#9ca3af] hover:text-white'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5 text-emerald-400" />
            <span>Analytics</span>
          </button>
        </div>

        {/* =================================================================== */}
        {/* TAB 1: SEQUENCE EDITOR (Master-Detail 2 Columns)                     */}
        {/* =================================================================== */}
        {activeTab === 'editor' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start animate-tab-enter">
            {/* Left Column: Steps Sequence Timeline */}
            <div className="lg:col-span-4 space-y-3">
              <div className="flex items-center justify-between pb-2 border-b border-[#1e222b]">
                <h3 className="text-xs font-semibold text-white uppercase tracking-wider">
                  Sequence Steps
                </h3>
                <span className="text-xs text-[#9ca3af] font-mono">
                  {currentCampaign.steps?.length || 0} touches
                </span>
              </div>

              {/* Step Cards List */}
              <div className="space-y-2.5">
                {(currentCampaign.steps || []).map((step, idx) => {
                  const isSelected = selectedStepIndex === idx;
                  const badgeText = formatStepScheduleBadge(step, currentCampaign.timezone);

                  return (
                    <div
                      key={step.id}
                      onClick={() => {
                        if (idx !== selectedStepIndex && isStepDirty && currentCampaign.steps?.[selectedStepIndex]) {
                          if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
                          saveStepPayload(currentCampaign.id, currentCampaign.steps[selectedStepIndex], selectedStepIndex);
                        }
                        setSelectedStepIndex(idx);
                        setActiveVariantIndex(0);
                      }}
                      className={`p-3.5 rounded-xl border cursor-pointer transition-all ${
                        isSelected
                          ? 'bg-[#16191f] border-blue-500 shadow-md ring-1 ring-blue-500/30'
                          : 'bg-[#111318] border-[#1e222b] hover:border-gray-700'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-6 h-6 rounded-md flex items-center justify-center text-xs font-semibold ${
                              isSelected
                                ? 'bg-blue-600 text-white'
                                : 'bg-[#1e222b] text-[#9ca3af]'
                            }`}
                          >
                            {step.step_order}
                          </span>
                          <span className="text-xs font-medium text-white">
                            Step {step.step_order}
                          </span>
                        </div>

                        {currentCampaign.steps && currentCampaign.steps.length > 1 && (
                          <button
                            onClick={(e) => handleDeleteStep(step.id, step.step_order, e)}
                            className="p-1 rounded text-gray-500 hover:text-rose-400 transition-colors"
                            title="Delete step"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded bg-[#1e222b] text-[#9ca3af] text-[11px] font-mono">
                          {badgeText}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-blue-950/40 border border-blue-500/20 text-blue-300 text-[11px] font-mono">
                          {(step.variants || []).length} var
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Add Step Button */}
              <button
                onClick={handleAddStep}
                className="w-full py-2.5 rounded-xl border border-dashed border-[#1e222b] hover:border-blue-500/50 bg-[#111318]/40 hover:bg-[#111318] text-xs font-medium text-[#9ca3af] hover:text-white transition-all flex items-center justify-center gap-2"
              >
                <Plus className="w-3.5 h-3.5 text-blue-400" />
                <span>Add Next Step</span>
              </button>
            </div>

            {/* Right Column: Active Step Configuration */}
            {currentStep ? (
              <div
                className="lg:col-span-8 space-y-5"
                onBlurCapture={() => {
                  if (isStepDirty && currentCampaign?.steps?.[selectedStepIndex]) {
                    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
                    saveStepPayload(currentCampaign.id, currentCampaign.steps[selectedStepIndex], selectedStepIndex);
                  }
                }}
              >
                <div className="bg-[#101013] border border-white/[0.08] rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="px-2.5 py-1 rounded-md bg-blue-600/10 border border-blue-500/30 text-blue-400 tabular-nums text-xs font-semibold">
                        Step {currentStep.step_order}
                      </span>
                      <span className="text-xs text-zinc-400">
                        Configure delivery schedule and A/B email variants
                      </span>
                      {(copyAuditMeta || typeof currentCampaign.copy_readiness_score === 'number') && (() => {
                        const score = copyAuditMeta?.readiness_score ?? currentCampaign.copy_readiness_score ?? 0;
                        const tier =
                          copyAuditMeta?.readiness_tier ??
                          (score >= 75 ? 'Primary Ready' : score >= 50 ? 'Needs Review' : 'At Risk');
                        const modelLabel = copyAuditMeta?.model || 'gemini-decision-1';
                        const badgeClass =
                          score >= 75
                            ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-300'
                            : score >= 50
                            ? 'bg-amber-950/40 border-amber-500/30 text-amber-300'
                            : 'bg-rose-950/40 border-rose-500/30 text-rose-300';
                        return (
                          <span className={`px-2 py-0.5 rounded text-[10px] font-mono border ${badgeClass}`}>
                            {score}/100 {tier} · {modelLabel}
                          </span>
                        );
                      })()}
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      {autoSaveStatus === 'saving' && (
                        <span className="text-[11px] text-zinc-400 inline-flex items-center gap-1.5">
                          <ScalePodsMicroLoader variant="orbit" size={12} className="text-blue-400" />
                          Saving...
                        </span>
                      )}
                      {autoSaveStatus === 'saved' && !isStepDirty && (
                        <span className="text-[11px] text-emerald-400 inline-flex items-center gap-1">
                          <ScalePodsCheckDraw size={13} className="text-emerald-400" />
                          Saved
                        </span>
                      )}
                      {autoSaveStatus === 'error' && (
                        <span className="text-[11px] text-rose-400">Auto-save failed</span>
                      )}

                      <button
                        type="button"
                        onClick={handleCheckCopyScore}
                        disabled={isCheckingCopy}
                        className="px-2.5 py-1.5 rounded-lg bg-[#18181B] border border-white/[0.1] hover:border-blue-500/40 text-xs text-zinc-200 inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
                      >
                        {isCheckingCopy ? (
                          <ScalePodsMicroLoader variant="pulse" size={13} className="text-blue-400" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5 text-blue-400" />
                        )}
                        <span>{isCheckingCopy ? 'Checking...' : 'Check Copy Score'}</span>
                      </button>

                      <div
                        onClick={() => updateCurrentStep({ text_only: !currentStep.text_only })}
                        className="flex items-center gap-2 cursor-pointer text-xs text-zinc-400 hover:text-white select-none whitespace-nowrap"
                      >
                        <Checkbox
                          checked={!!currentStep.text_only}
                          onCheckedChange={(checked) => updateCurrentStep({ text_only: checked })}
                          ariaLabel="Plaintext Only"
                        />
                        <span>Plaintext Only</span>
                      </div>

                      <button
                        type="button"
                        onClick={handleSaveStep}
                        disabled={isSavingStep}
                        title="Save step (Ctrl+S / Cmd+S)"
                        className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
                      >
                        {isSavingStep ? (
                          <ScalePodsMicroLoader variant="orbit" size={14} />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                        <span>Save Step</span>
                      </button>
                    </div>
                  </div>
                  {((copyAuditMeta?.warnings && copyAuditMeta.warnings.length > 0) ||
                    (Array.isArray(currentCampaign.copy_warnings) && currentCampaign.copy_warnings.length > 0)) && (
                    <div className="p-2.5 rounded-lg bg-amber-950/25 border border-amber-500/25 space-y-1">
                      {(copyAuditMeta?.warnings || currentCampaign.copy_warnings || []).map((w, i) => (
                        <div key={i} className="text-[11px] text-amber-200 flex items-start gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                          <span>{w}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Step Scheduling Controls */}
                <div className="bg-[#111318] border border-[#1e222b] rounded-xl p-4 space-y-4">
                  <div className="flex items-center justify-between pb-2 border-b border-[#1e222b]">
                    <div className="flex items-center gap-2">
                      <Clock className="w-4 h-4 text-blue-400" />
                      <h4 className="text-xs font-semibold text-white uppercase tracking-wider">
                        Delivery Schedule & Timing Mode
                      </h4>
                    </div>
                    <span className="text-[11px] text-[#9ca3af] font-mono">
                      Timezone: {currentCampaign.timezone}
                    </span>
                  </div>

                  {/* Mode Switch */}
                  <div className="grid grid-cols-3 gap-2 p-1 bg-[#0a0b0d] rounded-lg border border-[#1e222b]">
                    <button
                      type="button"
                      onClick={() => updateCurrentStep({ schedule_mode: 'relative' })}
                      className={`py-1.5 rounded-md text-xs font-medium transition-all ${
                        currentStep.schedule_mode === 'relative'
                          ? 'bg-[#1e222b] text-white shadow-sm'
                          : 'text-[#9ca3af] hover:text-white'
                      }`}
                    >
                      Relative Gap
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateCurrentStep({
                          schedule_mode: 'window',
                          allowed_days: currentStep.allowed_days || ['mon', 'tue', 'wed', 'thu', 'fri'],
                          window_start: currentStep.window_start || DEFAULT_WINDOW_START,
                          window_end: currentStep.window_end || DEFAULT_WINDOW_END,
                        })
                      }
                      className={`py-1.5 rounded-md text-xs font-medium transition-all ${
                        currentStep.schedule_mode === 'window'
                          ? 'bg-[#1e222b] text-white shadow-sm'
                          : 'text-[#9ca3af] hover:text-white'
                      }`}
                    >
                      Specific Day / Window
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateCurrentStep({
                          schedule_mode: 'exact',
                          exact_send_at: currentStep.exact_send_at || new Date(Date.now() + 86400000).toISOString(),
                        })
                      }
                      className={`py-1.5 rounded-md text-xs font-medium transition-all ${
                        currentStep.schedule_mode === 'exact'
                          ? 'bg-[#1e222b] text-white shadow-sm'
                          : 'text-[#9ca3af] hover:text-white'
                      }`}
                    >
                      Exact Date & Time
                    </button>
                  </div>

                  {/* Mode 1: Relative Timing */}
                  {currentStep.schedule_mode === 'relative' && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
                      <div>
                        <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                          Wait Days
                        </label>
                        <NumericField
                          min={0}
                          max={90}
                          value={currentStep.delay_days}
                          onCommit={(val) => updateCurrentStep({ delay_days: val })}
                          className="w-full bg-[#16161A] border border-white/[0.08] rounded-lg px-3 py-2 text-xs text-white tabular-nums focus:outline-none focus:border-blue-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                          Wait Hours
                        </label>
                        <NumericField
                          min={0}
                          max={23}
                          value={currentStep.delay_hours}
                          onCommit={(val) => updateCurrentStep({ delay_hours: val })}
                          className="w-full bg-[#16161A] border border-white/[0.08] rounded-lg px-3 py-2 text-xs text-white tabular-nums focus:outline-none focus:border-blue-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                          Wait Minutes
                        </label>
                        <NumericField
                          min={0}
                          max={59}
                          value={currentStep.delay_minutes || 0}
                          onCommit={(val) => updateCurrentStep({ delay_minutes: val })}
                          className="w-full bg-[#16161A] border border-white/[0.08] rounded-lg px-3 py-2 text-xs text-white tabular-nums focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>
                  )}

                  {/* Mode 2: Specific Window & Days */}
                  {currentStep.schedule_mode === 'window' && (
                    <div className="space-y-4 pt-1">
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                            Min Delay Days
                          </label>
                          <NumericField
                            min={0}
                            max={90}
                            value={currentStep.delay_days}
                            onCommit={(val) => updateCurrentStep({ delay_days: val })}
                            className="w-full bg-[#16161A] border border-white/[0.08] rounded-lg px-3 py-2 text-xs text-white tabular-nums focus:outline-none focus:border-blue-500"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                            Wait Minutes
                          </label>
                          <NumericField
                            min={0}
                            max={59}
                            value={currentStep.delay_minutes || 0}
                            onCommit={(val) => updateCurrentStep({ delay_minutes: val })}
                            className="w-full bg-[#16161A] border border-white/[0.08] rounded-lg px-3 py-2 text-xs text-white tabular-nums focus:outline-none focus:border-blue-500"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-[#9ca3af] mb-1.5">
                            Window Start Time
                          </label>
                          <TimePicker
                            value={currentStep.window_start || '09:00'}
                            onValueChange={(val) => updateCurrentStep({ window_start: val })}
                            ariaLabel="Step window start time"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-[#9ca3af] mb-1.5">
                            Window End Time
                          </label>
                          <TimePicker
                            value={currentStep.window_end || DEFAULT_WINDOW_END}
                            onValueChange={(val) => updateCurrentStep({ window_end: val })}
                            ariaLabel="Step window end time"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#9ca3af] mb-1.5">
                          Allowed Sending Days
                        </label>
                        <div className="flex flex-wrap gap-2">
                          {WEEKDAY_OPTIONS.map((day) => {
                            const isAllowed = (currentStep.allowed_days || []).includes(day.key);
                            return (
                              <button
                                key={day.key}
                                type="button"
                                onClick={() => {
                                  const list = currentStep.allowed_days || [];
                                  const nextDays = isAllowed
                                    ? list.filter((d) => d !== day.key)
                                    : [...list, day.key];
                                  updateCurrentStep({ allowed_days: nextDays });
                                }}
                                className={`px-3 py-1 rounded-md text-xs font-medium border transition-colors ${
                                  isAllowed
                                    ? 'bg-blue-600/20 border-blue-500 text-blue-300'
                                    : 'bg-[#18181B] border-[#27272A] text-gray-500 hover:text-white'
                                }`}
                              >
                                {day.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {(() => {
                        const conflict = detectStepWindowConflict(currentStep, currentCampaign);
                        if (!conflict.hasConflict) return null;
                        return (
                          <div className="p-2.5 rounded-lg bg-rose-950/35 border border-rose-500/40 text-xs text-rose-200 flex items-start gap-2">
                            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                            <span>{conflict.message}</span>
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  {/* Mode 3: Exact Date & Time */}
                  {currentStep.schedule_mode === 'exact' && (() => {
                    const exactInfo = inspectExactStepGlobalWindow(
                      currentStep.exact_send_at,
                      currentCampaign
                    );
                    const gStart = currentCampaign.send_window_start || DEFAULT_WINDOW_START;
                    const gEnd = currentCampaign.send_window_end || DEFAULT_WINDOW_END;
                    const gDays = (currentCampaign.send_days || [...DEFAULT_BUSINESS_DAYS])
                      .map((d) => d.charAt(0).toUpperCase() + d.slice(1))
                      .join(', ');
                    return (
                      <div className="space-y-2.5 pt-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="block text-xs font-medium text-[#9ca3af]">
                            Exact Scheduled Send Date &amp; Time ({currentCampaign.timezone})
                          </label>
                          {exactInfo.isPast && (
                            <span className="px-2 py-0.5 rounded bg-amber-950/40 border border-amber-500/40 text-amber-300 text-[10px] font-medium">
                              Scheduled time has passed — update before launching
                            </span>
                          )}
                        </div>
                        <DateTimePicker
                          value={currentStep.exact_send_at || null}
                          timeZone={currentCampaign.timezone}
                          onValueChange={(iso) => updateCurrentStep({ exact_send_at: iso })}
                          placeholder="Select send date & time..."
                        />
                        {exactInfo.outsideGlobalWindow && (
                          <div className="p-2.5 rounded-lg bg-amber-950/30 border border-amber-500/35 space-y-2">
                            <div className="flex items-start gap-2 text-[11px] text-amber-200">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                              <span>
                                This exact time falls outside your Global Dispatch Window ({gDays}, {gStart}–{gEnd} {currentCampaign.timezone}). Unless overridden below, it will hold until the next valid Global Window opening.
                              </span>
                            </div>
                            <label className="inline-flex items-center gap-2 cursor-pointer text-[11px] text-amber-100 select-none">
                              <Checkbox
                                checked={currentStep.respect_global_window === false}
                                onCheckedChange={(checked) =>
                                  updateCurrentStep({ respect_global_window: !checked })
                                }
                                ariaLabel="Send outside global dispatch window"
                              />
                              <span>Send at exact time even outside Global Dispatch Window (explicit override)</span>
                            </label>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {/* A/B Variant Email Editor */}
                <div className="bg-[#111318] border border-[#1e222b] rounded-xl p-4 space-y-4">
                  {/* Variant Tabs */}
                  <div className="flex items-center justify-between border-b border-[#1e222b] pb-3">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {(currentStep.variants || []).map((variant, vIdx) => {
                        const isVarActive = activeVariantIndex === vIdx;
                        return (
                          <button
                            key={variant.id || vIdx}
                            type="button"
                            onClick={() => setActiveVariantIndex(vIdx)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex items-center gap-2 border ${
                              isVarActive
                                ? 'bg-[#16191f] border-blue-500 text-white'
                                : 'bg-[#0a0b0d] border-[#1e222b] text-[#9ca3af] hover:text-white'
                            }`}
                          >
                            <span>{variant.name || (variant as any).label || `Variant ${String.fromCharCode(65 + vIdx)}`}</span>
                            <span className="text-[10px] text-gray-400 font-mono">
                              {variant.weight}%
                            </span>
                          </button>
                        );
                      })}

                      <button
                        type="button"
                        onClick={handleAddVariant}
                        className="px-2.5 py-1.5 rounded-lg bg-[#0a0b0d] border border-dashed border-[#1e222b] hover:border-blue-500 text-xs text-[#9ca3af] hover:text-white transition-colors flex items-center gap-1"
                        title="Add Variant for A/B testing"
                      >
                        <Plus className="w-3 h-3 text-blue-400" />
                        <span>A/B Test</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      {currentStep.variants && currentStep.variants.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveVariant(activeVariantIndex)}
                          className="text-xs text-rose-400 hover:text-rose-300 flex items-center gap-1"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Delete Variant</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setPreviewRollCounter((c) => c + 1);
                          setPreviewModalOpen(true);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-[#0a0b0d] border border-[#1e222b] hover:border-gray-600 text-xs text-blue-400 hover:text-blue-300 flex items-center gap-1.5 transition-colors"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Preview & Spintax</span>
                      </button>
                    </div>
                  </div>

                  {/* Active Variant Fields */}
                  {currentVariant && (
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                        <div className="sm:col-span-3">
                          <label className="block text-xs font-medium text-[#9ca3af] mb-1">
                            Variant Label
                          </label>
                          <input
                            type="text"
                            placeholder="Variant A"
                            value={currentVariant.name || (currentVariant as any).label || ''}
                            onChange={(e) => updateCurrentVariant({ name: e.target.value })}
                            className="w-full bg-[#18181B] border border-[#27272A] rounded-lg px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-zinc-400 mb-1">
                            Traffic Weight %
                          </label>
                          <NumericField
                            placeholder="100"
                            min={1}
                            max={100}
                            value={currentVariant.weight}
                            onCommit={(val) => updateCurrentVariant({ weight: val })}
                            className="w-full bg-[#16161A] border border-white/[0.08] rounded-lg px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-blue-500 tabular-nums"
                          />
                        </div>
                      </div>

                      {/* Subject Line */}
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-xs font-medium text-[#9ca3af]">
                            Subject Line
                          </label>
                          <div className="flex items-center gap-1">
                            <span className="text-[10px] text-gray-500 mr-1">Insert:</span>
                            <button
                              type="button"
                              onClick={() => insertToken('{{first_name}}', 'subject')}
                              className="px-1.5 py-0.5 rounded bg-[#0a0b0d] border border-[#1e222b] text-[10px] text-blue-400 hover:border-blue-500"
                            >
                              first_name
                            </button>
                            <button
                              type="button"
                              onClick={() => insertToken('{{company}}', 'subject')}
                              className="px-1.5 py-0.5 rounded bg-[#0a0b0d] border border-[#1e222b] text-[10px] text-blue-400 hover:border-blue-500"
                            >
                              company
                            </button>
                            <button
                              type="button"
                              onClick={() => insertToken('{Hi|Hello|Hey}', 'subject')}
                              className="px-1.5 py-0.5 rounded bg-[#0a0b0d] border border-[#1e222b] text-[10px] text-amber-400 hover:border-amber-500"
                            >
                              Spintax
                            </button>
                          </div>
                        </div>
                        <input
                          type="text"
                          value={currentVariant.subject}
                          onChange={(e) => updateCurrentVariant({ subject: e.target.value })}
                          placeholder="e.g. Quick question for {{company}}"
                          className="w-full bg-[#0a0b0d] border border-[#1e222b] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500 font-mono"
                        />
                      </div>

                      {/* Body Content */}
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-xs font-medium text-[#9ca3af]">
                            Email Body Content
                          </label>
                          <div className="flex items-center gap-1.5 flex-wrap justify-end">
                            <span className="text-[10px] text-gray-500 mr-1">Insert Token:</span>
                            <button
                              type="button"
                              onClick={() => insertToken('{{first_name}}', 'body')}
                              className="px-1.5 py-0.5 rounded bg-[#0a0b0d] border border-[#1e222b] text-[10px] text-blue-400 hover:border-blue-500"
                            >
                              first_name
                            </button>
                            <button
                              type="button"
                              onClick={() => insertToken('{{last_name}}', 'body')}
                              className="px-1.5 py-0.5 rounded bg-[#0a0b0d] border border-[#1e222b] text-[10px] text-blue-400 hover:border-blue-500"
                            >
                              last_name
                            </button>
                            <button
                              type="button"
                              onClick={() => insertToken('{{company}}', 'body')}
                              className="px-1.5 py-0.5 rounded bg-[#0a0b0d] border border-[#1e222b] text-[10px] text-blue-400 hover:border-blue-500"
                            >
                              company
                            </button>
                            <button
                              type="button"
                              onClick={() => insertToken('{{job_title}}', 'body')}
                              className="px-1.5 py-0.5 rounded bg-[#0a0b0d] border border-[#1e222b] text-[10px] text-blue-400 hover:border-blue-500"
                            >
                              job_title
                            </button>
                            <button
                              type="button"
                              onClick={() => insertToken('{{phone}}', 'body')}
                              className="px-1.5 py-0.5 rounded bg-[#0a0b0d] border border-[#1e222b] text-[10px] text-blue-400 hover:border-blue-500"
                            >
                              phone
                            </button>
                            <button
                              type="button"
                              onClick={() => insertToken('{{website}}', 'body')}
                              className="px-1.5 py-0.5 rounded bg-[#0a0b0d] border border-[#1e222b] text-[10px] text-blue-400 hover:border-blue-500"
                            >
                              website
                            </button>
                            <button
                              type="button"
                              onClick={() => insertToken('{{sender_first_name}}', 'body')}
                              className="px-1.5 py-0.5 rounded bg-[#0a0b0d] border border-[#1e222b] text-[10px] text-emerald-400 hover:border-emerald-500"
                            >
                              sender_first_name
                            </button>
                            <button
                              type="button"
                              onClick={() => insertToken('{{sender_name}}', 'body')}
                              className="px-1.5 py-0.5 rounded bg-[#0a0b0d] border border-[#1e222b] text-[10px] text-emerald-400 hover:border-emerald-500"
                            >
                              sender_name
                            </button>
                            <button
                              type="button"
                              onClick={() => insertToken('{{signature}}', 'body')}
                              className="px-1.5 py-0.5 rounded bg-[#0a0b0d] border border-[#1e222b] text-[10px] text-emerald-400 hover:border-emerald-500"
                            >
                              signature
                            </button>
                            {customVariableKeys.map((cv) => (
                              <button
                                key={cv}
                                type="button"
                                onClick={() => insertToken(`{{${cv}}}`, 'body')}
                                className="px-1.5 py-0.5 rounded bg-[#0a0b0d] border border-[#1e222b] text-[10px] text-purple-300 hover:border-purple-500"
                              >
                                {cv}
                              </button>
                            ))}
                            <button
                              type="button"
                              onClick={() => insertToken('{Hi|Hello|Hey}', 'body')}
                              className="px-1.5 py-0.5 rounded bg-[#0a0b0d] border border-[#1e222b] text-[10px] text-amber-400 hover:border-amber-500"
                            >
                              Spintax
                            </button>
                          </div>
                        </div>

                        <textarea
                          rows={8}
                          value={currentVariant.body}
                          onChange={(e) => updateCurrentVariant({ body: e.target.value })}
                          className="w-full bg-[#0a0b0d] border border-[#1e222b] rounded-lg p-3 text-xs text-white focus:outline-none focus:border-blue-500 font-mono leading-relaxed"
                          placeholder="Write your email copy here. Use {{first_name}}, {{company}}, and {option1|option2|option3} for variations..."
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="lg:col-span-8 p-12 text-center bg-[#111318] border border-[#1e222b] rounded-xl text-[#9ca3af]">
                No steps found. Click &quot;Add Next Step&quot; to begin building your sequence.
              </div>
            )}
          </div>
        )}

        {/* =================================================================== */}
        {/* TAB 2: LEADS (Enrolled Leads Spreadsheet & Add Leads Modal)         */}
        {/* =================================================================== */}
        {activeTab === 'leads' && (
          <div className="space-y-4 animate-tab-enter min-w-0">
            {/* Inline Lead Analytics & Outreach Completion Progress Bar */}
            <div className="bg-[#111318] border border-[#1e222b] rounded-xl p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 overflow-hidden">
              <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-xs tabular-nums min-w-0">
                <ScalePodsTooltip content="Total enrolled leads currently attached to this campaign.">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0a0b0d] border border-[#1e222b] text-zinc-200 cursor-default">
                    <Users className="w-3.5 h-3.5 text-zinc-400" />
                    <span className="font-semibold text-white">{computedLeadStats.total}</span>
                    <span className="text-zinc-500">Total</span>
                  </div>
                </ScalePodsTooltip>
                <ScalePodsTooltip content="Leads verified Deliverable (Safe) ready for sequence dispatch.">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0a0b0d] border border-[#1e222b] text-zinc-200 cursor-default">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="font-semibold text-emerald-300">{computedLeadStats.verified_safe}</span>
                    <span className="text-zinc-500">Safe</span>
                  </div>
                </ScalePodsTooltip>
                <ScalePodsTooltip content="Positive replies classified Interested, Meeting Booked, Meeting Completed, or Won.">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0a0b0d] border border-[#1e222b] text-zinc-200 cursor-default">
                    <Zap className="w-3.5 h-3.5 text-amber-400" />
                    <span className="font-semibold text-amber-300">{computedLeadStats.interested}</span>
                    <span className="text-zinc-500">Interested</span>
                  </div>
                </ScalePodsTooltip>
                <ScalePodsTooltip content="Leads halted due to a hard SMTP bounce in this campaign.">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0a0b0d] border border-[#1e222b] text-zinc-200 cursor-default">
                    <AlertCircle className="w-3.5 h-3.5 text-rose-400" />
                    <span className="font-semibold text-rose-300">{computedLeadStats.bounced}</span>
                    <span className="text-zinc-500">Bounced</span>
                  </div>
                </ScalePodsTooltip>
                <ScalePodsTooltip content="Leads that finished all steps in this campaign sequence.">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0a0b0d] border border-[#1e222b] text-zinc-200 cursor-default">
                    <CheckCircle2 className="w-3.5 h-3.5 text-blue-400" />
                    <span className="font-semibold text-blue-300">{computedLeadStats.completed}</span>
                    <span className="text-zinc-500">Completed</span>
                  </div>
                </ScalePodsTooltip>
              </div>

              <div className="w-full lg:w-72 shrink-0 space-y-1">
                <div className="flex items-center justify-between text-[11px] tabular-nums">
                  <span className="font-medium text-zinc-300">
                    {outreachPct}% reached out
                  </span>
                  <span className="text-zinc-400 font-mono">
                    {computedLeadStats.reached_out} / {computedLeadStats.total} leads
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      outreachPct >= 100 ? 'bg-emerald-500' : 'bg-blue-500'
                    }`}
                    style={{ width: `${outreachPct}%` }}
                  />
                </div>
              </div>
            </div>

            {/* Top Leads Control Bar */}
            <div className="bg-[#111318] border border-[#1e222b] rounded-xl p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto min-w-0">
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Search enrolled leads..."
                    value={leadSearchQuery}
                    onChange={(e) => setLeadSearchQuery(e.target.value)}
                    className="w-full bg-[#0a0b0d] border border-[#1e222b] rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 font-mono"
                  />
                </div>

                {/* Rich 2-Pane Portaled Filters Popover */}
                <Popover open={leadFiltersOpen} onOpenChange={setLeadFiltersOpen}>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className={`px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                        activeLeadFilterCount > 0
                          ? 'bg-blue-600/15 border-blue-500/40 text-blue-300'
                          : 'bg-[#0a0b0d] border-[#1e222b] hover:border-zinc-600 text-zinc-300'
                      }`}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span>Filters</span>
                      {activeLeadFilterCount > 0 && (
                        <span className="px-1.5 py-0.2 rounded-full bg-blue-500 text-white text-[10px] font-mono tabular-nums">
                          {activeLeadFilterCount}
                        </span>
                      )}
                      <ChevronDown className="w-3 h-3 text-zinc-500" />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent align="start" sideOffset={6} className="w-[460px] max-w-[92vw] p-0 overflow-hidden">
                    <div className="grid grid-cols-12 min-h-[260px]">
                      <div className="col-span-5 bg-[#0a0b0d] border-r border-white/[0.08] p-2 space-y-1">
                        {[
                          { id: 'lead_status', label: 'Lead Status', icon: Zap, active: leadStatusFilter !== 'all' },
                          { id: 'crm_status', label: 'CRM / Interest', icon: UserCheck, active: leadCrmFilter !== 'all' },
                          { id: 'verification', label: 'Verification', icon: ShieldCheck, active: leadVerificationFilter !== 'all' },
                          { id: 'esp', label: 'Lead ESP', icon: Mail, active: leadEspFilter !== 'all' },
                          { id: 'engagement', label: 'Engagement', icon: MailOpen, active: leadEngOpened || leadEngClicked || leadEngReplied },
                        ].map((cat) => {
                          const CatIcon = cat.icon;
                          const isSelectedCat = leadFilterCategory === cat.id;
                          return (
                            <button
                              key={cat.id}
                              type="button"
                              onClick={() => setLeadFilterCategory(cat.id as any)}
                              className={`w-full px-2.5 py-2 rounded-lg text-xs flex items-center justify-between transition-colors ${
                                isSelectedCat
                                  ? 'bg-[#16161A] text-white font-medium'
                                  : 'text-zinc-400 hover:text-white hover:bg-[#141519]'
                              }`}
                            >
                              <span className="flex items-center gap-2 truncate">
                                <CatIcon className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                                <span className="truncate">{cat.label}</span>
                              </span>
                              <span className="flex items-center gap-1 shrink-0">
                                {cat.active && <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />}
                                <ChevronRight className="w-3 h-3 text-zinc-600" />
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      <div className="col-span-7 p-2.5 max-h-[280px] overflow-y-auto space-y-1">
                        {leadFilterCategory === 'lead_status' &&
                          [
                            { value: 'all', label: `All Statuses (${campaignLeads.length})`, icon: ListFilter, color: 'text-zinc-400' },
                            { value: 'pending', label: 'Pending', icon: Clock, color: 'text-zinc-400' },
                            { value: 'sent', label: 'Sent', icon: Send, color: 'text-blue-400' },
                            { value: 'replied', label: 'Replied', icon: CornerUpLeft, color: 'text-emerald-400' },
                            { value: 'completed', label: 'Completed', icon: CheckCircle2, color: 'text-emerald-400' },
                            { value: 'bounced', label: 'Bounced', icon: AlertTriangle, color: 'text-rose-400' },
                            { value: 'unsubscribed', label: 'Unsubscribed', icon: Ban, color: 'text-orange-400' },
                            { value: 'failed', label: 'Failed', icon: XCircle, color: 'text-rose-400' },
                          ].map((opt) => {
                            const Icon = opt.icon;
                            const selected = leadStatusFilter === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => setLeadStatusFilter(opt.value)}
                                className={`w-full px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors ${
                                  selected ? 'bg-blue-600/15 text-white font-medium' : 'text-zinc-300 hover:bg-[#16161A]'
                                }`}
                              >
                                <span className="flex items-center gap-2">
                                  <Icon className={`w-3.5 h-3.5 ${opt.color}`} />
                                  <span>{opt.label}</span>
                                </span>
                                {selected && <Check className="w-3.5 h-3.5 text-blue-400" />}
                              </button>
                            );
                          })}

                        {leadFilterCategory === 'crm_status' &&
                          [
                            { value: 'all', label: 'All CRM Labels', icon: ListFilter, color: 'text-zinc-400' },
                            { value: 'lead', label: 'Lead', icon: Users, color: 'text-zinc-300' },
                            { value: 'interested', label: 'Interested', icon: ThumbsUp, color: 'text-emerald-400' },
                            { value: 'meeting_booked', label: 'Meeting Booked', icon: CalendarCheck, color: 'text-blue-400' },
                            { value: 'won', label: 'Won', icon: Trophy, color: 'text-amber-400' },
                            { value: 'out_of_office', label: 'Out of Office', icon: Plane, color: 'text-sky-400' },
                            { value: 'wrong_person', label: 'Wrong Person', icon: UserX, color: 'text-orange-400' },
                            { value: 'not_interested', label: 'Not Interested', icon: ThumbsDown, color: 'text-rose-400' },
                            { value: 'lost', label: 'Lost', icon: XCircle, color: 'text-zinc-400' },
                          ].map((opt) => {
                            const Icon = opt.icon;
                            const selected = leadCrmFilter === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => setLeadCrmFilter(opt.value)}
                                className={`w-full px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors ${
                                  selected ? 'bg-blue-600/15 text-white font-medium' : 'text-zinc-300 hover:bg-[#16161A]'
                                }`}
                              >
                                <span className="flex items-center gap-2">
                                  <Icon className={`w-3.5 h-3.5 ${opt.color}`} />
                                  <span>{opt.label}</span>
                                </span>
                                {selected && <Check className="w-3.5 h-3.5 text-blue-400" />}
                              </button>
                            );
                          })}

                        {leadFilterCategory === 'verification' &&
                          [
                            { value: 'all', label: 'All Verification' },
                            { value: 'safe', label: 'Deliverable (Safe)' },
                            { value: 'catch_all', label: 'Catch-All' },
                            { value: 'role_account', label: 'Role Account' },
                            { value: 'invalid', label: 'Invalid' },
                            { value: 'disposable', label: 'Disposable' },
                            { value: 'spamtrap', label: 'Spamtrap' },
                            { value: 'unknown', label: 'Unknown' },
                            { value: 'unverified', label: 'Unverified' },
                          ].map((opt) => {
                            const selected = leadVerificationFilter === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => setLeadVerificationFilter(opt.value)}
                                className={`w-full px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors ${
                                  selected ? 'bg-blue-600/15 text-white font-medium' : 'text-zinc-300 hover:bg-[#16161A]'
                                }`}
                              >
                                <span className="flex items-center gap-2">
                                  <ShieldCheck className={`w-3.5 h-3.5 ${opt.value === 'safe' ? 'text-emerald-400' : 'text-zinc-400'}`} />
                                  <span>{opt.label}</span>
                                </span>
                                {selected && <Check className="w-3.5 h-3.5 text-blue-400" />}
                              </button>
                            );
                          })}

                        {leadFilterCategory === 'esp' &&
                          [
                            { value: 'all', label: 'All Providers' },
                            { value: 'google', label: 'Google Workspace' },
                            { value: 'microsoft', label: 'Microsoft 365' },
                            { value: 'other', label: 'Other / Custom SMTP' },
                          ].map((opt) => {
                            const selected = leadEspFilter === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => setLeadEspFilter(opt.value)}
                                className={`w-full px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors ${
                                  selected ? 'bg-blue-600/15 text-white font-medium' : 'text-zinc-300 hover:bg-[#16161A]'
                                }`}
                              >
                                <span className="flex items-center gap-2">
                                  <Mail className="w-3.5 h-3.5 text-blue-400" />
                                  <span>{opt.label}</span>
                                </span>
                                {selected && <Check className="w-3.5 h-3.5 text-blue-400" />}
                              </button>
                            );
                          })}

                        {leadFilterCategory === 'engagement' && (
                          <div className="space-y-1.5 pt-1">
                            {[
                              { label: 'Email opened', icon: MailOpen, checked: leadEngOpened, toggle: () => setLeadEngOpened((v) => !v) },
                              { label: 'Link clicked', icon: MousePointerClick, checked: leadEngClicked, toggle: () => setLeadEngClicked((v) => !v) },
                              { label: 'Reply received', icon: CornerUpLeft, checked: leadEngReplied, toggle: () => setLeadEngReplied((v) => !v) },
                            ].map((item) => {
                              const EngIcon = item.icon;
                              return (
                                <button
                                  key={item.label}
                                  type="button"
                                  onClick={item.toggle}
                                  className={`w-full px-2.5 py-2 rounded-lg text-xs flex items-center justify-between transition-colors ${
                                    item.checked ? 'bg-blue-600/15 text-white font-medium' : 'text-zinc-300 hover:bg-[#16161A]'
                                  }`}
                                >
                                  <span className="flex items-center gap-2">
                                    <EngIcon className="w-3.5 h-3.5 text-blue-400" />
                                    <span>{item.label}</span>
                                  </span>
                                  {item.checked && <Check className="w-3.5 h-3.5 text-blue-400" />}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                    {activeLeadFilterCount > 0 && (
                      <div className="border-t border-white/[0.08] bg-[#0a0b0d] px-3 py-2 flex items-center justify-between text-xs">
                        <span className="text-zinc-400 tabular-nums">{filteredLeads.length} matching leads</span>
                        <button
                          type="button"
                          onClick={() => {
                            setLeadStatusFilter('all');
                            setLeadCrmFilter('all');
                            setLeadVerificationFilter('all');
                            setLeadEspFilter('all');
                            setLeadEngOpened(false);
                            setLeadEngClicked(false);
                            setLeadEngReplied(false);
                          }}
                          className="text-blue-400 hover:text-blue-300 font-medium"
                        >
                          Clear all filters
                        </button>
                      </div>
                    )}
                  </PopoverContent>
                </Popover>

                {/* Rich 2-Pane Portaled Sort Popover */}
                <Popover open={leadSortOpen} onOpenChange={setLeadSortOpen}>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className="px-3 py-1.5 rounded-lg bg-[#0a0b0d] border border-[#1e222b] hover:border-zinc-600 text-xs font-medium text-zinc-300 inline-flex items-center gap-1.5 transition-colors"
                    >
                      <ArrowUpDown className="w-3.5 h-3.5 text-zinc-400" />
                      <span>Sort</span>
                      <ChevronDown className="w-3 h-3 text-zinc-500" />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent align="start" sideOffset={6} className="w-[380px] max-w-[92vw] p-0 overflow-hidden">
                    <div className="grid grid-cols-12">
                      <div className="col-span-6 border-r border-white/[0.08] p-2 space-y-0.5">
                        {[
                          { field: 'first_name', label: 'First Name' },
                          { field: 'last_name', label: 'Last Name' },
                          { field: 'email', label: 'Email' },
                          { field: 'company', label: 'Company' },
                          { field: 'esp_type', label: 'Email Provider' },
                          { field: 'crm_status', label: 'CRM Status' },
                          { field: 'created_at', label: 'Created Date' },
                        ].map((opt) => {
                          const isFocused = leadSortHoverField === opt.field;
                          const isActive = leadSortField === opt.field;
                          return (
                            <button
                              key={opt.field}
                              type="button"
                              onMouseEnter={() => setLeadSortHoverField(opt.field as any)}
                              onClick={() => {
                                setLeadSortHoverField(opt.field as any);
                                setLeadSortField(opt.field as any);
                              }}
                              className={`w-full px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors ${
                                isFocused || isActive
                                  ? 'bg-[#16161A] text-white font-medium'
                                  : 'text-zinc-400 hover:text-white hover:bg-[#141519]'
                              }`}
                            >
                              <span>{opt.label}</span>
                              <ChevronRight className={`w-3 h-3 ${isActive ? 'text-blue-400' : 'text-zinc-600'}`} />
                            </button>
                          );
                        })}
                      </div>
                      <div className="col-span-6 p-2 bg-[#0a0b0d] space-y-1 flex flex-col justify-center">
                        <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                          Direction
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setLeadSortField(leadSortHoverField);
                            setLeadSortDir('asc');
                            setLeadSortOpen(false);
                          }}
                          className={`w-full px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors ${
                            leadSortField === leadSortHoverField && leadSortDir === 'asc'
                              ? 'bg-blue-600/15 text-blue-300 font-medium'
                              : 'text-zinc-300 hover:bg-[#16161A]'
                          }`}
                        >
                          <span className="flex items-center gap-1.5">
                            <ArrowUp className="w-3.5 h-3.5" />
                            Ascending (A → Z)
                          </span>
                          {leadSortField === leadSortHoverField && leadSortDir === 'asc' && (
                            <Check className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setLeadSortField(leadSortHoverField);
                            setLeadSortDir('desc');
                            setLeadSortOpen(false);
                          }}
                          className={`w-full px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors ${
                            leadSortField === leadSortHoverField && leadSortDir === 'desc'
                              ? 'bg-blue-600/15 text-blue-300 font-medium'
                              : 'text-zinc-300 hover:bg-[#16161A]'
                          }`}
                        >
                          <span className="flex items-center gap-1.5">
                            <ArrowDown className="w-3.5 h-3.5" />
                            Descending (Z → A)
                          </span>
                          {leadSortField === leadSortHoverField && leadSortDir === 'desc' && (
                            <Check className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  </PopoverContent>
                </Popover>

                {(activeLeadFilterCount > 0 || leadSearchQuery) && (
                  <span className="text-[11px] text-zinc-400 tabular-nums">
                    {filteredLeads.length} lead{filteredLeads.length === 1 ? '' : 's'} shown
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto lg:justify-end">
                <button
                  type="button"
                  onClick={handleDispatchNow}
                  disabled={isDispatching}
                  className="px-3 py-1.5 rounded-lg bg-[#0a0b0d] border border-[#1e222b] hover:border-gray-600 text-xs text-amber-400 hover:text-amber-300 font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
                  title="Manually trigger dispatch pass right now"
                >
                  {isDispatching ? (
                    <ScalePodsMicroLoader variant="orbit" size={14} className="text-amber-400" />
                  ) : (
                    <Zap className="w-3.5 h-3.5 fill-amber-400" />
                  )}
                  <span>Dispatch Now</span>
                </button>

                <button
                  type="button"
                  onClick={handleVerifyLeads}
                  disabled={isVerifyingLeads || campaignLeads.length === 0}
                  className="px-3 py-1.5 rounded-lg bg-[#0a0b0d] border border-[#1e222b] hover:border-gray-600 text-xs text-blue-400 hover:text-blue-300 font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
                  title="Verify all unverified leads via DNS MX and disposable checks"
                >
                  {isVerifyingLeads ? (
                    <ScalePodsMicroLoader variant="pulse" size={14} className="text-blue-400" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5" />
                  )}
                  <span>Verify Leads</span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsAddLeadsModalOpen(true)}
                  className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium flex items-center gap-1.5 transition-colors shadow-sm"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Leads</span>
                </button>
              </div>
            </div>

            {/* Leads Spreadsheet Table */}
            <div className="bg-[#111318] border border-[#1e222b] rounded-xl overflow-hidden">
              {isLoadingLeads ? (
                <div className="py-16 flex flex-col items-center justify-center">
                  <ScalePodsOrbitalLoader size="md" label="Loading enrolled campaign leads..." className="text-blue-400" />
                </div>
              ) : filteredLeads.length === 0 ? (
                <div className="py-16 text-center space-y-3">
                  <ScalePodsEmptyEmblem size={44} icon={<Users className="w-5 h-5 text-zinc-400" />} />
                  <h3 className="text-sm font-medium text-white">No leads enrolled in this campaign</h3>
                  <p className="text-xs text-[#9ca3af] max-w-sm mx-auto">
                    {leadSearchQuery
                      ? 'No leads match your search query.'
                      : 'Add prospects manually or import via CSV to begin automated sequence delivery.'}
                  </p>
                  {!leadSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setIsAddLeadsModalOpen(true)}
                      className="mt-2 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Leads</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  {selectedLeadIds.length > 0 && (
                    <div className="px-4 py-2.5 bg-[#18181B] border-b border-[#27272A] flex items-center justify-between gap-3">
                      <span className="text-xs text-zinc-200 font-medium">
                        {selectedLeadIds.length} lead(s) selected
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleBulkExportLeadsCsv}
                          className="px-2.5 py-1 rounded bg-[#111113] border border-[#27272A] hover:border-zinc-500 text-xs text-zinc-200"
                        >
                          Export CSV
                        </button>
                        <button
                          type="button"
                          onClick={handleBulkBlocklistLeads}
                          className="px-2.5 py-1 rounded bg-amber-500/10 border border-amber-500/30 hover:bg-amber-500/20 text-xs text-amber-300"
                        >
                          Add to Blocklist
                        </button>
                        <button
                          type="button"
                          onClick={handleBulkDeleteLeads}
                          className="px-2.5 py-1 rounded bg-rose-500/10 border border-rose-500/30 hover:bg-rose-500/20 text-xs text-rose-300"
                        >
                          Delete Selected
                        </button>
                      </div>
                    </div>
                  )}
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#1e222b] bg-[#0d0e12]">
                        <th className="py-3 px-3 w-10">
                          <Checkbox
                            checked={
                              filteredLeads.length > 0 &&
                              filteredLeads.every((l) => selectedLeadIds.includes(l.id))
                            }
                            onCheckedChange={(checked) => {
                              if (checked) {
                                setSelectedLeadIds(filteredLeads.map((l) => l.id));
                              } else {
                                setSelectedLeadIds([]);
                              }
                            }}
                          />
                        </th>
                        <th className="py-3 px-4 text-xs font-semibold uppercase tracking-wider text-[#9ca3af]">
                          Email Address
                        </th>
                        <th className="py-3 px-4 text-xs font-semibold uppercase tracking-wider text-[#9ca3af]">
                          Name
                        </th>
                        <th className="py-3 px-4 text-xs font-semibold uppercase tracking-wider text-[#9ca3af]">
                          Company
                        </th>
                        <th className="py-3 px-4 text-xs font-semibold uppercase tracking-wider text-[#9ca3af]">
                          Status
                        </th>
                        <th className="py-3 px-4 text-xs font-semibold uppercase tracking-wider text-[#9ca3af]">
                          ESP
                        </th>
                        <th className="py-3 px-4 text-xs font-semibold uppercase tracking-wider text-[#9ca3af]">
                          Verification
                        </th>
                        <th className="py-3 px-4 text-xs font-semibold uppercase tracking-wider text-[#9ca3af]">
                          Current Step
                        </th>
                        <th className="py-3 px-4 text-xs font-semibold uppercase tracking-wider text-[#9ca3af]">
                          Next Dispatch
                        </th>
                        <th className="py-3 px-4 text-xs font-semibold uppercase tracking-wider text-[#9ca3af]">
                          Pinned Inbox
                        </th>
                        <th className="py-3 px-4 text-xs font-semibold uppercase tracking-wider text-[#9ca3af] text-right">
                          Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1e222b]">
                      {filteredLeads.map((lead) => {
                        return (
                          <tr key={lead.id} className="hover:bg-[#16191f] transition-colors">
                            <td className="py-3 px-3">
                              <Checkbox
                                checked={selectedLeadIds.includes(lead.id)}
                                onCheckedChange={() => handleToggleSelectLead(lead.id)}
                              />
                            </td>
                            <td className="py-3 px-4">
                              <span className="font-mono text-xs font-medium text-white">
                                {lead.email}
                              </span>
                            </td>

                            <td className="py-3 px-4 text-xs text-gray-300">
                              {lead.first_name || lead.last_name
                                ? `${lead.first_name} ${lead.last_name}`.trim()
                                : '-'}
                            </td>

                            <td className="py-3 px-4 text-xs text-gray-400">
                              {lead.company || '-'}
                            </td>

                            <td className="py-3 px-4">
                              <span
                                className={`px-2 py-0.5 rounded text-[11px] font-medium uppercase tracking-wider border ${
                                  lead.status === 'sent'
                                    ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-400'
                                    : lead.status === 'queued'
                                    ? 'bg-amber-950/40 border-amber-500/30 text-amber-400'
                                    : lead.status === 'replied'
                                    ? 'bg-blue-950/40 border-blue-500/30 text-blue-400'
                                    : lead.status === 'bounced'
                                    ? 'bg-rose-950/40 border-rose-500/30 text-rose-400'
                                    : lead.status === 'unsubscribed'
                                    ? 'bg-purple-950/40 border-purple-500/30 text-purple-400'
                                    : lead.status === 'failed'
                                    ? 'bg-red-950/40 border-red-500/30 text-red-400'
                                    : 'bg-zinc-900 border-zinc-700 text-zinc-400'
                                }`}
                              >
                                {lead.status}
                              </span>
                            </td>

                            {/* ESP */}
                            <td className="py-3 px-4">
                              {lead.esp_type === 'google' ? (
                                <span className="px-2 py-0.5 rounded text-[10px] font-mono font-medium bg-blue-500/10 text-blue-400 border border-blue-500/20">
                                  Google
                                </span>
                              ) : lead.esp_type === 'microsoft' ? (
                                <span className="px-2 py-0.5 rounded text-[10px] font-mono font-medium bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
                                  Microsoft
                                </span>
                              ) : lead.esp_type === 'other' ? (
                                <span className="px-2 py-0.5 rounded text-[10px] font-mono font-medium bg-zinc-800 text-zinc-400 border border-zinc-700">
                                  Other
                                </span>
                              ) : (
                                <span className="text-[11px] text-gray-500 font-mono">-</span>
                              )}
                            </td>

                            {/* Verification */}
                            <td className="py-3 px-4">
                              <span
                                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[10px] font-medium capitalize ${
                                  lead.verification_status === 'safe' || lead.verification_status === 'valid'
                                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                    : ['invalid', 'spamtrap', 'disabled'].includes(String(lead.verification_status))
                                    ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                                    : ['catch_all', 'disposable', 'inbox_full'].includes(String(lead.verification_status))
                                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                                    : ['role_account', 'pending'].includes(String(lead.verification_status))
                                    ? 'bg-blue-500/15 text-blue-300 border-blue-500/30'
                                    : 'bg-zinc-800 text-zinc-400 border-white/[0.08]'
                                }`}
                              >
                                {lead.verification_status === 'safe'
                                  ? 'Safe'
                                  : String(lead.verification_status || 'unverified').replace('_', ' ')}
                              </span>
                            </td>

                            <td className="py-3 px-4 text-xs font-mono text-gray-300">
                              Step {lead.current_step_order}
                            </td>

                            <td className="py-3 px-4 text-xs font-mono text-gray-400">
                              {lead.next_send_at
                                ? new Date(lead.next_send_at).toLocaleString('en-US', {
                                    ...(currentCampaign.timezone ? { timeZone: currentCampaign.timezone } : {}),
                                    month: 'short',
                                    day: 'numeric',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })
                                : lead.status === 'pending'
                                ? 'Immediate'
                                : '-'}
                            </td>

                            <td className="py-3 px-4 text-xs font-mono text-gray-400">
                              {lead.assigned_account_email || 'Auto / Rotating'}
                            </td>

                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openEditLeadModal(lead)}
                                  className="p-1.5 rounded-lg bg-[#18181B] border border-[#27272A] text-zinc-400 hover:text-blue-400 hover:border-blue-500/40 transition-colors"
                                  title="Edit customer details"
                                  aria-label={`Edit ${lead.email}`}
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteLead(lead.id, lead.email)}
                                  className="p-1.5 rounded-lg bg-[#18181B] border border-[#27272A] text-zinc-500 hover:text-rose-400 hover:border-rose-500/40 transition-colors"
                                  title="Remove lead from campaign"
                                  aria-label={`Delete ${lead.email}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {leadPagination.total > 0 && (
                    <div className="px-4 pr-24 py-2.5 border-t border-[#1e222b] bg-[#0d0e12] flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
                      <div className="tabular-nums">
                        Showing{' '}
                        <strong className="text-zinc-200">
                          {Math.min((leadPagination.page - 1) * leadPagination.limit + 1, leadPagination.total)}
                        </strong>
                        –
                        <strong className="text-zinc-200">
                          {Math.min((leadPagination.page - 1) * leadPagination.limit + campaignLeads.length, leadPagination.total)}
                        </strong>{' '}
                        of <strong className="text-zinc-200">{leadPagination.total.toLocaleString()}</strong> leads
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          aria-label="Campaign leads per page"
                          value={leadPageSize}
                          onChange={(e) => setLeadPageSize(Number(e.target.value) || 50)}
                          className="bg-[#18181B] border border-[#27272A] rounded-lg px-2 py-1 text-xs text-zinc-200 focus:outline-none focus:border-blue-500"
                        >
                          <option value={25}>25 / page</option>
                          <option value={50}>50 / page</option>
                          <option value={100}>100 / page</option>
                        </select>
                        <button
                          type="button"
                          disabled={leadPage <= 1 || isLoadingLeads}
                          onClick={() => setLeadPage((p) => Math.max(1, p - 1))}
                          className="px-2.5 py-1 rounded-lg bg-[#18181B] border border-[#27272A] hover:border-zinc-600 text-xs text-zinc-200 disabled:opacity-40"
                        >
                          Previous
                        </button>
                        <span className="text-xs font-mono tabular-nums text-zinc-300 px-1">
                          Page {leadPagination.page} / {leadPagination.total_pages}
                        </span>
                        <button
                          type="button"
                          disabled={!leadPagination.has_more || leadPage >= leadPagination.total_pages || isLoadingLeads}
                          onClick={() => setLeadPage((p) => p + 1)}
                          className="px-2.5 py-1 rounded-lg bg-[#18181B] border border-[#27272A] hover:border-zinc-600 text-xs text-zinc-200 disabled:opacity-40"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* =================================================================== */}
        {/* TAB: SUBSEQUENCES & OOO AUTO-RESUME                                 */}
        {/* =================================================================== */}
        {activeTab === 'subsequences' && (
          <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 items-start animate-tab-enter">
            {/* Left: Create Subsequence Form */}
            <form
              onSubmit={handleCreateSubsequence}
              className="lg:col-span-5 bg-[#111113] border border-[#27272A] rounded-xl p-5 space-y-4"
            >
              <div className="border-b border-[#27272A] pb-3 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                    <Zap className="w-4 h-4 text-amber-400" />
                    <span>{editingSubseqId ? 'Edit Subsequence Rule' : 'New Subsequence Rule'}</span>
                  </h3>
                  <p className="text-[11px] text-zinc-400 mt-0.5">
                    Automatically trigger a follow-up when a lead changes CRM status, replies with keywords, or goes Out of Office.
                  </p>
                </div>
                {editingSubseqId && (
                  <button
                    type="button"
                    onClick={resetSubseqForm}
                    className="text-[11px] text-zinc-400 hover:text-white px-2 py-1 rounded border border-[#27272A]"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-zinc-400">Rule Name</label>
                <input
                  type="text"
                  required
                  value={newSubseqForm.name}
                  onChange={(e) => setNewSubseqForm({ ...newSubseqForm, name: e.target.value })}
                  placeholder="e.g. Interested Follow-up or OOO Resume"
                  className="w-full px-3 py-2 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-white focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-zinc-400">Trigger Type</label>
                <Select
                  value={newSubseqForm.trigger_type}
                  onValueChange={(val) =>
                    setNewSubseqForm({
                      ...newSubseqForm,
                      trigger_type: val as 'crm_status' | 'keyword' | 'ooo_resume' | 'click',
                    })
                  }
                  options={[
                    { value: 'crm_status', label: 'CRM Status Change' },
                    { value: 'keyword', label: 'Reply Keyword Match' },
                    { value: 'ooo_resume', label: 'Out-of-Office (OOO) Auto-Resume' },
                    { value: 'click', label: 'Link Clicked' },
                  ]}
                />
              </div>

              {newSubseqForm.trigger_type === 'crm_status' && (
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-medium text-zinc-400">Target CRM Status</label>
                  <Select
                    value={newSubseqForm.trigger_crm_status}
                    onValueChange={(val) => setNewSubseqForm({ ...newSubseqForm, trigger_crm_status: val })}
                    options={[
                      { value: 'interested', label: 'Interested' },
                      { value: 'meeting_booked', label: 'Meeting Booked' },
                      { value: 'out_of_office', label: 'Out of Office' },
                      { value: 'wrong_person', label: 'Wrong Person' },
                      { value: 'not_interested', label: 'Not Interested' },
                    ]}
                  />
                </div>
              )}

              {newSubseqForm.trigger_type === 'keyword' && (
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-medium text-zinc-400">
                    Trigger Phrases (semicolon-separated)
                  </label>
                  <input
                    type="text"
                    required
                    value={newSubseqForm.trigger_keywords}
                    onChange={(e) => setNewSubseqForm({ ...newSubseqForm, trigger_keywords: e.target.value })}
                    placeholder="send pricing; next quarter; call me"
                    className="w-full px-3 py-2 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-white font-mono focus:outline-none focus:border-blue-500"
                  />
                </div>
              )}

              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <label className="block text-[10px] text-zinc-400">Delay Days</label>
                  <input
                    type="number"
                    min={0}
                    value={newSubseqForm.delay_days}
                    onChange={(e) => setNewSubseqForm({ ...newSubseqForm, delay_days: Number(e.target.value) || 0 })}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-white font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[10px] text-zinc-400">Hours</label>
                  <input
                    type="number"
                    min={0}
                    value={newSubseqForm.delay_hours}
                    onChange={(e) => setNewSubseqForm({ ...newSubseqForm, delay_hours: Number(e.target.value) || 0 })}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-white font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[10px] text-zinc-400">Minutes</label>
                  <input
                    type="number"
                    min={0}
                    value={newSubseqForm.delay_minutes}
                    onChange={(e) => setNewSubseqForm({ ...newSubseqForm, delay_minutes: Number(e.target.value) || 0 })}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-white font-mono"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-zinc-400">
                  Subject (leave blank to reply in same thread)
                </label>
                <input
                  type="text"
                  value={newSubseqForm.subject}
                  onChange={(e) => setNewSubseqForm({ ...newSubseqForm, subject: e.target.value })}
                  placeholder="Optional custom subject"
                  className="w-full px-3 py-2 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-white focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-zinc-400">Follow-up Body</label>
                <textarea
                  rows={4}
                  required
                  value={newSubseqForm.body}
                  onChange={(e) => setNewSubseqForm({ ...newSubseqForm, body: e.target.value })}
                  placeholder={`Hi {{first_name}}, following up as requested...\n\n{{signature}}`}
                  className="w-full px-3 py-2 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-white font-mono focus:outline-none focus:border-blue-500"
                />
              </div>

              <button
                type="submit"
                disabled={isCreatingSubseq}
                className="w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white disabled:opacity-50"
              >
                {isCreatingSubseq
                  ? editingSubseqId
                    ? 'Saving Changes...'
                    : 'Creating...'
                  : editingSubseqId
                  ? 'Save Subsequence'
                  : 'Create Subsequence'}
              </button>
            </form>

            {/* Right: Active Subsequences List */}
            <div className="lg:col-span-7 bg-[#111113] border border-[#27272A] rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-[#27272A] pb-3">
                <h3 className="text-sm font-semibold text-white">Configured Subsequences ({subsequences.length})</h3>
                <button
                  type="button"
                  onClick={() => currentCampaign && fetchSubsequences(currentCampaign.id)}
                  className="text-xs text-zinc-400 hover:text-white inline-flex items-center gap-1"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingSubsequences ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>

              {subsequences.length === 0 ? (
                <div className="py-12 text-center text-xs text-zinc-400">
                  No subsequences configured yet. Create a CRM status, keyword, or OOO auto-resume rule on the left.
                </div>
              ) : (
                <div className="space-y-3">
                  {subsequences.map((sub) => (
                    <div
                      key={sub.id}
                      className="p-4 rounded-xl bg-[#18181B] border border-[#27272A] flex items-start justify-between gap-4"
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold text-white">{sub.name}</span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase ${
                              sub.status === 'active'
                                ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                                : 'bg-zinc-800 text-zinc-400 border border-zinc-700'
                            }`}
                          >
                            {sub.status}
                          </span>
                          <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-blue-500/10 text-blue-300 border border-blue-500/20">
                            {sub.trigger_type}
                          </span>
                        </div>
                        <div className="text-[11px] text-zinc-400 font-mono">
                          Delay: {sub.delay_days}d {sub.delay_hours}h {sub.delay_minutes}m
                          {sub.trigger_crm_statuses?.length > 0 && ` · CRM: ${sub.trigger_crm_statuses.join(', ')}`}
                          {sub.trigger_keywords?.length > 0 && ` · Keywords: ${sub.trigger_keywords.join('; ')}`}
                        </div>
                        <p className="text-xs text-zinc-300 line-clamp-2">{stripHtmlPreview(sub.body)}</p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleEditSubsequence(sub)}
                          title="Edit subsequence"
                          className="p-1.5 rounded border border-[#27272A] bg-[#111113] text-zinc-400 hover:text-white"
                        >
                          <FileEdit className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleSubsequenceStatus(sub)}
                          className="px-2.5 py-1 rounded border border-[#27272A] bg-[#111113] text-[11px] text-zinc-300 hover:text-white"
                        >
                          {sub.status === 'active' ? 'Pause' : 'Activate'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSubsequence(sub.id)}
                          title="Delete subsequence"
                          className="p-1.5 rounded border border-[#27272A] bg-[#111113] text-zinc-400 hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* =================================================================== */}
        {/* TAB 3: CAMPAIGN SETTINGS (Multi-Inbox Rotation & Schedules)          */}
        {/* =================================================================== */}
        {activeTab === 'settings' && (() => {
          const selectedAccountCount = (currentCampaign.assigned_account_ids || []).length;
          const totalDailyCap = availableAccounts
            .filter((a) => (currentCampaign.assigned_account_ids || []).includes(a.id))
            .reduce((acc, a) => acc + (a.daily_send_limit || 0), 0);
          const autoSuppressList: string[] = Array.isArray(currentCampaign.auto_suppress_crm_statuses)
            ? currentCampaign.auto_suppress_crm_statuses
            : ['unsubscribe'];
          const toggleAutoSuppressStatus = (statusKey: string) => {
            const exists = autoSuppressList.includes(statusKey);
            const nextList = exists
              ? autoSuppressList.filter((s) => s !== statusKey)
              : [...autoSuppressList, statusKey];
            setCurrentCampaign({
              ...currentCampaign,
              auto_suppress_crm_statuses: nextList,
            });
          };
          const daysCount = (currentCampaign.send_days || []).length;

          return (
            <div className="max-w-4xl mx-auto space-y-3 animate-tab-enter">
              {/* 1. Accounts To Use (Default Open) */}
              <details
                open
                className="sp-accordion rounded-xl border border-white/[0.08] bg-[#101013] overflow-hidden"
              >
                <summary className="px-4 sm:px-5 py-3.5 cursor-pointer select-none flex flex-wrap items-center justify-between gap-2 sm:gap-3 hover:bg-[#16161A] transition-colors">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ChevronRight className="w-4 h-4 text-zinc-400 sp-accordion-chevron shrink-0" />
                    <Mail className="w-4 h-4 text-blue-400 shrink-0" />
                    <span className="text-xs font-semibold text-white uppercase tracking-wider truncate">
                      Accounts To Use
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-blue-300 px-2.5 py-0.5 rounded-md bg-blue-950/40 border border-blue-500/20 whitespace-nowrap shrink-0 tabular-nums">
                    {selectedAccountCount} selected · ~{totalDailyCap}/day
                  </span>
                </summary>

                <div className="px-4 sm:px-5 pb-5 pt-2 border-t border-white/[0.06] space-y-2.5">
                  {isLoadingAccounts ? (
                    <div className="py-6 flex items-center justify-center gap-2 text-xs text-gray-400">
                      <ScalePodsMicroLoader variant="orbit" size={16} className="text-blue-400" />
                      <span>Loading connected inboxes...</span>
                    </div>
                  ) : availableAccounts.length === 0 ? (
                    <div className="p-4 rounded-lg bg-[#09090B] border border-[#27272A] text-xs text-[#9ca3af]">
                      No email accounts connected in this workspace yet. Connect Google OAuth, App Password,
                      or Custom IMAP/SMTP accounts in the Email Accounts tab first.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {availableAccounts.map((account) => {
                        const isAssigned = (currentCampaign.assigned_account_ids || []).includes(
                          account.id
                        );
                        const toggleAssign = () => {
                          const currentList = currentCampaign.assigned_account_ids || [];
                          const updated = isAssigned
                            ? currentList.filter((id) => id !== account.id)
                            : [...currentList, account.id];
                          setCurrentCampaign({
                            ...currentCampaign,
                            assigned_account_ids: updated,
                          });
                        };
                        return (
                          <div
                            key={account.id}
                            onClick={toggleAssign}
                            className={`p-3 rounded-lg border cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition-colors min-w-0 ${
                              isAssigned
                                ? 'bg-[#16161A] border-blue-500/50'
                                : 'bg-[#09090B] border-[#27272A] hover:border-zinc-600'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <Checkbox
                                checked={isAssigned}
                                onCheckedChange={() => toggleAssign()}
                                ariaLabel={`Select ${account.email}`}
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap min-w-0">
                                  <span className="text-xs font-medium text-white font-mono truncate max-w-full">
                                    {account.email}
                                  </span>
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-mono uppercase bg-[#18181B] border border-[#27272A] text-zinc-400 whitespace-nowrap shrink-0">
                                    {account.provider}
                                  </span>
                                  {account.display_name && (
                                    <span className="text-xs text-zinc-500 truncate">
                                      ({account.display_name})
                                    </span>
                                  )}
                                  {(account.connection_status === 'needs_reconnect' || account.status === 'needs_reconnect') && (
                                    <ScalePodsTooltip
                                      content={
                                        account.pause_reason ||
                                        account.last_error ||
                                        'Mailbox authentication expired or revoked. Reconnect under Email Accounts.'
                                      }
                                    >
                                      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/10 border border-amber-500/30 text-amber-400">
                                        Needs Reconnect
                                      </span>
                                    </ScalePodsTooltip>
                                  )}
                                  {account.connection_status !== 'needs_reconnect' &&
                                    account.status !== 'needs_reconnect' &&
                                    !account.is_active &&
                                    account.pause_reason && (
                                      <ScalePodsTooltip content={account.pause_reason}>
                                        <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-rose-500/10 border border-rose-500/30 text-rose-300">
                                          Auto-Paused
                                        </span>
                                      </ScalePodsTooltip>
                                    )}
                                </div>
                                <div className="text-[11px] text-zinc-500 mt-0.5">
                                  Daily Limit: {account.daily_send_limit} emails/day · Status:{' '}
                                  <span
                                    className={
                                      account.connection_status === 'needs_reconnect' ||
                                      account.status === 'needs_reconnect'
                                        ? 'text-amber-400'
                                        : account.is_active
                                        ? 'text-emerald-400'
                                        : 'text-gray-400'
                                    }
                                  >
                                    {account.connection_status === 'needs_reconnect' ||
                                    account.status === 'needs_reconnect'
                                      ? 'Needs Reconnect'
                                      : account.is_active
                                      ? 'Active'
                                      : 'Paused'}
                                  </span>
                                </div>
                              </div>
                            </div>

                            <div className="text-left sm:text-right shrink-0 pl-7 sm:pl-0 sm:ml-2">
                              <span className="text-xs font-mono text-zinc-400 whitespace-nowrap">
                                ~{account.daily_send_limit} / day cap
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </details>

              {/* 2. Schedule & Limits (Default Open) */}
              <details
                open
                className="sp-accordion rounded-xl border border-white/[0.08] bg-[#101013] overflow-hidden"
              >
                <summary className="px-4 sm:px-5 py-3.5 cursor-pointer select-none flex flex-wrap items-center justify-between gap-2 sm:gap-3 hover:bg-[#16161A] transition-colors">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ChevronRight className="w-4 h-4 text-zinc-400 sp-accordion-chevron shrink-0" />
                    <Clock className="w-4 h-4 text-blue-400 shrink-0" />
                    <span className="text-xs font-semibold text-white uppercase tracking-wider truncate">
                      Schedule &amp; Limits
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-zinc-300 px-2.5 py-0.5 rounded-md bg-[#16161A] border border-white/[0.08] whitespace-nowrap shrink-0 tabular-nums">
                    {currentCampaign.timezone} · {daysCount}d · {currentCampaign.send_window_start || DEFAULT_WINDOW_START}–{currentCampaign.send_window_end || DEFAULT_WINDOW_END}
                  </span>
                </summary>

                <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-white/[0.06] space-y-4">
                  <div className="flex items-center justify-end text-[11px] font-mono text-zinc-400">
                    Current time in {currentCampaign.timezone}:{' '}
                    <span className="text-zinc-200 ml-1">{formatLiveClockInTimezone(currentCampaign.timezone)}</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="sm:col-span-1">
                      <label className="block text-xs font-medium text-[#9ca3af] mb-1.5">
                        Target Timezone
                      </label>
                      <TimezonePicker
                        value={currentCampaign.timezone}
                        onValueChange={(val) =>
                          setCurrentCampaign({ ...currentCampaign, timezone: val })
                        }
                        ariaLabel="Target Timezone"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#9ca3af] mb-1.5">
                        Window Start Time
                      </label>
                      <TimePicker
                        value={currentCampaign.send_window_start || DEFAULT_WINDOW_START}
                        onValueChange={(val) =>
                          setCurrentCampaign({
                            ...currentCampaign,
                            send_window_start: val,
                          })
                        }
                        ariaLabel="Global dispatch window start time"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#9ca3af] mb-1.5">
                        Window End Time
                      </label>
                      <TimePicker
                        value={currentCampaign.send_window_end || DEFAULT_WINDOW_END}
                        onValueChange={(val) =>
                          setCurrentCampaign({
                            ...currentCampaign,
                            send_window_end: val,
                          })
                        }
                        ariaLabel="Global dispatch window end time"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#9ca3af] mb-1.5">
                      Allowed Sending Days
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {WEEKDAY_OPTIONS.map((day) => {
                        const isChecked = (currentCampaign.send_days || []).includes(day.key);
                        return (
                          <button
                            key={day.key}
                            type="button"
                            onClick={() => {
                              const currentDays = currentCampaign.send_days || [];
                              const updated = isChecked
                                ? currentDays.filter((d) => d !== day.key)
                                : [...currentDays, day.key];
                              setCurrentCampaign({
                                ...currentCampaign,
                                send_days: updated,
                              });
                            }}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                              isChecked
                                ? 'bg-blue-600/20 border-blue-500 text-blue-300'
                                : 'bg-[#09090B] border-[#27272A] text-gray-500 hover:text-white'
                            }`}
                          >
                            {day.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                    <div>
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#9ca3af] mb-1">
                        <span>Min Gap (sec)</span>
                        <InfoTooltip
                          label="Minimum sending gap"
                          content="Minimum cooldown seconds between sends from the same inbox."
                        />
                      </label>
                      <input
                        type="number"
                        min={10}
                        max={1800}
                        value={currentCampaign.min_delay_seconds ?? 60}
                        onChange={(e) =>
                          setCurrentCampaign({
                            ...currentCampaign,
                            min_delay_seconds: parseInt(e.target.value, 10) || 10,
                          })
                        }
                        className="w-full bg-[#09090B] border border-[#27272A] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500 font-mono tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#9ca3af] mb-1">
                        <span>Max Gap (sec)</span>
                        <InfoTooltip
                          label="Maximum delay between sends"
                          content="Upper spacing cap used alongside min delay when pacing sends."
                        />
                      </label>
                      <input
                        type="number"
                        min={10}
                        max={3600}
                        value={currentCampaign.max_delay_seconds ?? 180}
                        onChange={(e) =>
                          setCurrentCampaign({
                            ...currentCampaign,
                            max_delay_seconds: parseInt(e.target.value, 10) || 10,
                          })
                        }
                        className="w-full bg-[#09090B] border border-[#27272A] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500 font-mono tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#9ca3af] mb-1">
                        <span>Random Jitter (sec)</span>
                        <InfoTooltip
                          label="Random jitter seconds"
                          content="Extra randomized cooldown added to prevent robotic burst sending patterns."
                        />
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={3600}
                        value={currentCampaign.max_delay_jitter_seconds ?? 180}
                        onChange={(e) =>
                          setCurrentCampaign({
                            ...currentCampaign,
                            max_delay_jitter_seconds: Math.max(0, parseInt(e.target.value, 10) || 0),
                          })
                        }
                        className="w-full bg-[#09090B] border border-[#27272A] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500 font-mono tabular-nums"
                      />
                    </div>
                  </div>

                  {/* Campaign Daily Limit & Active Date Bounds */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                    <div className="min-w-0">
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#9ca3af] mb-1">
                        <span>Campaign Daily Limit</span>
                        <InfoTooltip
                          label="Campaign daily send cap"
                          content="Optional max emails per calendar day across all inboxes for this campaign (evaluated in campaign timezone)."
                        />
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={1000000}
                        placeholder="Unlimited"
                        value={currentCampaign.daily_limit ?? ''}
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          setCurrentCampaign({
                            ...currentCampaign,
                            daily_limit: raw ? Math.max(1, parseInt(raw, 10) || 1) : null,
                          });
                        }}
                        className="w-full bg-[#09090B] border border-white/[0.08] rounded-lg px-3 py-2 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-blue-500 font-mono tabular-nums"
                      />
                    </div>

                    <div className="min-w-0">
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#9ca3af] mb-1">
                        <span>Start Date (Optional)</span>
                        <InfoTooltip
                          label="Campaign start date"
                          content="Earliest local calendar date (in campaign timezone) that this campaign may dispatch."
                        />
                      </label>
                      <input
                        type="date"
                        value={currentCampaign.start_date ? String(currentCampaign.start_date).slice(0, 10) : ''}
                        onChange={(e) =>
                          setCurrentCampaign({
                            ...currentCampaign,
                            start_date: e.target.value || null,
                          })
                        }
                        className="w-full bg-[#09090B] border border-white/[0.08] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500 font-mono tabular-nums"
                      />
                    </div>

                    <div className="min-w-0">
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#9ca3af] mb-1">
                        <span>End Date (Optional)</span>
                        <InfoTooltip
                          label="Campaign end date"
                          content="Last local calendar date (in campaign timezone) that this campaign may dispatch."
                        />
                      </label>
                      <input
                        type="date"
                        value={currentCampaign.end_date ? String(currentCampaign.end_date).slice(0, 10) : ''}
                        onChange={(e) =>
                          setCurrentCampaign({
                            ...currentCampaign,
                            end_date: e.target.value || null,
                          })
                        }
                        className="w-full bg-[#09090B] border border-white/[0.08] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500 font-mono tabular-nums"
                      />
                    </div>
                  </div>

                  {(() => {
                    const settingsCheck = validateCampaignSettings({
                      timezone: currentCampaign.timezone,
                      send_days: currentCampaign.send_days,
                      send_window_start: currentCampaign.send_window_start,
                      send_window_end: currentCampaign.send_window_end,
                      min_delay_seconds: currentCampaign.min_delay_seconds ?? 60,
                      max_delay_seconds: currentCampaign.max_delay_seconds ?? 180,
                      max_delay_jitter_seconds: currentCampaign.max_delay_jitter_seconds ?? 180,
                    });
                    const impactedStepsCount = (currentCampaign.steps || []).filter(
                      (s) => s.schedule_mode === 'window' || s.schedule_mode === 'exact'
                    ).length;

                    return (
                      <div className="space-y-2.5 pt-1">
                        {!settingsCheck.valid && (
                          <div className="p-2.5 rounded-lg bg-rose-950/35 border border-rose-500/40 text-xs text-rose-200 flex items-start gap-2">
                            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                            <span>{settingsCheck.error}</span>
                          </div>
                        )}

                        {settingsCheck.complianceWarnings.map((warn, i) => (
                          <div
                            key={i}
                            className="p-2.5 rounded-lg bg-amber-950/30 border border-amber-500/35 text-xs text-amber-200 flex items-start gap-2"
                          >
                            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                            <span>{warn}</span>
                          </div>
                        ))}

                        <div className="p-2.5 rounded-lg bg-[#09090B] border border-white/[0.06] text-[11px] text-zinc-400">
                          <span className="text-zinc-200 font-medium">Auto-Recompute Preview:</span> Saving evaluates{' '}
                          <span className="font-mono text-white">{(currentCampaign.steps || []).length}</span> step(s) in{' '}
                          <span className="font-mono text-blue-300">{currentCampaign.timezone}</span>
                          {impactedStepsCount > 0
                            ? ` (re-validating ${impactedStepsCount} window/exact step(s) automatically).`
                            : ' (rolling relative touches outside business hours to the next valid window).'}
                        </div>

                        {!complianceNoteDismissed && (
                          <div className="p-3 rounded-lg bg-zinc-900/70 border border-white/[0.08] text-[11px] text-zinc-400 flex items-start justify-between gap-2">
                            <div className="space-y-0.5">
                              <span className="text-zinc-200 font-semibold block">Regional Outreach Compliance Note</span>
                              <span>
                                Include a valid physical address and one-click opt-out (CAN-SPAM), honor immediate objections under GDPR/PECR legitimate interest, and verify express opt-in requirements where required (e.g., Germany UWG, Canada CASL, Australia Spam Act).
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setComplianceNoteDismissed(true)}
                              className="p-1 text-zinc-500 hover:text-white shrink-0"
                              aria-label="Dismiss compliance note"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </details>

              {/* 3. Auto-Suppression & Reply Rules (gemini-decision-1) (Collapsed) */}
              <details className="sp-accordion rounded-xl border border-white/[0.08] bg-[#101013] overflow-hidden">
                <summary className="px-4 sm:px-5 py-3.5 cursor-pointer select-none flex flex-wrap items-center justify-between gap-2 sm:gap-3 hover:bg-[#16161A] transition-colors">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ChevronRight className="w-4 h-4 text-zinc-400 sp-accordion-chevron shrink-0" />
                    <Ban className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span className="text-xs font-semibold text-white uppercase tracking-wider truncate">
                      Auto-Suppression &amp; Reply Rules
                    </span>
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 hidden sm:inline">
                      gemini-decision-1
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-zinc-300 px-2.5 py-0.5 rounded-md bg-[#16161A] border border-white/[0.08] whitespace-nowrap shrink-0 tabular-nums">
                    {autoSuppressList.length} trigger{autoSuppressList.length === 1 ? '' : 's'} · DNC{' '}
                    {currentCampaign.auto_blocklist_on_suppress !== false ? 'On' : 'Off'}
                  </span>
                </summary>

                <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-white/[0.06] space-y-3">
                  <div className="p-3.5 rounded-lg bg-[#09090B] border border-[#27272A] space-y-2.5">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-medium text-white">
                        CRM Outcomes That Auto-Suppress Future Replies
                      </span>
                      <InfoTooltip
                        label="Auto-suppress CRM statuses"
                        content="Whenever an incoming reply in this campaign is classified under any checked status, future scheduled steps are cancelled immediately."
                      />
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {[
                        { key: 'unsubscribe', label: 'Unsubscribe' },
                        { key: 'wrong_person', label: 'Wrong Person' },
                        { key: 'not_interested', label: 'Not Interested' },
                        { key: 'lost', label: 'Lost' },
                      ].map((opt) => {
                        const checked = autoSuppressList.includes(opt.key);
                        return (
                          <div
                            key={opt.key}
                            onClick={() => toggleAutoSuppressStatus(opt.key)}
                            className={`px-3 py-2 rounded-lg border text-xs cursor-pointer flex items-center gap-2 transition-colors ${
                              checked
                                ? 'bg-[#16161A] border-emerald-500/45 text-white'
                                : 'bg-[#101013] border-[#27272A] text-zinc-400 hover:border-zinc-600'
                            }`}
                          >
                            <Checkbox
                              checked={checked}
                              onCheckedChange={() => toggleAutoSuppressStatus(opt.key)}
                              ariaLabel={`Auto-suppress ${opt.label}`}
                            />
                            <span className="truncate">{opt.label}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div
                    onClick={() =>
                      setCurrentCampaign({
                        ...currentCampaign,
                        auto_blocklist_on_suppress: !(currentCampaign.auto_blocklist_on_suppress !== false),
                      })
                    }
                    className="flex items-center justify-between gap-3 cursor-pointer p-3 rounded-lg bg-[#09090B] border border-[#27272A] hover:border-zinc-700 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Checkbox
                        checked={currentCampaign.auto_blocklist_on_suppress !== false}
                        onCheckedChange={(checked) =>
                          setCurrentCampaign({
                            ...currentCampaign,
                            auto_blocklist_on_suppress: checked,
                          })
                        }
                        ariaLabel="Automatically add suppressed leads to Workspace Global DNC Blocklist"
                      />
                      <span className="text-xs font-medium text-white truncate">
                        Automatically add suppressed leads to Global DNC Blocklist
                      </span>
                      <InfoTooltip
                        label="Auto DNC blocklist"
                        content="Upserts the lead's email into global_blocklist with reason auto_suppressed_by_gemini_decision_1 so all workspace campaigns block future sends."
                      />
                    </div>
                  </div>

                  <div
                    onClick={() =>
                      setCurrentCampaign({
                        ...currentCampaign,
                        stop_on_auto_reply: !currentCampaign.stop_on_auto_reply,
                      })
                    }
                    className="flex items-center justify-between gap-3 cursor-pointer p-3 rounded-lg bg-[#09090B] border border-[#27272A] hover:border-zinc-700 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Checkbox
                        checked={!!currentCampaign.stop_on_auto_reply}
                        onCheckedChange={(checked) =>
                          setCurrentCampaign({
                            ...currentCampaign,
                            stop_on_auto_reply: checked,
                          })
                        }
                        ariaLabel="Stop sequence on Auto-Reply / Out of Office"
                      />
                      <span className="text-xs font-medium text-white truncate">
                        Stop sending leads on auto-reply (OOO)
                      </span>
                      <InfoTooltip
                        label="Stop on auto-reply"
                        content="Cancels remaining cold touches when an Out of Office or automated mailbox responder is detected by gemini-decision-1."
                      />
                    </div>
                  </div>

                  <div
                    onClick={() =>
                      setCurrentCampaign({
                        ...currentCampaign,
                        stop_company_on_reply: !currentCampaign.stop_company_on_reply,
                      })
                    }
                    className="flex items-center justify-between gap-3 cursor-pointer p-3 rounded-lg bg-[#09090B] border border-[#27272A] hover:border-zinc-700 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Checkbox
                        checked={!!currentCampaign.stop_company_on_reply}
                        onCheckedChange={(checked) =>
                          setCurrentCampaign({
                            ...currentCampaign,
                            stop_company_on_reply: checked,
                          })
                        }
                        ariaLabel="Stop entire company domain on reply or opt-out"
                      />
                      <span className="text-xs font-medium text-white truncate">
                        Stop outreach across entire company domain on reply
                      </span>
                      <InfoTooltip
                        label="Stop company on reply"
                        content="Pauses sibling prospects sharing the same corporate domain in this campaign when one contact replies (free webmail domains like gmail.com are ignored)."
                      />
                    </div>
                  </div>
                </div>
              </details>

              {/* 4. Basic Deliverability (Collapsed) */}
              <details className="sp-accordion rounded-xl border border-white/[0.08] bg-[#101013] overflow-hidden">
                <summary className="px-4 sm:px-5 py-3.5 cursor-pointer select-none flex flex-wrap items-center justify-between gap-2 sm:gap-3 hover:bg-[#16161A] transition-colors">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ChevronRight className="w-4 h-4 text-zinc-400 sp-accordion-chevron shrink-0" />
                    <Shield className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span className="text-xs font-semibold text-white uppercase tracking-wider truncate">
                      Basic Deliverability
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-zinc-300 px-2.5 py-0.5 rounded-md bg-[#16161A] border border-white/[0.08] whitespace-nowrap shrink-0 tabular-nums">
                    Stop on Reply: {currentCampaign.stop_on_reply ? 'On' : 'Off'} · Opens:{' '}
                    {currentCampaign.track_opens !== false ? 'On' : 'Off'} · Bounce:{' '}
                    {currentCampaign.auto_pause_on_high_bounce !== false ? 'On' : 'Off'}
                  </span>
                </summary>

                <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-white/[0.06] space-y-2.5">
                  <div
                    onClick={() =>
                      setCurrentCampaign({
                        ...currentCampaign,
                        stop_on_reply: !currentCampaign.stop_on_reply,
                      })
                    }
                    className="flex items-center gap-3 cursor-pointer p-3 rounded-lg bg-[#09090B] border border-[#27272A] hover:border-zinc-700 transition-colors"
                  >
                    <Checkbox
                      checked={!!currentCampaign.stop_on_reply}
                      onCheckedChange={(checked) =>
                        setCurrentCampaign({
                          ...currentCampaign,
                          stop_on_reply: checked,
                        })
                      }
                      ariaLabel="Stop sequence on prospect reply"
                    />
                    <span className="text-xs font-medium text-white">
                      Stop sequence on prospect reply (Recommended)
                    </span>
                    <InfoTooltip
                      label="Stop on reply"
                      content="Immediately removes a lead from further scheduled follow-ups the moment their reply is detected."
                    />
                  </div>

                  <div
                    onClick={() =>
                      setCurrentCampaign({
                        ...currentCampaign,
                        insert_unsubscribe_header: !currentCampaign.insert_unsubscribe_header,
                      })
                    }
                    className="flex items-center gap-3 cursor-pointer p-3 rounded-lg bg-[#09090B] border border-[#27272A] hover:border-zinc-700 transition-colors"
                  >
                    <Checkbox
                      checked={!!currentCampaign.insert_unsubscribe_header}
                      onCheckedChange={(checked) =>
                        setCurrentCampaign({
                          ...currentCampaign,
                          insert_unsubscribe_header: checked,
                        })
                      }
                      ariaLabel="Include RFC 8058 One-Click List-Unsubscribe Header"
                    />
                    <span className="text-xs font-medium text-white">
                      Include RFC 8058 One-Click List-Unsubscribe Header
                    </span>
                    <InfoTooltip
                      label="List-Unsubscribe header"
                      content="Injects standard one-click headers recommended by Google & Yahoo bulk sender guidelines."
                    />
                  </div>

                  <div
                    onClick={() =>
                      setCurrentCampaign({
                        ...currentCampaign,
                        include_physical_address: !currentCampaign.include_physical_address,
                      })
                    }
                    className="flex items-center gap-3 cursor-pointer p-3 rounded-lg bg-[#09090B] border border-[#27272A] hover:border-zinc-700 transition-colors"
                  >
                    <Checkbox
                      checked={!!currentCampaign.include_physical_address}
                      onCheckedChange={(checked) =>
                        setCurrentCampaign({
                          ...currentCampaign,
                          include_physical_address: checked,
                        })
                      }
                      ariaLabel="Include Workspace Physical Address Footer"
                    />
                    <span className="text-xs font-medium text-white">
                      Include Physical Address Footer (CAN-SPAM)
                    </span>
                    <InfoTooltip
                      label="Physical address footer"
                      content="Appends your Workspace Legal Mailing Address (configured in Settings -> Account & Profile) and unsubscribe link to outbound messages."
                    />
                  </div>

                  <div
                    onClick={() =>
                      setCurrentCampaign({
                        ...currentCampaign,
                        track_opens: !(currentCampaign.track_opens !== false),
                      })
                    }
                    className="flex items-center gap-3 cursor-pointer p-3 rounded-lg bg-[#09090B] border border-[#27272A] hover:border-zinc-700 transition-colors"
                  >
                    <Checkbox
                      checked={currentCampaign.track_opens !== false}
                      onCheckedChange={(checked) =>
                        setCurrentCampaign({
                          ...currentCampaign,
                          track_opens: checked,
                        })
                      }
                      ariaLabel="Track Email Opens"
                    />
                    <span className="text-xs font-medium text-white">
                      Track Email Opens (1x1 Transparent Pixel)
                    </span>
                    <InfoTooltip
                      label="Open tracking"
                      content="Inserts an invisible 1x1 tracking pixel into HTML messages to record open telemetry."
                    />
                  </div>

                  <div
                    onClick={() =>
                      setCurrentCampaign({
                        ...currentCampaign,
                        track_clicks: !currentCampaign.track_clicks,
                      })
                    }
                    className="flex items-center gap-3 cursor-pointer p-3 rounded-lg bg-[#09090B] border border-[#27272A] hover:border-zinc-700 transition-colors"
                  >
                    <Checkbox
                      checked={!!currentCampaign.track_clicks}
                      onCheckedChange={(checked) =>
                        setCurrentCampaign({
                          ...currentCampaign,
                          track_clicks: checked,
                        })
                      }
                      ariaLabel="Track Link Clicks"
                    />
                    <span className="text-xs font-medium text-white">
                      Track Link Clicks (Off recommended for Primary Inbox)
                    </span>
                    <InfoTooltip
                      label="Click tracking"
                      content="Rewrites URLs through your tracking domain to capture clicks. Turning this off maximizes cold Primary Inbox placement."
                    />
                  </div>

                  <div
                    onClick={() =>
                      setCurrentCampaign({
                        ...currentCampaign,
                        text_only_first_touch: !currentCampaign.text_only_first_touch,
                      })
                    }
                    className="flex items-center gap-3 cursor-pointer p-3 rounded-lg bg-[#09090B] border border-[#27272A] hover:border-zinc-700 transition-colors"
                  >
                    <Checkbox
                      checked={!!currentCampaign.text_only_first_touch}
                      onCheckedChange={(checked) =>
                        setCurrentCampaign({
                          ...currentCampaign,
                          text_only_first_touch: checked,
                        })
                      }
                      ariaLabel="Plaintext Only on First Touch"
                    />
                    <span className="text-xs font-medium text-white">
                      Plaintext Only on First Touch (text/plain MIME)
                    </span>
                    <InfoTooltip
                      label="First touch plaintext"
                      content="Strips HTML, pixels, and link tracking from Step 1 so your initial email lands in Primary Inbox like a 1-to-1 message."
                    />
                  </div>

                  <div className="p-3.5 rounded-lg bg-[#09090B] border border-[#27272A] space-y-3">
                    <div
                      onClick={() =>
                        setCurrentCampaign({
                          ...currentCampaign,
                          auto_pause_on_high_bounce: !(currentCampaign.auto_pause_on_high_bounce !== false),
                        })
                      }
                      className="flex items-center gap-3 cursor-pointer"
                    >
                      <Checkbox
                        checked={currentCampaign.auto_pause_on_high_bounce !== false}
                        onCheckedChange={(checked) =>
                          setCurrentCampaign({
                            ...currentCampaign,
                            auto_pause_on_high_bounce: checked,
                          })
                        }
                        ariaLabel="Auto-Pause on High Bounce Rate"
                      />
                      <span className="text-xs font-medium text-white">
                        Auto-Pause on High Bounce Rate (Recommended)
                      </span>
                      <InfoTooltip
                        label="High bounce guard"
                        content="Automatically pauses the campaign and logs a safeguard alert if hard bounces exceed your percentage threshold."
                      />
                    </div>

                    {currentCampaign.auto_pause_on_high_bounce !== false && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pl-7 pt-1">
                        <div>
                          <label className="block text-[11px] font-medium text-[#9ca3af] mb-1">
                            Max Bounce Rate (%)
                          </label>
                          <input
                            type="number"
                            step="0.5"
                            min="0.5"
                            max="25"
                            value={currentCampaign.bounce_rate_threshold ?? 2.0}
                            onChange={(e) =>
                              setCurrentCampaign({
                                ...currentCampaign,
                                bounce_rate_threshold: Math.max(
                                  0.5,
                                  parseFloat(e.target.value) || 2.0
                                ),
                              })
                            }
                            className="w-full bg-[#16161A] border border-[#27272A] rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500 font-mono tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-[#9ca3af] mb-1">
                            Minimum Sends Before Check
                          </label>
                          <input
                            type="number"
                            min="5"
                            max="1000"
                            value={currentCampaign.min_sends_before_bounce_check ?? 50}
                            onChange={(e) =>
                              setCurrentCampaign({
                                ...currentCampaign,
                                min_sends_before_bounce_check: Math.max(
                                  5,
                                  parseInt(e.target.value, 10) || 50
                                ),
                              })
                            }
                            className="w-full bg-[#16161A] border border-[#27272A] rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500 font-mono tabular-nums"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </details>

              {/* 5. Sending Rules & Provider Matching (Collapsed) */}
              <details className="sp-accordion rounded-xl border border-white/[0.08] bg-[#101013] overflow-hidden">
                <summary className="px-4 sm:px-5 py-3.5 cursor-pointer select-none flex flex-wrap items-center justify-between gap-2 sm:gap-3 hover:bg-[#16161A] transition-colors">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ChevronRight className="w-4 h-4 text-zinc-400 sp-accordion-chevron shrink-0" />
                    <Sliders className="w-4 h-4 text-blue-400 shrink-0" />
                    <span className="text-xs font-semibold text-white uppercase tracking-wider truncate">
                      Sending Rules &amp; Provider Matching
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-zinc-300 px-2.5 py-0.5 rounded-md bg-[#16161A] border border-white/[0.08] whitespace-nowrap shrink-0 tabular-nums">
                    ESP: {currentCampaign.enable_esp_matching ? 'On' : 'Off'} · Invalid:{' '}
                    {currentCampaign.skip_invalid_leads !== false ? 'Skip' : 'Send'} · Dedup:{' '}
                    {currentCampaign.skip_if_in_other_campaign ? 'On' : 'Off'}
                  </span>
                </summary>

                <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-white/[0.06] space-y-2.5">
                  <div
                    onClick={() =>
                      setCurrentCampaign({
                        ...currentCampaign,
                        enable_esp_matching: !currentCampaign.enable_esp_matching,
                      })
                    }
                    className="flex items-center gap-3 cursor-pointer p-3 rounded-lg bg-[#09090B] border border-[#27272A] hover:border-zinc-700 transition-colors"
                  >
                    <Checkbox
                      checked={!!currentCampaign.enable_esp_matching}
                      onCheckedChange={(checked) =>
                        setCurrentCampaign({
                          ...currentCampaign,
                          enable_esp_matching: checked,
                        })
                      }
                      ariaLabel="ESP Matching"
                    />
                    <span className="text-xs font-medium text-white">
                      ESP Matching (Route Google &rarr; Google, Microsoft &rarr; Microsoft)
                    </span>
                    <InfoTooltip
                      label="ESP Matching"
                      content="Prefers matching sender mailboxes to recipient MX providers for higher Primary Inbox placement, falling back gracefully if needed."
                    />
                  </div>

                  <div
                    onClick={() =>
                      setCurrentCampaign({
                        ...currentCampaign,
                        skip_invalid_leads: !(currentCampaign.skip_invalid_leads !== false),
                      })
                    }
                    className="flex items-center gap-3 cursor-pointer p-3 rounded-lg bg-[#09090B] border border-[#27272A] hover:border-zinc-700 transition-colors"
                  >
                    <Checkbox
                      checked={currentCampaign.skip_invalid_leads !== false}
                      onCheckedChange={(checked) =>
                        setCurrentCampaign({
                          ...currentCampaign,
                          skip_invalid_leads: checked,
                        })
                      }
                      ariaLabel="Skip Invalid & Disposable Leads"
                    />
                    <span className="text-xs font-medium text-white">
                      Skip Invalid &amp; Disposable Leads (Recommended)
                    </span>
                    <InfoTooltip
                      label="Skip invalid leads"
                      content="Automatically skips addresses verified invalid (missing MX) or disposable domains before Step 1 dispatch."
                    />
                  </div>

                  <div
                    onClick={() =>
                      setCurrentCampaign({
                        ...currentCampaign,
                        skip_if_in_other_campaign: !currentCampaign.skip_if_in_other_campaign,
                      })
                    }
                    className="flex items-center gap-3 cursor-pointer p-3 rounded-lg bg-[#09090B] border border-[#27272A] hover:border-zinc-700 transition-colors"
                  >
                    <Checkbox
                      checked={!!currentCampaign.skip_if_in_other_campaign}
                      onCheckedChange={(checked) =>
                        setCurrentCampaign({
                          ...currentCampaign,
                          skip_if_in_other_campaign: checked,
                        })
                      }
                      ariaLabel="Skip leads already in another campaign"
                    />
                    <span className="text-xs font-medium text-white">
                      Skip Leads Already in Another Campaign
                    </span>
                    <InfoTooltip
                      label="Cross-campaign deduplication"
                      content="Prevents double-emailing the same contact across active campaigns inside this workspace."
                    />
                  </div>
                </div>
              </details>

              {/* Persistent Action Bar */}
              <div className="pt-2 flex justify-end">
                <button
                  type="button"
                  onClick={handleSaveSettings}
                  disabled={isSavingSettings}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium flex items-center gap-2 transition-colors disabled:opacity-50"
                >
                  {isSavingSettings ? (
                    <ScalePodsMicroLoader variant="orbit" size={14} />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  <span>Save Campaign Settings</span>
                </button>
              </div>
            </div>
          );
        })()}

        {/* TAB 4: REAL ANALYTICS */}
        {activeTab === 'analytics' && (
          <div className="space-y-6 animate-tab-enter">
            {isLoadingAnalytics && !analyticsData ? (
              <div className="p-12 text-center text-xs text-gray-500">Loading campaign analytics...</div>
            ) : (
              <>
                {/* Instantly 8-Grid KPI Cards Row */}
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-4 gap-3">
                  {/* 1. Sequence Started */}
                  <div className="bg-[#111318] border border-[#1e222b] rounded-xl p-4">
                    <span className="text-[10px] uppercase font-semibold text-gray-500 tracking-wider">Sequence Started</span>
                    <div className="text-2xl font-bold text-white mt-1 font-mono">
                      {analyticsData?.metrics?.total_enrolled || 0}
                    </div>
                    <span className="text-[10px] text-gray-500 font-mono mt-1 block">Total enrolled leads</span>
                  </div>

                  {/* 2. Total Sent */}
                  <div className="bg-[#111318] border border-[#1e222b] rounded-xl p-4">
                    <span className="text-[10px] uppercase font-semibold text-gray-500 tracking-wider">Total Sent</span>
                    <div className="text-2xl font-bold text-white mt-1 font-mono">
                      {analyticsData?.metrics?.total_sent || 0}
                    </div>
                    <span className="text-[10px] text-gray-500 font-mono mt-1 block">Delivered outbound steps</span>
                  </div>

                  {/* 3. Open Rate */}
                  <div className="bg-[#111318] border border-[#1e222b] rounded-xl p-4">
                    <span className="text-[10px] uppercase font-semibold text-gray-500 tracking-wider">Open Rate</span>
                    <div className="text-2xl font-bold text-white mt-1 font-mono">
                      {analyticsData?.metrics?.open_rate || '0.0%'}
                      <span className="text-xs text-gray-500 font-normal ml-2">
                        | {analyticsData?.metrics?.total_opened || 0}
                      </span>
                    </div>
                    <span className="text-[10px] text-gray-500 font-mono mt-1 block">Pixel & client read events</span>
                  </div>

                  {/* 4. Click Rate */}
                  <div className="bg-[#111318] border border-[#1e222b] rounded-xl p-4">
                    <span className="text-[10px] uppercase font-semibold text-gray-500 tracking-wider">Click Rate</span>
                    <div className="text-2xl font-bold text-white mt-1 font-mono">
                      {currentCampaign.track_clicks ? (
                        <>
                          {analyticsData?.metrics?.click_rate || '0.0%'}
                          <span className="text-xs text-gray-500 font-normal ml-2">
                            | {analyticsData?.metrics?.total_clicked || 0}
                          </span>
                        </>
                      ) : (
                        <span className="text-gray-400 font-sans">Disabled</span>
                      )}
                    </div>
                    <span className="text-[10px] text-gray-500 font-mono mt-1 block">
                      {currentCampaign.track_clicks ? 'Unique link clicks' : 'Tracking turned off'}
                    </span>
                  </div>

                  {/* 5. Unique Replies */}
                  <div className="bg-[#111318] border border-[#1e222b] rounded-xl p-4">
                    <span className="text-[10px] uppercase font-semibold text-gray-500 tracking-wider">Unique Replies</span>
                    <div className="text-2xl font-bold text-emerald-400 mt-1 font-mono">
                      {analyticsData?.metrics?.total_replied || 0}
                    </div>
                    <span className="text-[10px] text-gray-500 font-mono mt-1 block">Direct prospect replies</span>
                  </div>

                  {/* 6. Reply Rate */}
                  <div className="bg-[#111318] border border-[#1e222b] rounded-xl p-4">
                    <span className="text-[10px] uppercase font-semibold text-gray-500 tracking-wider">Reply Rate</span>
                    <div className="text-2xl font-bold text-emerald-400 mt-1 font-mono">
                      {analyticsData?.metrics?.reply_rate || '0.0%'}
                      <span className="text-xs text-gray-500 font-normal ml-2">
                        | {analyticsData?.metrics?.total_replied || 0}
                      </span>
                    </div>
                    <span className="text-[10px] text-gray-500 font-mono mt-1 block">Total replies / sent</span>
                  </div>

                  {/* 7. Positive Reply Rate */}
                  <div className="bg-[#111318] border border-[#1e222b] rounded-xl p-4">
                    <span className="text-[10px] uppercase font-semibold text-gray-500 tracking-wider">Positive Reply Rate</span>
                    <div className="text-2xl font-bold text-white mt-1 font-mono">
                      {analyticsData?.metrics?.positive_reply_rate || '0.0%'}
                      <span className="text-xs text-gray-500 font-normal ml-2">
                        | {analyticsData?.metrics?.total_positive_replies || 0}
                      </span>
                    </div>
                    <span className="text-[10px] text-gray-500 font-mono mt-1 block">Interested & meeting leads</span>
                  </div>

                  {/* 8. Opportunities */}
                  <div className="bg-[#101013] border border-white/[0.08] rounded-xl p-4 min-w-0">
                    <span className="text-[10px] uppercase font-semibold text-zinc-500 tracking-wider">Opportunities</span>
                    <div className="text-2xl font-bold text-white mt-1 tabular-nums">
                      {analyticsData?.metrics?.opportunities_count || 0}{' '}
                      <span className="text-xs text-zinc-500 font-normal">
                        | ${analyticsData?.metrics?.opportunities_value || 0}
                      </span>
                    </div>
                    <span className="text-[10px] text-zinc-500 mt-1 block">Pipeline deal value</span>
                  </div>

                  {/* 9. Bounce Rate */}
                  <div className="bg-[#101013] border border-white/[0.08] rounded-xl p-4 min-w-0">
                    <span className="text-[10px] uppercase font-semibold text-zinc-500 tracking-wider">Bounce Rate</span>
                    <div className="text-2xl font-bold text-rose-400 mt-1 font-mono tabular-nums">
                      {analyticsData?.metrics?.bounce_rate || '0.0%'}
                      <span className="text-xs text-zinc-500 font-normal ml-2">
                        | {analyticsData?.metrics?.total_bounced || 0}
                      </span>
                    </div>
                    <span className="text-[10px] text-zinc-500 mt-1 block tabular-nums">
                      Hard {analyticsData?.metrics?.hard_bounces || 0} · Soft {analyticsData?.metrics?.soft_bounces || 0}
                    </span>
                  </div>

                  {/* 10. Unsubscribe Rate */}
                  <div className="bg-[#101013] border border-white/[0.08] rounded-xl p-4 min-w-0">
                    <span className="text-[10px] uppercase font-semibold text-zinc-500 tracking-wider">Unsubscribe Rate</span>
                    <div className="text-2xl font-bold text-amber-300 mt-1 font-mono tabular-nums">
                      {analyticsData?.metrics?.unsubscribe_rate || '0.0%'}
                      <span className="text-xs text-zinc-500 font-normal ml-2">
                        | {analyticsData?.metrics?.total_unsubscribed || 0}
                      </span>
                    </div>
                    <span className="text-[10px] text-zinc-500 mt-1 block">Opt-outs &amp; DNC suppressions</span>
                  </div>
                </div>

                {/* 14-Day Campaign Performance Graphs */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="bg-[#101013] border border-white/[0.08] rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-white">Sent &amp; Replies (14 Days)</span>
                      <span className="text-[11px] text-zinc-400 tabular-nums">
                        {analyticsData?.metrics?.total_sent || 0} sent · {analyticsData?.metrics?.total_replied || 0} replies
                      </span>
                    </div>
                    <div className="h-44 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={analyticsData?.daily_series || []}>
                          <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                          <XAxis dataKey="day" stroke="#71717a" fontSize={10} tickLine={false} />
                          <YAxis stroke="#71717a" fontSize={10} tickLine={false} allowDecimals={false} />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: '#16161A',
                              borderColor: 'rgba(255,255,255,0.1)',
                              borderRadius: '8px',
                              fontSize: '11px',
                            }}
                          />
                          <Area type="monotone" dataKey="sent" name="Sent" stroke="#3b82f6" fill="#2563eb" fillOpacity={0.18} strokeWidth={2} isAnimationActive={false} />
                          <Area type="monotone" dataKey="replied" name="Replies" stroke="#10b981" fill="#10b981" fillOpacity={0.18} strokeWidth={2} isAnimationActive={false} />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  <div className="bg-[#101013] border border-white/[0.08] rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-white">Opens &amp; Clicks (14 Days)</span>
                      <span className="text-[11px] text-zinc-400 tabular-nums">
                        {analyticsData?.metrics?.total_opened || 0} opens · {analyticsData?.metrics?.total_clicked || 0} clicks
                      </span>
                    </div>
                    <div className="h-44 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={analyticsData?.daily_series || []}>
                          <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                          <XAxis dataKey="day" stroke="#71717a" fontSize={10} tickLine={false} />
                          <YAxis stroke="#71717a" fontSize={10} tickLine={false} allowDecimals={false} />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: '#16161A',
                              borderColor: 'rgba(255,255,255,0.1)',
                              borderRadius: '8px',
                              fontSize: '11px',
                            }}
                          />
                          <Area type="monotone" dataKey="opened" name="Opens" stroke="#f59e0b" fill="#f59e0b" fillOpacity={0.16} strokeWidth={2} isAnimationActive={false} />
                          <Area type="monotone" dataKey="clicked" name="Clicks" stroke="#06b6d4" fill="#06b6d4" fillOpacity={0.16} strokeWidth={2} isAnimationActive={false} />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>

                {/* Step Analytics Table */}
                <div className="bg-[#111318] border border-[#1e222b] rounded-xl overflow-hidden">
                  <div className="p-4 border-b border-[#1e222b] flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-white uppercase tracking-wider flex items-center gap-2">
                      <BarChart3 className="w-4 h-4 text-emerald-400" />
                      <span>Step-by-Step Funnel Analytics</span>
                    </h3>
                    <button
                      onClick={() => currentCampaign && fetchAnalytics(currentCampaign.id)}
                      className="p-1 rounded text-gray-400 hover:text-white"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isLoadingAnalytics ? 'animate-spin text-blue-400' : ''}`} />
                    </button>
                  </div>

                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#0d0f12] text-gray-400 text-[10px] uppercase tracking-wider border-b border-[#1e222b]">
                      <tr>
                        <th className="p-3">Step</th>
                        <th className="p-3">Schedule Mode</th>
                        <th className="p-3">Variants</th>
                        <th className="p-3">Sent</th>
                        <th className="p-3">Opened</th>
                        <th className="p-3">Open Rate</th>
                        <th className="p-3">Replied</th>
                        <th className="p-3">Reply Rate</th>
                        <th className="p-3">Positive Replies</th>
                        <th className="p-3">Opportunities</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1e222b]/50">
                      {(!analyticsData?.step_analytics || analyticsData.step_analytics.length === 0) ? (
                        <tr>
                          <td colSpan={10} className="p-6 text-center text-gray-500">
                            No steps configured for this campaign
                          </td>
                        </tr>
                      ) : (
                        analyticsData.step_analytics.map((s: any) => (
                          <tr key={s.step_order} className="hover:bg-[#14161c] transition-colors">
                            <td className="p-3 font-semibold text-white">Step {s.step_order}</td>
                            <td className="p-3 font-mono text-gray-400 uppercase text-[10px]">{s.schedule_mode}</td>
                            <td className="p-3 text-gray-300 font-mono">{s.variants_count}</td>
                            <td className="p-3 font-mono text-gray-200">{s.sent}</td>
                            <td className="p-3 font-mono text-gray-400">{s.opened}</td>
                            <td className="p-3 font-mono text-gray-400">
                              {s.sent > 0 ? `${((s.opened / s.sent) * 100).toFixed(1)}%` : '0.0%'}
                            </td>
                            <td className="p-3 font-mono text-emerald-400 font-semibold">{s.replied}</td>
                            <td className="p-3 font-mono text-emerald-400 font-bold">{s.reply_rate}</td>
                            <td className="p-3 font-mono text-gray-400">0</td>
                            <td className="p-3 font-mono text-gray-400">0</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Collapsible Bounce & Deliverability Breakdown */}
                {(() => {
                  const reasonLabels: Record<string, string> = {
                    invalid_recipient: 'Invalid Recipient',
                    mailbox_disabled: 'Mailbox Disabled / Full',
                    policy_blocked: 'Policy / Spam Blocked',
                    bad_domain: 'Bad Domain / DNS',
                    routing_error: 'Routing / Relay Error',
                    other: 'Other SMTP Error',
                  };
                  const bounceReasonsList = (analyticsData?.bounce_reasons || []) as Array<{
                    reason: string;
                    count: number;
                    percentage: number;
                  }>;
                  const allBounceEvents = (analyticsData?.bounce_events || []) as Array<{
                    id: string;
                    occurred_at: string;
                    lead_email: string;
                    sender_email: string | null;
                    step_order: number;
                    bounce_type: string;
                    bounce_reason: string;
                    smtp_code: string | null;
                    detail: string | null;
                  }>;
                  const filteredBounces = allBounceEvents.filter((ev) => {
                    if (bounceTypeFilter !== 'all' && ev.bounce_type !== bounceTypeFilter) return false;
                    if (bounceSearch.trim()) {
                      const q = bounceSearch.trim().toLowerCase();
                      return (
                        ev.lead_email.toLowerCase().includes(q) ||
                        (ev.sender_email || '').toLowerCase().includes(q) ||
                        (ev.smtp_code || '').toLowerCase().includes(q) ||
                        (ev.detail || '').toLowerCase().includes(q)
                      );
                    }
                    return true;
                  });
                  const exportBounceCsv = () => {
                    const header = ['Date', 'Lead Email', 'Sender Inbox', 'Step', 'Type', 'Reason', 'SMTP Code', 'Detail'];
                    const rows = filteredBounces.map((ev) => [
                      ev.occurred_at,
                      ev.lead_email,
                      ev.sender_email || '',
                      String(ev.step_order || 1),
                      ev.bounce_type,
                      ev.bounce_reason,
                      ev.smtp_code || '',
                      (ev.detail || '').replace(/"/g, '""'),
                    ]);
                    const csv = [header, ...rows].map((r) => r.map((c) => `"${c}"`).join(',')).join('\n');
                    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `campaign-${currentCampaign?.id || 'bounces'}-bounces.csv`;
                    a.click();
                    URL.revokeObjectURL(url);
                  };

                  return (
                    <div className="bg-[#101013] border border-white/[0.08] rounded-xl overflow-hidden min-w-0">
                      <button
                        type="button"
                        onClick={() => setBouncePanelOpen((v) => !v)}
                        className="w-full p-4 border-b border-white/[0.08] flex items-center justify-between gap-3 text-left hover:bg-[#16161A]/60 transition-colors"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Shield className="w-4 h-4 text-rose-400 shrink-0" />
                          <span className="text-xs font-semibold text-white uppercase tracking-wider truncate">
                            Bounce &amp; Deliverability Breakdown
                          </span>
                          <span className="px-2 py-0.5 rounded bg-[#16161A] border border-white/[0.08] text-[10px] font-mono text-zinc-300 tabular-nums">
                            {analyticsData?.metrics?.total_bounced || 0} total
                          </span>
                        </div>
                        <ChevronDown
                          className={`w-4 h-4 text-zinc-400 shrink-0 transition-transform ${
                            bouncePanelOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>

                      {bouncePanelOpen && (
                        <div className="p-4 space-y-4 min-w-0">
                          {/* Hard / Soft / Unknown Summary Strip */}
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                            <div className="rounded-lg bg-[#09090B] border border-white/[0.08] p-3 min-w-0">
                              <div className="text-[10px] uppercase tracking-wider text-zinc-500">Total Bounces</div>
                              <div className="text-lg font-bold text-white font-mono tabular-nums mt-0.5">
                                {allBounceEvents.length || analyticsData?.metrics?.total_bounced || 0}
                              </div>
                            </div>
                            <div className="rounded-lg bg-[#09090B] border border-white/[0.08] p-3 min-w-0">
                              <div className="text-[10px] uppercase tracking-wider text-zinc-500">Hard Bounces</div>
                              <div className="text-lg font-bold text-rose-400 font-mono tabular-nums mt-0.5">
                                {analyticsData?.metrics?.hard_bounces || 0}
                              </div>
                            </div>
                            <div className="rounded-lg bg-[#09090B] border border-white/[0.08] p-3 min-w-0">
                              <div className="text-[10px] uppercase tracking-wider text-zinc-500">Soft Bounces</div>
                              <div className="text-lg font-bold text-amber-300 font-mono tabular-nums mt-0.5">
                                {analyticsData?.metrics?.soft_bounces || 0}
                              </div>
                            </div>
                            <div className="rounded-lg bg-[#09090B] border border-white/[0.08] p-3 min-w-0">
                              <div className="text-[10px] uppercase tracking-wider text-zinc-500">Unknown</div>
                              <div className="text-lg font-bold text-zinc-300 font-mono tabular-nums mt-0.5">
                                {analyticsData?.metrics?.unknown_bounces || 0}
                              </div>
                            </div>
                          </div>

                          {/* SMTP Reason Breakdown Cards */}
                          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                            {bounceReasonsList.map((r) => (
                              <div
                                key={r.reason}
                                className="rounded-lg bg-[#09090B] border border-white/[0.08] p-2.5 min-w-0"
                              >
                                <div className="text-[10px] text-zinc-400 truncate">
                                  {reasonLabels[r.reason] || r.reason}
                                </div>
                                <div className="mt-1 flex items-baseline justify-between gap-1 font-mono tabular-nums">
                                  <span className="text-sm font-semibold text-white">{r.count}</span>
                                  <span className="text-[10px] text-zinc-500">{r.percentage}%</span>
                                </div>
                              </div>
                            ))}
                          </div>

                          {/* Search, Type Filter & CSV Export */}
                          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                              <div className="relative flex-1 min-w-[180px] max-w-xs">
                                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                                <input
                                  type="text"
                                  value={bounceSearch}
                                  onChange={(e) => setBounceSearch(e.target.value)}
                                  placeholder="Search lead, inbox, SMTP code..."
                                  className="w-full pl-9 pr-3 py-1.5 rounded-lg bg-[#09090B] border border-white/[0.08] text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-blue-500"
                                />
                              </div>
                              <select
                                value={bounceTypeFilter}
                                onChange={(e) => setBounceTypeFilter(e.target.value as any)}
                                aria-label="Filter bounce type"
                                className="min-w-0 truncate pr-8 pl-3 py-1.5 rounded-lg bg-[#09090B] border border-white/[0.08] text-xs text-zinc-200 focus:outline-none focus:border-blue-500"
                              >
                                <option value="all">All bounce types</option>
                                <option value="hard">Hard only</option>
                                <option value="soft">Soft only</option>
                                <option value="unknown">Unknown</option>
                              </select>
                            </div>
                            <button
                              type="button"
                              onClick={exportBounceCsv}
                              disabled={filteredBounces.length === 0}
                              className="px-3 py-1.5 rounded-lg bg-[#16161A] hover:bg-white/[0.06] border border-white/[0.08] text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 disabled:opacity-40"
                            >
                              <FileSpreadsheet className="w-3.5 h-3.5 text-zinc-400" />
                              <span>Export CSV</span>
                            </button>
                          </div>

                          {/* Bounce Event Table */}
                          <div className="w-full max-w-full overflow-x-auto rounded-lg border border-white/[0.08] bg-[#09090B]">
                            <table className="w-full text-left text-xs">
                              <thead className="bg-[#16161A] text-zinc-400 text-[10px] uppercase tracking-wider border-b border-white/[0.08]">
                                <tr>
                                  <th className="p-2.5 whitespace-nowrap">Date</th>
                                  <th className="p-2.5 whitespace-nowrap">Lead</th>
                                  <th className="p-2.5 whitespace-nowrap">Sender</th>
                                  <th className="p-2.5 whitespace-nowrap">Step</th>
                                  <th className="p-2.5 whitespace-nowrap">Type</th>
                                  <th className="p-2.5 whitespace-nowrap">Reason</th>
                                  <th className="p-2.5 whitespace-nowrap">SMTP</th>
                                  <th className="p-2.5">Detail</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-white/[0.06]">
                                {filteredBounces.length === 0 ? (
                                  <tr>
                                    <td colSpan={8} className="p-6 text-center text-zinc-500">
                                      No bounce events recorded for this campaign
                                    </td>
                                  </tr>
                                ) : (
                                  filteredBounces.map((ev) => (
                                    <tr key={ev.id} className="hover:bg-[#16161A]/50">
                                      <td className="p-2.5 font-mono text-[11px] text-zinc-400 whitespace-nowrap tabular-nums">
                                        {String(ev.occurred_at).slice(0, 16).replace('T', ' ')}
                                      </td>
                                      <td className="p-2.5 text-white whitespace-nowrap">{ev.lead_email}</td>
                                      <td className="p-2.5 text-zinc-400 whitespace-nowrap">{ev.sender_email || '—'}</td>
                                      <td className="p-2.5 font-mono text-zinc-300 tabular-nums">S{ev.step_order || 1}</td>
                                      <td className="p-2.5 whitespace-nowrap">
                                        <span
                                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono uppercase ${
                                            ev.bounce_type === 'hard'
                                              ? 'bg-rose-950/60 text-rose-300 border border-rose-500/30'
                                              : ev.bounce_type === 'soft'
                                              ? 'bg-amber-950/60 text-amber-300 border border-amber-500/30'
                                              : 'bg-zinc-800 text-zinc-300 border border-white/[0.08]'
                                          }`}
                                        >
                                          {ev.bounce_type}
                                        </span>
                                      </td>
                                      <td className="p-2.5 text-zinc-300 whitespace-nowrap">
                                        {reasonLabels[ev.bounce_reason] || ev.bounce_reason}
                                      </td>
                                      <td className="p-2.5 font-mono text-zinc-300 whitespace-nowrap tabular-nums">
                                        {ev.smtp_code || '—'}
                                      </td>
                                      <td className="p-2.5 text-zinc-400 max-w-xs truncate" title={ev.detail || ''}>
                                        {ev.detail || '—'}
                                      </td>
                                    </tr>
                                  ))
                                )}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </>
            )}
          </div>
        )}

        {/* =================================================================== */}
        {/* SPINTAX & PERSONALIZATION PREVIEW MODAL                             */}
        {/* =================================================================== */}
        {previewModalOpen && currentVariant && (() => {
          const selectedPreviewLead =
            previewLeadId === 'sample'
              ? {
                  first_name: 'Alex',
                  last_name: 'Rider',
                  company: 'Acme Global',
                  email: 'alex@acmeglobal.com',
                  custom_variables: { icebreaker: 'Loved your recent SaaS launch!' },
                }
              : campaignLeads.find((l) => l.id === previewLeadId) || {
                  first_name: 'Alex',
                  last_name: 'Rider',
                  company: 'Acme Global',
                  email: 'alex@acmeglobal.com',
                };
          const selectedPreviewSender =
            availableAccounts.find((a) => a.id === previewSenderId) || availableAccounts[0];

          return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
            <div className="bg-[#101013] border border-white/[0.12] rounded-2xl w-full max-w-2xl p-5 shadow-2xl space-y-4 animate-modal-enter min-w-0">
              <div className="flex items-center justify-between gap-3 pb-3 border-b border-white/[0.08]">
                <div className="flex items-center gap-2 min-w-0">
                  <Eye className="w-4 h-4 text-blue-400 shrink-0" />
                  <h3 className="text-sm font-semibold text-white truncate">
                    Email Render Preview
                  </h3>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setPreviewRollCounter((c) => c + 1)}
                    className="px-2.5 py-1 rounded-lg bg-[#16161A] border border-white/[0.08] hover:border-white/[0.16] text-zinc-200 hover:text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Dice5 className="w-3.5 h-3.5 text-blue-400" />
                    <span>Re-roll Spintax</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewModalOpen(false)}
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06] transition-colors"
                    aria-label="Close preview"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1 min-w-0">
                  <label className="text-[11px] text-zinc-400 block">Preview Lead</label>
                  <Select
                    value={previewLeadId}
                    onValueChange={setPreviewLeadId}
                    className="w-full"
                    options={[
                      { value: 'sample', label: 'Alex Rider · Acme Global' },
                      ...campaignLeads.slice(0, 50).map((l) => ({
                        value: l.id,
                        label: `${l.first_name || l.email} (${l.email})`,
                      })),
                    ]}
                  />
                </div>
                <div className="space-y-1 min-w-0">
                  <label className="text-[11px] text-zinc-400 block">Sending Account</label>
                  <Select
                    value={selectedPreviewSender?.id || ''}
                    onValueChange={setPreviewSenderId}
                    className="w-full"
                    options={
                      availableAccounts.length > 0
                        ? availableAccounts.map((a) => ({
                            value: a.id,
                            label: `${a.display_name ? `${a.display_name} · ` : ''}${a.email}`,
                          }))
                        : [{ value: '', label: 'No connected accounts' }]
                    }
                  />
                </div>
              </div>

              {/* Realistic Email Client Preview Card */}
              <div className="rounded-xl bg-[#09090B] border border-white/[0.08] overflow-hidden">
                {/* Envelope Header */}
                <div className="px-4 py-3 bg-[#16161A]/70 border-b border-white/[0.08] space-y-1.5 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-zinc-500 w-14 shrink-0">From</span>
                    <span className="text-zinc-200 truncate font-medium">
                      {selectedPreviewSender
                        ? `${selectedPreviewSender.sender_first_name || selectedPreviewSender.display_name || 'Sender'} <${selectedPreviewSender.email}>`
                        : 'Default Sender <outreach@domain.com>'}
                    </span>
                    <span className="ml-auto px-2 py-0.5 rounded-full text-[10px] bg-white/[0.05] border border-white/[0.08] text-zinc-400 shrink-0">
                      {selectedPreviewSender?.signature_html ? 'Signature active' : 'Auto fallback'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-zinc-500 w-14 shrink-0">To</span>
                    <span className="text-zinc-300 truncate">
                      {selectedPreviewLead.first_name || 'Alex'} &lt;{selectedPreviewLead.email || 'alex@acme.com'}&gt;
                    </span>
                  </div>
                  <div className="flex items-center gap-2 min-w-0 pt-1 border-t border-white/[0.06]">
                    <span className="text-zinc-500 w-14 shrink-0">Subject</span>
                    <span className="text-white font-semibold truncate">
                      {renderTemplatePreview(currentVariant.subject, selectedPreviewLead, selectedPreviewSender) || '(No subject)'}
                    </span>
                  </div>
                </div>

                {/* Proportional Message Body */}
                <div className="p-5 bg-[#0d0d10] text-[13px] text-zinc-100 font-sans whitespace-pre-wrap leading-relaxed min-h-[160px] max-h-[340px] overflow-y-auto">
                  {renderTemplatePreview(currentVariant.body, selectedPreviewLead, selectedPreviewSender)}
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setPreviewModalOpen(false)}
                  className="px-4 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-zinc-200 text-xs font-medium hover:bg-white/[0.06] transition-colors"
                >
                  Close Preview
                </button>
              </div>
            </div>
          </div>
          );
        })()}

        {/* =================================================================== */}
        {/* Shared Drag & Drop Add Leads Modal (CSV/TSV/TXT/XLSX/XLS/ODS/JSON/Sheets/Manual) */}
        <LeadImportModal
          open={isAddLeadsModalOpen}
          onOpenChange={setIsAddLeadsModalOpen}
          mode="campaign"
          campaignId={currentCampaign.id}
          campaignName={currentCampaign.name}
          initialCreditBalance={creditBalance}
          onToast={showToast}
          onImported={async () => {
            await Promise.all([
              fetchCampaignLeads(currentCampaign.id),
              fetchCampaigns(),
              fetchAnalytics(currentCampaign.id),
            ]);
            window.dispatchEvent(
              new CustomEvent('scalepods:data-mutated', {
                detail: {
                  scope: 'leads',
                  source: 'campaigns_leads_local',
                  campaignId: currentCampaign.id,
                },
              })
            );
          }}
        />

        {/* =================================================================== */}
        {/* EDIT CUSTOMER / LEAD DETAILS MODAL                                  */}
        {/* =================================================================== */}
        {editingLead && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
            <div className="bg-[#111113] border border-[#27272A] rounded-2xl w-full max-w-lg p-5 shadow-2xl space-y-4 animate-modal-enter max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between pb-3 border-b border-[#27272A]">
                <div>
                  <h3 className="text-xs font-semibold text-white uppercase tracking-wider flex items-center gap-2">
                    <Pencil className="w-3.5 h-3.5 text-blue-400" />
                    <span>Edit Customer Details</span>
                  </h3>
                  <p className="text-[11px] text-zinc-400 mt-0.5 font-mono">
                    {editingLead.email}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingLead(null)}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-[#18181B] transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveEditedLead} className="space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                      First Name
                    </label>
                    <input
                      type="text"
                      value={editLeadForm.first_name}
                      onChange={(e) =>
                        setEditLeadForm({ ...editLeadForm, first_name: e.target.value })
                      }
                      className="w-full bg-[#18181B] border border-[#27272A] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-[#2563EB]"
                      placeholder="First name"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                      Last Name
                    </label>
                    <input
                      type="text"
                      value={editLeadForm.last_name}
                      onChange={(e) =>
                        setEditLeadForm({ ...editLeadForm, last_name: e.target.value })
                      }
                      className="w-full bg-[#18181B] border border-[#27272A] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-[#2563EB]"
                      placeholder="Last name"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                    Email Address <span className="text-rose-400">*</span>
                  </label>
                  <input
                    type="email"
                    required
                    value={editLeadForm.email}
                    onChange={(e) =>
                      setEditLeadForm({ ...editLeadForm, email: e.target.value })
                    }
                    className="w-full bg-[#18181B] border border-[#27272A] rounded-lg px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-[#2563EB]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                      Company
                    </label>
                    <input
                      type="text"
                      value={editLeadForm.company}
                      onChange={(e) =>
                        setEditLeadForm({ ...editLeadForm, company: e.target.value })
                      }
                      className="w-full bg-[#18181B] border border-[#27272A] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-[#2563EB]"
                      placeholder="Acme Corp"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                      Job Title
                    </label>
                    <input
                      type="text"
                      value={editLeadForm.job_title}
                      onChange={(e) =>
                        setEditLeadForm({ ...editLeadForm, job_title: e.target.value })
                      }
                      className="w-full bg-[#18181B] border border-[#27272A] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-[#2563EB]"
                      placeholder="VP of Sales"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                      Phone
                    </label>
                    <input
                      type="text"
                      value={editLeadForm.phone}
                      onChange={(e) =>
                        setEditLeadForm({ ...editLeadForm, phone: e.target.value })
                      }
                      className="w-full bg-[#18181B] border border-[#27272A] rounded-lg px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-[#2563EB]"
                      placeholder="+1 555-0100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                      Website
                    </label>
                    <input
                      type="text"
                      value={editLeadForm.website}
                      onChange={(e) =>
                        setEditLeadForm({ ...editLeadForm, website: e.target.value })
                      }
                      className="w-full bg-[#18181B] border border-[#27272A] rounded-lg px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-[#2563EB]"
                      placeholder="https://company.com"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                      Delivery Status
                    </label>
                    <Select
                      value={editLeadForm.status}
                      onValueChange={(val) =>
                        setEditLeadForm({ ...editLeadForm, status: val })
                      }
                      className="w-full"
                      options={[
                        { value: 'pending', label: 'Pending' },
                        { value: 'queued', label: 'Queued' },
                        { value: 'sent', label: 'Sent' },
                        { value: 'replied', label: 'Replied' },
                        { value: 'completed', label: 'Completed' },
                        { value: 'paused', label: 'Paused' },
                        { value: 'bounced', label: 'Bounced' },
                        { value: 'unsubscribed', label: 'Unsubscribed' },
                        { value: 'failed', label: 'Failed' },
                      ]}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                      CRM Stage
                    </label>
                    <Select
                      value={editLeadForm.crm_status}
                      onValueChange={(val) =>
                        setEditLeadForm({ ...editLeadForm, crm_status: val })
                      }
                      className="w-full"
                      options={[
                        { value: 'lead', label: 'Lead' },
                        { value: 'interested', label: 'Interested' },
                        { value: 'meeting_booked', label: 'Meeting Booked' },
                        { value: 'won', label: 'Won' },
                        { value: 'out_of_office', label: 'Out of Office' },
                        { value: 'wrong_person', label: 'Wrong Person' },
                        { value: 'not_interested', label: 'Not Interested' },
                      ]}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                    Customer / CRM Notes
                  </label>
                  <textarea
                    rows={2}
                    value={editLeadForm.crm_notes}
                    onChange={(e) =>
                      setEditLeadForm({ ...editLeadForm, crm_notes: e.target.value })
                    }
                    className="w-full bg-[#18181B] border border-[#27272A] rounded-lg p-2.5 text-xs text-white focus:outline-none focus:border-[#2563EB] resize-none"
                    placeholder="Notes about this customer or prospect..."
                  />
                </div>

                <div className="pt-2 border-t border-[#27272A] flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingLead(null)}
                    className="px-3.5 py-1.5 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-zinc-300 hover:text-white transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingLead}
                    className="px-4 py-1.5 rounded-lg bg-[#2563EB] hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50"
                  >
                    {isSavingLead ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    <span>Save Customer Details</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // RENDER: CAMPAIGNS LIST TABLE VIEW
  // =========================================================================
  return (
    <div key="campaigns-list" className="space-y-6 animate-page-enter">
      {/* Floating Toast */}
      {toast && (
        <div
          className={`fixed top-5 right-5 z-50 p-3.5 rounded-lg border shadow-xl flex items-center gap-3 text-xs font-medium transition-all ${
            toast.type === 'success'
              ? 'bg-[#111318] border-emerald-500/40 text-emerald-300'
              : 'bg-[#111318] border-rose-500/40 text-rose-300'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          )}
          <span>{toast.message}</span>
          <button
            onClick={() => setToast(null)}
            className="text-gray-400 hover:text-white ml-2"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Top Header & Actions Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-white tracking-tight">Campaigns</h2>
          <p className="text-xs text-[#9ca3af] mt-0.5">
            Build and automate multi-touch outreach sequences with custom per-step schedules.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={fetchCampaigns}
            className="p-2 rounded-lg bg-[#111318] border border-[#1e222b] text-[#9ca3af] hover:text-white hover:border-[#2c313a] transition-colors"
            title="Refresh campaigns"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-blue-400' : ''}`} />
          </button>

          <button
            data-guide="email-create-campaign"
            onClick={() => setIsCreateModalOpen(true)}
            className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium flex items-center gap-1.5 shadow-sm transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Create Campaign</span>
          </button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 p-3 rounded-xl bg-[#111318] border border-[#1e222b]">
        <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto min-w-0">
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search campaigns..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-[#0a0b0d] border border-[#1e222b] rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
            />
          </div>

          {/* Icon-Coded Status Filter Popover */}
          <Popover open={campaignStatusPopoverOpen} onOpenChange={setCampaignStatusPopoverOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className={`px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                  statusFilter !== 'all'
                    ? 'bg-blue-600/15 border-blue-500/40 text-blue-300'
                    : 'bg-[#0a0b0d] border-[#1e222b] hover:border-zinc-600 text-zinc-300'
                }`}
              >
                <ListFilter className="w-3.5 h-3.5" />
                <span className="capitalize">
                  {statusFilter === 'all' ? 'All statuses' : statusFilter}
                </span>
                <ChevronDown className="w-3 h-3 text-zinc-500" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" sideOffset={6} className="w-52 p-1.5 space-y-0.5">
              {[
                { value: 'all', label: 'All statuses', icon: ListFilter, color: 'text-zinc-400' },
                { value: 'active', label: 'Active', icon: Play, color: 'text-emerald-400' },
                { value: 'paused', label: 'Paused', icon: Pause, color: 'text-amber-400' },
                { value: 'draft', label: 'Draft', icon: FileEdit, color: 'text-zinc-400' },
                { value: 'completed', label: 'Completed', icon: CheckCircle2, color: 'text-blue-400' },
                { value: 'error', label: 'Error', icon: AlertCircle, color: 'text-rose-400' },
              ].map((opt) => {
                const Icon = opt.icon;
                const active = statusFilter === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      setStatusFilter(opt.value as any);
                      setCampaignStatusPopoverOpen(false);
                    }}
                    className={`w-full px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors ${
                      active ? 'bg-blue-600/15 text-white font-medium' : 'text-zinc-300 hover:bg-[#16161A]'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Icon className={`w-3.5 h-3.5 ${opt.color}`} />
                      <span>{opt.label}</span>
                    </span>
                    {active && <Check className="w-3.5 h-3.5 text-blue-400" />}
                  </button>
                );
              })}
            </PopoverContent>
          </Popover>

          {/* Icon-Coded Sort Popover */}
          <Popover open={campaignSortPopoverOpen} onOpenChange={setCampaignSortPopoverOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="px-3 py-1.5 rounded-lg bg-[#0a0b0d] border border-[#1e222b] hover:border-zinc-600 text-xs font-medium text-zinc-300 inline-flex items-center gap-1.5 transition-colors"
              >
                <ArrowUpDown className="w-3.5 h-3.5 text-zinc-400" />
                <span>
                  {campaignSort === 'newest'
                    ? 'Newest'
                    : campaignSort === 'oldest'
                    ? 'Oldest'
                    : campaignSort === 'name_asc'
                    ? 'Name A → Z'
                    : campaignSort === 'highest_sent'
                    ? 'Highest Sent'
                    : 'Highest Reply Rate'}
                </span>
                <ChevronDown className="w-3 h-3 text-zinc-500" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" sideOffset={6} className="w-52 p-1.5 space-y-0.5">
              {[
                { value: 'newest', label: 'Newest first' },
                { value: 'oldest', label: 'Oldest first' },
                { value: 'name_asc', label: 'Name (A → Z)' },
                { value: 'highest_sent', label: 'Highest Sent' },
                { value: 'highest_reply', label: 'Highest Reply Rate' },
              ].map((opt) => {
                const active = campaignSort === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      setCampaignSort(opt.value as any);
                      setCampaignSortPopoverOpen(false);
                    }}
                    className={`w-full px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors ${
                      active ? 'bg-blue-600/15 text-white font-medium' : 'text-zinc-300 hover:bg-[#16161A]'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {active && <Check className="w-3.5 h-3.5 text-blue-400" />}
                  </button>
                );
              })}
            </PopoverContent>
          </Popover>

          {(statusFilter !== 'all' || searchQuery || campaignSort !== 'newest') && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setStatusFilter('all');
                setCampaignSort('newest');
              }}
              className="px-2.5 py-1.5 rounded-lg text-xs text-zinc-400 hover:text-white inline-flex items-center gap-1 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
              <span>Clear filters</span>
            </button>
          )}
        </div>

        <div className="text-xs text-zinc-400 tabular-nums shrink-0">
          {filteredCampaigns.length} campaign{filteredCampaigns.length === 1 ? '' : 's'}
        </div>
      </div>

      {/* Campaigns Table */}
      <div className="bg-[#111318] border border-[#1e222b] rounded-xl overflow-hidden">
        {isLoading ? (
          <div className="py-16 flex flex-col items-center justify-center">
            <ScalePodsOrbitalLoader size="md" label="Loading campaigns..." className="text-blue-400" />
          </div>
        ) : filteredCampaigns.length === 0 ? (
          <div className="py-16 text-center space-y-3">
            {!searchQuery && statusFilter === 'all' ? (
              <div className="flex justify-center">
                <ScalePodsHeroReveal sizeClass="text-xl" iconSizeClass="w-6 h-6" />
              </div>
            ) : (
              <ScalePodsEmptyEmblem size={48} icon={<Send className="w-5 h-5 text-zinc-300" />} />
            )}
            <h3 className="text-sm font-medium text-white">No campaigns found</h3>
            <p className="text-xs text-[#9ca3af] max-w-sm mx-auto">
              {searchQuery || statusFilter !== 'all'
                ? 'No campaigns match your active filter criteria.'
                : 'Get started by creating your first automated outreach campaign.'}
            </p>
            {!searchQuery && statusFilter === 'all' && (
              <button
                onClick={() => setIsCreateModalOpen(true)}
                className="mt-2 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create Campaign</span>
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1e222b] bg-[#0d0e12]">
                  <th className="py-3 px-4 text-xs font-semibold uppercase tracking-wider text-[#9ca3af]">
                    Name
                  </th>
                  <th className="py-3 px-4 text-xs font-semibold uppercase tracking-wider text-[#9ca3af]">
                    Status
                  </th>
                  <th className="py-3 px-4 text-xs font-semibold uppercase tracking-wider text-[#9ca3af] min-w-[140px]">
                    Progress
                  </th>
                  <th className="py-3 px-4 text-xs font-semibold uppercase tracking-wider text-[#9ca3af] text-right">
                    Sent
                  </th>
                  <th className="py-3 px-4 text-xs font-semibold uppercase tracking-wider text-[#9ca3af] text-right">
                    Open Rate
                  </th>
                  <th className="py-3 px-4 text-xs font-semibold uppercase tracking-wider text-[#9ca3af] text-right">
                    Click Rate
                  </th>
                  <th className="py-3 px-4 text-xs font-semibold uppercase tracking-wider text-[#9ca3af] text-right">
                    Reply Rate
                  </th>
                  <th className="py-3 px-4 text-xs font-semibold uppercase tracking-wider text-[#9ca3af] text-right">
                    Opportunities
                  </th>
                  <th className="py-3 px-4 text-xs font-semibold uppercase tracking-wider text-[#9ca3af]">
                    Inboxes
                  </th>
                  <th className="py-3 px-4 text-xs font-semibold uppercase tracking-wider text-[#9ca3af] text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1e222b]">
                {filteredCampaigns.map((camp) => {
                  const pct = Math.min(100, Math.max(0, camp.progress_pct ?? 0));
                  const totalLeads = camp.leads_count ?? 0;
                  const completedLeads = camp.completed_leads ?? 0;
                  return (
                  <tr
                    key={camp.id}
                    onClick={() => setSelectedCampaignId(camp.id)}
                    className="hover:bg-[#16191f] cursor-pointer transition-colors group"
                  >
                    <td className="py-3.5 px-4 max-w-[260px]">
                      <div className="font-medium text-xs text-white group-hover:text-blue-400 transition-colors truncate">
                        {camp.name}
                      </div>
                      <div className="text-[11px] text-gray-500 font-mono mt-0.5 truncate">
                        {camp.steps_count || 1} touches · {new Date(camp.created_at).toLocaleDateString()}
                      </div>
                    </td>

                    <td className="py-3.5 px-4">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium uppercase tracking-wider border ${
                          camp.pause_reason
                            ? 'bg-rose-950/40 border-rose-500/30 text-rose-400'
                            : camp.status === 'active'
                            ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-400'
                            : camp.status === 'paused'
                            ? 'bg-amber-950/40 border-amber-500/30 text-amber-400'
                            : camp.status === 'completed'
                            ? 'bg-blue-950/40 border-blue-500/30 text-blue-400'
                            : 'bg-zinc-900 border-zinc-700 text-zinc-400'
                        }`}
                      >
                        <ScalePodsStatusBeacon
                          active={camp.status === 'active' && !camp.pause_reason}
                          color={
                            camp.pause_reason
                              ? 'rose'
                              : camp.status === 'active'
                              ? 'emerald'
                              : camp.status === 'paused'
                              ? 'amber'
                              : camp.status === 'completed'
                              ? 'blue'
                              : 'zinc'
                          }
                        />
                        <span>{camp.pause_reason ? 'error' : camp.status}</span>
                      </span>
                    </td>

                    <td className="py-3.5 px-4 min-w-[140px]">
                      <div className="flex items-center gap-2 tabular-nums">
                        <span className="text-xs font-mono text-zinc-200 w-9 shrink-0">
                          {pct}%
                        </span>
                        <div className="flex-1 h-1.5 rounded-full bg-zinc-800 overflow-hidden min-w-[64px]">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${
                              pct >= 100 ? 'bg-emerald-500' : 'bg-blue-500'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                      <div className="text-[10px] text-zinc-500 font-mono mt-0.5 tabular-nums">
                        {completedLeads} / {totalLeads} leads
                      </div>
                    </td>

                    <td className="py-3.5 px-4 text-right tabular-nums text-xs font-mono text-zinc-200">
                      {(camp.sent_count || 0).toLocaleString()}
                    </td>

                    <td className="py-3.5 px-4 text-right tabular-nums text-xs font-mono text-zinc-300">
                      {camp.sent_count ? `${(camp.open_rate || 0).toFixed(1)}%` : '0.0%'}
                    </td>

                    <td className="py-3.5 px-4 text-right tabular-nums text-xs font-mono text-zinc-300">
                      {camp.sent_count ? `${(camp.click_rate || 0).toFixed(1)}%` : '0.0%'}
                    </td>

                    <td className="py-3.5 px-4 text-right tabular-nums text-xs font-mono text-emerald-400">
                      {camp.sent_count ? `${(camp.reply_rate || 0).toFixed(1)}%` : '0.0%'}
                    </td>

                    <td className="py-3.5 px-4 text-right tabular-nums text-xs font-mono text-amber-300">
                      {camp.opportunities_count || 0}
                    </td>

                    <td className="py-3.5 px-4">
                      <span className="text-xs font-mono text-blue-400 tabular-nums whitespace-nowrap">
                        {camp.assigned_inboxes_count || 0} inboxes
                      </span>
                    </td>

                    <td className="py-3.5 px-4 text-right">
                      <div className="flex items-center justify-end gap-2" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={(e) => handleToggleStatus(camp, e)}
                          className="p-1.5 rounded-lg bg-[#0a0b0d] border border-[#1e222b] text-gray-400 hover:text-white transition-colors"
                          title={camp.status === 'active' ? 'Pause' : 'Start'}
                        >
                          {camp.status === 'active' ? (
                            <Pause className="w-3.5 h-3.5 text-amber-400" />
                          ) : (
                            <Play className="w-3.5 h-3.5 text-emerald-400 fill-emerald-400" />
                          )}
                        </button>

                        <button
                          onClick={() => setSelectedCampaignId(camp.id)}
                          className="px-2.5 py-1 rounded-lg bg-[#0a0b0d] border border-[#1e222b] hover:border-gray-600 text-xs text-[#9ca3af] hover:text-white transition-colors"
                        >
                          Edit
                        </button>

                        <button
                          onClick={(e) => handleDeleteCampaign(camp.id, camp.name, e)}
                          className="p-1.5 rounded-lg bg-[#0a0b0d] border border-[#1e222b] text-gray-500 hover:text-rose-400 transition-colors"
                          title="Delete campaign"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* =================================================================== */}
      {/* CREATE CAMPAIGN MODAL                                               */}
      {/* =================================================================== */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="bg-[#111318] border border-[#1e222b] rounded-xl w-full max-w-md p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#1e222b]">
              <h3 className="text-xs font-semibold text-white uppercase tracking-wider">
                Create New Outreach Campaign
              </h3>
              <button
                onClick={() => setIsCreateModalOpen(false)}
                className="p-1 rounded text-gray-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateCampaign} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#9ca3af] mb-1.5">
                  Campaign Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Q4 SaaS Founders Outreach"
                  value={newCampaignName}
                  onChange={(e) => setNewCampaignName(e.target.value)}
                  className="w-full bg-[#0a0b0d] border border-[#1e222b] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#9ca3af] mb-1.5">
                  Primary Delivery Timezone
                </label>
                <TimezonePicker
                  value={newCampaignTimezone}
                  onValueChange={(val) => setNewCampaignTimezone(val)}
                  ariaLabel="Primary Delivery Timezone"
                />
                <p className="text-[11px] text-zinc-500 mt-1.5">
                  Defaults to Mon–Fri, 09:00 AM – 05:00 PM in the selected timezone.
                </p>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="px-3.5 py-1.5 rounded-lg bg-[#0a0b0d] border border-[#1e222b] text-xs text-[#9ca3af] hover:text-white"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={isCreatingCampaign}
                  className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  {isCreatingCampaign && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>Create & Configure</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmState)}
        onOpenChange={(open) => {
          if (!open) setConfirmState(null);
        }}
        title={confirmState?.title || ''}
        description={confirmState?.description || ''}
        confirmLabel={confirmState?.confirmLabel || 'Confirm'}
        onConfirm={async () => {
          if (confirmState) await confirmState.onConfirm();
        }}
      />
    </div>
  );
}
