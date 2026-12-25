'use client';

import { AB_MIN_SENDS, AB_MIN_REPLIES } from '@/lib/email/ab-limits';
import React, { Fragment, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import { setUrlParams } from '@/lib/email/url-state';
import { useDebouncedValue } from '@/lib/email/hooks';
import {
  editableTextToHtml,
  FALLBACK_UNSUBSCRIBE_FOOTER_LINK_TEXT,
  FALLBACK_UNSUBSCRIBE_FOOTER_PREFIX,
  hasUnsubscribeLink,
  htmlToEditableText,
  renderPreviewLines,
} from '@/lib/email/body-composer';
import { Switch } from '@/components/ui/switch';
import { StepEditorToolbar, BodyPopoverKind } from '@/components/email/editor/StepEditorToolbar';
import { SubjectToolbar, SubjectPopoverKind } from '@/components/email/editor/SubjectToolbar';
import {
  captureElementSelection,
  insertTextWithUndoFallback,
  TextSelectionRange,
} from '@/components/email/editor/editor-utils';
import { ConfirmDialog } from '@/components/email/ui';
import { CampaignReplyNotificationsCard } from '@/components/email/notifications/CampaignReplyNotificationsCard';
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
  Image as ImageIcon,
} from 'lucide-react';
import { CampaignIcon } from '@/components/platform/campaign-icon';
import {
  DEFAULT_BUSINESS_DAYS,
  DEFAULT_WINDOW_END,
  DEFAULT_WINDOW_START,
  detectStepWindowConflict,
  formatStepScheduleBadge,
  inspectExactStepGlobalWindow,
  previewSequenceSendDays,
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
import { SequenceFlow, type FlowFocus } from './sequence/SequenceFlow';
import { InboxPanel, LeadsPanel, SchedulePanel, type ScheduleDraft } from './sequence/FlowPanels';
import { ReadyBar } from './sequence/ReadyBar';
import { InboxLine, WritingChecks } from './sequence/WritingAids';
import { sequenceIssues, stepDays, type IssueTarget } from './sequence/sequence-model';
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
import { MAX } from '@/lib/validation/limits';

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
  /** Set when this version won an automatic A/B test. */
  auto_winner_at?: string;
  auto_winner_note?: string;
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
  send_in_lead_timezone?: boolean;
  send_days: string[];
  send_window_start: string;
  send_window_end: string;
  min_delay_seconds: number;
  max_delay_seconds: number;
  max_delay_jitter_seconds?: number;
  stop_on_reply: boolean;
  insert_unsubscribe_header: boolean;
  append_unsubscribe_footer?: boolean;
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
  /** Present once migration 082 has run. */
  new_leads_per_day?: number | null;
  ab_auto_winner?: boolean;
  start_date?: string | null;
  end_date?: string | null;
  notification_routing?: 'inherit' | 'add' | 'override';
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
  unsubscribed_at?: string | null;
  suppression_source?: string | null;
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

/** "17:00" → "5:00 PM" */
function clockText(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${String(m || 0).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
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
  workspaceRole?: string;
  canEditCampaign?: boolean;
}

export function SupabaseCampaignsView({
  onRefreshStats,
  onActiveCampaignChange,
  onActiveCampaignContextChange,
  workspaceRole,
  canEditCampaign,
}: SupabaseCampaignsViewProps) {
  const normalizedWorkspaceRole = (workspaceRole || 'owner').toLowerCase();
  const canEditUnsubscribeSettings =
    canEditCampaign ??
    (normalizedWorkspaceRole !== 'viewer' && normalizedWorkspaceRole !== 'readonly');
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
    destructive?: boolean;
    onConfirm: () => Promise<void> | void;
  } | null>(null);
  const [isAddingStep, setIsAddingStep] = useState(false);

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
  const [timingOpen, setTimingOpen] = useState(false);
  // Which node of the sequence flow is open beside it.
  const [flowFocus, setFlowFocus] = useState<FlowFocus>('step');
  const [isSavingPanel, setIsSavingPanel] = useState(false);
  const [isRearranging, setIsRearranging] = useState(false);
  const flowPanelRef = useRef<HTMLDivElement | null>(null);
  // Counts edits, so a save that finishes late never throws away something typed after it began.
  const editCountRef = useRef(0);
  const stepEditsRef = useRef(new Map<string, number>());
  const [subsequences, setSubsequences] = useState<any[]>([]);
  const [bodyEditorMode, setBodyEditorMode] = useState<'visual' | 'html'>('visual');
  const [showBodyPreview, setShowBodyPreview] = useState<boolean>(false);
  const [visualBodyDraft, setVisualBodyDraft] = useState<string>('');
  const [activeEditorPopover, setActiveEditorPopover] = useState<
    | { target: 'subject'; kind: Exclude<SubjectPopoverKind, null> }
    | { target: 'body'; kind: Exclude<BodyPopoverKind, null> }
    | null
  >(null);
  const [capturedSelection, setCapturedSelection] = useState<{
    range: TextSelectionRange | null;
    text: string;
  }>({ range: null, text: '' });
  // Where each step would land if the campaign started now. The sender already moves a
  // step whose wait ends on an off day (e.g. Saturday with weekends off) to the next
  // sending day; this only lets us say so in the editor and before starting.
  const sequencePreview = useMemo(
    () =>
      currentCampaign?.steps && currentCampaign.steps.length > 0
        ? previewSequenceSendDays(currentCampaign.steps as any, {
            timezone: currentCampaign.timezone,
            send_days: currentCampaign.send_days,
            send_window_start: currentCampaign.send_window_start,
            send_window_end: currentCampaign.send_window_end,
          })
        : [],
    [currentCampaign?.steps, currentCampaign?.timezone, currentCampaign?.send_days, currentCampaign?.send_window_start, currentCampaign?.send_window_end]
  );
  const subjectInputRef = useRef<HTMLInputElement | null>(null);
  const bodyTextareaRef = useRef<HTMLTextAreaElement | null>(null);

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

  useEffect(() => {
    const onSubTab = (e: Event) => {
      const nextSubTab = (e as CustomEvent<{ subTab?: string }>).detail?.subTab;
      if (
        nextSubTab === 'editor' ||
        nextSubTab === 'leads' ||
        nextSubTab === 'subsequences' ||
        nextSubTab === 'settings' ||
        nextSubTab === 'analytics'
      ) {
        setActiveTab(nextSubTab);
      }
    };
    window.addEventListener('scalepods:campaign-subtab', onSubTab);
    return () => window.removeEventListener('scalepods:campaign-subtab', onSubTab);
  }, []);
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
  const [savingUnsubKey, setSavingUnsubKey] = useState<
    'insert_unsubscribe_header' | 'append_unsubscribe_footer' | null
  >(null);
  const [testSendEmail, setTestSendEmail] = useState('');
  const [isSendingTest, setIsSendingTest] = useState(false);
  const [testSendFeedback, setTestSendFeedback] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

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
  const [newCampaignLeadTimezone, setNewCampaignLeadTimezone] = useState(false);
  const [isCreatingCampaign, setIsCreatingCampaign] = useState(false);

  // New campaigns start in your Default Timezone from Settings > Account.
  useEffect(() => {
    if (!isCreateModalOpen) return;
    let cancelled = false;
    fetch('/api/email/profile')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const tz = data?.profile?.default_timezone;
        if (!cancelled && typeof tz === 'string' && tz) setNewCampaignTimezone(tz);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isCreateModalOpen]);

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
      setFlowFocus('step');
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
          ...(newCampaignLeadTimezone ? { send_in_lead_timezone: true } : {}),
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
  const handleToggleStatus = async (
    campaign: SupabaseCampaign,
    e?: React.MouseEvent,
    opts?: { skipDayShiftNotice?: boolean }
  ) => {
    e?.stopPropagation();
    const action = campaign.status === 'active' ? 'pause' : 'start';
    if (action === 'start' && !opts?.skipDayShiftNotice) {
      const steps = (currentCampaign && currentCampaign.id === campaign.id ? currentCampaign.steps : campaign.steps) || [];
      const preview = steps.length
        ? previewSequenceSendDays(steps as any, {
            timezone: campaign.timezone,
            send_days: campaign.send_days,
            send_window_start: campaign.send_window_start,
            send_window_end: campaign.send_window_end,
          })
        : [];
      const moved = preview.filter((p) => p.moved && p.note);
      if (moved.length > 0) {
        const lines = moved.map((p) => `Step ${p.index + 1}: ${p.note}`).join(' ');
        setConfirmState({
          title: moved.length === 1 ? 'One step will move to the next sending day' : `${moved.length} steps will move to the next sending day`,
          description: `${lines} Each lead's timing depends on when they enter the sequence, so some leads may shift on other days too. To send on weekends, turn on Saturday and Sunday in the campaign's schedule.`,
          confirmLabel: 'Start campaign',
          destructive: false,
          onConfirm: () => handleToggleStatus(campaign, undefined, { skipDayShiftNotice: true }),
        });
        return;
      }
    }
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

  // Handle Add Step to Sequence: a new follow-up, or a copy of an email that is already there
  const handleAddStep = async (copyOf?: SupabaseCampaignStep) => {
    if (!currentCampaign || isAddingStep) return;
    setIsAddingStep(true);

    try {
      // A copy keeps its wait, except a date (it can't be in the past) or no wait at all.
      const keepTiming =
        copyOf &&
        copyOf.schedule_mode !== 'exact' &&
        Boolean(copyOf.delay_days || copyOf.delay_hours || copyOf.delay_minutes);
      const res = await fetch(`/api/email/campaigns/${currentCampaign.id}/steps`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          schedule_mode: keepTiming ? copyOf.schedule_mode : 'relative',
          delay_days: keepTiming ? copyOf.delay_days : 2,
          delay_hours: keepTiming ? copyOf.delay_hours : 0,
          ...(keepTiming
            ? {
                delay_minutes: copyOf.delay_minutes || 0,
                allowed_days: copyOf.allowed_days,
                window_start: copyOf.window_start,
                window_end: copyOf.window_end,
              }
            : {}),
          text_only: copyOf ? copyOf.text_only : false,
          variants: copyOf
            ? copyOf.variants.map(({ auto_winner_at: _at, auto_winner_note: _note, ...v }) => v)
            : [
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
        const updatedSteps = [...(currentCampaign.steps || []), data.step].sort(
          (a, b) => (a.step_order || 0) - (b.step_order || 0)
        );
        showToast('success', `Step ${updatedSteps.length} added`);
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
        setFlowFocus('step');
        // Reload from the server so the list always matches what is saved
        // (another tab or teammate may have added a step in the meantime).
        try {
          const fresh = await fetch(`/api/email/campaigns/${currentCampaign.id}`).then((r) => r.json());
          if (fresh?.success && fresh.campaign) {
            setCurrentCampaign(fresh.campaign);
            const freshIdx = (fresh.campaign.steps || []).findIndex((st: any) => st.id === data.step.id);
            if (freshIdx >= 0) setSelectedStepIndex(freshIdx);
          }
        } catch {
          // keep the local list if the reload fails
        }
        window.dispatchEvent(new CustomEvent('scalepods:data-mutated', { detail: { scope: 'campaigns_steps', source: 'campaigns' } }));
      } else {
        showToast('error', data.error || 'Failed to add step');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Network error adding step');
    } finally {
      setIsAddingStep(false);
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
    ): Promise<boolean> => {
      const editsAtStart = editCountRef.current;
      const stepEditsAtStart = stepEditsRef.current.get(step.id);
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
          if (editCountRef.current === editsAtStart) setIsStepDirty(false);
          setAutoSaveStatus('saved');
          setCurrentCampaign((prev) => {
            if (!prev || prev.id !== campaignId || !prev.steps) return prev;
            const nextSteps = [...prev.steps];
            if (nextSteps[stepIdx]?.id === step.id && stepEditsRef.current.get(step.id) === stepEditsAtStart) {
              // Preserve local edits if user kept typing while saving, else sync normalized server copy
              nextSteps[stepIdx] = data.step;
            }
            return { ...prev, steps: nextSteps };
          });
          if (opts.showSuccessToast) {
            showToast('success', `Step ${step.step_order} saved`);
          }
          return true;
        } else {
          setAutoSaveStatus('error');
          if (opts.showSuccessToast) showToast('error', data.error || 'Failed to save step');
          return false;
        }
      } catch (err: any) {
        setAutoSaveStatus('error');
        if (opts.showSuccessToast) showToast('error', err?.message || 'Network error saving step');
        return false;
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
          send_in_lead_timezone: currentCampaign.send_in_lead_timezone === true,
          send_days: currentCampaign.send_days,
          send_window_start: currentCampaign.send_window_start,
          send_window_end: currentCampaign.send_window_end,
          min_delay_seconds: currentCampaign.min_delay_seconds,
          max_delay_seconds: currentCampaign.max_delay_seconds,
          max_delay_jitter_seconds: currentCampaign.max_delay_jitter_seconds ?? 180,
          stop_on_reply: currentCampaign.stop_on_reply,
          insert_unsubscribe_header: currentCampaign.insert_unsubscribe_header,
          append_unsubscribe_footer: currentCampaign.append_unsubscribe_footer !== false,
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
          ...(currentCampaign.new_leads_per_day !== undefined
            ? { new_leads_per_day: Number(currentCampaign.new_leads_per_day) > 0 ? Number(currentCampaign.new_leads_per_day) : null }
            : {}),
          notification_routing: currentCampaign.notification_routing || 'inherit',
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
    countEdit(steps[selectedStepIndex].id);
    setCurrentCampaign({ ...currentCampaign, steps });
    setIsStepDirty(true);
  };

  const countEdit = (stepId: string) => {
    editCountRef.current += 1;
    stepEditsRef.current.set(stepId, editCountRef.current);
  };

  // Saves what was typed in the open email, before something else is opened.
  const flushStep = async (): Promise<boolean> => {
    const step = currentCampaign?.steps?.[selectedStepIndex];
    if (!currentCampaign || !step || !isStepDirty) return true;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    return saveStepPayload(currentCampaign.id, step, selectedStepIndex);
  };

  // On a narrow screen the panel is under the flow, so bring it into view.
  const showFlowPanel = () => {
    if (window.matchMedia('(min-width: 1024px)').matches) return;
    setTimeout(() => flowPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  };

  const selectStep = (index: number, variant: number) => {
    if (index !== selectedStepIndex) void flushStep();
    setSelectedStepIndex(index);
    setActiveVariantIndex(variant);
    setFlowFocus('step');
    showFlowPanel();
  };

  const openFlowPanel = (focus: FlowFocus) => {
    void flushStep();
    setFlowFocus(focus);
    showFlowPanel();
  };

  const goToIssue = (target: IssueTarget) => {
    if (target.kind === 'step') selectStep(target.index, target.variant);
    else openFlowPanel(target.kind);
  };

  // The wait between two emails, typed straight into the flow.
  const updateStepWait = (index: number, wait: { delay_days?: number; delay_hours?: number }) => {
    const step = currentCampaign?.steps?.[index];
    if (!currentCampaign?.steps || !step) return;
    if (index !== selectedStepIndex) {
      void flushStep();
      setSelectedStepIndex(index);
      setActiveVariantIndex(0);
    }
    setFlowFocus('step');
    countEdit(step.id);
    setCurrentCampaign({
      ...currentCampaign,
      steps: currentCampaign.steps.map((s, i) => (i === index ? { ...s, ...wait } : s)),
    });
    setIsStepDirty(true);
  };

  const handleDuplicateStep = async (index: number) => {
    const step = currentCampaign?.steps?.[index];
    if (!step || !(await flushStep())) return;
    await handleAddStep(step);
  };

  // Moves an email to another place; each place keeps its own wait.
  const handleMoveStep = async (from: number, to: number) => {
    const steps = currentCampaign?.steps;
    if (!currentCampaign || !steps || isRearranging || from === to || to < 0 || to >= steps.length) return;
    setIsRearranging(true);
    try {
      if (!(await flushStep())) {
        showToast('error', 'Save the open email first, then move it.');
        return;
      }
      const order = steps.map((s) => s.id);
      order.splice(to, 0, ...order.splice(from, 1));
      const res = await fetch(`/api/email/campaigns/${currentCampaign.id}/steps/reorder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order }),
      });
      const data = await res.json();
      if (!data.success) {
        showToast('error', data.error || 'Could not move that email');
        return;
      }
      await fetchCampaignDetail(currentCampaign.id, true);
      setSelectedStepIndex(to);
      setActiveVariantIndex(0);
      setFlowFocus('step');
      // the same email can now sit in the same place with other text in it
      setVisualBodyDraft(htmlToEditableText(steps[from]?.variants?.[0]?.body || ''));
      showToast('success', `Moved to step ${to + 1}`);
    } catch (err: any) {
      showToast('error', err?.message || 'Network error moving that email');
    } finally {
      setIsRearranging(false);
    }
  };

  // Inbox ticks in the flow are saved at once.
  const handleSetInboxes = async (ids: string[]) => {
    if (!currentCampaign) return;
    const id = currentCampaign.id;
    const before = currentCampaign.assigned_account_ids || [];
    setIsSavingPanel(true);
    setCurrentCampaign((prev) => (prev?.id === id ? { ...prev, assigned_account_ids: ids } : prev));
    try {
      const res = await fetch(`/api/email/campaigns/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account_ids: ids }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Could not save the inboxes');
      fetchCampaigns();
    } catch (err: any) {
      setCurrentCampaign((prev) => (prev?.id === id ? { ...prev, assigned_account_ids: before } : prev));
      showToast('error', err?.message || 'Network error saving the inboxes');
    } finally {
      setIsSavingPanel(false);
    }
  };

  const handleSaveSchedule = async (draft: ScheduleDraft): Promise<boolean> => {
    if (!currentCampaign) return false;
    const id = currentCampaign.id;
    setIsSavingPanel(true);
    try {
      const res = await fetch(`/api/email/campaigns/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Could not save the schedule');
      setCurrentCampaign((prev) => (prev?.id === id ? { ...prev, ...draft } : prev));
      showToast('success', 'Schedule saved');
      return true;
    } catch (err: any) {
      showToast('error', err?.message || 'Network error saving the schedule');
      return false;
    } finally {
      setIsSavingPanel(false);
    }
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

  const handleToggleAutoWinner = async (nextValue: boolean) => {
    if (!currentCampaign) return;
    setCurrentCampaign((prev) => (prev ? { ...prev, ab_auto_winner: nextValue } : prev));
    try {
      const res = await fetch(`/api/email/campaigns/${currentCampaign.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ab_auto_winner: nextValue }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Could not save that setting');
      showToast('success', nextValue ? 'The winner will be picked automatically' : 'Automatic winner turned off');
    } catch (err: any) {
      setCurrentCampaign((prev) => (prev ? { ...prev, ab_auto_winner: !nextValue } : prev));
      showToast('error', err?.message || 'Could not save that setting');
    }
  };

  // Clears the picked winner and splits sends evenly again.
  const handleRestartTest = () => {
    const step = currentCampaign?.steps?.[selectedStepIndex];
    if (!step) return;
    const count = step.variants.length;
    const even = Math.floor(100 / count);
    updateCurrentStep({
      variants: step.variants.map(({ auto_winner_at: _at, auto_winner_note: _note, ...v }, i) => ({
        ...v,
        weight: i === 0 ? 100 - even * (count - 1) : even,
      })),
    });
  };

  // Optimistic toggle for Unsubscribe & Compliance switches
  const handleToggleUnsubscribeSetting = async (
    field: 'insert_unsubscribe_header' | 'append_unsubscribe_footer',
    nextValue: boolean
  ) => {
    if (!currentCampaign || !canEditUnsubscribeSettings) return;
    const prevValue =
      field === 'insert_unsubscribe_header'
        ? currentCampaign.insert_unsubscribe_header !== false
        : currentCampaign.append_unsubscribe_footer !== false;

    setCurrentCampaign((prev) => (prev ? { ...prev, [field]: nextValue } : prev));
    setSavingUnsubKey(field);

    try {
      const res = await fetch(`/api/email/campaigns/${currentCampaign.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [field]: nextValue }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        setCurrentCampaign((prev) => (prev ? { ...prev, [field]: prevValue } : prev));
        showToast('error', data?.error || 'Could not save unsubscribe setting');
        return;
      }

      if (data.campaign) {
        setCurrentCampaign((prev) => (prev ? { ...prev, ...data.campaign } : prev));
        setCampaigns((prev) =>
          prev.map((c) => (c.id === currentCampaign.id ? { ...c, ...data.campaign } : c))
        );
      }
      showToast('success', 'Unsubscribe compliance setting saved');
    } catch (err: unknown) {
      setCurrentCampaign((prev) => (prev ? { ...prev, [field]: prevValue } : prev));
      const msg = err instanceof Error ? err.message : 'Network error updating setting';
      showToast('error', msg);
    } finally {
      setSavingUnsubKey(null);
    }
  };

  // Reset open editor popover when switching campaign, step, or A/B variant
  useEffect(() => {
    setActiveEditorPopover(null);
  }, [selectedCampaignId, selectedStepIndex, activeVariantIndex]);

  const handleSubjectPopoverChange = (kind: SubjectPopoverKind) => {
    if (!kind) {
      setActiveEditorPopover(null);
      return;
    }
    if (!activeEditorPopover || activeEditorPopover.target !== 'subject') {
      const cap = captureElementSelection(subjectInputRef.current);
      setCapturedSelection({ range: cap.range, text: cap.selectedText });
    }
    setActiveEditorPopover({ target: 'subject', kind });
  };

  const handleBodyPopoverChange = (kind: BodyPopoverKind) => {
    if (!kind) {
      setActiveEditorPopover(null);
      return;
    }
    if (!activeEditorPopover || activeEditorPopover.target !== 'body') {
      const cap = captureElementSelection(bodyTextareaRef.current);
      setCapturedSelection({ range: cap.range, text: cap.selectedText });
    }
    setActiveEditorPopover({ target: 'body', kind });
  };

  const handleInsertIntoSubject = (snippet: string) => {
    if (!currentCampaign || !currentCampaign.steps) return;
    const step = currentCampaign.steps[selectedStepIndex];
    const variant = step?.variants?.[activeVariantIndex];
    if (!variant) return;

    insertTextWithUndoFallback(
      subjectInputRef.current,
      variant.subject || '',
      snippet,
      capturedSelection.range,
      (nextVal) => updateCurrentVariant({ subject: nextVal })
    );
  };

  // Insert formatted link/image/variable/unsubscribe snippet into active variant body with undo support
  const handleInsertIntoBody = (
    snippet: string,
    explicitRange?: { start: number; end: number } | null
  ) => {
    if (!currentCampaign || !currentCampaign.steps) return;
    const step = currentCampaign.steps[selectedStepIndex];
    const variant = step?.variants?.[activeVariantIndex];
    if (!variant) return;

    const targetRange = explicitRange ?? capturedSelection.range;
    if (bodyEditorMode === 'visual') {
      insertTextWithUndoFallback(
        bodyTextareaRef.current,
        visualBodyDraft,
        snippet,
        targetRange,
        (nextVal) => {
          setVisualBodyDraft(nextVal);
          updateCurrentVariant({ body: editableTextToHtml(nextVal) });
        }
      );
    } else {
      insertTextWithUndoFallback(
        bodyTextareaRef.current,
        variant.body || '',
        snippet,
        targetRange,
        (nextVal) => updateCurrentVariant({ body: nextVal })
      );
    }
  };

  const handleSendTestEmail = async (senderId?: string) => {
    if (!currentCampaign || !currentVariant || !testSendEmail.trim()) return;
    setIsSendingTest(true);
    setTestSendFeedback(null);
    try {
      const res = await fetch(`/api/email/campaigns/${currentCampaign.id}/test-send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          toEmail: testSendEmail.trim(),
          accountId: senderId || undefined,
          stepOrder: currentStep?.step_order,
          subject: currentVariant.subject,
          body: currentVariant.body,
          textOnly: false,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        const errMsg = data?.error || 'Failed to send test email';
        setTestSendFeedback({ kind: 'error', text: errMsg });
        showToast('error', errMsg);
        return;
      }
      const okMsg = `Test sent to ${data.to} via ${data.from}${
        data.listUnsubscribeAttached ? ' (List-Unsubscribe attached)' : ''
      }`;
      setTestSendFeedback({ kind: 'success', text: okMsg });
      showToast('success', 'Test email sent');
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : 'Network error sending test email';
      setTestSendFeedback({ kind: 'error', text: errMsg });
      showToast('error', errMsg);
    } finally {
      setIsSendingTest(false);
    }
  };

  const renderNonClickablePreviewSegments = (
    rawBody: string,
    overrides?: Record<string, string>
  ) => {
    const paragraphs = renderPreviewLines(rawBody, overrides);
    if (paragraphs.length === 0) {
      return (
        <p className="text-xs text-fg-3 italic">
          Start typing above to preview your rendered email.
        </p>
      );
    }
    return paragraphs.map((segments, pIdx) => (
      <p key={pIdx} className="whitespace-pre-line break-words">
        {segments.map((seg, sIdx) =>
          seg.kind === 'unsub_link' || seg.kind === 'link' ? (
            <span
              key={sIdx}
              className="underline decoration-brand/70 underline-offset-2 text-brand cursor-default"
              title="Preview link (non-clickable)"
            >
              {seg.text}
            </span>
          ) : seg.kind === 'image' ? (
            <span
              key={sIdx}
              className="inline-flex items-center gap-1.5 px-2.5 py-0.5 mx-0.5 rounded-md bg-surface-2 border border-line text-xs text-fg-2 align-middle"
              title={seg.url ? `Hosted image: ${seg.url}` : 'Image placeholder'}
            >
              <ImageIcon className="w-3.5 h-3.5 text-brand shrink-0" />
              <span>Image: {seg.text || 'Embedded image'}</span>
            </span>
          ) : (
            <React.Fragment key={sIdx}>{seg.text}</React.Fragment>
          )
        )}
      </p>
    ));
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
    showToast('success', `Added ${added} lead(s) to your blocklist.`);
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

  const leadTotal = leadSummary?.total ?? null;
  const reachedOut = leadSummary?.reached_out ?? 0;
  const chosenInboxIds = currentCampaign?.assigned_account_ids || [];
  const chosenInboxes = availableAccounts.filter((a) => chosenInboxIds.includes(a.id));
  const inboxesKnown = !isLoadingAccounts && availableAccounts.length > 0 ? availableAccounts : null;
  const issues = currentCampaign ? sequenceIssues(currentCampaign, inboxesKnown, leadTotal) : [];
  const moveNote =
    currentCampaign?.status === 'active'
      ? 'Pause the campaign to re-order emails.'
      : currentCampaign?.status === 'completed' || reachedOut > 0
      ? "Emails can't be re-ordered once some have been sent."
      : '';
  const currentDay = currentCampaign?.steps ? stepDays(currentCampaign.steps)[selectedStepIndex] : null;
  const sender = chosenInboxes[0] || availableAccounts[0];

  useEffect(() => {
    if (bodyEditorMode === 'visual') {
      setVisualBodyDraft(htmlToEditableText(currentVariant?.body || ''));
    }
    // Sync visual draft when switching campaigns, steps, variants, or editor mode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCampaignId, selectedStepIndex, activeVariantIndex, currentStep?.id, currentVariant?.id, bodyEditorMode]);

  // Both views below need it: Start, Delete step and Remove lead all ask from inside a campaign.
  const confirmDialog = (
    <ConfirmDialog
      open={Boolean(confirmState)}
      onOpenChange={(open) => {
        if (!open) setConfirmState(null);
      }}
      title={confirmState?.title || ''}
      description={confirmState?.description || ''}
      confirmLabel={confirmState?.confirmLabel || 'Confirm'}
      destructive={confirmState?.destructive ?? true}
      onConfirm={async () => {
        if (confirmState) await confirmState.onConfirm();
      }}
    />
  );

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
                ? 'bg-surface border-success/40 text-success'
                : 'bg-surface border-danger/40 text-danger'
            }`}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-danger shrink-0" />
            )}
            <span>{toast.message}</span>
            <button
              onClick={() => setToast(null)}
              className="text-fg-3 hover:text-fg ml-2"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Top Detail Navigation Header */}
        <div className="pt-1 pb-2 flex flex-col md:flex-row md:items-center justify-between gap-4 min-w-0">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <button
              onClick={() => {
                setSelectedCampaignId(null);
                setCurrentCampaign(null);
                fetchCampaigns();
              }}
              className="p-2 rounded-lg bg-canvas border border-line text-fg-3 hover:text-fg hover:border-line transition-colors shrink-0"
              title="Back to Campaigns"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <input
                  type="text"
                  value={currentCampaign.name} maxLength={MAX.name}
                  onChange={(e) =>
                    setCurrentCampaign({ ...currentCampaign, name: e.target.value })
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSaveCampaignName();
                    }
                  }}
                  className="bg-transparent text-base font-semibold text-fg focus:outline-none focus:border-b focus:border-brand pb-0.5 border-b border-transparent hover:border-tint/[0.16] transition-colors min-w-0 max-w-full flex-1 sm:flex-initial"
                />
                <button
                  type="button"
                  onClick={handleSaveCampaignName}
                  disabled={isSavingName}
                  className="p-1 rounded-md bg-surface-2 border border-line text-fg-3 hover:text-fg hover:border-tint/[0.16] transition-colors"
                  title="Save Campaign Name"
                >
                  {isSavingName ? (
                    <RefreshCw className="w-3 h-3 animate-spin text-brand" />
                  ) : (
                    <Check className="w-3 h-3" />
                  )}
                </button>
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium r border ${
                    currentCampaign.status === 'active'
                      ? 'bg-success/10 border-transparent text-success'
                      : currentCampaign.status === 'paused'
                      ? 'bg-warning/10 border-transparent text-warning'
                      : 'bg-surface border-tint/[0.16] text-fg-3'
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
              <p className="text-xs text-fg-3 mt-1 tabular-nums">
                {currentCampaign.steps?.length || 0} step{(currentCampaign.steps?.length || 0) === 1 ? '' : 's'} ·{' '}
                {(currentCampaign.assigned_account_ids || []).length} inbox{(currentCampaign.assigned_account_ids || []).length === 1 ? '' : 'es'} ·{' '}
                {(leadSummary?.total ?? campaignLeads.length).toLocaleString()} leads · {currentCampaign.timezone}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              data-guide="email-launch-campaign"
              onClick={(e) => handleToggleStatus(currentCampaign, e)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 transition-colors ${
                currentCampaign.status === 'active'
                  ? 'bg-warning/10 border-transparent text-warning hover:bg-warning/10'
                  : 'bg-success/10 border-transparent text-success hover:bg-success/10'
              }`}
            >
              {currentCampaign.status === 'active' ? (
                <>
                  <Pause className="w-3.5 h-3.5 text-warning" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 text-success fill-success" />
                  <span>Start campaign</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Auto-Pause High Bounce Alert Banner */}
        {currentCampaign.status === 'paused' && currentCampaign.pause_reason && (
          <div className="p-3.5 rounded-xl bg-danger/10 border border-transparent text-danger flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs">
              <AlertTriangle className="w-4 h-4 text-danger shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold text-fg block">Deliverability Safeguard Triggered</span>
                <span className="text-danger/90">{currentCampaign.pause_reason}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={handleResumeAutoPaused}
              disabled={isSavingSettings}
              className="px-3.5 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5 fill-fg" />
              <span>Resume Campaign</span>
            </button>
          </div>
        )}

        {/* Sub-Navigation Tabs */}
        <div className="border-b border-line flex items-center gap-1 overflow-x-auto max-w-full">
          <button
            onClick={() => setActiveTab('editor')}
            className={`px-3 sm:px-4 py-2.5 text-[13px] font-medium border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
              activeTab === 'editor'
                ? 'border-brand text-fg'
                : 'border-transparent text-fg-3 hover:text-fg'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>Sequence</span>
          </button>

          <button
            onClick={() => setActiveTab('leads')}
            className={`px-3 sm:px-4 py-2.5 text-[13px] font-medium border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
              activeTab === 'leads'
                ? 'border-brand text-fg'
                : 'border-transparent text-fg-3 hover:text-fg'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Leads</span>
            <span className="px-1.5 py-0.2 rounded text-[10px] font-mono bg-surface-3 text-fg-2">
              {leadSummary?.total ?? campaignLeads.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab('subsequences')}
            className={`px-3 sm:px-4 py-2.5 text-[13px] font-medium border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
              activeTab === 'subsequences'
                ? 'border-brand text-fg'
                : 'border-transparent text-fg-3 hover:text-fg'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Subsequences</span>
            <span className="px-1.5 py-0.2 rounded text-[10px] font-mono bg-surface-3 text-fg-2">
              {subsequences.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab('settings')}
            className={`px-3 sm:px-4 py-2.5 text-[13px] font-medium border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
              activeTab === 'settings'
                ? 'border-brand text-fg'
                : 'border-transparent text-fg-3 hover:text-fg'
            }`}
          >
            <SettingsIcon className="w-3.5 h-3.5" />
            <span>Settings</span>
          </button>

          <button
            onClick={() => setActiveTab('analytics')}
            className={`px-3 sm:px-4 py-2.5 text-[13px] font-medium border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
              activeTab === 'analytics'
                ? 'border-brand text-fg'
                : 'border-transparent text-fg-3 hover:text-fg'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>Analytics</span>
          </button>
        </div>

        {/* =================================================================== */}
        {/* TAB 1: SEQUENCE EDITOR (Master-Detail 2 Columns)                     */}
        {/* =================================================================== */}
        {activeTab === 'editor' && (
          <div data-guide="email-campaign-sequence" className="space-y-4 animate-tab-enter">
            <ReadyBar issues={issues} status={currentCampaign.status} onGo={goToIssue} />
            {sequencePreview.some((p) => p.moved) && (
              <p className="rounded-xl border border-line bg-surface px-3.5 py-2 text-[11px] leading-snug text-fg-3">
                If you start today, some waits end on a day this campaign doesn&apos;t send. Those emails go out on the next sending day instead.
              </p>
            )}
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[320px_minmax(0,1fr)] xl:grid-cols-[400px_minmax(0,1fr)]">
              {/* Left: the sequence as a flow */}
              <div
                className="min-w-0 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-5rem)] lg:overflow-y-auto"
                onBlurCapture={() => void flushStep()}
              >
                <SequenceFlow
                  steps={currentCampaign.steps || []}
                  timezone={currentCampaign.timezone}
                  focus={flowFocus}
                  stepIndex={selectedStepIndex}
                  variantIndex={activeVariantIndex}
                  leads={{
                    title: leadTotal === null ? 'Leads' : `${leadTotal.toLocaleString()} lead${leadTotal === 1 ? '' : 's'}`,
                    detail: leadTotal === null ? 'Loading…' : leadTotal === 0 ? 'Add the people to email' : `${reachedOut.toLocaleString()} emailed so far`,
                    warn: leadTotal === 0,
                  }}
                  inboxes={{
                    title: chosenInboxIds.length
                      ? chosenInboxes.length === 1
                        ? chosenInboxes[0].email
                        : `${chosenInboxIds.length} inbox${chosenInboxIds.length === 1 ? '' : 'es'}`
                      : 'No inbox chosen',
                    detail:
                      !chosenInboxIds.length
                        ? 'Choose who these emails come from'
                        : isLoadingAccounts
                        ? 'Loading…'
                        : issues.find((i) => i.target.kind === 'inboxes')?.text ||
                          `About ${chosenInboxes.reduce((n, a) => n + (a.daily_send_limit || 0), 0).toLocaleString()} emails a day`,
                    warn: issues.some((i) => i.target.kind === 'inboxes'),
                  }}
                  schedule={{
                    title: `${clockText(currentCampaign.send_window_start || DEFAULT_WINDOW_START)} to ${clockText(currentCampaign.send_window_end || DEFAULT_WINDOW_END)}`,
                    detail: `${(currentCampaign.send_days?.length ? currentCampaign.send_days : [...DEFAULT_BUSINESS_DAYS])
                      .map((d) => d.charAt(0).toUpperCase() + d.slice(1))
                      .join(', ')} · ${currentCampaign.send_in_lead_timezone ? "each lead's local time" : currentCampaign.timezone}`,
                    warn: issues.some((i) => i.target.kind === 'schedule'),
                  }}
                  issues={issues}
                  notes={sequencePreview.map((p) => (p.moved ? p.note : null))}
                  end={currentCampaign.stop_on_reply ? 'Ends here, or as soon as they reply' : 'Ends here'}
                  subsequenceCount={subsequences.length}
                  adding={isAddingStep}
                  busy={isRearranging}
                  moveBlocked={moveNote || (leadSummary ? '' : 'Checking what has been sent…')}
                  onFocus={openFlowPanel}
                  onSelectStep={selectStep}
                  onAddStep={() => handleAddStep()}
                  onDuplicate={handleDuplicateStep}
                  onDelete={(step, order, e) => handleDeleteStep(step.id, order, e)}
                  onMove={handleMoveStep}
                  onWait={updateStepWait}
                  onOpenTiming={(index) => {
                    selectStep(index, 0);
                    setTimingOpen(true);
                  }}
                  onSubsequences={() => setActiveTab('subsequences')}
                />
              </div>
              <div ref={flowPanelRef} className="min-w-0 scroll-mt-4">
            {/* Right: whatever is open in the flow */}
            {flowFocus === 'leads' ? (
              <LeadsPanel
                total={leadTotal ?? 0}
                reachedOut={reachedOut}
                bounced={leadSummary?.bounced ?? 0}
                onAdd={() => setIsAddLeadsModalOpen(true)}
                onView={() => setActiveTab('leads')}
              />
            ) : flowFocus === 'inboxes' ? (
              <InboxPanel
                accounts={availableAccounts}
                selected={chosenInboxIds}
                loading={isLoadingAccounts}
                saving={isSavingPanel}
                onToggle={handleSetInboxes}
                onSettings={() => setActiveTab('settings')}
              />
            ) : flowFocus === 'schedule' ? (
              <SchedulePanel
                campaign={currentCampaign}
                saving={isSavingPanel}
                onSave={handleSaveSchedule}
                onSettings={() => setActiveTab('settings')}
              />
            ) : currentStep ? (
              <div
                className="space-y-4"
                onBlurCapture={() => {
                  if (isStepDirty && currentCampaign?.steps?.[selectedStepIndex]) {
                    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
                    saveStepPayload(currentCampaign.id, currentCampaign.steps[selectedStepIndex], selectedStepIndex);
                  }
                }}
              >
                <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h3 className="text-sm font-semibold text-fg tabular-nums">
                        Step {selectedStepIndex + 1}
                        {currentDay !== null && <span className="ml-1.5 font-normal text-fg-3">· Day {currentDay}</span>}
                        {(currentStep.variants || []).length > 1 && (
                          <span className="ml-1.5 font-normal text-fg-3">
                            · Variant {String.fromCharCode(65 + activeVariantIndex)}
                          </span>
                        )}
                      </h3>
                      {(copyAuditMeta || typeof currentCampaign.copy_readiness_score === 'number') && (() => {
                        const score = copyAuditMeta?.readiness_score ?? currentCampaign.copy_readiness_score ?? 0;
                        const tier =
                          copyAuditMeta?.readiness_tier ??
                          (score >= 75 ? 'Primary Ready' : score >= 50 ? 'Needs Review' : 'At Risk');
                        const badgeClass =
                          score >= 75
                            ? 'bg-success/10 border-transparent text-success'
                            : score >= 50
                            ? 'bg-warning/10 border-transparent text-warning'
                            : 'bg-danger/10 border-transparent text-danger';
                        return (
                          <span className={`px-2 py-0.5 rounded text-[10px] font-mono border ${badgeClass}`}>
                            {score}/100 {tier} · AI check
                          </span>
                        );
                      })()}
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      {autoSaveStatus === 'saving' && (
                        <span className="text-[11px] text-fg-3 inline-flex items-center gap-1.5">
                          <ScalePodsMicroLoader variant="orbit" size={12} className="text-brand" />
                          Saving...
                        </span>
                      )}
                      {autoSaveStatus === 'saved' && !isStepDirty && (
                        <span className="text-[11px] text-success inline-flex items-center gap-1">
                          <ScalePodsCheckDraw size={13} className="text-success" />
                          Saved
                        </span>
                      )}
                      {autoSaveStatus === 'error' && (
                        <span className="text-[11px] text-danger">Auto-save failed</span>
                      )}

                      <button
                        type="button"
                        onClick={handleCheckCopyScore}
                        disabled={isCheckingCopy}
                        className="px-2.5 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.1] hover:border-brand/40 text-xs text-fg inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
                      >
                        {isCheckingCopy ? (
                          <ScalePodsMicroLoader variant="pulse" size={13} className="text-brand" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5 text-brand" />
                        )}
                        <span>{isCheckingCopy ? 'Checking...' : 'Check copy'}</span>
                      </button>

                      <div
                        onClick={() => updateCurrentStep({ text_only: !currentStep.text_only })}
                        className="flex items-center gap-2 cursor-pointer text-xs text-fg-3 hover:text-fg select-none whitespace-nowrap"
                      >
                        <Checkbox
                          checked={!!currentStep.text_only}
                          onCheckedChange={(checked) => updateCurrentStep({ text_only: checked })}
                          ariaLabel="Plaintext Only"
                        />
                        <span>Plain text</span>
                      </div>
                      {currentStep.step_order === 1 && currentCampaign.text_only_first_touch && !currentStep.text_only && (
                        <span
                          className="text-[11px] text-fg-3 whitespace-nowrap"
                          title="Images and formatting are left out of the first email. You can change this in the campaign's Settings, under Basic Deliverability."
                        >
                          First email sends as plain text
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={handleSaveStep}
                        disabled={isSavingStep}
                        title="Save step (Ctrl+S / Cmd+S)"
                        className="px-3.5 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white text-xs font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
                      >
                        {isSavingStep ? (
                          <ScalePodsMicroLoader variant="orbit" size={14} />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                        <span>Save</span>
                      </button>
                    </div>
                  </div>
                  {((copyAuditMeta?.warnings && copyAuditMeta.warnings.length > 0) ||
                    (Array.isArray(currentCampaign.copy_warnings) && currentCampaign.copy_warnings.length > 0)) && (
                    <div className="p-2.5 rounded-lg bg-warning/10 border border-transparent space-y-1">
                      {(copyAuditMeta?.warnings || currentCampaign.copy_warnings || []).map((w, i) => (
                        <div key={i} className="text-[11px] text-warning flex items-start gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-warning shrink-0 mt-0.5" />
                          <span>{w}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Step timing: a one-line summary; the full controls open on demand */}
                <div className="bg-surface border border-line rounded-xl">
                  <button
                    type="button"
                    onClick={() => setTimingOpen((v) => !v)}
                    aria-expanded={timingOpen}
                    className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Clock className="w-4 h-4 text-fg-3 shrink-0" />
                      <span className="text-xs font-medium text-fg">When this step sends</span>
                      <span className="text-xs text-fg-3 truncate">
                        · {formatStepScheduleBadge(currentStep, currentCampaign.timezone)}
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs text-brand shrink-0">
                      {timingOpen ? 'Done' : 'Change'}
                      <ChevronDown className={`w-3.5 h-3.5 transition-transform ${timingOpen ? 'rotate-180' : ''}`} />
                    </span>
                  </button>
                  {timingOpen && (
                  <div className="px-4 pb-4 pt-1 space-y-4 border-t border-line">
                  <div className="pt-3 text-[11px] text-fg-3">
                    {currentCampaign.send_in_lead_timezone
                      ? `Windows use each lead's local time (leads with no known location: ${currentCampaign.timezone}). Exact date and time steps use ${currentCampaign.timezone}.`
                      : `Times use the campaign time zone (${currentCampaign.timezone}).`}
                  </div>

                  {/* Mode Switch */}
                  <div className="grid grid-cols-3 gap-2 p-1 bg-canvas rounded-lg border border-line">
                    <button
                      type="button"
                      onClick={() => updateCurrentStep({ schedule_mode: 'relative' })}
                      className={`py-1.5 rounded-md text-xs font-medium transition-all ${
                        currentStep.schedule_mode === 'relative'
                          ? 'bg-surface-3 text-fg shadow-sm'
                          : 'text-fg-3 hover:text-fg'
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
                          ? 'bg-surface-3 text-fg shadow-sm'
                          : 'text-fg-3 hover:text-fg'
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
                          ? 'bg-surface-3 text-fg shadow-sm'
                          : 'text-fg-3 hover:text-fg'
                      }`}
                    >
                      Exact Date & Time
                    </button>
                  </div>

                  {/* Mode 1: Relative Timing */}
                  {currentStep.schedule_mode === 'relative' && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
                      <div>
                        <label className="block text-xs font-medium text-fg-3 mb-1.5">
                          Wait Days
                        </label>
                        <NumericField
                          min={0}
                          max={90}
                          value={currentStep.delay_days}
                          onCommit={(val) => updateCurrentStep({ delay_days: val })}
                          className="w-full bg-surface-2 border border-tint/[0.08] rounded-lg px-3 py-2 text-xs text-fg tabular-nums focus:outline-none focus:border-brand"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-fg-3 mb-1.5">
                          Wait Hours
                        </label>
                        <NumericField
                          min={0}
                          max={23}
                          value={currentStep.delay_hours}
                          onCommit={(val) => updateCurrentStep({ delay_hours: val })}
                          className="w-full bg-surface-2 border border-tint/[0.08] rounded-lg px-3 py-2 text-xs text-fg tabular-nums focus:outline-none focus:border-brand"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-fg-3 mb-1.5">
                          Wait Minutes
                        </label>
                        <NumericField
                          min={0}
                          max={59}
                          value={currentStep.delay_minutes || 0}
                          onCommit={(val) => updateCurrentStep({ delay_minutes: val })}
                          className="w-full bg-surface-2 border border-tint/[0.08] rounded-lg px-3 py-2 text-xs text-fg tabular-nums focus:outline-none focus:border-brand"
                        />
                      </div>
                    </div>
                  )}

                  {/* Mode 2: Specific Window & Days */}
                  {currentStep.schedule_mode === 'window' && (
                    <div className="space-y-4 pt-1">
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-fg-3 mb-1.5">
                            Min Delay Days
                          </label>
                          <NumericField
                            min={0}
                            max={90}
                            value={currentStep.delay_days}
                            onCommit={(val) => updateCurrentStep({ delay_days: val })}
                            className="w-full bg-surface-2 border border-tint/[0.08] rounded-lg px-3 py-2 text-xs text-fg tabular-nums focus:outline-none focus:border-brand"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-fg-3 mb-1.5">
                            Wait Minutes
                          </label>
                          <NumericField
                            min={0}
                            max={59}
                            value={currentStep.delay_minutes || 0}
                            onCommit={(val) => updateCurrentStep({ delay_minutes: val })}
                            className="w-full bg-surface-2 border border-tint/[0.08] rounded-lg px-3 py-2 text-xs text-fg tabular-nums focus:outline-none focus:border-brand"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-fg-3 mb-1.5">
                            Window Start Time
                          </label>
                          <TimePicker
                            value={currentStep.window_start || '09:00'}
                            onValueChange={(val) => updateCurrentStep({ window_start: val })}
                            ariaLabel="Step window start time"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-fg-3 mb-1.5">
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
                        <label className="block text-xs font-medium text-fg-3 mb-1.5">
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
                                    ? 'bg-brand/20 border-brand text-brand'
                                    : 'bg-surface-2 border-line text-fg-3 hover:text-fg'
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
                          <div className="p-2.5 rounded-lg bg-danger/10 border border-transparent text-xs text-danger flex items-start gap-2">
                            <AlertTriangle className="w-4 h-4 text-danger shrink-0 mt-0.5" />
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
                          <label className="block text-xs font-medium text-fg-3">
                            Exact Scheduled Send Date &amp; Time ({currentCampaign.timezone})
                          </label>
                          {exactInfo.isPast && (
                            <span className="px-2 py-0.5 rounded bg-warning/10 border border-transparent text-warning text-[10px] font-medium">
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
                          <div className="p-2.5 rounded-lg bg-warning/10 border border-transparent space-y-2">
                            <div className="flex items-start gap-2 text-[11px] text-warning">
                              <AlertTriangle className="w-3.5 h-3.5 text-warning shrink-0 mt-0.5" />
                              <span>
                                This exact time falls outside your Global Dispatch Window ({gDays}, {gStart}–{gEnd} {currentCampaign.timezone}). Unless overridden below, it will hold until the next valid Global Window opening.
                              </span>
                            </div>
                            <label className="inline-flex items-center gap-2 cursor-pointer text-[11px] text-warning select-none">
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
                  )}
                </div>

                {/* A/B Variant Email Editor */}
                <div className="bg-surface border border-line rounded-xl p-4 space-y-4">
                  {/* Variant Tabs */}
                  <div className="flex items-center justify-between border-b border-line pb-3">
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
                                ? 'bg-surface-2 border-brand text-fg'
                                : 'bg-canvas border-line text-fg-3 hover:text-fg'
                            }`}
                          >
                            <span>{variant.name || (variant as any).label || `Variant ${String.fromCharCode(65 + vIdx)}`}</span>
                            <span className="text-[10px] text-fg-3 font-mono">
                              {variant.weight}%
                            </span>
                            {variant.auto_winner_at && (
                              <span className="text-[10px] text-success" title={variant.auto_winner_note}>Winner</span>
                            )}
                          </button>
                        );
                      })}

                      <button
                        type="button"
                        onClick={handleAddVariant}
                        className="px-2.5 py-1.5 rounded-lg bg-canvas border border-dashed border-line hover:border-brand text-xs text-fg-3 hover:text-fg transition-colors flex items-center gap-1"
                        title="Add Variant for A/B testing"
                      >
                        <Plus className="w-3 h-3 text-brand" />
                        <span>Add variant</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      {currentStep.variants && currentStep.variants.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveVariant(activeVariantIndex)}
                          className="text-xs text-danger hover:text-danger flex items-center gap-1"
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
                        className="px-2.5 py-1.5 rounded-lg bg-canvas border border-line hover:border-tint/[0.16] text-xs text-brand hover:text-brand flex items-center gap-1.5 transition-colors"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Preview</span>
                      </button>
                    </div>
                  </div>

                  {(currentStep.variants || []).length > 1 && currentCampaign.ab_auto_winner !== undefined && (
                    <div className="flex items-center justify-between gap-2 flex-wrap text-xs text-fg-2">
                      <label className="flex items-center gap-2 cursor-pointer select-none">
                        <Checkbox
                          checked={!!currentCampaign.ab_auto_winner}
                          onCheckedChange={(checked) => handleToggleAutoWinner(checked)}
                          ariaLabel="Pick the winning version automatically"
                        />
                        <span>Pick the winner automatically</span>
                        <InfoTooltip
                          label="Automatic A/B winner"
                          content={`Once every version has gone to ${AB_MIN_SENDS} people, the one with clearly more replies (at least ${AB_MIN_REPLIES}, and a quarter more than the next) gets all further sends. Applies to every A/B step in this campaign.`}
                        />
                      </label>
                      {(currentStep.variants || []).some((v) => v.auto_winner_at) && (
                        <button type="button" onClick={handleRestartTest} className="text-brand hover:underline">
                          Test again
                        </button>
                      )}
                    </div>
                  )}

                  {/* Active Variant Fields */}
                  {currentVariant && (
                    <div className="space-y-4">
                      {(currentStep.variants || []).length > 1 && (
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                        <div className="sm:col-span-3">
                          <label className="block text-xs font-medium text-fg-3 mb-1">
                            Variant name
                          </label>
                          <input
                            type="text"
                            placeholder="Variant A"
                            value={currentVariant.name || (currentVariant as any).label || ''} maxLength={MAX.name}
                            onChange={(e) => updateCurrentVariant({ name: e.target.value })}
                            className="w-full bg-surface-2 border border-line rounded-lg px-3 py-2 text-xs text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-fg-3 mb-1">
                            Share of sends %
                          </label>
                          <NumericField
                            placeholder="100"
                            min={1}
                            max={100}
                            value={currentVariant.weight}
                            onCommit={(val) => updateCurrentVariant({ weight: val })}
                            className="w-full bg-surface-2 border border-tint/[0.08] rounded-lg px-3 py-2 text-xs text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand tabular-nums"
                          />
                        </div>
                      </div>
                      )}

                      <InboxLine
                        from={sender?.display_name || sender?.sender_first_name || sender?.email || 'Your inbox'}
                        sender={sender}
                        subject={currentVariant.subject}
                        body={currentVariant.body}
                        replyTo={selectedStepIndex > 0 ? currentCampaign.steps?.[0]?.variants?.[0]?.subject : undefined}
                      />

                      {/* Subject Line */}
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <label htmlFor="campaign-subject-input" className="text-xs font-medium text-fg-3">
                            Subject Line
                          </label>
                          <SubjectToolbar
                            activePopover={
                              activeEditorPopover?.target === 'subject'
                                ? activeEditorPopover.kind
                                : null
                            }
                            onPopoverChange={handleSubjectPopoverChange}
                            customVariableKeys={customVariableKeys}
                            capturedSelectionText={capturedSelection.text}
                            onInsertToken={(snippet) => handleInsertIntoSubject(snippet)}
                            onRestoreFocus={() => {
                              subjectInputRef.current?.focus();
                            }}
                          />
                        </div>
                        <input
                          id="campaign-subject-input"
                          ref={subjectInputRef}
                          type="text"
                          value={currentVariant.subject} maxLength={MAX.subject}
                          onChange={(e) => updateCurrentVariant({ subject: e.target.value })}
                          placeholder={selectedStepIndex > 0 ? 'Leave empty to reply in the same thread' : 'e.g. Quick question for {{company}}'}
                          className="w-full bg-canvas border border-line rounded-lg px-3 py-2.5 text-sm text-fg focus:outline-none focus:border-brand"
                        />
                      </div>

                      {/* Body Content */}
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <label htmlFor="campaign-body-textarea" className="text-xs font-medium text-fg-3">
                            Email Body Content
                          </label>
                          <button
                            type="button"
                            onClick={() => setShowBodyPreview((prev) => !prev)}
                            className="inline-flex items-center gap-1 text-[11px] text-fg-3 hover:text-fg transition-colors"
                          >
                            <Eye className="w-3 h-3" />
                            <span>{showBodyPreview ? 'Hide inline preview' : 'Show inline preview'}</span>
                          </button>
                        </div>

                        <div className="rounded-lg">
                          <StepEditorToolbar
                            editorMode={bodyEditorMode}
                            onModeChange={(nextMode) => {
                              if (nextMode === 'visual' && bodyEditorMode !== 'visual') {
                                setVisualBodyDraft(htmlToEditableText(currentVariant.body));
                              }
                              setBodyEditorMode(nextMode);
                            }}
                            editorRef={bodyTextareaRef}
                            activePopover={
                              activeEditorPopover?.target === 'body'
                                ? activeEditorPopover.kind
                                : null
                            }
                            onPopoverChange={handleBodyPopoverChange}
                            capturedSelectionRange={capturedSelection.range}
                            capturedSelectionText={capturedSelection.text}
                            customVariableKeys={customVariableKeys}
                            onInsertSnippet={handleInsertIntoBody}
                            onOpenPreviewModal={() => {
                              setActiveEditorPopover(null);
                              setPreviewRollCounter((c) => c + 1);
                              setPreviewModalOpen(true);
                            }}
                            onRestoreFocus={() => {
                              bodyTextareaRef.current?.focus();
                            }}
                          />

                          {bodyEditorMode === 'visual' ? (
                            <textarea
                              id="campaign-body-textarea"
                              ref={bodyTextareaRef}
                              rows={13}
                              value={visualBodyDraft}
                              onChange={(e) => {
                                const next = e.target.value;
                                setVisualBodyDraft(next);
                                updateCurrentVariant({ body: editableTextToHtml(next) });
                              }}
                              className="w-full bg-canvas border border-line rounded-b-lg rounded-t-none p-3.5 text-sm text-fg focus:outline-none focus:border-brand leading-relaxed"
                              placeholder="Write your email in plain paragraphs. Blank lines create paragraphs; use {{first_name}}, {{company}}, and {Hi|Hello|Hey} for personalization."
                            />
                          ) : (
                            <textarea
                              id="campaign-body-textarea"
                              ref={bodyTextareaRef}
                              rows={13}
                              value={currentVariant.body}
                              onChange={(e) => updateCurrentVariant({ body: e.target.value })}
                              className="w-full bg-canvas border border-line rounded-b-lg rounded-t-none p-3 text-xs text-fg focus:outline-none focus:border-brand font-mono leading-relaxed"
                              placeholder="<p>Hi {{first_name}},</p>"
                            />
                          )}
                        </div>

                        <WritingChecks
                          subject={currentVariant.subject}
                          body={currentVariant.body}
                          textOnly={!!currentStep.text_only || (selectedStepIndex === 0 && !!currentCampaign.text_only_first_touch)}
                        />

                        {showBodyPreview && (
                          <div className="mt-2.5 rounded-lg border border-line bg-canvas p-3.5 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-fg-3">
                              <span className="font-medium text-fg-2">
                                Rendered Preview (sample lead: Alex Rivera, Acme Corp)
                              </span>
                              <div className="flex items-center gap-2">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-medium border tabular-nums ${
                                    currentCampaign.insert_unsubscribe_header !== false
                                      ? 'bg-success/10 border-transparent text-success'
                                      : 'bg-tint/[0.04] border-line text-fg-3'
                                  }`}
                                >
                                  One-click header:{' '}
                                  {currentCampaign.insert_unsubscribe_header !== false ? 'On' : 'Off'}
                                </span>
                                <span>Spintax &amp; tags resolved</span>
                              </div>
                            </div>
                            <div className="space-y-2.5 text-sm text-fg leading-relaxed border-t border-line pt-2.5">
                              {renderNonClickablePreviewSegments(currentVariant.body)}
                              {currentCampaign.insert_unsubscribe_header !== false &&
                                currentCampaign.append_unsubscribe_footer !== false &&
                                !hasUnsubscribeLink(currentVariant.body) && (
                                  <div className="mt-3 pt-2.5 border-t border-line text-[11px] text-fg-3">
                                    {FALLBACK_UNSUBSCRIBE_FOOTER_PREFIX}
                                    <span className="underline underline-offset-2 text-fg-2 cursor-default">
                                      {FALLBACK_UNSUBSCRIBE_FOOTER_LINK_TEXT}
                                    </span>
                                    .
                                  </div>
                                )}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="p-12 text-center bg-surface border border-line rounded-xl text-fg-3">
                No steps yet. Press &quot;Add step&quot; to write the first email.
              </div>
            )}
              </div>
            </div>
          </div>
        )}

        {/* =================================================================== */}
        {/* TAB 2: LEADS (Enrolled Leads Spreadsheet & Add Leads Modal)         */}
        {/* =================================================================== */}
        {activeTab === 'leads' && (
          <div className="space-y-4 animate-tab-enter min-w-0">
            {/* Inline Lead Analytics & Outreach Completion Progress Bar */}
            <div className="bg-surface border border-line rounded-xl p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 overflow-hidden">
              <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-xs tabular-nums min-w-0">
                <ScalePodsTooltip content="Total enrolled leads currently attached to this campaign.">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-canvas border border-line text-fg cursor-default">
                    <Users className="w-3.5 h-3.5 text-fg-3" />
                    <span className="font-semibold text-fg">{computedLeadStats.total}</span>
                    <span className="text-fg-3">Total</span>
                  </div>
                </ScalePodsTooltip>
                <ScalePodsTooltip content="Leads verified Deliverable (Safe) ready for sequence dispatch.">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-canvas border border-line text-fg cursor-default">
                    <ShieldCheck className="w-3.5 h-3.5 text-success" />
                    <span className="font-semibold text-success">{computedLeadStats.verified_safe}</span>
                    <span className="text-fg-3">Safe</span>
                  </div>
                </ScalePodsTooltip>
                <ScalePodsTooltip content="Positive replies classified Interested, Meeting Booked, Meeting Completed, or Won.">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-canvas border border-line text-fg cursor-default">
                    <Zap className="w-3.5 h-3.5 text-warning" />
                    <span className="font-semibold text-warning">{computedLeadStats.interested}</span>
                    <span className="text-fg-3">Interested</span>
                  </div>
                </ScalePodsTooltip>
                <ScalePodsTooltip content="Leads halted due to a hard SMTP bounce in this campaign.">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-canvas border border-line text-fg cursor-default">
                    <AlertCircle className="w-3.5 h-3.5 text-danger" />
                    <span className="font-semibold text-danger">{computedLeadStats.bounced}</span>
                    <span className="text-fg-3">Bounced</span>
                  </div>
                </ScalePodsTooltip>
                <ScalePodsTooltip content="Leads that finished all steps in this campaign sequence.">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-canvas border border-line text-fg cursor-default">
                    <CheckCircle2 className="w-3.5 h-3.5 text-brand" />
                    <span className="font-semibold text-brand">{computedLeadStats.completed}</span>
                    <span className="text-fg-3">Completed</span>
                  </div>
                </ScalePodsTooltip>
              </div>

              <div className="w-full lg:w-72 shrink-0 space-y-1">
                <div className="flex items-center justify-between text-[11px] tabular-nums">
                  <span className="font-medium text-fg-2">
                    {outreachPct}% reached out
                  </span>
                  <span className="text-fg-3 font-mono">
                    {computedLeadStats.reached_out} / {computedLeadStats.total} leads
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-surface-3 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      outreachPct >= 100 ? 'bg-emerald-500' : 'bg-brand'
                    }`}
                    style={{ width: `${outreachPct}%` }}
                  />
                </div>
              </div>
            </div>

            {/* Top Leads Control Bar */}
            <div className="bg-surface border border-line rounded-xl p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto min-w-0">
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-fg-3 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Search enrolled leads..."
                    value={leadSearchQuery}
                    onChange={(e) => setLeadSearchQuery(e.target.value)}
                    className="w-full bg-canvas border border-line rounded-lg pl-8 pr-3 py-1.5 text-xs text-fg placeholder-fg-3 focus:outline-none focus:border-brand font-mono"
                  />
                </div>

                {/* Rich 2-Pane Portaled Filters Popover */}
                <Popover open={leadFiltersOpen} onOpenChange={setLeadFiltersOpen}>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className={`px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                        activeLeadFilterCount > 0
                          ? 'bg-brand/15 border-transparent text-brand'
                          : 'bg-canvas border-line hover:border-tint/[0.16] text-fg-2'
                      }`}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span>Filters</span>
                      {activeLeadFilterCount > 0 && (
                        <span className="px-1.5 py-0.2 rounded-full bg-brand-solid text-white text-[10px] font-mono tabular-nums">
                          {activeLeadFilterCount}
                        </span>
                      )}
                      <ChevronDown className="w-3 h-3 text-fg-3" />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent align="start" sideOffset={6} className="w-[460px] max-w-[92vw] p-0 overflow-hidden">
                    <div className="grid grid-cols-12 min-h-[260px]">
                      <div className="col-span-5 bg-canvas border-r border-tint/[0.08] p-2 space-y-1">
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
                                  ? 'bg-surface-2 text-fg font-medium'
                                  : 'text-fg-3 hover:text-fg hover:bg-surface-2'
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

                      <div className="col-span-7 p-2.5 max-h-[280px] overflow-y-auto space-y-1">
                        {leadFilterCategory === 'lead_status' &&
                          [
                            { value: 'all', label: `All Statuses (${campaignLeads.length})`, icon: ListFilter, color: 'text-fg-3' },
                            { value: 'pending', label: 'Pending', icon: Clock, color: 'text-fg-3' },
                            { value: 'sent', label: 'Sent', icon: Send, color: 'text-brand' },
                            { value: 'replied', label: 'Replied', icon: CornerUpLeft, color: 'text-success' },
                            { value: 'completed', label: 'Completed', icon: CheckCircle2, color: 'text-success' },
                            { value: 'bounced', label: 'Bounced', icon: AlertTriangle, color: 'text-danger' },
                            { value: 'unsubscribed', label: 'Unsubscribed', icon: Ban, color: 'text-warning' },
                            { value: 'failed', label: 'Failed', icon: XCircle, color: 'text-danger' },
                          ].map((opt) => {
                            const Icon = opt.icon;
                            const selected = leadStatusFilter === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => setLeadStatusFilter(opt.value)}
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

                        {leadFilterCategory === 'crm_status' &&
                          [
                            { value: 'all', label: 'All CRM Labels', icon: ListFilter, color: 'text-fg-3' },
                            { value: 'lead', label: 'Lead', icon: Users, color: 'text-fg-2' },
                            { value: 'interested', label: 'Interested', icon: ThumbsUp, color: 'text-success' },
                            { value: 'meeting_booked', label: 'Meeting Booked', icon: CalendarCheck, color: 'text-brand' },
                            { value: 'won', label: 'Won', icon: Trophy, color: 'text-warning' },
                            { value: 'out_of_office', label: 'Out of Office', icon: Plane, color: 'text-brand' },
                            { value: 'wrong_person', label: 'Wrong Person', icon: UserX, color: 'text-warning' },
                            { value: 'not_interested', label: 'Not Interested', icon: ThumbsDown, color: 'text-danger' },
                            { value: 'lost', label: 'Lost', icon: XCircle, color: 'text-fg-3' },
                          ].map((opt) => {
                            const Icon = opt.icon;
                            const selected = leadCrmFilter === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => setLeadCrmFilter(opt.value)}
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
                                  selected ? 'bg-brand/15 text-fg font-medium' : 'text-fg-2 hover:bg-surface-2'
                                }`}
                              >
                                <span className="flex items-center gap-2">
                                  <ShieldCheck className={`w-3.5 h-3.5 ${opt.value === 'safe' ? 'text-success' : 'text-fg-3'}`} />
                                  <span>{opt.label}</span>
                                </span>
                                {selected && <Check className="w-3.5 h-3.5 text-brand" />}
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
                                  selected ? 'bg-brand/15 text-fg font-medium' : 'text-fg-2 hover:bg-surface-2'
                                }`}
                              >
                                <span className="flex items-center gap-2">
                                  <Mail className="w-3.5 h-3.5 text-brand" />
                                  <span>{opt.label}</span>
                                </span>
                                {selected && <Check className="w-3.5 h-3.5 text-brand" />}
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
                    {activeLeadFilterCount > 0 && (
                      <div className="border-t border-tint/[0.08] bg-canvas px-3 py-2 flex items-center justify-between text-xs">
                        <span className="text-fg-3 tabular-nums">{filteredLeads.length} matching leads</span>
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
                          className="text-brand hover:text-brand font-medium"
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
                      className="px-3 py-1.5 rounded-lg bg-canvas border border-line hover:border-tint/[0.16] text-xs font-medium text-fg-2 inline-flex items-center gap-1.5 transition-colors"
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
                                  ? 'bg-surface-2 text-fg font-medium'
                                  : 'text-fg-3 hover:text-fg hover:bg-surface-2'
                              }`}
                            >
                              <span>{opt.label}</span>
                              <ChevronRight className={`w-3 h-3 ${isActive ? 'text-brand' : 'text-fg-4'}`} />
                            </button>
                          );
                        })}
                      </div>
                      <div className="col-span-6 p-2 bg-canvas space-y-1 flex flex-col justify-center">
                        <div className="px-2 py-1 text-[11.5px] font-medium r text-fg-3">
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
                              ? 'bg-brand/15 text-brand font-medium'
                              : 'text-fg-2 hover:bg-surface-2'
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
                              ? 'bg-brand/15 text-brand font-medium'
                              : 'text-fg-2 hover:bg-surface-2'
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
                  <span className="text-[11px] text-fg-3 tabular-nums">
                    {filteredLeads.length} lead{filteredLeads.length === 1 ? '' : 's'} shown
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto lg:justify-end">
                <button
                  type="button"
                  onClick={handleDispatchNow}
                  disabled={isDispatching}
                  className="px-3 py-1.5 rounded-lg bg-canvas border border-line hover:border-tint/[0.16] text-xs text-warning hover:text-warning font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
                  title="Manually trigger dispatch pass right now"
                >
                  {isDispatching ? (
                    <ScalePodsMicroLoader variant="orbit" size={14} className="text-warning" />
                  ) : (
                    <Zap className="w-3.5 h-3.5 fill-warning" />
                  )}
                  <span>Dispatch Now</span>
                </button>

                <button
                  type="button"
                  onClick={handleVerifyLeads}
                  disabled={isVerifyingLeads || campaignLeads.length === 0}
                  className="px-3 py-1.5 rounded-lg bg-canvas border border-line hover:border-tint/[0.16] text-xs text-brand hover:text-brand font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
                  title="Verify all unverified leads via DNS MX and disposable checks"
                >
                  {isVerifyingLeads ? (
                    <ScalePodsMicroLoader variant="pulse" size={14} className="text-brand" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5" />
                  )}
                  <span>Verify Leads</span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsAddLeadsModalOpen(true)}
                  className="px-3.5 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white text-xs font-medium flex items-center gap-1.5 transition-colors shadow-sm"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Leads</span>
                </button>
              </div>
            </div>

            {/* Leads Spreadsheet Table */}
            <div className="bg-surface border border-line rounded-xl overflow-hidden">
              {isLoadingLeads ? (
                <div className="py-16 flex flex-col items-center justify-center">
                  <ScalePodsOrbitalLoader size="md" label="Loading enrolled campaign leads..." className="text-brand" />
                </div>
              ) : filteredLeads.length === 0 ? (
                <div className="py-16 text-center space-y-3">
                  <ScalePodsEmptyEmblem size={44} icon={<Users className="w-5 h-5 text-fg-3" />} />
                  <h3 className="text-sm font-medium text-fg">No leads enrolled in this campaign</h3>
                  <p className="text-xs text-fg-3 max-w-sm mx-auto">
                    {leadSearchQuery
                      ? 'No leads match your search query.'
                      : 'Add prospects manually or import via CSV to begin automated sequence delivery.'}
                  </p>
                  {!leadSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setIsAddLeadsModalOpen(true)}
                      className="mt-2 px-3.5 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Leads</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  {selectedLeadIds.length > 0 && (
                    <div className="px-4 py-2.5 bg-surface-2 border-b border-line flex items-center justify-between gap-3">
                      <span className="text-xs text-fg font-medium">
                        {selectedLeadIds.length} lead(s) selected
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleBulkExportLeadsCsv}
                          className="px-2.5 py-1 rounded bg-surface border border-line hover:border-tint/[0.16] text-xs text-fg"
                        >
                          Export CSV
                        </button>
                        <button
                          type="button"
                          onClick={handleBulkBlocklistLeads}
                          className="px-2.5 py-1 rounded bg-warning/10 border border-transparent hover:bg-warning/20 text-xs text-warning"
                        >
                          Add to Blocklist
                        </button>
                        <button
                          type="button"
                          onClick={handleBulkDeleteLeads}
                          className="px-2.5 py-1 rounded bg-danger/10 border border-transparent hover:bg-danger/20 text-xs text-danger"
                        >
                          Delete Selected
                        </button>
                      </div>
                    </div>
                  )}
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-line bg-surface">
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
                        <th className="py-3 px-4 text-xs font-medium r text-fg-3">
                          Email Address
                        </th>
                        <th className="py-3 px-4 text-xs font-medium r text-fg-3">
                          Name
                        </th>
                        <th className="py-3 px-4 text-xs font-medium r text-fg-3">
                          Company
                        </th>
                        <th className="py-3 px-4 text-xs font-medium r text-fg-3">
                          Status
                        </th>
                        <th className="py-3 px-4 text-xs font-medium r text-fg-3">
                          ESP
                        </th>
                        <th className="py-3 px-4 text-xs font-medium r text-fg-3">
                          Verification
                        </th>
                        <th className="py-3 px-4 text-xs font-medium r text-fg-3">
                          Current Step
                        </th>
                        <th className="py-3 px-4 text-xs font-medium r text-fg-3">
                          Next Dispatch
                        </th>
                        <th className="py-3 px-4 text-xs font-medium r text-fg-3">
                          Pinned Inbox
                        </th>
                        <th className="py-3 px-4 text-xs font-medium r text-fg-3 text-right">
                          Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {filteredLeads.map((lead) => {
                        return (
                          <tr key={lead.id} className="hover:bg-surface-2 transition-colors">
                            <td className="py-3 px-3">
                              <Checkbox
                                checked={selectedLeadIds.includes(lead.id)}
                                onCheckedChange={() => handleToggleSelectLead(lead.id)}
                              />
                            </td>
                            <td className="py-3 px-4">
                              <span className="font-mono text-xs font-medium text-fg">
                                {lead.email}
                              </span>
                            </td>

                            <td className="py-3 px-4 text-xs text-fg-2">
                              {lead.first_name || lead.last_name
                                ? `${lead.first_name} ${lead.last_name}`.trim()
                                : '-'}
                            </td>

                            <td className="py-3 px-4 text-xs text-fg-3">
                              {lead.company || '-'}
                            </td>

                            <td className="py-3 px-4">
                              {lead.status === 'unsubscribed' ? (
                                <ScalePodsTooltip
                                  content={`Source: ${(lead.suppression_source || 'manual').replace(/_/g, ' ')}${
                                    lead.unsubscribed_at
                                      ? ` · ${new Date(lead.unsubscribed_at).toLocaleString()}`
                                      : ''
                                  }`}
                                >
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border bg-warning/10 border-transparent text-warning cursor-help">
                                    Unsubscribed
                                  </span>
                                </ScalePodsTooltip>
                              ) : (
                                <span
                                  className={`px-2 py-0.5 rounded text-[11px] font-medium r border ${
                                    lead.status === 'sent'
                                      ? 'bg-success/10 border-transparent text-success'
                                      : lead.status === 'queued'
                                      ? 'bg-warning/10 border-transparent text-warning'
                                      : lead.status === 'replied'
                                      ? 'bg-brand/10 border-transparent text-brand'
                                      : lead.status === 'bounced'
                                      ? 'bg-danger/10 border-transparent text-danger'
                                      : lead.status === 'failed'
                                      ? 'bg-danger/10 border-transparent text-danger'
                                      : 'bg-surface border-tint/[0.16] text-fg-3'
                                  }`}
                                >
                                  {lead.status}
                                </span>
                              )}
                            </td>

                            {/* ESP */}
                            <td className="py-3 px-4">
                              {lead.esp_type === 'google' ? (
                                <span className="px-2 py-0.5 rounded text-[10px] font-mono font-medium bg-brand/10 text-brand border border-transparent">
                                  Google
                                </span>
                              ) : lead.esp_type === 'microsoft' ? (
                                <span className="px-2 py-0.5 rounded text-[10px] font-mono font-medium bg-brand/10 text-brand border border-transparent">
                                  Microsoft
                                </span>
                              ) : lead.esp_type === 'other' ? (
                                <span className="px-2 py-0.5 rounded text-[10px] font-mono font-medium bg-surface-3 text-fg-3 border border-tint/[0.16]">
                                  Other
                                </span>
                              ) : (
                                <span className="text-[11px] text-fg-3 font-mono">-</span>
                              )}
                            </td>

                            {/* Verification */}
                            <td className="py-3 px-4">
                              <span
                                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[10px] font-medium capitalize ${
                                  lead.verification_status === 'safe' || lead.verification_status === 'valid'
                                    ? 'bg-success/15 text-success border-transparent'
                                    : ['invalid', 'spamtrap', 'disabled'].includes(String(lead.verification_status))
                                    ? 'bg-danger/15 text-danger border-transparent'
                                    : ['catch_all', 'disposable', 'inbox_full'].includes(String(lead.verification_status))
                                    ? 'bg-warning/15 text-warning border-transparent'
                                    : ['role_account', 'pending'].includes(String(lead.verification_status))
                                    ? 'bg-brand/15 text-brand border-transparent'
                                    : 'bg-surface-3 text-fg-3 border-tint/[0.08]'
                                }`}
                              >
                                {lead.verification_status === 'safe'
                                  ? 'Safe'
                                  : String(lead.verification_status || 'unverified').replace('_', ' ')}
                              </span>
                            </td>

                            <td className="py-3 px-4 text-xs font-mono text-fg-2">
                              Step {lead.current_step_order}
                            </td>

                            <td className="py-3 px-4 text-xs font-mono text-fg-3">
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

                            <td className="py-3 px-4 text-xs font-mono text-fg-3">
                              {lead.assigned_account_email || 'Auto / Rotating'}
                            </td>

                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openEditLeadModal(lead)}
                                  className="p-1.5 rounded-lg bg-surface-2 border border-line text-fg-3 hover:text-brand hover:border-brand/40 transition-colors"
                                  title="Edit customer details"
                                  aria-label={`Edit ${lead.email}`}
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteLead(lead.id, lead.email)}
                                  className="p-1.5 rounded-lg bg-surface-2 border border-line text-fg-3 hover:text-danger hover:border-danger/40 transition-colors"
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
                    <div className="px-4 pr-24 py-2.5 border-t border-line bg-surface flex flex-wrap items-center justify-between gap-2 text-xs text-fg-3">
                      <div className="tabular-nums">
                        Showing{' '}
                        <strong className="text-fg">
                          {Math.min((leadPagination.page - 1) * leadPagination.limit + 1, leadPagination.total)}
                        </strong>
                        –
                        <strong className="text-fg">
                          {Math.min((leadPagination.page - 1) * leadPagination.limit + campaignLeads.length, leadPagination.total)}
                        </strong>{' '}
                        of <strong className="text-fg">{leadPagination.total.toLocaleString()}</strong> leads
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          aria-label="Campaign leads per page"
                          value={leadPageSize}
                          onChange={(e) => setLeadPageSize(Number(e.target.value) || 50)}
                          className="bg-surface-2 border border-line rounded-lg px-2 py-1 text-xs text-fg focus:outline-none focus:border-brand"
                        >
                          <option value={25}>25 / page</option>
                          <option value={50}>50 / page</option>
                          <option value={100}>100 / page</option>
                        </select>
                        <button
                          type="button"
                          disabled={leadPage <= 1 || isLoadingLeads}
                          onClick={() => setLeadPage((p) => Math.max(1, p - 1))}
                          className="px-2.5 py-1 rounded-lg bg-surface-2 border border-line hover:border-tint/[0.16] text-xs text-fg disabled:opacity-40"
                        >
                          Previous
                        </button>
                        <span className="text-xs font-mono tabular-nums text-fg-2 px-1">
                          Page {leadPagination.page} / {leadPagination.total_pages}
                        </span>
                        <button
                          type="button"
                          disabled={!leadPagination.has_more || leadPage >= leadPagination.total_pages || isLoadingLeads}
                          onClick={() => setLeadPage((p) => p + 1)}
                          className="px-2.5 py-1 rounded-lg bg-surface-2 border border-line hover:border-tint/[0.16] text-xs text-fg disabled:opacity-40"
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
              className="lg:col-span-5 bg-surface border border-line rounded-xl p-5 space-y-4"
            >
              <div className="border-b border-line pb-3 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-fg flex items-center gap-2">
                    <Zap className="w-4 h-4 text-warning" />
                    <span>{editingSubseqId ? 'Edit Subsequence Rule' : 'New Subsequence Rule'}</span>
                  </h3>
                  <p className="text-[11px] text-fg-3 mt-0.5">
                    Automatically trigger a follow-up when a lead changes CRM status, replies with keywords, or goes Out of Office.
                  </p>
                </div>
                {editingSubseqId && (
                  <button
                    type="button"
                    onClick={resetSubseqForm}
                    className="text-[11px] text-fg-3 hover:text-fg px-2 py-1 rounded border border-line"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-fg-3">Rule Name</label>
                <input
                  type="text"
                  required
                  value={newSubseqForm.name} maxLength={MAX.name}
                  onChange={(e) => setNewSubseqForm({ ...newSubseqForm, name: e.target.value })}
                  placeholder="e.g. Interested Follow-up or OOO Resume"
                  className="w-full px-3 py-2 rounded-lg bg-surface-2 border border-line text-xs text-fg focus:outline-none focus:border-brand"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-fg-3">Trigger Type</label>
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
                  <label className="block text-[11px] font-medium text-fg-3">Target CRM Status</label>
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
                  <label className="block text-[11px] font-medium text-fg-3">
                    Trigger Phrases (semicolon-separated)
                  </label>
                  <input
                    type="text"
                    required
                    value={newSubseqForm.trigger_keywords}
                    onChange={(e) => setNewSubseqForm({ ...newSubseqForm, trigger_keywords: e.target.value })}
                    placeholder="send pricing; next quarter; call me"
                    className="w-full px-3 py-2 rounded-lg bg-surface-2 border border-line text-xs text-fg font-mono focus:outline-none focus:border-brand"
                  />
                </div>
              )}

              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <label className="block text-[10px] text-fg-3">Delay Days</label>
                  <input
                    type="number"
                    min={0}
                    value={newSubseqForm.delay_days}
                    onChange={(e) => setNewSubseqForm({ ...newSubseqForm, delay_days: Number(e.target.value) || 0 })}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-surface-2 border border-line text-xs text-fg font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[10px] text-fg-3">Hours</label>
                  <input
                    type="number"
                    min={0}
                    value={newSubseqForm.delay_hours}
                    onChange={(e) => setNewSubseqForm({ ...newSubseqForm, delay_hours: Number(e.target.value) || 0 })}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-surface-2 border border-line text-xs text-fg font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[10px] text-fg-3">Minutes</label>
                  <input
                    type="number"
                    min={0}
                    value={newSubseqForm.delay_minutes}
                    onChange={(e) => setNewSubseqForm({ ...newSubseqForm, delay_minutes: Number(e.target.value) || 0 })}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-surface-2 border border-line text-xs text-fg font-mono"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-fg-3">
                  Subject (leave blank to reply in same thread)
                </label>
                <input
                  type="text"
                  value={newSubseqForm.subject} maxLength={MAX.subject}
                  onChange={(e) => setNewSubseqForm({ ...newSubseqForm, subject: e.target.value })}
                  placeholder="Optional custom subject"
                  className="w-full px-3 py-2 rounded-lg bg-surface-2 border border-line text-xs text-fg focus:outline-none focus:border-brand"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-fg-3">Follow-up Body</label>
                <textarea
                  rows={4}
                  required
                  value={newSubseqForm.body}
                  onChange={(e) => setNewSubseqForm({ ...newSubseqForm, body: e.target.value })}
                  placeholder={`Hi {{first_name}}, following up as requested...\n\n{{signature}}`}
                  className="w-full px-3 py-2 rounded-lg bg-surface-2 border border-line text-xs text-fg font-mono focus:outline-none focus:border-brand"
                />
              </div>

              <button
                type="submit"
                disabled={isCreatingSubseq}
                className="w-full py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-semibold text-white disabled:opacity-50"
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
            <div className="lg:col-span-7 bg-surface border border-line rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-line pb-3">
                <h3 className="text-sm font-semibold text-fg">Configured Subsequences ({subsequences.length})</h3>
                <button
                  type="button"
                  onClick={() => currentCampaign && fetchSubsequences(currentCampaign.id)}
                  className="text-xs text-fg-3 hover:text-fg inline-flex items-center gap-1"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingSubsequences ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>

              {subsequences.length === 0 ? (
                <div className="py-12 text-center text-xs text-fg-3">
                  No subsequences configured yet. Create a CRM status, keyword, or OOO auto-resume rule on the left.
                </div>
              ) : (
                <div className="space-y-3">
                  {subsequences.map((sub) => (
                    <div
                      key={sub.id}
                      className="p-4 rounded-xl bg-surface-2 border border-line flex items-start justify-between gap-4"
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold text-fg">{sub.name}</span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase ${
                              sub.status === 'active'
                                ? 'bg-success/10 text-success border border-transparent'
                                : 'bg-surface-3 text-fg-3 border border-tint/[0.16]'
                            }`}
                          >
                            {sub.status}
                          </span>
                          <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-brand/10 text-brand border border-transparent">
                            {sub.trigger_type}
                          </span>
                        </div>
                        <div className="text-[11px] text-fg-3 font-mono">
                          Delay: {sub.delay_days}d {sub.delay_hours}h {sub.delay_minutes}m
                          {sub.trigger_crm_statuses?.length > 0 && ` · CRM: ${sub.trigger_crm_statuses.join(', ')}`}
                          {sub.trigger_keywords?.length > 0 && ` · Keywords: ${sub.trigger_keywords.join('; ')}`}
                        </div>
                        <p className="text-xs text-fg-2 line-clamp-2">{stripHtmlPreview(sub.body)}</p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleEditSubsequence(sub)}
                          title="Edit subsequence"
                          className="p-1.5 rounded border border-line bg-surface text-fg-3 hover:text-fg"
                        >
                          <FileEdit className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleSubsequenceStatus(sub)}
                          className="px-2.5 py-1 rounded border border-line bg-surface text-[11px] text-fg-2 hover:text-fg"
                        >
                          {sub.status === 'active' ? 'Pause' : 'Activate'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSubsequence(sub.id)}
                          title="Delete subsequence"
                          className="p-1.5 rounded border border-line bg-surface text-fg-3 hover:text-danger"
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
                data-guide="email-campaign-inboxes"
                className="sp-accordion rounded-xl border border-tint/[0.08] bg-surface overflow-hidden"
              >
                <summary className="px-4 sm:px-5 py-3.5 cursor-pointer select-none flex flex-wrap items-center justify-between gap-2 sm:gap-3 hover:bg-surface-2 transition-colors">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ChevronRight className="w-4 h-4 text-fg-3 sp-accordion-chevron shrink-0" />
                    <Mail className="w-4 h-4 text-brand shrink-0" />
                    <span className="text-xs font-medium text-fg r truncate">
                      Accounts To Use
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-brand px-2.5 py-0.5 rounded-md bg-brand/10 border border-transparent whitespace-nowrap shrink-0 tabular-nums">
                    {selectedAccountCount} selected · ~{totalDailyCap}/day
                  </span>
                </summary>

                <div className="px-4 sm:px-5 pb-5 pt-2 border-t border-tint/[0.06] space-y-2.5">
                  {isLoadingAccounts ? (
                    <div className="py-6 flex items-center justify-center gap-2 text-xs text-fg-3">
                      <ScalePodsMicroLoader variant="orbit" size={16} className="text-brand" />
                      <span>Loading connected inboxes...</span>
                    </div>
                  ) : availableAccounts.length === 0 ? (
                    <div className="p-4 rounded-lg bg-canvas border border-line text-xs text-fg-3">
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
                                ? 'bg-surface-2 border-brand/50'
                                : 'bg-canvas border-line hover:border-tint/[0.16]'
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
                                  <span className="text-xs font-medium text-fg font-mono truncate max-w-full">
                                    {account.email}
                                  </span>
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-mono uppercase bg-surface-2 border border-line text-fg-3 whitespace-nowrap shrink-0">
                                    {account.provider}
                                  </span>
                                  {account.display_name && (
                                    <span className="text-xs text-fg-3 truncate">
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
                                      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-warning/10 border border-transparent text-warning">
                                        Needs Reconnect
                                      </span>
                                    </ScalePodsTooltip>
                                  )}
                                  {account.connection_status !== 'needs_reconnect' &&
                                    account.status !== 'needs_reconnect' &&
                                    !account.is_active &&
                                    account.pause_reason && (
                                      <ScalePodsTooltip content={account.pause_reason}>
                                        <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-danger/10 border border-transparent text-danger">
                                          Auto-Paused
                                        </span>
                                      </ScalePodsTooltip>
                                    )}
                                </div>
                                <div className="text-[11px] text-fg-3 mt-0.5">
                                  Daily Limit: {account.daily_send_limit} emails/day · Status:{' '}
                                  <span
                                    className={
                                      account.connection_status === 'needs_reconnect' ||
                                      account.status === 'needs_reconnect'
                                        ? 'text-warning'
                                        : account.is_active
                                        ? 'text-success'
                                        : 'text-fg-3'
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
                              <span className="text-xs font-mono text-fg-3 whitespace-nowrap">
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
                data-guide="email-campaign-schedule"
                className="sp-accordion rounded-xl border border-tint/[0.08] bg-surface overflow-hidden"
              >
                <summary className="px-4 sm:px-5 py-3.5 cursor-pointer select-none flex flex-wrap items-center justify-between gap-2 sm:gap-3 hover:bg-surface-2 transition-colors">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ChevronRight className="w-4 h-4 text-fg-3 sp-accordion-chevron shrink-0" />
                    <Clock className="w-4 h-4 text-brand shrink-0" />
                    <span className="text-xs font-medium text-fg r truncate">
                      Schedule &amp; Limits
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-fg-2 px-2.5 py-0.5 rounded-md bg-surface-2 border border-tint/[0.08] whitespace-nowrap shrink-0 tabular-nums">
                    {currentCampaign.send_in_lead_timezone ? 'Lead local time' : currentCampaign.timezone} · {daysCount}d · {currentCampaign.send_window_start || DEFAULT_WINDOW_START}–{currentCampaign.send_window_end || DEFAULT_WINDOW_END}
                  </span>
                </summary>

                <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-tint/[0.06] space-y-4">
                  <div className="flex items-center justify-end text-[11px] font-mono text-fg-3">
                    Current time in {currentCampaign.timezone}:{' '}
                    <span className="text-fg ml-1">{formatLiveClockInTimezone(currentCampaign.timezone)}</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="sm:col-span-1">
                      <label className="block text-xs font-medium text-fg-3 mb-1.5">
                        {currentCampaign.send_in_lead_timezone ? 'Fallback Timezone' : 'Target Timezone'}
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
                      <label className="block text-xs font-medium text-fg-3 mb-1.5">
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
                      <label className="block text-xs font-medium text-fg-3 mb-1.5">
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

                  <div className="flex items-start justify-between gap-4 p-3 rounded-lg bg-canvas border border-line">
                    <div className="min-w-0 space-y-1">
                      <label
                        htmlFor="campaign-lead-timezone-switch"
                        className="text-xs font-medium text-fg cursor-pointer"
                      >
                        Send in each lead&apos;s local time
                      </label>
                      <p id="campaign-lead-timezone-desc" className="text-[11px] text-fg-3 leading-relaxed">
                        {currentCampaign.send_in_lead_timezone
                          ? `The window and days above apply in each lead's own timezone (from their timezone, city, state, country or phone). Leads with no known location use ${currentCampaign.timezone}.`
                          : `Off: every lead gets emails during the window above in ${currentCampaign.timezone}. Turn on to use each lead's own timezone instead.`}
                      </p>
                    </div>
                    <Switch
                      id="campaign-lead-timezone-switch"
                      checked={currentCampaign.send_in_lead_timezone === true}
                      onCheckedChange={(checked) =>
                        setCurrentCampaign({ ...currentCampaign, send_in_lead_timezone: checked })
                      }
                      aria-checked={currentCampaign.send_in_lead_timezone === true}
                      aria-describedby="campaign-lead-timezone-desc"
                      className="shrink-0 mt-0.5"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-fg-3 mb-1.5">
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
                                ? 'bg-brand/20 border-brand text-brand'
                                : 'bg-canvas border-line text-fg-3 hover:text-fg'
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
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-fg-3 mb-1">
                        <span>Min Gap (sec)</span>
                        <InfoTooltip
                          label="Minimum sending gap"
                          content="The shortest wait, in seconds, between two emails sent from the same mailbox. Longer gaps look more like a real person typing."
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
                        className="w-full bg-canvas border border-line rounded-lg px-3 py-2 text-xs text-fg focus:outline-none focus:border-brand font-mono tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-fg-3 mb-1">
                        <span>Max Gap (sec)</span>
                        <InfoTooltip
                          label="Maximum delay between sends"
                          content="The longest wait, in seconds, between two emails from the same mailbox. Each gap is picked somewhere between the minimum and this."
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
                        className="w-full bg-canvas border border-line rounded-lg px-3 py-2 text-xs text-fg focus:outline-none focus:border-brand font-mono tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-fg-3 mb-1">
                        <span>Random Jitter (sec)</span>
                        <InfoTooltip
                          label="Random jitter seconds"
                          content="Adds a little random extra wait so emails don't go out on a fixed rhythm, which spam filters notice."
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
                        className="w-full bg-canvas border border-line rounded-lg px-3 py-2 text-xs text-fg focus:outline-none focus:border-brand font-mono tabular-nums"
                      />
                    </div>
                  </div>

                  {/* Campaign Daily Limit & Active Date Bounds */}
                  <div className={`grid grid-cols-1 gap-3 pt-1 ${currentCampaign.new_leads_per_day !== undefined ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3'}`}>
                    {currentCampaign.new_leads_per_day !== undefined && (
                      <div className="min-w-0">
                        <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-fg-3 mb-1">
                          <span>New leads per day</span>
                          <InfoTooltip
                            label="New leads per day"
                            content="How many new people get the first email each day. Follow-ups still go out after this number is reached."
                          />
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={1000000}
                          placeholder="Unlimited"
                          value={currentCampaign.new_leads_per_day ?? ''}
                          onChange={(e) => {
                            const raw = e.target.value.trim();
                            setCurrentCampaign({
                              ...currentCampaign,
                              new_leads_per_day: raw ? Math.max(1, parseInt(raw, 10) || 1) : null,
                            });
                          }}
                          className="w-full bg-canvas border border-tint/[0.08] rounded-lg px-3 py-2 text-xs text-fg placeholder:text-fg-4 focus:outline-none focus:border-brand font-mono tabular-nums"
                        />
                      </div>
                    )}
                    <div className="min-w-0">
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-fg-3 mb-1">
                        <span>Campaign Daily Limit</span>
                        <InfoTooltip
                          label="Campaign daily send cap"
                          content="Optional cap on how many emails this campaign sends per day, across all its mailboxes. The day follows the campaign's time zone."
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
                        className="w-full bg-canvas border border-tint/[0.08] rounded-lg px-3 py-2 text-xs text-fg placeholder:text-fg-4 focus:outline-none focus:border-brand font-mono tabular-nums"
                      />
                    </div>

                    <div className="min-w-0">
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-fg-3 mb-1">
                        <span>Start Date (Optional)</span>
                        <InfoTooltip
                          label="Campaign start date"
                          content="The campaign won't send anything before this date (in the campaign's time zone)."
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
                        className="w-full bg-canvas border border-tint/[0.08] rounded-lg px-3 py-2 text-xs text-fg focus:outline-none focus:border-brand font-mono tabular-nums"
                      />
                    </div>

                    <div className="min-w-0">
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-fg-3 mb-1">
                        <span>End Date (Optional)</span>
                        <InfoTooltip
                          label="Campaign end date"
                          content="The campaign stops sending after this date (in the campaign's time zone)."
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
                        className="w-full bg-canvas border border-tint/[0.08] rounded-lg px-3 py-2 text-xs text-fg focus:outline-none focus:border-brand font-mono tabular-nums"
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
                          <div className="p-2.5 rounded-lg bg-danger/10 border border-transparent text-xs text-danger flex items-start gap-2">
                            <AlertTriangle className="w-4 h-4 text-danger shrink-0 mt-0.5" />
                            <span>{settingsCheck.error}</span>
                          </div>
                        )}

                        {settingsCheck.complianceWarnings.map((warn, i) => (
                          <div
                            key={i}
                            className="p-2.5 rounded-lg bg-warning/10 border border-transparent text-xs text-warning flex items-start gap-2"
                          >
                            <AlertTriangle className="w-4 h-4 text-warning shrink-0 mt-0.5" />
                            <span>{warn}</span>
                          </div>
                        ))}

                        <div className="p-2.5 rounded-lg bg-canvas border border-tint/[0.06] text-[11px] text-fg-3">
                          <span className="text-fg font-medium">Auto-Recompute Preview:</span> Saving evaluates{' '}
                          <span className="font-mono text-fg">{(currentCampaign.steps || []).length}</span> step(s) in{' '}
                          <span className="font-mono text-brand">{currentCampaign.timezone}</span>
                          {impactedStepsCount > 0
                            ? ` (re-validating ${impactedStepsCount} window/exact step(s) automatically).`
                            : ' (rolling relative touches outside business hours to the next valid window).'}
                        </div>

                        {!complianceNoteDismissed && (
                          <div className="p-3 rounded-lg bg-surface/70 border border-tint/[0.08] text-[11px] text-fg-3 flex items-start justify-between gap-2">
                            <div className="space-y-0.5">
                              <span className="text-fg font-semibold block">Regional Outreach Compliance Note</span>
                              <span>
                                Include a valid physical address and one-click opt-out (CAN-SPAM), honor immediate objections under GDPR/PECR legitimate interest, and verify express opt-in requirements where required (e.g., Germany UWG, Canada CASL, Australia Spam Act).
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setComplianceNoteDismissed(true)}
                              className="p-1 text-fg-3 hover:text-fg shrink-0"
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

              {/* 3. Auto-Suppression & Reply Rules (AI reply sorting) (Collapsed) */}
              <details className="sp-accordion rounded-xl border border-tint/[0.08] bg-surface overflow-hidden">
                <summary className="px-4 sm:px-5 py-3.5 cursor-pointer select-none flex flex-wrap items-center justify-between gap-2 sm:gap-3 hover:bg-surface-2 transition-colors">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ChevronRight className="w-4 h-4 text-fg-3 sp-accordion-chevron shrink-0" />
                    <Ban className="w-4 h-4 text-success shrink-0" />
                    <span className="text-xs font-medium text-fg r truncate">
                      Auto-Suppression &amp; Reply Rules
                    </span>
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-success/10 border border-transparent text-success hidden sm:inline">
                      AI sorted
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-fg-2 px-2.5 py-0.5 rounded-md bg-surface-2 border border-tint/[0.08] whitespace-nowrap shrink-0 tabular-nums">
                    {autoSuppressList.length} trigger{autoSuppressList.length === 1 ? '' : 's'} · Blocklist{' '}
                    {currentCampaign.auto_blocklist_on_suppress !== false ? 'On' : 'Off'}
                  </span>
                </summary>

                <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-tint/[0.06] space-y-3">
                  <div className="p-3.5 rounded-lg bg-canvas border border-line space-y-2.5">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-medium text-fg">
                        CRM Outcomes That Auto-Suppress Future Replies
                      </span>
                      <InfoTooltip
                        label="Auto-suppress CRM statuses"
                        content="When someone's reply is sorted into one of the ticked types, their remaining follow-ups are cancelled straight away."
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
                                ? 'bg-surface-2 border-success/45 text-fg'
                                : 'bg-surface border-line text-fg-3 hover:border-tint/[0.16]'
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
                    className="flex items-center justify-between gap-3 cursor-pointer p-3 rounded-lg bg-canvas border border-line hover:border-tint/[0.16] transition-colors"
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
                        ariaLabel="Add people who opt out to your blocklist"
                      />
                      <span className="text-xs font-medium text-fg truncate">
                        Add people who opt out to your blocklist
                      </span>
                      <InfoTooltip
                        label="Add opt-outs to blocklist"
                        content="Adds this person to your workspace blocklist, so none of your campaigns email them again."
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
                    className="flex items-center justify-between gap-3 cursor-pointer p-3 rounded-lg bg-canvas border border-line hover:border-tint/[0.16] transition-colors"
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
                      <span className="text-xs font-medium text-fg truncate">
                        Stop sending leads on auto-reply (OOO)
                      </span>
                      <InfoTooltip
                        label="Stop on auto-reply"
                        content="Stops the remaining follow-ups when the AI spots an out-of-office or other automatic reply."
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
                    className="flex items-center justify-between gap-3 cursor-pointer p-3 rounded-lg bg-canvas border border-line hover:border-tint/[0.16] transition-colors"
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
                      <span className="text-xs font-medium text-fg truncate">
                        Stop outreach across entire company domain on reply
                      </span>
                      <InfoTooltip
                        label="Stop company on reply"
                        content="When one person at a company replies, pauses emails to their colleagues at the same company in this campaign. Personal addresses like gmail.com are not grouped."
                      />
                    </div>
                  </div>
                </div>
              </details>

              {/* 3.5 Unsubscribe & Compliance */}
              <div className="rounded-xl border border-tint/[0.08] bg-surface p-4 sm:p-5 space-y-3.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ShieldCheck className="w-4 h-4 text-brand shrink-0" />
                    <div className="min-w-0">
                      <h3 className="text-xs font-semibold text-fg">
                        Unsubscribe &amp; Compliance
                      </h3>
                      <p className="text-[11px] text-fg-3 mt-0.5">
                        Changes to running campaigns apply to future sends only.
                      </p>
                    </div>
                  </div>
                  {!canEditUnsubscribeSettings && (
                    <span className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-surface-2 border border-line text-fg-3 shrink-0">
                      Read-only
                    </span>
                  )}
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-4 p-3 rounded-lg bg-canvas border border-line">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <label
                          htmlFor="campaign-unsub-header-switch"
                          className="text-xs font-medium text-fg cursor-pointer"
                        >
                          Include RFC 8058 one-click unsubscribe header
                        </label>
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-brand/15 text-brand border border-transparent">
                          Recommended
                        </span>
                      </div>
                      <p
                        id="campaign-unsub-header-desc"
                        className="text-[11px] text-fg-3 leading-relaxed"
                      >
                        Adds List-Unsubscribe and List-Unsubscribe-Post headers expected by Gmail and Yahoo.
                      </p>
                    </div>
                    <Switch
                      id="campaign-unsub-header-switch"
                      checked={currentCampaign.insert_unsubscribe_header !== false}
                      onCheckedChange={(checked) =>
                        handleToggleUnsubscribeSetting('insert_unsubscribe_header', checked)
                      }
                      disabled={
                        !canEditUnsubscribeSettings ||
                        savingUnsubKey === 'insert_unsubscribe_header'
                      }
                      aria-checked={currentCampaign.insert_unsubscribe_header !== false}
                      aria-describedby="campaign-unsub-header-desc"
                      className="shrink-0 mt-0.5"
                    />
                  </div>

                  <div className="flex items-start justify-between gap-4 p-3 rounded-lg bg-canvas border border-line">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <label
                          htmlFor="campaign-unsub-footer-switch"
                          className="text-xs font-medium text-fg cursor-pointer"
                        >
                          Append fallback unsubscribe link when body has none
                        </label>
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-brand/15 text-brand border border-transparent">
                          Recommended
                        </span>
                      </div>
                      <p
                        id="campaign-unsub-footer-desc"
                        className="text-[11px] text-fg-3 leading-relaxed"
                      >
                        Automatically adds a subtle footer link only if your step copy does not already link {'{{unsubscribe_url}}'}.
                      </p>
                    </div>
                    <Switch
                      id="campaign-unsub-footer-switch"
                      checked={currentCampaign.append_unsubscribe_footer !== false}
                      onCheckedChange={(checked) =>
                        handleToggleUnsubscribeSetting('append_unsubscribe_footer', checked)
                      }
                      disabled={
                        !canEditUnsubscribeSettings ||
                        savingUnsubKey === 'append_unsubscribe_footer'
                      }
                      aria-checked={currentCampaign.append_unsubscribe_footer !== false}
                      aria-describedby="campaign-unsub-footer-desc"
                      className="shrink-0 mt-0.5"
                    />
                  </div>
                </div>

                {currentCampaign.insert_unsubscribe_header === false &&
                currentCampaign.append_unsubscribe_footer === false ? (
                  <div className="flex items-start gap-2.5 p-3 rounded-lg border border-transparent bg-warning/10 text-[11px] text-warning leading-relaxed">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      Both one-click header and fallback footer are OFF. Make sure every sequence step includes an inline {'{{unsubscribe_url}}'} link, or bulk sends risk spam complaints and provider blocks.
                    </span>
                  </div>
                ) : currentCampaign.insert_unsubscribe_header === false ? (
                  <div className="flex items-start gap-2.5 p-3 rounded-lg border border-transparent bg-warning/10 text-[11px] text-warning leading-relaxed">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      RFC 8058 one-click unsubscribe header is OFF. Major inbox providers require this header for bulk outreach; disabling it may reduce deliverability.
                    </span>
                  </div>
                ) : null}
              </div>

              {/* 3b. Reply Notifications (Multi-Recipient & Live Resolved Preview) */}
              <CampaignReplyNotificationsCard
                campaignId={currentCampaign.id}
                routingMode={currentCampaign.notification_routing || 'inherit'}
                canEdit={canEditUnsubscribeSettings}
                onRoutingModeChange={(mode) =>
                  setCurrentCampaign((prev) =>
                    prev ? { ...prev, notification_routing: mode } : null
                  )
                }
              />

              {/* 4. Basic Deliverability (Collapsed) */}
              <details className="sp-accordion rounded-xl border border-tint/[0.08] bg-surface overflow-hidden">
                <summary className="px-4 sm:px-5 py-3.5 cursor-pointer select-none flex flex-wrap items-center justify-between gap-2 sm:gap-3 hover:bg-surface-2 transition-colors">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ChevronRight className="w-4 h-4 text-fg-3 sp-accordion-chevron shrink-0" />
                    <Shield className="w-4 h-4 text-success shrink-0" />
                    <span className="text-xs font-medium text-fg r truncate">
                      Basic Deliverability
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-fg-2 px-2.5 py-0.5 rounded-md bg-surface-2 border border-tint/[0.08] whitespace-nowrap shrink-0 tabular-nums">
                    Stop on Reply: {currentCampaign.stop_on_reply ? 'On' : 'Off'} · Opens:{' '}
                    {currentCampaign.track_opens !== false ? 'On' : 'Off'} · Bounce:{' '}
                    {currentCampaign.auto_pause_on_high_bounce !== false ? 'On' : 'Off'}
                  </span>
                </summary>

                <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-tint/[0.06] space-y-2.5">
                  <div
                    onClick={() =>
                      setCurrentCampaign({
                        ...currentCampaign,
                        stop_on_reply: !currentCampaign.stop_on_reply,
                      })
                    }
                    className="flex items-center gap-3 cursor-pointer p-3 rounded-lg bg-canvas border border-line hover:border-tint/[0.16] transition-colors"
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
                    <span className="text-xs font-medium text-fg">
                      Stop sequence on prospect reply (Recommended)
                    </span>
                    <InfoTooltip
                      label="Stop on reply"
                      content="As soon as someone replies, they get no more follow-ups from this campaign."
                    />
                  </div>

                  <div
                    onClick={() =>
                      setCurrentCampaign({
                        ...currentCampaign,
                        include_physical_address: !currentCampaign.include_physical_address,
                      })
                    }
                    className="flex items-center gap-3 cursor-pointer p-3 rounded-lg bg-canvas border border-line hover:border-tint/[0.16] transition-colors"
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
                    <span className="text-xs font-medium text-fg">
                      Include Physical Address Footer (CAN-SPAM)
                    </span>
                    <InfoTooltip
                      label="Physical address footer"
                      content="Adds your business postal address (set in Settings, Account & Profile) and an unsubscribe link to every email. Many countries' anti-spam laws require both."
                    />
                  </div>

                  <div
                    onClick={() =>
                      setCurrentCampaign({
                        ...currentCampaign,
                        track_opens: !(currentCampaign.track_opens !== false),
                      })
                    }
                    className="flex items-center gap-3 cursor-pointer p-3 rounded-lg bg-canvas border border-line hover:border-tint/[0.16] transition-colors"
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
                    <span className="text-xs font-medium text-fg">
                      Track who opens (off is better for reaching the inbox)
                    </span>
                    <InfoTooltip
                      label="Open tracking"
                      content="Adds a tiny invisible image so you can see who opened. Spam filters notice it, and open counts are only a rough guide. New campaigns start with it off."
                    />
                  </div>

                  <div
                    onClick={() =>
                      setCurrentCampaign({
                        ...currentCampaign,
                        track_clicks: !currentCampaign.track_clicks,
                      })
                    }
                    className="flex items-center gap-3 cursor-pointer p-3 rounded-lg bg-canvas border border-line hover:border-tint/[0.16] transition-colors"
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
                    <span className="text-xs font-medium text-fg">
                      Track Link Clicks (Off recommended for Primary Inbox)
                    </span>
                    <InfoTooltip
                      label="Click tracking"
                      content="Routes links through your tracking domain so you can see who clicked. Leaving it off helps first emails reach the main inbox."
                    />
                  </div>

                  <div
                    onClick={() =>
                      setCurrentCampaign({
                        ...currentCampaign,
                        text_only_first_touch: !currentCampaign.text_only_first_touch,
                      })
                    }
                    className="flex items-center gap-3 cursor-pointer p-3 rounded-lg bg-canvas border border-line hover:border-tint/[0.16] transition-colors"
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
                    <span className="text-xs font-medium text-fg">
                      Send the first email as plain text (recommended)
                    </span>
                    <InfoTooltip
                      label="Plain-text first email"
                      content="Your first email goes without images, formatting or tracking, so it looks like a normal one-to-one email. Links still work. Follow-ups are not changed."
                    />
                  </div>

                  <div className="p-3.5 rounded-lg bg-canvas border border-line space-y-3">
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
                      <span className="text-xs font-medium text-fg">
                        Auto-Pause on High Bounce Rate (Recommended)
                      </span>
                      <InfoTooltip
                        label="High bounce guard"
                        content="Pauses the campaign and warns you if too many emails bounce (go to addresses that don't exist). This protects your sending reputation."
                      />
                    </div>

                    {currentCampaign.auto_pause_on_high_bounce !== false && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pl-7 pt-1">
                        <div>
                          <label className="block text-[11px] font-medium text-fg-3 mb-1">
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
                            className="w-full bg-surface-2 border border-line rounded-lg px-3 py-1.5 text-xs text-fg focus:outline-none focus:border-brand font-mono tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-fg-3 mb-1">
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
                            className="w-full bg-surface-2 border border-line rounded-lg px-3 py-1.5 text-xs text-fg focus:outline-none focus:border-brand font-mono tabular-nums"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </details>

              {/* 5. Sending Rules & Provider Matching (Collapsed) */}
              <details className="sp-accordion rounded-xl border border-tint/[0.08] bg-surface overflow-hidden">
                <summary className="px-4 sm:px-5 py-3.5 cursor-pointer select-none flex flex-wrap items-center justify-between gap-2 sm:gap-3 hover:bg-surface-2 transition-colors">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ChevronRight className="w-4 h-4 text-fg-3 sp-accordion-chevron shrink-0" />
                    <Sliders className="w-4 h-4 text-brand shrink-0" />
                    <span className="text-xs font-medium text-fg r truncate">
                      Sending Rules &amp; Provider Matching
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-fg-2 px-2.5 py-0.5 rounded-md bg-surface-2 border border-tint/[0.08] whitespace-nowrap shrink-0 tabular-nums">
                    ESP: {currentCampaign.enable_esp_matching ? 'On' : 'Off'} · Invalid:{' '}
                    {currentCampaign.skip_invalid_leads !== false ? 'Skip' : 'Send'} · Dedup:{' '}
                    {currentCampaign.skip_if_in_other_campaign ? 'On' : 'Off'}
                  </span>
                </summary>

                <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-tint/[0.06] space-y-2.5">
                  <div
                    onClick={() =>
                      setCurrentCampaign({
                        ...currentCampaign,
                        enable_esp_matching: !currentCampaign.enable_esp_matching,
                      })
                    }
                    className="flex items-center gap-3 cursor-pointer p-3 rounded-lg bg-canvas border border-line hover:border-tint/[0.16] transition-colors"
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
                    <span className="text-xs font-medium text-fg">
                      ESP Matching (Route Google &rarr; Google, Microsoft &rarr; Microsoft)
                    </span>
                    <InfoTooltip
                      label="ESP Matching"
                      content="Sends Gmail users from a Google mailbox and Outlook users from a Microsoft mailbox where possible, which tends to land better. Falls back to any mailbox if needed."
                    />
                  </div>

                  <div
                    onClick={() =>
                      setCurrentCampaign({
                        ...currentCampaign,
                        skip_invalid_leads: !(currentCampaign.skip_invalid_leads !== false),
                      })
                    }
                    className="flex items-center gap-3 cursor-pointer p-3 rounded-lg bg-canvas border border-line hover:border-tint/[0.16] transition-colors"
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
                    <span className="text-xs font-medium text-fg">
                      Skip Invalid &amp; Disposable Leads (Recommended)
                    </span>
                    <InfoTooltip
                      label="Skip invalid leads"
                      content="Skips addresses that checked as invalid or as throwaway emails before the first email goes out, to keep bounces low."
                    />
                  </div>

                  <div
                    onClick={() =>
                      setCurrentCampaign({
                        ...currentCampaign,
                        skip_if_in_other_campaign: !currentCampaign.skip_if_in_other_campaign,
                      })
                    }
                    className="flex items-center gap-3 cursor-pointer p-3 rounded-lg bg-canvas border border-line hover:border-tint/[0.16] transition-colors"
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
                    <span className="text-xs font-medium text-fg">
                      Skip Leads Already in Another Campaign
                    </span>
                    <InfoTooltip
                      label="Cross-campaign deduplication"
                      content="Stops the same person being emailed by two of your active campaigns at once."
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
                  className="px-4 py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white text-xs font-medium flex items-center gap-2 transition-colors disabled:opacity-50"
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
              <div className="p-12 text-center text-xs text-fg-3">Loading campaign analytics...</div>
            ) : (
              <>
                {/* Headline metrics: one calm row of tiles, like Instantly's analytics header */}
                {(() => {
                  const m = analyticsData?.metrics || {};
                  const n = (v: any) => Number(v || 0).toLocaleString();
                  const tiles: Array<{ label: string; value: string; sub?: string; tone?: string; help: string }> = [
                    { label: 'Sequence started', value: n(m.total_enrolled), help: 'Leads who received the first email' },
                    { label: 'Sent', value: n(m.total_sent), help: 'Emails sent across all steps' },
                    {
                      label: 'Open rate',
                      value: currentCampaign.track_opens === false && !Number(m.total_opened) ? 'Off' : m.open_rate || '0.0%',
                      sub: currentCampaign.track_opens === false && !Number(m.total_opened) ? undefined : n(m.total_opened),
                      help: currentCampaign.track_opens === false && !Number(m.total_opened) ? 'Open tracking is turned off' : 'Unique opens divided by sent',
                    },
                    {
                      label: 'Click rate',
                      value: currentCampaign.track_clicks ? m.click_rate || '0.0%' : 'Off',
                      sub: currentCampaign.track_clicks ? n(m.total_clicked) : undefined,
                      help: currentCampaign.track_clicks ? 'Unique link clicks divided by sent' : 'Click tracking is turned off',
                    },
                    { label: 'Reply rate', value: m.reply_rate || '0.0%', sub: n(m.total_replied), help: 'Unique replies divided by sent' },
                    { label: 'Positive replies', value: m.positive_reply_rate || '0.0%', sub: n(m.total_positive_replies), help: 'Replies marked Interested or Meeting booked, as a share of replies' },
                    { label: 'Opportunities', value: n(m.opportunities_count), help: 'Leads moved into the pipeline' },
                    {
                      label: 'Bounce rate',
                      value: m.bounce_rate || '0.0%',
                      sub: n(m.total_bounced),
                      tone: parseFloat(String(m.bounce_rate || '0')) >= 3 ? 'text-danger' : undefined,
                      help: 'Bounced emails divided by sent. Above 3% hurts your sending reputation.',
                    },
                  ];
                  return (
                    <div className="border border-line rounded-xl overflow-hidden grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-px bg-line">
                      {tiles.map((tile) => (
                        <ScalePodsTooltip key={tile.label} content={tile.help} side="bottom">
                          <div className="bg-surface px-4 py-3.5 min-w-0">
                            <div className="text-[11.5px] text-fg-3 truncate">{tile.label}</div>
                            <div className="mt-1 flex items-baseline gap-1.5 min-w-0">
                              <span className={`text-xl font-semibold tabular-nums ${tile.tone || 'text-fg'}`}>{tile.value}</span>
                              {tile.sub !== undefined && (
                                <span className="text-[11px] text-fg-3 tabular-nums truncate">{tile.sub}</span>
                              )}
                            </div>
                          </div>
                        </ScalePodsTooltip>
                      ))}
                    </div>
                  );
                })()}

                {/* Performance over the last 14 days: one chart, four series */}
                <div className="bg-surface border border-line rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-fg">Last 14 days</span>
                    <div className="flex items-center gap-3 text-[11px] text-fg-3">
                      {[
                        { k: 'Sent', c: 'rgb(var(--brand))' },
                        { k: 'Opens', c: 'rgb(var(--warning))' },
                        { k: 'Replies', c: 'rgb(var(--success))' },
                        ...(currentCampaign.track_clicks ? [{ k: 'Clicks', c: 'rgb(var(--violet))' }] : []),
                      ].map((s) => (
                        <span key={s.k} className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-sm" style={{ background: s.c }} />
                          {s.k}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="h-56 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={analyticsData?.daily_series || []} margin={{ top: 4, right: 4, left: -18, bottom: 0 }}>
                        <CartesianGrid vertical={false} stroke="rgb(var(--tint) / 0.08)" />
                        <XAxis dataKey="day" stroke="rgb(var(--fg-3))" fontSize={10} tickLine={false} axisLine={false} />
                        <YAxis stroke="rgb(var(--fg-3))" fontSize={10} tickLine={false} axisLine={false} allowDecimals={false} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: 'rgb(var(--surface))',
                            borderColor: 'rgb(var(--tint) / 0.12)',
                            borderRadius: '8px',
                            fontSize: '11px',
                            color: 'rgb(var(--fg))',
                          }}
                        />
                        <Area type="monotone" dataKey="sent" name="Sent" stroke="rgb(var(--brand))" fill="rgb(var(--brand))" fillOpacity={0.1} strokeWidth={2} isAnimationActive={false} />
                        <Area type="monotone" dataKey="opened" name="Opens" stroke="rgb(var(--warning))" fill="rgb(var(--warning))" fillOpacity={0.06} strokeWidth={1.5} isAnimationActive={false} />
                        <Area type="monotone" dataKey="replied" name="Replies" stroke="rgb(var(--success))" fill="rgb(var(--success))" fillOpacity={0.1} strokeWidth={2} isAnimationActive={false} />
                        {currentCampaign.track_clicks && (
                          <Area type="monotone" dataKey="clicked" name="Clicks" stroke="rgb(var(--violet))" fill="rgb(var(--violet))" fillOpacity={0.06} strokeWidth={1.5} isAnimationActive={false} />
                        )}
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Step analytics */}
                <div className="bg-surface border border-line rounded-xl overflow-hidden">
                  <div className="px-4 py-3 border-b border-line flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-fg">Step analytics</h3>
                    <button
                      onClick={() => currentCampaign && fetchAnalytics(currentCampaign.id)}
                      aria-label="Refresh analytics"
                      className="p-1 rounded text-fg-3 hover:text-fg"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isLoadingAnalytics ? 'animate-spin text-brand' : ''}`} />
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="text-fg-3 text-[11.5px] border-b border-line">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Step</th>
                        <th className="px-4 py-2.5 font-medium text-right">Sent</th>
                        <th className="px-4 py-2.5 font-medium text-right">Opened</th>
                        <th className="px-4 py-2.5 font-medium text-right">Replied</th>
                        <th className="px-4 py-2.5 font-medium text-right">Positive</th>
                        <th className="px-4 py-2.5 font-medium text-right">Opportunities</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {(!analyticsData?.step_analytics || analyticsData.step_analytics.length === 0) ? (
                        <tr>
                          <td colSpan={6} className="p-6 text-center text-fg-3">
                            No steps yet
                          </td>
                        </tr>
                      ) : (
                        analyticsData.step_analytics.map((s: any) => {
                          const pct = (a: number) => (s.sent > 0 ? `${((a / s.sent) * 100).toFixed(1)}%` : '0%');
                          const variantRows: any[] = Array.isArray(s.variants) && s.variants.length > 1 ? s.variants : [];
                          const vPct = (a: number, sent: number) => (sent > 0 ? `${((a / sent) * 100).toFixed(1)}%` : '0%');
                          const bestReply = variantRows.length
                            ? Math.max(...variantRows.map((v: any) => (v.sent >= 20 ? v.replied / v.sent : -1)))
                            : -1;
                          return (
                            <Fragment key={s.step_order}>
                            <tr className="hover:bg-surface-2 transition-colors">
                              <td className="px-4 py-2.5 text-fg font-medium">
                                Step {s.step_order}
                                {s.variants_count > 1 && (
                                  <span className="ml-1.5 text-[11px] text-fg-3 font-normal">{s.variants_count} variants</span>
                                )}
                              </td>
                              <td className="px-4 py-2.5 text-right tabular-nums text-fg">{Number(s.sent || 0).toLocaleString()}</td>
                              <td className="px-4 py-2.5 text-right tabular-nums text-fg-2">
                                {Number(s.opened || 0).toLocaleString()} <span className="text-fg-3">· {pct(s.opened || 0)}</span>
                              </td>
                              <td className="px-4 py-2.5 text-right tabular-nums text-fg-2">
                                {Number(s.replied || 0).toLocaleString()} <span className="text-fg-3">· {s.reply_rate || pct(s.replied || 0)}</span>
                              </td>
                              <td className="px-4 py-2.5 text-right tabular-nums text-fg-2">{Number(s.positive_replies || 0).toLocaleString()}</td>
                              <td className="px-4 py-2.5 text-right tabular-nums text-fg-2">{Number(s.opportunities || 0).toLocaleString()}</td>
                            </tr>
                            {variantRows.map((v: any) => {
                              const leads = bestReply > 0 && v.sent >= 20 && v.replied / v.sent === bestReply;
                              return (
                                <tr key={`${s.step_order}-${v.variant_id}`} className="bg-surface-2/40 text-[11.5px]">
                                  <td className="pl-8 pr-4 py-2 text-fg-2">
                                    {v.name}
                                    {leads && (
                                      <span className="ml-1.5 rounded-full bg-success/10 px-1.5 py-0.5 text-[10.5px] font-medium text-success">
                                        Most replies
                                      </span>
                                    )}
                                  </td>
                                  <td className="px-4 py-2 text-right tabular-nums text-fg-2">{Number(v.sent || 0).toLocaleString()}</td>
                                  <td className="px-4 py-2 text-right tabular-nums text-fg-3">
                                    {Number(v.opened || 0).toLocaleString()} · {vPct(v.opened || 0, v.sent || 0)}
                                  </td>
                                  <td className="px-4 py-2 text-right tabular-nums text-fg-3">
                                    {Number(v.replied || 0).toLocaleString()} · {vPct(v.replied || 0, v.sent || 0)}
                                  </td>
                                  <td className="px-4 py-2 text-right tabular-nums text-fg-3">{Number(v.positive_replies || 0).toLocaleString()}</td>
                                  <td className="px-4 py-2 text-right text-fg-4">·</td>
                                </tr>
                              );
                            })}
                            </Fragment>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                  </div>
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
                    <div className="bg-surface border border-line rounded-xl overflow-hidden min-w-0">
                      <button
                        type="button"
                        onClick={() => setBouncePanelOpen((v) => !v)}
                        className="w-full p-4 border-b border-line flex items-center justify-between gap-3 text-left hover:bg-surface-2/60 transition-colors"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-sm font-semibold text-fg truncate">Bounces</span>
                          <span className="text-xs text-fg-3 tabular-nums">
                            {Number(analyticsData?.metrics?.total_bounced || 0).toLocaleString()}
                          </span>
                        </div>
                        <ChevronDown
                          className={`w-4 h-4 text-fg-3 shrink-0 transition-transform ${
                            bouncePanelOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>

                      {bouncePanelOpen && (
                        <div className="p-4 space-y-4 min-w-0">
                          {/* Hard / Soft / Unknown Summary Strip */}
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                            <div className="rounded-lg bg-canvas border border-line p-3 min-w-0">
                              <div className="text-[11.5px] text-fg-3">Total</div>
                              <div className="text-lg font-semibold text-fg tabular-nums mt-0.5">
                                {allBounceEvents.length || analyticsData?.metrics?.total_bounced || 0}
                              </div>
                            </div>
                            <div className="rounded-lg bg-canvas border border-line p-3 min-w-0">
                              <div className="text-[11.5px] text-fg-3">Hard</div>
                              <div className="text-lg font-semibold text-danger tabular-nums mt-0.5">
                                {analyticsData?.metrics?.hard_bounces || 0}
                              </div>
                            </div>
                            <div className="rounded-lg bg-canvas border border-line p-3 min-w-0">
                              <div className="text-[11.5px] text-fg-3">Soft</div>
                              <div className="text-lg font-semibold text-warning tabular-nums mt-0.5">
                                {analyticsData?.metrics?.soft_bounces || 0}
                              </div>
                            </div>
                            <div className="rounded-lg bg-canvas border border-line p-3 min-w-0">
                              <div className="text-[11.5px] text-fg-3">Unknown</div>
                              <div className="text-lg font-semibold text-fg-2 tabular-nums mt-0.5">
                                {analyticsData?.metrics?.unknown_bounces || 0}
                              </div>
                            </div>
                          </div>

                          {/* SMTP Reason Breakdown Cards */}
                          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                            {bounceReasonsList.map((r) => (
                              <div
                                key={r.reason}
                                className="rounded-lg bg-canvas border border-line p-2.5 min-w-0"
                              >
                                <div className="text-[10px] text-fg-3 truncate">
                                  {reasonLabels[r.reason] || r.reason}
                                </div>
                                <div className="mt-1 flex items-baseline justify-between gap-1 tabular-nums">
                                  <span className="text-sm font-semibold text-fg">{r.count}</span>
                                  <span className="text-[10px] text-fg-3">{r.percentage}%</span>
                                </div>
                              </div>
                            ))}
                          </div>

                          {/* Search, Type Filter & CSV Export */}
                          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                              <div className="relative flex-1 min-w-[180px] max-w-xs">
                                <Search className="w-3.5 h-3.5 text-fg-3 absolute left-3 top-1/2 -translate-y-1/2" />
                                <input
                                  type="text"
                                  value={bounceSearch}
                                  onChange={(e) => setBounceSearch(e.target.value)}
                                  placeholder="Search lead, inbox, SMTP code..."
                                  className="w-full pl-9 pr-3 py-1.5 rounded-lg bg-canvas border border-line text-xs text-fg placeholder-fg-3 focus:outline-none focus:border-brand"
                                />
                              </div>
                              <select
                                value={bounceTypeFilter}
                                onChange={(e) => setBounceTypeFilter(e.target.value as any)}
                                aria-label="Filter bounce type"
                                className="min-w-0 truncate pr-8 pl-3 py-1.5 rounded-lg bg-canvas border border-line text-xs text-fg focus:outline-none focus:border-brand"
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
                              className="px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-tint/[0.06] border border-line text-xs font-medium text-fg inline-flex items-center gap-1.5 disabled:opacity-40"
                            >
                              <FileSpreadsheet className="w-3.5 h-3.5 text-fg-3" />
                              <span>Export CSV</span>
                            </button>
                          </div>

                          {/* Bounce Event Table */}
                          <div className="w-full max-w-full overflow-x-auto rounded-lg border border-line bg-canvas">
                            <table className="w-full text-left text-xs">
                              <thead className="bg-surface-2 text-fg-3 text-[11.5px] r border-b border-line">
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
                              <tbody className="divide-y divide-tint/[0.06]">
                                {filteredBounces.length === 0 ? (
                                  <tr>
                                    <td colSpan={8} className="p-6 text-center text-fg-3">
                                      No bounce events recorded for this campaign
                                    </td>
                                  </tr>
                                ) : (
                                  filteredBounces.map((ev) => (
                                    <tr key={ev.id} className="hover:bg-surface-2/50">
                                      <td className="p-2.5 font-mono text-[11px] text-fg-3 whitespace-nowrap tabular-nums">
                                        {String(ev.occurred_at).slice(0, 16).replace('T', ' ')}
                                      </td>
                                      <td className="p-2.5 text-fg whitespace-nowrap">{ev.lead_email}</td>
                                      <td className="p-2.5 text-fg-3 whitespace-nowrap">{ev.sender_email || '—'}</td>
                                      <td className="p-2.5 font-mono text-fg-2 tabular-nums">S{ev.step_order || 1}</td>
                                      <td className="p-2.5 whitespace-nowrap">
                                        <span
                                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono uppercase ${
                                            ev.bounce_type === 'hard'
                                              ? 'bg-danger/10 text-danger border border-transparent'
                                              : ev.bounce_type === 'soft'
                                              ? 'bg-warning/10 text-warning border border-transparent'
                                              : 'bg-surface-3 text-fg-2 border border-line'
                                          }`}
                                        >
                                          {ev.bounce_type}
                                        </span>
                                      </td>
                                      <td className="p-2.5 text-fg-2 whitespace-nowrap">
                                        {reasonLabels[ev.bounce_reason] || ev.bounce_reason}
                                      </td>
                                      <td className="p-2.5 font-mono text-fg-2 whitespace-nowrap tabular-nums">
                                        {ev.smtp_code || '—'}
                                      </td>
                                      <td className="p-2.5 text-fg-3 max-w-xs truncate" title={ev.detail || ''}>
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

          const previewLeadForRender = {
            ...selectedPreviewLead,
            custom_variables: {
              ...('custom_variables' in selectedPreviewLead && selectedPreviewLead.custom_variables
                ? selectedPreviewLead.custom_variables
                : {}),
              unsubscribe_url: '__SP_UNSUB_VAR__',
            },
          };
          const renderedSubject = renderTemplatePreview(
            currentVariant.subject,
            previewLeadForRender,
            selectedPreviewSender
          );
          const renderedBodyWithToken = renderTemplatePreview(
            currentVariant.body,
            previewLeadForRender,
            selectedPreviewSender
          ).replace(/__SP_UNSUB_VAR__/g, '{{unsubscribe_url}}');

          return (
          <div className="fixed inset-0 z-50 overflow-y-auto flex items-start sm:items-center justify-center p-4 sm:p-6 bg-scrim">
            <div className="bg-surface border border-tint/[0.12] rounded-2xl w-full max-w-2xl max-h-[calc(100dvh-2rem)] overflow-y-auto p-5 shadow-2xl space-y-4 animate-modal-enter min-w-0">
              <div className="flex items-center justify-between gap-3 pb-3 border-b border-tint/[0.08]">
                <div className="flex items-center gap-2 min-w-0">
                  <Eye className="w-4 h-4 text-brand shrink-0" />
                  <h3 className="text-sm font-semibold text-fg truncate">
                    Email Render Preview
                  </h3>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setPreviewRollCounter((c) => c + 1)}
                    className="px-2.5 py-1 rounded-lg bg-surface-2 border border-tint/[0.08] hover:border-tint/[0.16] text-fg hover:text-fg text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Dice5 className="w-3.5 h-3.5 text-brand" />
                    <span>Re-roll Spintax</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewModalOpen(false)}
                    className="p-1.5 rounded-lg text-fg-3 hover:text-fg hover:bg-tint/[0.06] transition-colors"
                    aria-label="Close preview"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1 min-w-0">
                  <label className="text-[11px] text-fg-3 block">Preview Lead</label>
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
                  <label className="text-[11px] text-fg-3 block">Sending Account</label>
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
              <div className="rounded-xl bg-canvas border border-tint/[0.08] overflow-hidden">
                {/* Envelope Header */}
                <div className="px-4 py-3 bg-surface-2/70 border-b border-tint/[0.08] space-y-1.5 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-fg-3 w-14 shrink-0">From</span>
                    <span className="text-fg truncate font-medium">
                      {selectedPreviewSender
                        ? `${selectedPreviewSender.sender_first_name || selectedPreviewSender.display_name || 'Sender'} <${selectedPreviewSender.email}>`
                        : 'Default Sender <outreach@domain.com>'}
                    </span>
                    <span className="ml-auto px-2 py-0.5 rounded-full text-[10px] bg-tint/[0.05] border border-tint/[0.08] text-fg-3 shrink-0">
                      {selectedPreviewSender?.signature_html ? 'Signature active' : 'Auto fallback'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-fg-3 w-14 shrink-0">To</span>
                    <span className="text-fg-2 truncate">
                      {selectedPreviewLead.first_name || 'Alex'} &lt;{selectedPreviewLead.email || 'alex@acme.com'}&gt;
                    </span>
                  </div>
                  <div className="flex items-center gap-2 min-w-0 pt-1 border-t border-tint/[0.06]">
                    <span className="text-fg-3 w-14 shrink-0">Subject</span>
                    <span className="text-fg font-semibold truncate">
                      {renderedSubject || '(No subject)'}
                    </span>
                    <span
                      className={`ml-auto px-2 py-0.5 rounded-full text-[10px] font-medium border shrink-0 tabular-nums ${
                        currentCampaign.insert_unsubscribe_header !== false
                          ? 'bg-success/10 border-transparent text-success'
                          : 'bg-tint/[0.04] border-line text-fg-3'
                      }`}
                    >
                      One-click header:{' '}
                      {currentCampaign.insert_unsubscribe_header !== false ? 'On' : 'Off'}
                    </span>
                  </div>
                </div>

                {/* Proportional Message Body */}
                <div className="p-5 bg-surface text-[13px] text-fg font-sans leading-relaxed min-h-[160px] max-h-[300px] overflow-y-auto space-y-2.5">
                  {renderNonClickablePreviewSegments(renderedBodyWithToken, {
                    first_name: selectedPreviewLead.first_name || 'Alex',
                    last_name: selectedPreviewLead.last_name || 'Rider',
                    company: selectedPreviewLead.company || 'Acme Global',
                    email: selectedPreviewLead.email || 'alex@acmeglobal.com',
                    sender_first_name:
                      selectedPreviewSender?.sender_first_name ||
                      selectedPreviewSender?.display_name ||
                      'Sam',
                    sender_name: selectedPreviewSender?.display_name || 'Sam Taylor',
                  })}
                  {currentCampaign.insert_unsubscribe_header !== false &&
                    currentCampaign.append_unsubscribe_footer !== false &&
                    !hasUnsubscribeLink(currentVariant.body) && (
                      <div className="mt-3 pt-2.5 border-t border-line text-[11px] text-fg-3">
                        {FALLBACK_UNSUBSCRIBE_FOOTER_PREFIX}
                        <span className="underline underline-offset-2 text-fg-2 cursor-default">
                          {FALLBACK_UNSUBSCRIBE_FOOTER_LINK_TEXT}
                        </span>
                        .
                      </div>
                    )}
                </div>
              </div>

              {/* Send Test Email Bar */}
              <div className="rounded-xl border border-line bg-canvas p-3 space-y-2">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <input
                    type="email"
                    value={testSendEmail}
                    disabled={!canEditUnsubscribeSettings}
                    onChange={(e) => {
                      setTestSendEmail(e.target.value);
                      if (testSendFeedback) setTestSendFeedback(null);
                    }}
                    placeholder="you@yourdomain.com"
                    aria-label="Test email recipient address"
                    className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-surface border border-line text-xs text-fg placeholder:text-fg-4 focus:outline-none focus:border-brand disabled:opacity-50"
                  />
                  <button
                    type="button"
                    onClick={() => handleSendTestEmail(selectedPreviewSender?.id)}
                    disabled={!canEditUnsubscribeSettings || isSendingTest || !testSendEmail.trim()}
                    className="h-8 px-3 rounded-lg bg-brand-solid hover:bg-brand-solid-hover disabled:opacity-50 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors shrink-0"
                  >
                    {isSendingTest ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    <span>{isSendingTest ? 'Sending...' : 'Send Test Email'}</span>
                  </button>
                </div>
                <p className="text-[11px] text-fg-3">
                  Note: Test emails can only be sent to your account email or verified workspace members (max 15/min, 50/day), and won&apos;t trigger real lead suppression.
                </p>
                {testSendFeedback && (
                  <p
                    className={`text-[11px] ${
                      testSendFeedback.kind === 'success' ? 'text-success' : 'text-danger'
                    }`}
                  >
                    {testSendFeedback.text}
                  </p>
                )}
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setPreviewModalOpen(false);
                    setTestSendFeedback(null);
                  }}
                  className="px-4 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-fg text-xs font-medium hover:bg-tint/[0.06] transition-colors"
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
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-scrim">
            <div className="bg-surface border border-line rounded-2xl w-full max-w-lg p-5 shadow-2xl space-y-4 animate-modal-enter max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between pb-3 border-b border-line">
                <div>
                  <h3 className="text-xs font-medium text-fg r flex items-center gap-2">
                    <Pencil className="w-3.5 h-3.5 text-brand" />
                    <span>Edit Customer Details</span>
                  </h3>
                  <p className="text-[11px] text-fg-3 mt-0.5 font-mono">
                    {editingLead.email}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingLead(null)}
                  className="p-1.5 rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveEditedLead} className="space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-fg-3 mb-1">
                      First Name
                    </label>
                    <input
                      type="text"
                      value={editLeadForm.first_name} maxLength={MAX.personName}
                      onChange={(e) =>
                        setEditLeadForm({ ...editLeadForm, first_name: e.target.value })
                      }
                      className="w-full bg-surface-2 border border-line rounded-lg px-3 py-2 text-xs text-fg focus:outline-none focus:border-brand"
                      placeholder="First name"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-fg-3 mb-1">
                      Last Name
                    </label>
                    <input
                      type="text"
                      value={editLeadForm.last_name} maxLength={MAX.personName}
                      onChange={(e) =>
                        setEditLeadForm({ ...editLeadForm, last_name: e.target.value })
                      }
                      className="w-full bg-surface-2 border border-line rounded-lg px-3 py-2 text-xs text-fg focus:outline-none focus:border-brand"
                      placeholder="Last name"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-fg-3 mb-1">
                    Email Address <span className="text-danger">*</span>
                  </label>
                  <input
                    type="email"
                    required
                    value={editLeadForm.email}
                    onChange={(e) =>
                      setEditLeadForm({ ...editLeadForm, email: e.target.value })
                    }
                    className="w-full bg-surface-2 border border-line rounded-lg px-3 py-2 text-xs text-fg font-mono focus:outline-none focus:border-brand"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-fg-3 mb-1">
                      Company
                    </label>
                    <input
                      type="text"
                      value={editLeadForm.company}
                      onChange={(e) =>
                        setEditLeadForm({ ...editLeadForm, company: e.target.value })
                      }
                      className="w-full bg-surface-2 border border-line rounded-lg px-3 py-2 text-xs text-fg focus:outline-none focus:border-brand"
                      placeholder="Acme Corp"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-fg-3 mb-1">
                      Job Title
                    </label>
                    <input
                      type="text"
                      value={editLeadForm.job_title} maxLength={MAX.title}
                      onChange={(e) =>
                        setEditLeadForm({ ...editLeadForm, job_title: e.target.value })
                      }
                      className="w-full bg-surface-2 border border-line rounded-lg px-3 py-2 text-xs text-fg focus:outline-none focus:border-brand"
                      placeholder="VP of Sales"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-fg-3 mb-1">
                      Phone
                    </label>
                    <input
                      type="text"
                      value={editLeadForm.phone}
                      onChange={(e) =>
                        setEditLeadForm({ ...editLeadForm, phone: e.target.value })
                      }
                      className="w-full bg-surface-2 border border-line rounded-lg px-3 py-2 text-xs text-fg font-mono focus:outline-none focus:border-brand"
                      placeholder="+1 555-0100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-fg-3 mb-1">
                      Website
                    </label>
                    <input
                      type="text"
                      value={editLeadForm.website}
                      onChange={(e) =>
                        setEditLeadForm({ ...editLeadForm, website: e.target.value })
                      }
                      className="w-full bg-surface-2 border border-line rounded-lg px-3 py-2 text-xs text-fg font-mono focus:outline-none focus:border-brand"
                      placeholder="https://company.com"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-fg-3 mb-1">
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
                    <label className="block text-[11px] font-medium text-fg-3 mb-1">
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
                  <label className="block text-[11px] font-medium text-fg-3 mb-1">
                    Customer / CRM Notes
                  </label>
                  <textarea
                    rows={2}
                    value={editLeadForm.crm_notes}
                    onChange={(e) =>
                      setEditLeadForm({ ...editLeadForm, crm_notes: e.target.value })
                    }
                    className="w-full bg-surface-2 border border-line rounded-lg p-2.5 text-xs text-fg focus:outline-none focus:border-brand resize-none"
                    placeholder="Notes about this customer or prospect..."
                  />
                </div>

                <div className="pt-2 border-t border-line flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingLead(null)}
                    className="px-3.5 py-1.5 rounded-lg bg-surface-2 border border-line text-xs text-fg-2 hover:text-fg transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingLead}
                    className="px-4 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50"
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
        {confirmDialog}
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
              ? 'bg-surface border-success/40 text-success'
              : 'bg-surface border-danger/40 text-danger'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-danger shrink-0" />
          )}
          <span>{toast.message}</span>
          <button
            onClick={() => setToast(null)}
            className="text-fg-3 hover:text-fg ml-2"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Top Header & Actions Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-fg tracking-tight">Campaigns</h2>
          <p className="text-xs text-fg-3 mt-0.5">
            Write a series of emails, choose who gets them and when, and the app sends them for you.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={fetchCampaigns}
            className="p-2 rounded-lg bg-surface border border-line text-fg-3 hover:text-fg hover:border-line transition-colors"
            title="Refresh campaigns"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-brand' : ''}`} />
          </button>

          <button
            data-guide="email-create-campaign"
            onClick={() => setIsCreateModalOpen(true)}
            className="px-3.5 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white text-xs font-medium flex items-center gap-1.5 shadow-sm transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Create campaign</span>
          </button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto min-w-0">
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-fg-3 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search campaigns..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-surface border border-line rounded-lg pl-8 pr-3 py-1.5 text-xs text-fg placeholder-fg-3 focus:outline-none focus:border-brand"
            />
          </div>

          {/* Icon-Coded Status Filter Popover */}
          <Popover open={campaignStatusPopoverOpen} onOpenChange={setCampaignStatusPopoverOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className={`px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                  statusFilter !== 'all'
                    ? 'bg-brand/15 border-transparent text-brand'
                    : 'bg-surface border-line hover:border-tint/[0.16] text-fg-2'
                }`}
              >
                <ListFilter className="w-3.5 h-3.5" />
                <span className="capitalize">
                  {statusFilter === 'all' ? 'All statuses' : statusFilter}
                </span>
                <ChevronDown className="w-3 h-3 text-fg-3" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" sideOffset={6} className="w-52 p-1.5 space-y-0.5">
              {[
                { value: 'all', label: 'All statuses', icon: ListFilter, color: 'text-fg-3' },
                { value: 'active', label: 'Active', icon: Play, color: 'text-success' },
                { value: 'paused', label: 'Paused', icon: Pause, color: 'text-warning' },
                { value: 'draft', label: 'Draft', icon: FileEdit, color: 'text-fg-3' },
                { value: 'completed', label: 'Completed', icon: CheckCircle2, color: 'text-brand' },
                { value: 'error', label: 'Error', icon: AlertCircle, color: 'text-danger' },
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
                      active ? 'bg-brand/15 text-fg font-medium' : 'text-fg-2 hover:bg-surface-2'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Icon className={`w-3.5 h-3.5 ${opt.color}`} />
                      <span>{opt.label}</span>
                    </span>
                    {active && <Check className="w-3.5 h-3.5 text-brand" />}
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
                className="px-3 py-1.5 rounded-lg bg-surface border border-line hover:border-tint/[0.16] text-xs font-medium text-fg-2 inline-flex items-center gap-1.5 transition-colors"
              >
                <ArrowUpDown className="w-3.5 h-3.5 text-fg-3" />
                <span>
                  {campaignSort === 'newest'
                    ? 'Newest'
                    : campaignSort === 'oldest'
                    ? 'Oldest'
                    : campaignSort === 'name_asc'
                    ? 'Name A → Z'
                    : campaignSort === 'highest_sent'
                    ? 'Most sent'
                    : 'Most replies'}
                </span>
                <ChevronDown className="w-3 h-3 text-fg-3" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" sideOffset={6} className="w-52 p-1.5 space-y-0.5">
              {[
                { value: 'newest', label: 'Newest first' },
                { value: 'oldest', label: 'Oldest first' },
                { value: 'name_asc', label: 'Name (A → Z)' },
                { value: 'highest_sent', label: 'Most sent' },
                { value: 'highest_reply', label: 'Most replies' },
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
                      active ? 'bg-brand/15 text-fg font-medium' : 'text-fg-2 hover:bg-surface-2'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {active && <Check className="w-3.5 h-3.5 text-brand" />}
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
              className="px-2.5 py-1.5 rounded-lg text-xs text-fg-3 hover:text-fg inline-flex items-center gap-1 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
              <span>Clear filters</span>
            </button>
          )}
        </div>

        <div className="text-xs text-fg-3 tabular-nums shrink-0">
          {filteredCampaigns.length} campaign{filteredCampaigns.length === 1 ? '' : 's'}
        </div>
      </div>

      {/* Campaigns Table */}
      <div className="bg-surface border border-line rounded-xl overflow-hidden">
        {isLoading ? (
          <div className="py-16 flex flex-col items-center justify-center">
            <ScalePodsOrbitalLoader size="md" label="Loading campaigns..." className="text-brand" />
          </div>
        ) : filteredCampaigns.length === 0 ? (
          <div className="py-16 text-center space-y-3">
            {!searchQuery && statusFilter === 'all' ? (
              <div className="flex justify-center">
                <ScalePodsHeroReveal sizeClass="text-xl" iconSizeClass="w-6 h-6" />
              </div>
            ) : (
              <ScalePodsEmptyEmblem size={48} icon={<Send className="w-5 h-5 text-fg-2" />} />
            )}
            <h3 className="text-sm font-medium text-fg">No campaigns found</h3>
            <p className="text-xs text-fg-3 max-w-sm mx-auto">
              {searchQuery || statusFilter !== 'all'
                ? 'Nothing matches your search or filter.'
                : 'Create your first campaign to start sending.'}
            </p>
            {!searchQuery && statusFilter === 'all' && (
              <button
                onClick={() => setIsCreateModalOpen(true)}
                className="mt-2 px-3.5 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create campaign</span>
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line bg-surface">
                  <th className="py-2.5 px-4 text-xs font-medium text-fg-3 whitespace-nowrap">
                    Name
                  </th>
                  <th className="py-2.5 px-4 text-xs font-medium text-fg-3 whitespace-nowrap">
                    Status
                  </th>
                  <th className="py-2.5 px-4 text-xs font-medium text-fg-3 whitespace-nowrap min-w-[140px]">
                    Progress
                  </th>
                  <th className="py-2.5 px-4 text-xs font-medium text-fg-3 whitespace-nowrap text-right">
                    Sent
                  </th>
                  <th className="py-2.5 px-4 text-xs font-medium text-fg-3 whitespace-nowrap text-right">
                    Opened
                  </th>
                  <th className="py-2.5 px-4 text-xs font-medium text-fg-3 whitespace-nowrap text-right">
                    Clicked
                  </th>
                  <th className="py-2.5 px-4 text-xs font-medium text-fg-3 whitespace-nowrap text-right">
                    Replied
                  </th>
                  <th className="py-2.5 px-4 text-xs font-medium text-fg-3 whitespace-nowrap text-right">
                    In pipeline
                  </th>
                  <th className="py-2.5 px-4 text-xs font-medium text-fg-3 whitespace-nowrap">
                    Inboxes
                  </th>
                  <th className="py-2.5 px-4 text-xs font-medium text-fg-3 whitespace-nowrap text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredCampaigns.map((camp) => {
                  const pct = Math.min(100, Math.max(0, camp.progress_pct ?? 0));
                  const totalLeads = camp.leads_count ?? 0;
                  const completedLeads = camp.completed_leads ?? 0;
                  return (
                  <tr
                    key={camp.id}
                    onClick={() => setSelectedCampaignId(camp.id)}
                    className="hover:bg-surface-2 cursor-pointer transition-colors group"
                  >
                    <td className="py-3.5 px-4 max-w-[300px]">
                      <div className="flex items-center gap-2.5">
                        <CampaignIcon seed={camp.id} size={32} />
                        <div className="min-w-0">
                          <div className="font-medium text-xs text-fg group-hover:text-brand transition-colors truncate">
                            {camp.name}
                          </div>
                          <div className="text-[11px] text-fg-3 mt-0.5 truncate">
                            {camp.steps_count || 1} email step{(camp.steps_count || 1) === 1 ? '' : 's'} · {new Date(camp.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="py-3.5 px-4">
                      <span className="inline-flex items-center gap-1.5 text-xs text-fg-2">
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
                        <span className={`capitalize ${camp.pause_reason ? 'text-danger' : ''}`} title={camp.pause_reason || undefined}>{camp.pause_reason ? 'Stopped' : camp.status}</span>
                      </span>
                    </td>

                    <td className="py-3.5 px-4 min-w-[140px]">
                      <div className="flex items-center gap-2 tabular-nums">
                        <span className="text-xs text-fg w-9 shrink-0">
                          {pct}%
                        </span>
                        <div className="flex-1 h-1.5 rounded-full bg-surface-3 overflow-hidden min-w-[64px]">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${
                              pct >= 100 ? 'bg-success' : 'bg-brand'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                      <div className="text-[11px] text-fg-3 mt-0.5 tabular-nums">
                        {completedLeads} / {totalLeads} leads
                      </div>
                    </td>

                    <td className="py-3.5 px-4 text-right tabular-nums text-xs text-fg">
                      {(camp.sent_count || 0).toLocaleString()}
                    </td>

                    {[camp.open_rate, camp.click_rate, camp.reply_rate].map((rate, i) => (
                      <td key={i} className="py-3.5 px-4 text-right tabular-nums text-xs text-fg-2">
                        {i === 0 && camp.track_opens === false && !camp.open_count
                          ? 'Off'
                          : camp.sent_count ? `${(rate || 0).toFixed(1)}%` : '—'}
                      </td>
                    ))}

                    <td className="py-3.5 px-4 text-right tabular-nums text-xs text-fg-2">
                      {camp.opportunities_count || 0}
                    </td>

                    <td className="py-3.5 px-4 whitespace-nowrap text-xs">
                      {camp.assigned_inboxes_count ? (
                        <span className="text-fg-2">{camp.assigned_inboxes_count} inbox{camp.assigned_inboxes_count === 1 ? '' : 'es'}</span>
                      ) : (
                        <span className="text-warning" title="Open the campaign and pick an inbox to send from.">None picked</span>
                      )}
                    </td>

                    <td className="py-3.5 px-4 text-right">
                      <div className="flex items-center justify-end gap-2" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={(e) => handleToggleStatus(camp, e)}
                          className="shrink-0 p-1.5 rounded-lg text-fg-3 hover:text-fg hover:bg-tint/[0.07] transition-colors"
                          title={camp.status === 'active' ? 'Pause' : 'Start'}
                        >
                          {camp.status === 'active' ? (
                            <Pause className="w-3.5 h-3.5" />
                          ) : (
                            <Play className="w-3.5 h-3.5" />
                          )}
                        </button>

                        <button
                          onClick={() => setSelectedCampaignId(camp.id)}
                          className="px-2 py-1 rounded-lg text-xs text-fg-2 hover:text-fg hover:bg-tint/[0.07] transition-colors"
                        >
                          Edit
                        </button>

                        <button
                          onClick={(e) => handleDeleteCampaign(camp.id, camp.name, e)}
                          className="shrink-0 p-1.5 rounded-lg text-fg-3 hover:text-danger hover:bg-tint/[0.07] transition-colors"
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
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-scrim">
          <div className="bg-surface border border-line rounded-xl w-full max-w-md p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-line">
              <h3 className="text-sm font-semibold text-fg">
                New campaign
              </h3>
              <button
                onClick={() => setIsCreateModalOpen(false)}
                className="p-1 rounded text-fg-3 hover:text-fg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateCampaign} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-fg-3 mb-1.5">
                  Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="For example: Founders, January"
                  value={newCampaignName} maxLength={MAX.name}
                  onChange={(e) => setNewCampaignName(e.target.value)}
                  className="w-full bg-canvas border border-line rounded-lg px-3 py-2 text-xs text-fg focus:outline-none focus:border-brand"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-fg-3 mb-1.5">
                  Time zone
                </label>
                <TimezonePicker
                  value={newCampaignTimezone}
                  onValueChange={(val) => setNewCampaignTimezone(val)}
                  ariaLabel="Time zone"
                />
                <p className="text-[11px] text-fg-3 mt-1.5">
                  Sends Monday to Friday, 9 AM to 5 PM in this time zone. You can change that next.
                </p>
              </div>

              <div className="flex items-start justify-between gap-4 p-3 rounded-lg bg-canvas border border-line">
                <div className="min-w-0 space-y-1">
                  <label htmlFor="new-campaign-lead-timezone" className="text-xs font-medium text-fg cursor-pointer">
                    Send in each lead&apos;s local time
                  </label>
                  <p className="text-[11px] text-fg-3 leading-relaxed">
                    Uses each lead&apos;s timezone, city, state or country. Leads with no location use the timezone above.
                  </p>
                </div>
                <Switch
                  id="new-campaign-lead-timezone"
                  checked={newCampaignLeadTimezone}
                  onCheckedChange={setNewCampaignLeadTimezone}
                  className="shrink-0 mt-0.5"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="px-3.5 py-1.5 rounded-lg bg-canvas border border-line text-xs text-fg-3 hover:text-fg"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={isCreatingCampaign}
                  className="px-4 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white text-xs font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  {isCreatingCampaign && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>Create</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {confirmDialog}
    </div>
  );
}
