'use client';

import { escapeCsvCell } from '@/lib/email/csv-cell';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { dealIdleDays, isDealStale, staleExplanation } from '@/lib/email/crm-staleness';
import { createPortal } from 'react-dom';
import {
  Briefcase,
  Plus,
  Search,
  RefreshCw,
  DollarSign,
  Trophy,
  CheckSquare,
  LayoutGrid,
  List,
  X,
  Calendar,
  Building2,
  Mail,
  User,
  Trash2,
  Check,
  Clock,
  ExternalLink,
  MessageSquarePlus,
  Users,
  ArrowUpDown,
  Filter,
  Send,
  TrendingUp,
  AlertCircle,
  Download,
  Ban,
  Megaphone,
  Phone,
} from 'lucide-react';
import { FaWhatsapp } from 'react-icons/fa';

import { ConfirmDialog, CardGridSkeleton, TableSkeleton, PlanFeatureGateCard, Checkbox, InfoHoverCard } from '@/components/email/ui';
import { ContactDrawer } from '@/components/email/ContactDrawer';
import { cachedFetchJson, invalidateClientCache } from '@/lib/email/client-cache';
import { weightedForecastExplanation, MAX_DEAL_VALUE_CENTS, resolveWinChances, type WinChancePercents } from '@/lib/email/crm-pipeline';
import { MAX } from '@/lib/validation/limits';
import { FieldSelect } from '@/components/email/ui/FieldSelect';
import { DateField } from '@/components/whatsapp/date-field';
import { Switch } from '@/components/ui/switch';
import { ChannelBadge, WhatsAppMessage } from '@/components/crm/channel-parts';
import { contactLabel, dealTitle, emailThreadHref, matchesContact, whatsappChatHref, type DealChannel } from '@/lib/crm/shared';
import type { CrmWhatsAppMessage } from '@/lib/crm/server';

interface CrmDeal {
  id: string;
  workspace_id: string;
  lead_id: string | null;
  campaign_lead_id: string | null;
  thread_key: string | null;
  title: string;
  company: string | null;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone?: string | null;
  channel?: DealChannel | null;
  stage: string;
  value_cents: number;
  currency: string;
  expected_close_date: string | null;
  notes: string | null;
  lost_reason: string | null;
  open_tasks_count?: number;
  created_at: string;
  updated_at: string;
}

interface CrmTask {
  id: string;
  deal_id: string;
  deal_title?: string;
  contact_email?: string | null;
  contact_phone?: string | null;
  title: string;
  due_at: string | null;
  completed: boolean;
  completed_at: string | null;
  created_at: string;
}

interface CrmActivity {
  id: string;
  activity_type: string;
  summary: string;
  created_at: string;
}

interface CrmMessage {
  id: string;
  direction: 'inbound' | 'outbound';
  from_email: string;
  to_email: string;
  subject: string | null;
  body_text: string | null;
  received_at: string;
  detected_intent: string | null;
}

interface CrmLeadRow {
  id: string;
  email: string | null;
  campaign_names?: string[];
  channels?: DealChannel[];
  first_name: string | null;
  last_name: string | null;
  company: string | null;
  job_title: string | null;
  phone: string | null;
  location: string | null;
  linkedin_url: string | null;
  website: string | null;
  verification_status: string;
  esp_type: string;
  buyer_role?: string | null;
  icp_fit_score?: number | null;
  assigned_to_user_id?: string | null;
  campaign_lead_id: string | null;
  campaign_status: string | null;
  crm_status: string;
  campaign_name: string | null;
  created_at?: string;
}

interface CompanyPerson {
  id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  job_title: string | null;
}

const PIPELINE_STAGES = [
  { id: 'interested', label: 'Interested', accent: 'border-transparent text-brand bg-brand/10', bar: 'bg-brand' },
  { id: 'meeting_booked', label: 'Meeting Booked', accent: 'border-transparent text-brand bg-brand/10', bar: 'bg-indigo-500' },
  { id: 'meeting_completed', label: 'Meeting Done', accent: 'border-transparent text-brand bg-brand/10', bar: 'bg-cyan-500' },
  { id: 'proposal_sent', label: 'Proposal Sent', accent: 'border-transparent text-warning bg-warning/10', bar: 'bg-amber-500' },
  { id: 'won', label: 'Won', accent: 'border-transparent text-success bg-success/10', bar: 'bg-emerald-500' },
  { id: 'lost', label: 'Lost', accent: 'border-transparent text-danger bg-danger/10', bar: 'bg-rose-500' },
] as const;

function formatCurrency(cents: number): string {
  return `$${Math.round((cents || 0) / 100).toLocaleString()}`;
}

/** Click the value on a deal card to type a new one. Enter saves, Escape cancels. */
function QuickDealValue({
  valueCents,
  onSave,
}: {
  valueCents: number;
  onSave: (cents: number) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = (e: React.MouseEvent) => {
    e.stopPropagation();
    setDraft(valueCents > 0 ? String(Math.round(valueCents / 100)) : '');
    setError(null);
    setEditing(true);
  };

  const commit = async () => {
    const cleaned = draft.replace(/[$,\s]/g, '');
    if (cleaned === '') {
      setEditing(false);
      return;
    }
    const dollars = Number(cleaned);
    const cents = Math.round(dollars * 100);
    if (!Number.isFinite(dollars) || cents < 0 || cents > MAX_DEAL_VALUE_CENTS) {
      setError('Enter an amount like 5000');
      return;
    }
    if (cents === valueCents) {
      setEditing(false);
      return;
    }
    setSaving(true);
    const ok = await onSave(cents);
    setSaving(false);
    if (ok) setEditing(false);
  };

  if (!editing) {
    return (
      <button
        type="button"
        onClick={start}
        title={valueCents > 0 ? 'Click to change the deal value' : 'Click to add what this deal is worth'}
        className={`font-mono font-semibold tabular-nums rounded px-1 -mx-1 hover:bg-tint/[0.06] ${
          valueCents > 0 ? 'text-success' : 'text-fg-3 underline decoration-dotted underline-offset-2'
        }`}
      >
        {valueCents > 0 ? formatCurrency(valueCents) : '+ Add value'}
      </button>
    );
  }

  return (
    <span className="inline-flex flex-col" onClick={(e) => e.stopPropagation()}>
      <span className="inline-flex items-center gap-1">
        <span className="text-fg-3">$</span>
        <input
          autoFocus
          inputMode="decimal"
          aria-label="Deal value in dollars"
          value={draft}
          disabled={saving}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') setEditing(false);
          }}
          onBlur={commit}
          className="w-20 px-1 py-0.5 rounded bg-surface border border-brand/50 text-[11px] font-mono text-fg focus:outline-none"
        />
      </span>
      {error && <span className="text-[10px] text-danger">{error}</span>}
    </span>
  );
}

export function SupabaseCrmView({ openLeadId = null, openDealId = null }: { openLeadId?: string | null; openDealId?: string | null } = {}) {
  const [crmSubTab, setCrmSubTab] = useState<'opportunities' | 'tasks' | 'leads'>('opportunities');
  const [deals, setDeals] = useState<CrmDeal[]>([]);
  const [allTasks, setAllTasks] = useState<CrmTask[]>([]);
  const [crmLeads, setCrmLeads] = useState<CrmLeadRow[]>([]);
  // The workspace's win chance per open stage (whole percents), from the deals response.
  const [winChances, setWinChances] = useState<WinChancePercents | null>(null);
  const [winEditor, setWinEditor] = useState<{
    stages: Array<{ stage: string; label: string }>;
    draft: Record<string, string>;
    defaults: Record<string, number>;
    canEdit: boolean;
    available: boolean;
    saving: boolean;
    error: string | null;
  } | null>(null);
  const [summary, setSummary] = useState({
    total_deals: 0,
    open_deals: 0,
    open_pipeline_cents: 0,
    weighted_forecast_cents: 0,
    won_value_cents: 0,
    won_deals: 0,
    lost_deals: 0,
    win_rate: null as number | null,
    open_deals_without_value: 0,
    open_tasks: 0,
    overdue_tasks: 0,
  });
  const [activeContactLeadId, setActiveContactLeadId] = useState<string | null>(null);
  const [leadSmartView, setLeadSmartView] = useState<'all' | 'replied_hot' | 'meeting_booked' | 'needs_followup' | 'valid' | 'unsubscribed'>('all');
  const [leadEspFilter, setLeadEspFilter] = useState<string>('all');
  const [leadVerifyFilter, setLeadVerifyFilter] = useState<string>('all');
  const [leadCampaignFilter, setLeadCampaignFilter] = useState<string>('all');
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkStageTarget, setBulkStageTarget] = useState('interested');
  const [bulkOwnerTarget, setBulkOwnerTarget] = useState('');
  const [teamMembers, setTeamMembers] = useState<Array<{ user_id: string; email: string }>>([]);
  const [taskQueueFilter, setTaskQueueFilter] = useState<'all_open' | 'overdue' | 'today' | 'upcoming' | 'completed'>('all_open');

  useEffect(() => {
    fetch('/api/email/workspace/team')
      .then((r) => r.json())
      .then((d) => {
        if (d.success && Array.isArray(d.members)) {
          setTeamMembers(d.members);
        }
      })
      .catch(() => {});
  }, []);
  const [loading, setLoading] = useState(true);
  const [featureBlockedPlan, setFeatureBlockedPlan] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'highest_value' | 'lowest_value'>('newest');
  const [ownerFilter, setOwnerFilter] = useState<string>('all');
  const [dealCampaignFilter, setDealCampaignFilter] = useState<string>('all');
  const [channelFilter, setChannelFilter] = useState<string>('all');
  // whether an interested reply opens a deal by itself (needs 20270124_shared_crm.sql)
  const [autoDeals, setAutoDeals] = useState<{ on: boolean; available: boolean; canEdit: boolean; saving: boolean } | null>(null);
  useEffect(() => {
    fetch('/api/email/crm/settings', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (d.success) setAutoDeals({ on: d.auto_deals, available: d.available, canEdit: d.can_edit, saving: false });
      })
      .catch(() => {});
  }, []);
  const [campaignOptions, setCampaignOptions] = useState<Array<{ id: string; name: string }>>([]);
  const [viewMode, setViewMode] = useState<'kanban' | 'list'>('kanban');
  const [draggedDealId, setDraggedDealId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [isSyncingLeads, setIsSyncingLeads] = useState(false);

  // Create Deal Modal
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newCompany, setNewCompany] = useState('');
  const [newContactName, setNewContactName] = useState('');
  const [newContactEmail, setNewContactEmail] = useState('');
  const [newContactPhone, setNewContactPhone] = useState('');
  const [newStage, setNewStage] = useState('interested');
  const [newValueDollars, setNewValueDollars] = useState('2500');
  const [newCloseDate, setNewCloseDate] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const createLockRef = React.useRef(false);

  const CRM_DEAL_DRAFT_KEY = 'scalepods_crm_deal_draft_v1';

  // Restore unsaved New Deal modal draft on mount (e.g. after expired session re-login)
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(CRM_DEAL_DRAFT_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved && saved.open && (saved.title || saved.company || saved.contactName || saved.contactEmail || saved.contactPhone)) {
        setNewModalOpen(true);
        if (typeof saved.title === 'string') setNewTitle(saved.title);
        if (typeof saved.company === 'string') setNewCompany(saved.company);
        if (typeof saved.contactName === 'string') setNewContactName(saved.contactName);
        if (typeof saved.contactEmail === 'string') setNewContactEmail(saved.contactEmail);
        if (typeof saved.contactPhone === 'string') setNewContactPhone(saved.contactPhone);
        if (typeof saved.stage === 'string') setNewStage(saved.stage);
        if (typeof saved.valueDollars === 'string') setNewValueDollars(saved.valueDollars);
        if (typeof saved.closeDate === 'string') setNewCloseDate(saved.closeDate);
      }
    } catch {}
  }, []);

  // Keep New Deal modal draft synced to sessionStorage while open
  useEffect(() => {
    try {
      if (newModalOpen) {
        sessionStorage.setItem(
          CRM_DEAL_DRAFT_KEY,
          JSON.stringify({
            open: true,
            title: newTitle,
            company: newCompany,
            contactName: newContactName,
            contactEmail: newContactEmail,
            contactPhone: newContactPhone,
            stage: newStage,
            valueDollars: newValueDollars,
            closeDate: newCloseDate,
          })
        );
      }
    } catch {}
  }, [newModalOpen, newTitle, newCompany, newContactName, newContactEmail, newContactPhone, newStage, newValueDollars, newCloseDate]);

  // 360 Lead & Deal Modal
  const [activeDealId, setActiveDealId] = useState<string | null>(null);
  const [activeDeal, setActiveDeal] = useState<CrmDeal | null>(null);
  const [dealTasks, setDealTasks] = useState<CrmTask[]>([]);
  const [dealActivities, setDealActivities] = useState<CrmActivity[]>([]);
  const [dealMessages, setDealMessages] = useState<CrmMessage[]>([]);
  const [dealWhatsApp, setDealWhatsApp] = useState<CrmWhatsAppMessage[]>([]);
  const [dealLinks, setDealLinks] = useState<{ whatsapp: string | null; thread: string | null }>({ whatsapp: null, thread: null });
  const [companyPeople, setCompanyPeople] = useState<CompanyPerson[]>([]);
  const [modalTimelineTab, setModalTimelineTab] = useState<'all' | 'messages' | 'tasks' | 'notes'>('all');
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskDue, setNewTaskDue] = useState('');
  const [newActivityNote, setNewActivityNote] = useState('');
  const [editValueDollars, setEditValueDollars] = useState('0');
  const [editCloseDate, setEditCloseDate] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [savingDetail, setSavingDetail] = useState(false);
  const [confirmDeleteDealOpen, setConfirmDeleteDealOpen] = useState(false);

  const showToast = (type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 4000);
  };

  const fetchDeals = useCallback(async (signal?: AbortSignal, force = false) => {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      params.set('include', 'all');
      if (search.trim()) params.set('search', search.trim());
      if (stageFilter !== 'all') params.set('stage', stageFilter);
      if (sortBy !== 'newest') params.set('sort', sortBy);
      if (ownerFilter !== 'all') params.set('owner', ownerFilter);
      if (dealCampaignFilter !== 'all') params.set('campaign', dealCampaignFilter);
      if (channelFilter !== 'all') params.set('channel', channelFilter);

      const url = `/api/email/crm/deals?${params.toString()}`;
      if (force) {
        invalidateClientCache('/api/email/crm/deals');
      }
      const data = await cachedFetchJson<any>(url, { ttlMs: 20_000, signal, force });
      if (data?.code === 'FEATURE_NOT_IN_PLAN') {
        setFeatureBlockedPlan(String(data.current_plan || 'Free'));
        return;
      }
      if (data.success) {
        setFeatureBlockedPlan(null);
        setDeals(data.deals || []);
        setAllTasks(data.tasks || []);
        setCrmLeads(data.crm_leads || []);
        if (Array.isArray(data.campaign_options)) setCampaignOptions(data.campaign_options);
        if (data.summary) setSummary((cur) => ({ ...cur, ...data.summary }));
        if (data.win_chances && typeof data.win_chances === 'object') setWinChances(data.win_chances);
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      console.error('Failed loading CRM deals:', err);
    } finally {
      setLoading(false);
    }
  }, [search, stageFilter, sortBy, ownerFilter, dealCampaignFilter, channelFilter]);

  useEffect(() => {
    const controller = new AbortController();
    const t = setTimeout(() => {
      fetchDeals(controller.signal);
    }, search.trim() ? 300 : 0);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [fetchDeals, search]);

  const loadDealDetail = useCallback(async (dealId: string) => {
    setActiveDealId(dealId);
    setModalTimelineTab('all');
    setLoadingDetail(true);
    try {
      const res = await fetch(`/api/email/crm/deals/${dealId}`);
      const data = await res.json();
      if (data.success) {
        setActiveDeal(data.deal);
        setEditValueDollars(String(Math.round((data.deal.value_cents || 0) / 100)));
        setEditCloseDate(data.deal.expected_close_date || '');
        setEditNotes(data.deal.notes || '');
        setDealTasks(data.tasks || []);
        setDealActivities(data.activities || []);
        setDealMessages(data.messages || []);
        setDealWhatsApp(data.whatsapp || []);
        setDealLinks({ whatsapp: data.whatsapp_contact || null, thread: data.email_thread_key || null });
        setCompanyPeople(data.company_people || []);
      }
    } catch (err) {
      console.error('Failed loading deal detail:', err);
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  // a link from a chat or an old address opens the contact or the deal it names
  useEffect(() => {
    if (openLeadId) setActiveContactLeadId(openLeadId);
  }, [openLeadId]);
  useEffect(() => {
    if (openDealId) loadDealDetail(openDealId);
  }, [openDealId, loadDealDetail]);

  const saveAutoDeals = async (on: boolean) => {
    const before = autoDeals;
    if (!before) return;
    setAutoDeals({ ...before, on, saving: true });
    try {
      const res = await fetch('/api/email/crm/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ auto_deals: on }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setAutoDeals(before);
        showToast('error', data.error || 'Could not save the setting');
        return;
      }
      setAutoDeals({ ...before, on, saving: false });
      showToast('success', on ? 'Interested replies now create deals' : 'Interested replies no longer create deals');
    } catch {
      setAutoDeals(before);
      showToast('error', 'Network error saving the setting');
    }
  };

  const handleQuickValue = async (dealId: string, cents: number): Promise<boolean> => {
    const prevDeals = deals;
    setDeals((cur) => cur.map((d) => (d.id === dealId ? { ...d, value_cents: cents } : d)));
    try {
      const res = await fetch(`/api/email/crm/deals/${dealId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value_cents: cents }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setDeals(prevDeals);
        showToast('error', data.error || 'Could not save the deal value');
        return false;
      }
      invalidateClientCache('/api/email/crm/deals');
      fetchDeals(undefined, true);
      return true;
    } catch {
      setDeals(prevDeals);
      showToast('error', 'Network error saving the deal value');
      return false;
    }
  };

  const handleMoveStage = async (dealId: string, nextStage: string) => {
    const prevDeals = deals;
    setDeals((cur) => cur.map((d) => (d.id === dealId ? { ...d, stage: nextStage } : d)));
    if (activeDeal?.id === dealId) {
      setActiveDeal((cur) => (cur ? { ...cur, stage: nextStage } : cur));
    }

    try {
      const res = await fetch(`/api/email/crm/deals/${dealId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stage: nextStage }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setDeals(prevDeals);
        showToast('error', data.error || 'Failed to update stage');
        return;
      }
      fetchDeals(undefined, true);
      if (activeDealId === dealId) {
        loadDealDetail(dealId);
      }
    } catch {
      setDeals(prevDeals);
      showToast('error', 'Network error updating stage');
    }
  };

  const handleSyncQualifiedLeads = async () => {
    setIsSyncingLeads(true);
    try {
      const res = await fetch('/api/email/crm/deals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'import_qualified_leads' }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast(
          'success',
          data.imported > 0
            ? `Imported ${data.imported} qualified lead(s) into CRM pipeline.`
            : data.message || 'Pipeline is already up to date.'
        );
        fetchDeals(undefined, true);
      } else {
        showToast('error', data.error || 'Failed syncing qualified leads');
      }
    } catch {
      showToast('error', 'Network error syncing leads');
    } finally {
      setIsSyncingLeads(false);
    }
  };

  const handleCreateDeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || createLockRef.current) return;
    createLockRef.current = true;
    setIsCreating(true);
    try {
      const res = await fetch('/api/email/crm/deals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: newTitle.trim(),
          company: newCompany.trim() || null,
          contact_name: newContactName.trim() || null,
          contact_email: newContactEmail.trim() || null,
          contact_phone: newContactPhone.trim() || null,
          stage: newStage,
          value_dollars: Number(newValueDollars || 0),
          expected_close_date: newCloseDate || null,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        try {
          sessionStorage.removeItem(CRM_DEAL_DRAFT_KEY);
        } catch {}
        setNewModalOpen(false);
        setNewTitle('');
        setNewCompany('');
        setNewContactName('');
        setNewContactEmail('');
        setNewContactPhone('');
        setNewValueDollars('2500');
        setNewCloseDate('');
        showToast('success', 'Deal created');
        fetchDeals(undefined, true);
      } else {
        showToast('error', data.error || 'Failed to create deal');
      }
    } catch {
      showToast('error', 'Network error creating deal');
    } finally {
      createLockRef.current = false;
      setIsCreating(false);
    }
  };

  const handleSaveDealDetails = async () => {
    if (!activeDeal) return;
    setSavingDetail(true);
    try {
      const res = await fetch(`/api/email/crm/deals/${activeDeal.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          value_dollars: Number(editValueDollars || 0),
          expected_close_date: editCloseDate || null,
          notes: editNotes,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast('success', 'Deal details saved');
        loadDealDetail(activeDeal.id);
        fetchDeals(undefined, true);
      }
    } finally {
      setSavingDetail(false);
    }
  };

  const handleAddActivityNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDeal || !newActivityNote.trim()) return;
    setSavingDetail(true);
    try {
      const res = await fetch(`/api/email/crm/deals/${activeDeal.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activity_note: newActivityNote.trim() }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setNewActivityNote('');
        loadDealDetail(activeDeal.id);
      }
    } finally {
      setSavingDetail(false);
    }
  };

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDeal || !newTaskTitle.trim()) return;
    setSavingDetail(true);
    try {
      const res = await fetch(`/api/email/crm/deals/${activeDeal.id}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: newTaskTitle.trim(),
          due_at: newTaskDue ? new Date(newTaskDue).toISOString() : null,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setNewTaskTitle('');
        setNewTaskDue('');
        loadDealDetail(activeDeal.id);
        fetchDeals(undefined, true);
      }
    } finally {
      setSavingDetail(false);
    }
  };

  const openWinEditor = async () => {
    try {
      const res = await fetch('/api/email/crm/win-chances', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast('error', data.error || 'Could not load win chances');
        return;
      }
      setWinEditor({
        stages: data.stages,
        draft: Object.fromEntries(Object.entries(data.win_chances || {}).map(([k, v]) => [k, String(v)])),
        defaults: data.defaults || {},
        canEdit: Boolean(data.can_edit),
        available: Boolean(data.available),
        saving: false,
        error: null,
      });
    } catch {
      showToast('error', 'Network error loading win chances');
    }
  };

  const saveWinEditor = async (reset = false) => {
    if (!winEditor) return;
    setWinEditor({ ...winEditor, saving: true, error: null });
    try {
      const body = reset
        ? { reset: true }
        : { win_chances: Object.fromEntries(Object.entries(winEditor.draft).map(([k, v]) => [k, v.trim() === '' ? null : Number(v)])) };
      const res = await fetch('/api/email/crm/win-chances', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setWinEditor((cur) => (cur ? { ...cur, saving: false, error: data.error || 'Could not save win chances' } : cur));
        return;
      }
      setWinChances(data.win_chances);
      setWinEditor(null);
      showToast('success', reset ? 'Win chances set back to the defaults' : 'Win chances saved');
      fetchDeals(undefined, true);
    } catch {
      setWinEditor((cur) => (cur ? { ...cur, saving: false, error: 'Network error saving win chances' } : cur));
    }
  };

  const handleToggleTask = async (task: CrmTask) => {
    const nextCompleted = !task.completed;
    const prevTasks = allTasks;
    const prevDealTasks = dealTasks;
    const prevSummary = summary;

    setAllTasks((cur) =>
      cur.map((t) => (t.id === task.id ? { ...t, completed: nextCompleted } : t))
    );
    setDealTasks((cur) =>
      cur.map((t) => (t.id === task.id ? { ...t, completed: nextCompleted } : t))
    );
    setSummary((cur) => ({
      ...cur,
      open_tasks: Math.max(0, cur.open_tasks + (nextCompleted ? -1 : 1)),
    }));

    try {
      const res = await fetch(`/api/email/crm/tasks/${task.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ completed: nextCompleted }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        fetchDeals(undefined, true);
      } else {
        setAllTasks(prevTasks);
        setDealTasks(prevDealTasks);
        setSummary(prevSummary);
        showToast('error', data.error || 'Failed to update task');
      }
    } catch {
      setAllTasks(prevTasks);
      setDealTasks(prevDealTasks);
      setSummary(prevSummary);
      showToast('error', 'Network error updating task');
    }
  };

  const handleDeleteDeal = async () => {
    if (!activeDeal) return;
    const res = await fetch(`/api/email/crm/deals/${activeDeal.id}`, { method: 'DELETE' });
    const data = await res.json();
    if (res.ok && data.success) {
      setActiveDealId(null);
      setActiveDeal(null);
      showToast('success', 'Deal removed');
      fetchDeals(undefined, true);
    } else {
      showToast('error', data.error || 'Failed to delete deal');
    }
  };

  const dealsByStage = useMemo(() => {
    const grouped: Record<string, CrmDeal[]> = {};
    for (const s of PIPELINE_STAGES) grouped[s.id] = [];
    for (const d of deals) {
      const key = grouped[d.stage] ? d.stage : 'interested';
      grouped[key].push(d);
    }
    return grouped;
  }, [deals]);

  const uniqueCampaignNames = useMemo(() => {
    return Array.from(new Set(crmLeads.flatMap((l) => l.campaign_names || []))).sort();
  }, [crmLeads]);

  const filteredLeads = useMemo(() => {
    const q = search.trim().toLowerCase();
    return crmLeads.filter((l) => {
      if (stageFilter !== 'all' && l.crm_status !== stageFilter) return false;
      if (leadEspFilter !== 'all' && l.esp_type !== leadEspFilter) return false;
      if (leadVerifyFilter !== 'all' && l.verification_status !== leadVerifyFilter) return false;
      if (leadCampaignFilter !== 'all' && !(l.campaign_names || []).includes(leadCampaignFilter)) return false;
      if (channelFilter !== 'all' && (channelFilter === 'none' ? (l.channels || []).length > 0 : !(l.channels || []).includes(channelFilter as DealChannel))) return false;

      if (leadSmartView === 'replied_hot' && !['interested', 'meeting_booked', 'meeting_completed', 'proposal_sent', 'won'].includes(l.crm_status)) {
        return false;
      }
      if (leadSmartView === 'meeting_booked' && l.crm_status !== 'meeting_booked') {
        return false;
      }
      if (leadSmartView === 'needs_followup' && !['interested', 'meeting_completed', 'proposal_sent'].includes(l.crm_status)) {
        return false;
      }
      if (leadSmartView === 'valid' && !['valid', 'safe'].includes(l.verification_status)) {
        return false;
      }
      if (leadSmartView === 'unsubscribed' && !['unsubscribe', 'unsubscribed', 'lost', 'not_interested'].includes(l.crm_status)) {
        return false;
      }

      return matchesContact(l, q);
    });
  }, [crmLeads, search, stageFilter, leadEspFilter, leadVerifyFilter, leadCampaignFilter, leadSmartView, channelFilter]);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const endOfToday = startOfToday + 86400_000;

    return allTasks.filter((t) => {
      if (taskQueueFilter === 'completed' && !t.completed) return false;
      if (taskQueueFilter !== 'completed' && t.completed) return false;

      if (taskQueueFilter === 'overdue') {
        if (!t.due_at || new Date(t.due_at).getTime() >= Date.now()) return false;
      } else if (taskQueueFilter === 'today') {
        if (!t.due_at) return false;
        const dueMs = new Date(t.due_at).getTime();
        if (dueMs < startOfToday || dueMs >= endOfToday) return false;
      } else if (taskQueueFilter === 'upcoming') {
        if (!t.due_at || new Date(t.due_at).getTime() < endOfToday) return false;
      }

      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        (t.deal_title || '').toLowerCase().includes(q) ||
        (t.contact_email || '').toLowerCase().includes(q) ||
        matchesContact({ contact_phone: t.contact_phone }, q)
      );
    });
  }, [allTasks, search, taskQueueFilter]);

  const runBulkLeadAction = async (
    action: 'update_stage' | 'assign_owner' | 'create_deals' | 'add_to_blocklist',
    extra: Record<string, any> = {}
  ) => {
    if (selectedLeadIds.length === 0) return;
    setBulkBusy(true);
    try {
      const res = await fetch('/api/email/crm/leads/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, leadIds: selectedLeadIds, ...extra }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast(
          'success',
          action === 'create_deals'
            ? `Created ${data.created || 0} deal(s) from selected contacts.`
            : action === 'add_to_blocklist'
            ? `Added ${data.blocked || 0} contact(s) to your blocklist.`
            : `Updated ${data.updated || selectedLeadIds.length} contact(s).`
        );
        setSelectedLeadIds([]);
        fetchDeals(undefined, true);
      } else {
        showToast('error', data.error || 'Bulk action failed');
      }
    } catch {
      showToast('error', 'Network error executing bulk action');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleExportSelectedCsv = () => {
    const selectedRows = crmLeads.filter((l) => selectedLeadIds.includes(l.id));
    if (selectedRows.length === 0) return;
    const header = ['Email', 'Phone', 'First Name', 'Last Name', 'Company', 'Job Title', 'Verification', 'CRM Stage', 'Campaign'].join(',');
    const rows = selectedRows.map((l) =>
      [l.email, l.phone, l.first_name, l.last_name, l.company, l.job_title, l.verification_status, l.crm_status, l.campaign_name]
        .map(escapeCsvCell)
        .join(',')
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `scalepods-crm-contacts-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (featureBlockedPlan) {
    return (
      <PlanFeatureGateCard
        featureName="Built-in Sales CRM Pipeline"
        currentPlanName={featureBlockedPlan}
      />
    );
  }

  return (
    <div className="w-full max-w-full min-w-0 space-y-4 overflow-x-hidden">
      {toast && (
        <div
          className={`px-3.5 py-2.5 rounded-xl border text-xs flex items-center justify-between ${
            toast.type === 'success'
              ? 'bg-success/10 border-transparent text-success'
              : 'bg-danger/10 border-transparent text-danger'
          }`}
        >
          <span>{toast.message}</span>
          <button onClick={() => setToast(null)} className="text-current opacity-70 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* CRM Sub-Navigation + Revenue KPI Strip */}
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line min-w-0">
        <div className="flex flex-wrap items-end gap-5 min-w-0">
          {[
            { id: 'opportunities', label: 'Opportunities', icon: Briefcase, count: summary.total_deals },
            { id: 'tasks', label: 'Tasks', icon: CheckSquare, count: summary.open_tasks },
            { id: 'leads', label: 'Leads', icon: Users, count: crmLeads.length },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = crmSubTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCrmSubTab(tab.id as any)}
                className={`-mb-px pb-2.5 pt-1 border-b-2 text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors tabular-nums ${
                  active
                    ? 'border-brand text-fg'
                    : 'border-transparent text-fg-3 hover:text-fg'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${active ? 'text-brand' : ''}`} />
                <span>{tab.label}</span>
                <span className="text-[11px] text-fg-3 tabular-nums">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pb-2.5 text-xs tabular-nums">
          <div className="flex items-center gap-1.5 text-fg-3">
            <DollarSign className="w-3.5 h-3.5 text-brand shrink-0" />
            <span>Pipeline</span>
            <span className="font-semibold text-fg">{formatCurrency(summary.open_pipeline_cents)}</span>
          </div>
          <div className="flex items-center gap-1.5 text-fg-3">
            <TrendingUp className="w-3.5 h-3.5 text-brand shrink-0" />
            <span>Weighted</span>
            <span className="font-semibold text-brand">{formatCurrency(summary.weighted_forecast_cents)}</span>
            <InfoHoverCard
              ariaLabel="What the weighted forecast means"
              title="Weighted forecast"
              description={weightedForecastExplanation(resolveWinChances(winChances))}
            />
            <button
              type="button"
              onClick={() => (winEditor ? setWinEditor(null) : openWinEditor())}
              className="text-[11px] font-medium text-fg-3 hover:text-fg underline-offset-2 hover:underline"
            >
              Edit win chances
            </button>
          </div>
          <div className="flex items-center gap-1.5 text-fg-3">
            <Trophy className="w-3.5 h-3.5 text-success shrink-0" />
            <span>Win rate</span>
            {summary.win_rate === null ? (
              <span className="text-fg-3">-</span>
            ) : (
              <span className="font-semibold text-success">{summary.win_rate}%</span>
            )}
            <span className="text-fg-3">({formatCurrency(summary.won_value_cents)})</span>
            <InfoHoverCard
              ariaLabel="How win rate is worked out"
              title="Win rate"
              description={
                summary.win_rate === null
                  ? 'Shows once you mark a deal Won or Lost. It is won deals divided by all closed deals.'
                  : `Won deals divided by all closed deals: ${summary.won_deals} won, ${summary.lost_deals} lost. Open deals are not counted.`
              }
            />
          </div>
          {summary.open_deals_without_value > 0 && (
            <span
              className="flex items-center gap-1.5 px-2 py-0.5 rounded-md border bg-warning/10 border-transparent text-warning text-[11px] font-medium"
              title="These open deals have no value, so Pipeline and Weighted are lower than they should be. Click a deal's value on the board to add one."
            >
              <DollarSign className="w-3 h-3 shrink-0" />
              <span>
                {summary.open_deals_without_value} deal{summary.open_deals_without_value === 1 ? '' : 's'} without a value
              </span>
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              setCrmSubTab('tasks');
              setTaskQueueFilter(summary.overdue_tasks > 0 ? 'overdue' : 'all_open');
            }}
            className={`flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-medium transition-colors ${
              summary.overdue_tasks > 0
                ? 'bg-danger/10 border-transparent text-danger hover:bg-danger/10'
                : 'bg-tint/[0.03] border-tint/[0.08] text-fg-3 hover:text-fg'
            }`}
          >
            <AlertCircle className="w-3 h-3 shrink-0" />
            <span>{summary.overdue_tasks} Overdue</span>
          </button>
        </div>
        {winEditor && (
          <div className="mb-3 rounded-lg border border-tint/[0.08] bg-surface-2 p-3 text-xs">
            <p className="text-fg-2 mb-2">
              Chance that a deal in each stage closes as won. The weighted forecast multiplies each open deal's value by
              its stage's chance. Won is always 100% and Lost 0%.
            </p>
            {!winEditor.available && (
              <p className="text-warning mb-2">Editing win chances needs a database update first.</p>
            )}
            {winEditor.available && !winEditor.canEdit && (
              <p className="text-fg-3 mb-2">Only workspace owners and admins can change these.</p>
            )}
            <div className="flex flex-wrap gap-3">
              {winEditor.stages.map(({ stage, label }) => (
                <label key={stage} className="flex flex-col gap-1">
                  <span className="text-fg-3">{label}</span>
                  <span className="flex items-center gap-1">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      inputMode="numeric"
                      disabled={!winEditor.canEdit || winEditor.saving}
                      value={winEditor.draft[stage] ?? ''}
                      onChange={(e) =>
                        setWinEditor((cur) => (cur ? { ...cur, draft: { ...cur.draft, [stage]: e.target.value }, error: null } : cur))
                      }
                      aria-label={`${label} win chance in percent`}
                      className="w-16 rounded-md bg-surface-3 border border-tint/[0.08] px-2 py-1 text-fg tabular-nums disabled:opacity-60"
                    />
                    <span className="text-fg-3">%</span>
                  </span>
                  <span className="text-[10px] text-fg-4">Default {winEditor.defaults[stage]}%</span>
                </label>
              ))}
            </div>
            {winEditor.error && <p className="text-danger mt-2">{winEditor.error}</p>}
            <div className="flex flex-wrap items-center gap-2 mt-3">
              {winEditor.canEdit && (
                <>
                  <button
                    type="button"
                    onClick={() => saveWinEditor(false)}
                    disabled={winEditor.saving}
                    className="rounded-md bg-brand-solid hover:bg-brand-solid-hover disabled:opacity-50 px-3 py-1.5 font-medium text-white"
                  >
                    {winEditor.saving ? 'Saving...' : 'Save'}
                  </button>
                  <button
                    type="button"
                    onClick={() => saveWinEditor(true)}
                    disabled={winEditor.saving}
                    className="rounded-md border border-tint/[0.08] hover:bg-tint/[0.06] px-3 py-1.5 font-medium text-fg"
                  >
                    Use defaults
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setWinEditor(null)}
                className="rounded-md px-3 py-1.5 font-medium text-fg-3 hover:text-fg"
              >
                {winEditor.canEdit ? 'Cancel' : 'Close'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Search, Filter & Sort Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 min-w-0">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-fg-3 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, company, email or phone..."
              className="w-full pl-9 pr-3 py-1.5 rounded-lg bg-surface border border-tint/[0.08] text-xs text-fg placeholder-fg-3 focus:outline-none focus:border-brand/50"
            />
          </div>

          <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface border border-tint/[0.08] text-xs text-fg-2 max-w-[190px] min-w-0">
            <Filter className="w-3.5 h-3.5 text-fg-3 shrink-0" />
            <FieldSelect
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value)}
              aria-label="Filter by status"
              className="min-w-0 flex-1 bg-transparent text-xs text-fg focus:outline-none cursor-pointer truncate pr-4"
            >
              <option value="all">All statuses</option>
              {PIPELINE_STAGES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </FieldSelect>
          </div>

          {crmSubTab !== 'tasks' && (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface border border-tint/[0.08] text-xs text-fg-2 max-w-[170px] min-w-0">
              <FieldSelect
                value={channelFilter}
                onChange={(e) => setChannelFilter(e.target.value)}
                aria-label="Filter by channel"
                className="min-w-0 flex-1 bg-transparent text-xs text-fg focus:outline-none cursor-pointer truncate pr-4"
              >
                <option value="all">All channels</option>
                <option value="email">Email</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="none">{crmSubTab === 'leads' ? 'No campaign' : 'Added by hand'}</option>
              </FieldSelect>
            </div>
          )}

          {crmSubTab === 'opportunities' && (
            <>
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface border border-tint/[0.08] text-xs text-fg-2 max-w-[175px] min-w-0">
                <User className="w-3.5 h-3.5 text-fg-3 shrink-0" />
                <FieldSelect
                  value={ownerFilter}
                  onChange={(e) => setOwnerFilter(e.target.value)}
                  aria-label="Filter deals by owner"
                  title="Show deals owned by you, a teammate, or no one"
                  className="min-w-0 flex-1 bg-transparent text-xs text-fg focus:outline-none cursor-pointer truncate pr-4"
                >
                  <option value="all">All owners</option>
                  <option value="me">My deals</option>
                  <option value="unassigned">No owner</option>
                  {teamMembers.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.email}
                    </option>
                  ))}
                </FieldSelect>
              </div>
              {campaignOptions.length > 0 && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface border border-tint/[0.08] text-xs text-fg-2 max-w-[200px] min-w-0">
                  <Megaphone className="w-3.5 h-3.5 text-fg-3 shrink-0" />
                  <FieldSelect
                    value={dealCampaignFilter}
                    onChange={(e) => setDealCampaignFilter(e.target.value)}
                    aria-label="Filter deals by campaign"
                    title="Show deals that came from one campaign"
                    className="min-w-0 flex-1 bg-transparent text-xs text-fg focus:outline-none cursor-pointer truncate pr-4"
                  >
                    <option value="all">All campaigns</option>
                    {campaignOptions.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </FieldSelect>
                </div>
              )}
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface border border-tint/[0.08] text-xs text-fg-2 max-w-[175px] min-w-0">
                <ArrowUpDown className="w-3.5 h-3.5 text-fg-3 shrink-0" />
                <FieldSelect
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as any)}
                  aria-label="Sort deals"
                  className="min-w-0 flex-1 bg-transparent text-xs text-fg focus:outline-none cursor-pointer truncate pr-4"
                >
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                  <option value="highest_value">Highest value</option>
                  <option value="lowest_value">Lowest value</option>
                </FieldSelect>
              </div>

              <div className="inline-flex rounded-lg bg-surface border border-tint/[0.08] p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode('kanban')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors ${
                    viewMode === 'kanban' ? 'bg-brand/20 text-brand' : 'text-fg-3 hover:text-fg'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>Board</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors ${
                    viewMode === 'list' ? 'bg-brand/20 text-brand' : 'text-fg-3 hover:text-fg'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                  <span>List</span>
                </button>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleSyncQualifiedLeads}
            disabled={isSyncingLeads}
            className="px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-tint/[0.06] border border-tint/[0.08] text-xs font-medium text-fg inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-fg-3 ${isSyncingLeads ? 'animate-spin' : ''}`} />
            <span>Bring in interested leads</span>
          </button>
          <button
            type="button"
            onClick={() => setNewModalOpen(true)}
            className="px-3.5 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Deal</span>
          </button>
        </div>
      </div>

      {autoDeals && crmSubTab === 'opportunities' && (
        <label className="flex flex-wrap items-center gap-2 text-xs text-fg-2">
          <Switch
            checked={autoDeals.on}
            disabled={!autoDeals.canEdit || autoDeals.saving}
            onCheckedChange={saveAutoDeals}
            aria-label="Create a deal when someone replies interested"
          />
          <span>Create a deal when someone replies interested, on email or WhatsApp</span>
          {!autoDeals.available && <span className="text-fg-3">Off until a database update is run.</span>}
          {autoDeals.available && !autoDeals.canEdit && <span className="text-fg-3">Only owners and admins can change this.</span>}
        </label>
      )}

      {/* TAB 1: OPPORTUNITIES */}
      {crmSubTab === 'opportunities' && (
        loading && deals.length === 0 ? (
          viewMode === 'kanban' ? <CardGridSkeleton cards={4} /> : <TableSkeleton rows={6} cols={5} />
        ) : viewMode === 'kanban' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-6 gap-3 items-start">
            {PIPELINE_STAGES.map((stage) => {
              const stageDeals = dealsByStage[stage.id] || [];
              const stageTotal = stageDeals.reduce((s, d) => s + Number(d.value_cents || 0), 0);
              const stagePct = deals.length > 0 ? Math.round((stageDeals.length / deals.length) * 100) : 0;
              return (
                <div
                  key={stage.id}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (draggedDealId) {
                      handleMoveStage(draggedDealId, stage.id);
                      setDraggedDealId(null);
                    }
                  }}
                  className="rounded-xl bg-surface border border-tint/[0.08] p-2.5 min-h-[340px] flex flex-col gap-2 min-w-0"
                >
                  <div className="flex items-center justify-between px-1 pb-2 border-b border-tint/[0.06]">
                    <div>
                      <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold border ${stage.accent}`}>
                        {stage.label}
                      </span>
                      <div className="mt-1 text-[11px] text-fg-3 tabular-nums">
                        {formatCurrency(stageTotal)}
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <div className="text-[11px] font-medium text-fg-2 tabular-nums">{stageDeals.length}</div>
                      <div className="text-[10px] text-fg-3 tabular-nums">{stagePct}%</div>
                    </div>
                  </div>

                  <div className="space-y-2 flex-1">
                    {stageDeals.map((deal) => {
                      const daysInStage = dealIdleDays(deal);
                      const isRotting = isDealStale(deal);
                      return (
                        <div
                          key={deal.id}
                          draggable
                          onDragStart={() => setDraggedDealId(deal.id)}
                          onClick={() => loadDealDetail(deal.id)}
                          title={[deal.contact_email || deal.contact_phone, deal.notes].filter(Boolean).join(' · ') || deal.title}
                          className="group relative p-3 rounded-lg bg-surface-2 hover:bg-surface-3 border border-tint/[0.07] hover:border-brand/40 cursor-pointer transition-all space-y-2"
                        >
                          <div className="flex items-start justify-between gap-1.5">
                            <div className="text-xs font-semibold text-fg line-clamp-2">{deal.title}</div>
                            {isRotting && (
                              <span
                                title={staleExplanation(daysInStage)}
                                className="shrink-0 px-1.5 py-0.5 rounded bg-warning/10 border border-transparent text-[10px] font-medium text-warning tabular-nums"
                              >
                                {daysInStage}d stale
                              </span>
                            )}
                          </div>
                          {(deal.company || deal.contact_name) && (
                            <div className="text-[11px] text-fg-3 truncate">
                              {[deal.contact_name, deal.company].filter(Boolean).join(' · ')}
                            </div>
                          )}
                          {deal.channel && <ChannelBadge channel={deal.channel} />}
                          <div className="flex items-center justify-between pt-1 border-t border-tint/[0.05] text-[11px]">
                            <QuickDealValue
                              valueCents={Number(deal.value_cents || 0)}
                              onSave={(cents) => handleQuickValue(deal.id, cents)}
                            />
                            <div className="flex items-center gap-2 tabular-nums">
                              {(deal.open_tasks_count || 0) > 0 && (
                                <span className="inline-flex items-center gap-1 text-warning text-[10px]">
                                  <CheckSquare className="w-3 h-3" />
                                  {deal.open_tasks_count}
                                </span>
                              )}
                              <span className="text-[10px] text-fg-3 tabular-nums" title={`${daysInStage} day${daysInStage === 1 ? "" : "s"} since anything happened on this deal`}>{daysInStage}d</span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    {stageDeals.length === 0 && (
                      <div className="py-8 text-center text-[11px] text-fg-4 border border-dashed border-tint/[0.06] rounded-lg">
                        Drop deal here
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="w-full max-w-full rounded-xl bg-surface border border-tint/[0.08] overflow-hidden">
            <div className="w-full overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-tint/[0.08] text-[11.5px] r text-fg-3">
                  <th className="py-3 px-4">Deal</th>
                  <th className="py-3 px-4">Contact</th>
                  <th className="py-3 px-4">Channel</th>
                  <th className="py-3 px-4">Stage</th>
                  <th className="py-3 px-4">Value</th>
                  <th className="py-3 px-4">Tasks</th>
                  <th className="py-3 px-4">Close Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-tint/[0.06]">
                {deals.map((deal) => (
                  <tr
                    key={deal.id}
                    onClick={() => loadDealDetail(deal.id)}
                    className="hover:bg-surface-2 cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-4 font-medium text-fg">
                      <div>{deal.title}</div>
                      {deal.company && <div className="text-[11px] text-fg-3">{deal.company}</div>}
                    </td>
                    <td className="py-3 px-4 text-fg-2">
                      <div>{deal.contact_name || '—'}</div>
                      <div className="text-[11px] text-fg-3">{deal.contact_email || deal.contact_phone || ''}</div>
                    </td>
                    <td className="py-3 px-4">{deal.channel ? <ChannelBadge channel={deal.channel} /> : <span className="text-fg-3">—</span>}</td>
                    <td className="py-3 px-4" onClick={(e) => e.stopPropagation()}>
                      <FieldSelect
                        value={deal.stage}
                        onChange={(e) => handleMoveStage(deal.id, e.target.value)}
                        className="px-2 py-1 rounded bg-canvas border border-tint/[0.1] text-xs text-fg truncate pr-6"
                      >
                        {PIPELINE_STAGES.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.label}
                          </option>
                        ))}
                      </FieldSelect>
                    </td>
                    <td className="py-3 px-4 text-[11px]">
                      <QuickDealValue
                        valueCents={Number(deal.value_cents || 0)}
                        onSave={(cents) => handleQuickValue(deal.id, cents)}
                      />
                    </td>
                    <td className="py-3 px-4 text-fg-3 tabular-nums">{deal.open_tasks_count || 0} open</td>
                    <td className="py-3 px-4 text-fg-3 tabular-nums">
                      {deal.expected_close_date || '—'}
                    </td>
                  </tr>
                ))}
                {deals.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-fg-3">
                      No deals match your filters.
                    </td>
                  </tr>
                )}
              </tbody>
              </table>
            </div>
          </div>
        )
      )}

      {/* TAB 2: TASKS QUEUE */}
      {crmSubTab === 'tasks' && (
        <div className="rounded-xl bg-surface border border-tint/[0.08] overflow-hidden">
          <div className="px-4 py-3 border-b border-tint/[0.08] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'all_open', label: 'All Open' },
                { id: 'overdue', label: 'Overdue' },
                { id: 'today', label: 'Due Today' },
                { id: 'upcoming', label: 'Upcoming' },
                { id: 'completed', label: 'Completed' },
              ].map((qt) => (
                <button
                  key={qt.id}
                  type="button"
                  onClick={() => setTaskQueueFilter(qt.id as any)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                    taskQueueFilter === qt.id
                      ? 'bg-brand/20 text-brand border border-transparent'
                      : 'text-fg-3 hover:text-fg hover:bg-tint/[0.04] border border-transparent'
                  }`}
                >
                  {qt.label}
                </button>
              ))}
            </div>
            <span className="text-fg-3 tabular-nums">{filteredTasks.length} matching tasks</span>
          </div>
          <div className="divide-y divide-tint/[0.06]">
            {filteredTasks.map((task) => {
              const isOverdue = !task.completed && task.due_at && new Date(task.due_at).getTime() < Date.now();
              return (
                <div
                  key={task.id}
                  className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-surface-2 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => handleToggleTask(task)}
                      className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                        task.completed ? 'bg-emerald-600 border-emerald-500 text-white' : 'border-tint/[0.16]'
                      }`}
                    >
                      {task.completed && <Check className="w-3 h-3" />}
                    </button>
                    <div className="min-w-0">
                      <div className={`text-xs font-medium truncate ${task.completed ? 'line-through text-fg-3' : 'text-fg'}`}>
                        {task.title}
                      </div>
                      <div className="text-[11px] text-fg-3 truncate">
                        {task.deal_title} {task.contact_email || task.contact_phone ? `· ${task.contact_email || task.contact_phone}` : ''}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {task.due_at && (
                      <span
                        className={`text-[11px] inline-flex items-center gap-1 px-2 py-0.5 rounded-full tabular-nums ${
                          isOverdue
                            ? 'bg-danger/10 border border-transparent text-danger'
                            : 'text-fg-3'
                        }`}
                      >
                        <Calendar className="w-3 h-3" />
                        {new Date(task.due_at).toLocaleDateString()}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => loadDealDetail(task.deal_id)}
                      className="px-2.5 py-1 rounded bg-tint/[0.05] hover:bg-tint/[0.1] text-[11px] text-fg"
                    >
                      Open Deal
                    </button>
                  </div>
                </div>
              );
            })}
            {filteredTasks.length === 0 && (
              <div className="py-12 text-center text-xs text-fg-3">
                No CRM follow-up tasks in this queue. Open any deal or contact to add a task.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: CRM CONTACTS DIRECTORY WITH SMART VIEWS, STICKY TABLE & BULK ACTIONS */}
      {crmSubTab === 'leads' && (
        <div className="w-full max-w-full min-w-0 space-y-3">
          {/* Smart View Pills + Attribute Filters */}
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              {[
                { id: 'all', label: 'All Contacts' },
                { id: 'replied_hot', label: 'Replied / Hot' },
                { id: 'meeting_booked', label: 'Meeting Booked' },
                { id: 'needs_followup', label: 'Needs Follow-Up' },
                { id: 'valid', label: 'Verified Valid' },
                { id: 'unsubscribed', label: 'Unsubscribed or blocklisted' },
              ].map((sv) => {
                const active = leadSmartView === sv.id;
                return (
                  <button
                    key={sv.id}
                    type="button"
                    onClick={() => setLeadSmartView(sv.id as any)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors border ${
                      active
                        ? 'bg-brand/20 text-brand border-transparent'
                        : 'bg-surface text-fg-3 border-tint/[0.08] hover:text-fg'
                    }`}
                  >
                    {sv.label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <FieldSelect
                value={leadEspFilter}
                onChange={(e) => setLeadEspFilter(e.target.value)}
                aria-label="Filter by mail host"
                className="max-w-[140px] px-2.5 py-1.5 rounded-lg bg-surface border border-tint/[0.08] text-xs text-fg focus:outline-none truncate pr-6"
              >
                <option value="all">All mail hosts</option>
                <option value="google">Google</option>
                <option value="microsoft">Microsoft</option>
                <option value="other">Other</option>
              </FieldSelect>
              <FieldSelect
                value={leadVerifyFilter}
                onChange={(e) => setLeadVerifyFilter(e.target.value)}
                aria-label="Filter by verification"
                className="max-w-[155px] px-2.5 py-1.5 rounded-lg bg-surface border border-tint/[0.08] text-xs text-fg focus:outline-none truncate pr-6"
              >
                <option value="all">All Verification</option>
                <option value="safe">Deliverable (Safe)</option>
                <option value="valid">Valid</option>
                <option value="catch_all">Catch-All</option>
                <option value="unverified">Unverified</option>
                <option value="invalid">Invalid</option>
              </FieldSelect>
              <FieldSelect
                value={leadCampaignFilter}
                onChange={(e) => setLeadCampaignFilter(e.target.value)}
                aria-label="Filter by campaign"
                className="max-w-[180px] px-2.5 py-1.5 rounded-lg bg-surface border border-tint/[0.08] text-xs text-fg focus:outline-none truncate pr-6"
              >
                <option value="all">All Campaigns</option>
                {uniqueCampaignNames.map((cn) => (
                  <option key={cn} value={cn}>
                    {cn}
                  </option>
                ))}
              </FieldSelect>
            </div>
          </div>

          <div className="w-full max-w-full rounded-xl bg-surface border border-tint/[0.08] overflow-hidden">
            <div className="w-full overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-tint/[0.08] text-[11.5px] r text-fg-3">
                    <th className="py-3 pl-3 pr-2 w-9 sticky left-0 z-10 bg-surface">
                      <Checkbox
                        checked={filteredLeads.length > 0 && filteredLeads.every((l) => selectedLeadIds.includes(l.id))}
                        onCheckedChange={(checked) =>
                          setSelectedLeadIds(checked ? filteredLeads.map((l) => l.id) : [])
                        }
                      />
                    </th>
                    <th className="py-2.5 px-2 sticky left-9 z-10 bg-surface border-r border-tint/[0.06] whitespace-nowrap">Contact</th>
                    <th className="py-2.5 px-2 whitespace-nowrap">Company</th>
                    <th className="py-2.5 px-2 whitespace-nowrap">Email</th>
                    <th className="py-2.5 px-2 whitespace-nowrap">Phone</th>
                    <th className="py-2.5 px-2 whitespace-nowrap">Job Title</th>
                    <th className="py-2.5 px-2 whitespace-nowrap">Status</th>
                    <th className="py-2.5 px-2 whitespace-nowrap">Campaign</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-tint/[0.06]">
                  {filteredLeads.map((lead) => {
                    const fullName = contactLabel(lead);
                    const checked = selectedLeadIds.includes(lead.id);
                    return (
                      <tr
                        key={lead.id}
                        onClick={() => setActiveContactLeadId(lead.id)}
                        className="group hover:bg-surface-2 cursor-pointer transition-colors"
                      >
                        <td className="py-2.5 pl-3 pr-2 w-9 sticky left-0 z-10 bg-surface group-hover:bg-surface-2" onClick={(e) => e.stopPropagation()}>
                          <Checkbox
                            checked={checked}
                            onCheckedChange={() =>
                              setSelectedLeadIds((prev) =>
                                prev.includes(lead.id) ? prev.filter((id) => id !== lead.id) : [...prev, lead.id]
                              )
                            }
                          />
                        </td>
                        <td className="py-2.5 px-3 font-medium text-fg whitespace-nowrap sticky left-9 z-10 bg-surface group-hover:bg-surface-2 border-r border-tint/[0.06] max-w-[200px] truncate">
                          {fullName}
                        </td>
                        <td className="py-2.5 px-3 text-fg-2 whitespace-nowrap max-w-[160px] truncate">{lead.company || '—'}</td>
                        <td className="py-2.5 px-3 text-success font-mono whitespace-nowrap max-w-[210px] truncate">{lead.email || '—'}</td>
                        <td className="py-2.5 px-3 text-fg-2 font-mono whitespace-nowrap">{lead.phone || '—'}</td>
                        <td className="py-2.5 px-3 text-fg-3 whitespace-nowrap max-w-[170px] truncate">{lead.job_title || '—'}</td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-success/10 text-success border border-transparent capitalize">
                              {lead.verification_status}
                            </span>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-brand/10 text-brand border border-transparent capitalize">
                              {(lead.crm_status || 'lead').replace(/_/g, ' ')}
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-fg-3 whitespace-nowrap max-w-[220px] truncate">
                          <span className="inline-flex items-center gap-1.5">
                            {(lead.channels || []).map((ch) => (
                              <ChannelBadge key={ch} channel={ch} />
                            ))}
                            {lead.campaign_name || '—'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredLeads.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-fg-3">
                        No CRM contacts match your active Smart View or filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Floating Multi-Select Bulk Action Bar */}
          {selectedLeadIds.length > 0 && (
            <div className="sticky bottom-3 z-30 w-fit max-w-full mx-auto px-3.5 py-2.5 rounded-xl bg-surface-2 border border-line shadow-xl flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-fg tabular-nums pr-1">
                {selectedLeadIds.length} selected
              </span>
              <div className="flex items-center gap-1">
                <FieldSelect
                  value={bulkStageTarget}
                  onChange={(e) => setBulkStageTarget(e.target.value)}
                  aria-label="Bulk stage"
                  className="px-2 py-1 rounded-lg bg-canvas border border-tint/[0.1] text-[11px] text-fg truncate pr-5"
                >
                  <option value="lead">Lead</option>
                  {PIPELINE_STAGES.map((s) => (
                    <option key={s.id} value={s.id}>{s.label}</option>
                  ))}
                  <option value="unsubscribe">Unsubscribe</option>
                </FieldSelect>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => runBulkLeadAction('update_stage', { stage: bulkStageTarget })}
                  className="px-2.5 py-1 rounded-lg bg-tint/[0.06] hover:bg-tint/[0.1] border border-tint/[0.08] text-[11px] text-fg disabled:opacity-50"
                >
                  Change Stage
                </button>
              </div>
              {teamMembers.length > 0 && (
                <div className="flex items-center gap-1">
                  <FieldSelect
                    value={bulkOwnerTarget}
                    onChange={(e) => setBulkOwnerTarget(e.target.value)}
                    aria-label="Bulk owner"
                    className="max-w-[145px] px-2 py-1 rounded-lg bg-canvas border border-tint/[0.1] text-[11px] text-fg truncate pr-5"
                  >
                    <option value="">Assign owner...</option>
                    {teamMembers.map((m) => (
                      <option key={m.user_id} value={m.user_id}>{m.email}</option>
                    ))}
                  </FieldSelect>
                  <button
                    type="button"
                    disabled={bulkBusy || !bulkOwnerTarget}
                    onClick={() => runBulkLeadAction('assign_owner', { assignedToUserId: bulkOwnerTarget })}
                    className="px-2.5 py-1 rounded-lg bg-tint/[0.06] hover:bg-tint/[0.1] border border-tint/[0.08] text-[11px] text-fg disabled:opacity-50"
                  >
                    Assign
                  </button>
                </div>
              )}
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => runBulkLeadAction('create_deals')}
                className="px-2.5 py-1 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-[11px] font-medium text-white disabled:opacity-50"
              >
                Create Deals
              </button>
              <button
                type="button"
                onClick={handleExportSelectedCsv}
                className="px-2.5 py-1 rounded-lg bg-tint/[0.06] hover:bg-tint/[0.1] border border-tint/[0.08] text-[11px] text-fg inline-flex items-center gap-1"
              >
                <Download className="w-3 h-3" />
                Export CSV
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => runBulkLeadAction('add_to_blocklist')}
                className="px-2.5 py-1 rounded-lg bg-danger/10 hover:bg-danger/10 border border-transparent text-[11px] text-danger inline-flex items-center gap-1 disabled:opacity-50"
              >
                <Ban className="w-3 h-3" />
                Add to Blocklist
              </button>
              <button
                type="button"
                onClick={() => setSelectedLeadIds([])}
                className="p-1 rounded-lg text-fg-3 hover:text-fg"
                aria-label="Clear selection"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* New Deal Modal (Portal to document.body) */}
      {newModalOpen && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-50 bg-scrim flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateDeal}
            className="w-full max-w-md rounded-xl bg-surface border border-line p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-fg">Create New CRM Deal</h3>
              <button
                type="button"
                onClick={() => {
                  try {
                    sessionStorage.removeItem(CRM_DEAL_DRAFT_KEY);
                  } catch {}
                  setNewModalOpen(false);
                }}
                className="text-fg-3 hover:text-fg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-fg-3 mb-1">Deal Title *</label>
                <input
                  required
                  value={newTitle} maxLength={MAX.title}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. Acme Corp — Annual Outbound Pod"
                  className="w-full px-3 py-2 rounded-lg bg-canvas border border-tint/[0.1] text-fg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-fg-3 mb-1">Contact Name</label>
                  <input
                    value={newContactName} maxLength={MAX.name}
                    onChange={(e) => setNewContactName(e.target.value)}
                    placeholder="Jane Doe"
                    className="w-full px-3 py-2 rounded-lg bg-canvas border border-tint/[0.1] text-fg"
                  />
                </div>
                <div>
                  <label className="block text-fg-3 mb-1">Company</label>
                  <input
                    value={newCompany}
                    onChange={(e) => setNewCompany(e.target.value)}
                    placeholder="Acme Corp"
                    className="w-full px-3 py-2 rounded-lg bg-canvas border border-tint/[0.1] text-fg"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-fg-3 mb-1">Contact Email</label>
                  <input
                    type="email"
                    value={newContactEmail}
                    onChange={(e) => setNewContactEmail(e.target.value)}
                    placeholder="jane@acme.com"
                    className="w-full px-3 py-2 rounded-lg bg-canvas border border-tint/[0.1] text-fg"
                  />
                </div>
                <div>
                  <label className="block text-fg-3 mb-1">Phone</label>
                  <input
                    type="tel"
                    value={newContactPhone}
                    maxLength={20}
                    onChange={(e) => setNewContactPhone(e.target.value)}
                    placeholder="+91 98450 12345"
                    className="w-full px-3 py-2 rounded-lg bg-canvas border border-tint/[0.1] text-fg"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-fg-3 mb-1">Stage</label>
                  <FieldSelect
                    value={newStage}
                    onChange={(e) => setNewStage(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg bg-canvas border border-tint/[0.1] text-fg"
                  >
                    {PIPELINE_STAGES.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </FieldSelect>
                </div>
                <div>
                  <label className="block text-fg-3 mb-1">Value ($)</label>
                  <input
                    type="number"
                    min={0}
                    value={newValueDollars}
                    onChange={(e) => setNewValueDollars(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg bg-canvas border border-tint/[0.1] text-fg"
                  />
                </div>
                <div>
                  <label className="block text-fg-3 mb-1">Close Date</label>
                  <DateField label="Close date" placeholder="Pick a date" value={newCloseDate || null} onChange={(date) => setNewCloseDate(date)} onClear={() => setNewCloseDate('')} className="w-full h-9" />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  try {
                    sessionStorage.removeItem(CRM_DEAL_DRAFT_KEY);
                  } catch {}
                  setNewModalOpen(false);
                }}
                className="px-3 py-1.5 rounded-lg border border-tint/[0.1] text-xs text-fg-2"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isCreating}
                className="px-4 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-semibold text-white disabled:opacity-50"
              >
                {isCreating ? 'Creating...' : 'Create Deal'}
              </button>
            </div>
          </form>
        </div>,
        document.body
      )}

      {/* 360° Lead & Opportunity Modal (Portal to document.body) */}
      {activeDealId && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-50 bg-scrim flex items-center justify-center p-3 sm:p-6">
          <div className="w-full max-w-5xl max-h-[90vh] rounded-xl bg-surface border border-line flex flex-col overflow-hidden shadow-xl">
            {/* Modal Header */}
            <div className="px-5 py-3.5 border-b border-tint/[0.08] flex items-center justify-between gap-3 bg-surface">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-fg truncate">
                  {activeDeal?.title || 'Loading record...'}
                </h3>
                {activeDeal && (
                  <div className="mt-0.5 flex flex-wrap items-center gap-3 text-xs text-fg-3">
                    {activeDeal.contact_name && (
                      <span className="inline-flex items-center gap-1">
                        <User className="w-3.5 h-3.5" />
                        {activeDeal.contact_name}
                      </span>
                    )}
                    {activeDeal.company && (
                      <span className="inline-flex items-center gap-1">
                        <Building2 className="w-3.5 h-3.5" />
                        {activeDeal.company}
                      </span>
                    )}
                    {activeDeal.contact_email && (
                      <span className="inline-flex items-center gap-1">
                        <Mail className="w-3.5 h-3.5" />
                        {activeDeal.contact_email}
                      </span>
                    )}
                    {activeDeal.contact_phone && (
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Phone className="w-3.5 h-3.5" />
                        {activeDeal.contact_phone}
                      </span>
                    )}
                    {activeDeal.channel && <ChannelBadge channel={activeDeal.channel} />}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {activeDeal && dealLinks.whatsapp && (
                  <a
                    href={whatsappChatHref(dealLinks.whatsapp)}
                    className="px-3 py-1.5 rounded-lg bg-success/10 border border-transparent text-xs font-medium text-success inline-flex items-center gap-1.5"
                  >
                    <FaWhatsapp className="w-3.5 h-3.5" />
                    <span>Open WhatsApp chat</span>
                  </a>
                )}
                {activeDeal && dealLinks.thread && (
                  <a
                    href={emailThreadHref(dealLinks.thread)}
                    className="px-3 py-1.5 rounded-lg bg-brand/20 hover:bg-brand/30 border border-transparent text-xs font-medium text-brand inline-flex items-center gap-1.5"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Open email thread</span>
                  </a>
                )}
                {activeDeal && (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteDealOpen(true)}
                    title="Delete deal"
                    className="p-1.5 rounded-lg border border-tint/[0.08] text-fg-3 hover:text-danger"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setActiveDealId(null);
                    setActiveDeal(null);
                  }}
                  className="p-1.5 rounded-lg border border-tint/[0.08] text-fg-3 hover:text-fg"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {loadingDetail || !activeDeal ? (
              <div className="p-16 text-center text-xs text-fg-3">Loading 360° CRM record...</div>
            ) : (
              <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-tint/[0.08]">
                {/* Left Column: Timeline (All / Emails / Tasks / Notes) */}
                <div className="lg:col-span-7 p-5 space-y-4 overflow-y-auto">
                  <div className="flex items-center gap-1.5 border-b border-tint/[0.08] pb-2.5">
                    {[
                      { id: 'all', label: 'All' },
                      { id: 'messages', label: `Messages (${dealMessages.length + dealWhatsApp.length})` },
                      { id: 'tasks', label: `Tasks (${dealTasks.length})` },
                      { id: 'notes', label: 'Notes' },
                    ].map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setModalTimelineTab(t.id as any)}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                          modalTimelineTab === t.id
                            ? 'bg-brand/20 text-brand border border-transparent'
                            : 'text-fg-3 hover:text-fg'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  {/* Quick Note & Task Composers */}
                  {(modalTimelineTab === 'all' || modalTimelineTab === 'notes') && (
                    <form onSubmit={handleAddActivityNote} className="flex gap-2">
                      <input
                        value={newActivityNote}
                        onChange={(e) => setNewActivityNote(e.target.value)}
                        placeholder="Log a call summary or note..."
                        className="flex-1 px-3 py-1.5 rounded-lg bg-surface border border-tint/[0.1] text-xs text-fg"
                      />
                      <button
                        type="submit"
                        disabled={savingDetail || !newActivityNote.trim()}
                        className="px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-surface-3 border border-tint/[0.1] text-xs font-medium text-fg inline-flex items-center gap-1 disabled:opacity-40"
                      >
                        <MessageSquarePlus className="w-3.5 h-3.5" />
                        <span>Log</span>
                      </button>
                    </form>
                  )}

                  {(modalTimelineTab === 'all' || modalTimelineTab === 'tasks') && (
                    <div className="space-y-2">
                      <form onSubmit={handleAddTask} className="flex gap-2">
                        <input
                          value={newTaskTitle} maxLength={MAX.title}
                          onChange={(e) => setNewTaskTitle(e.target.value)}
                          placeholder="Add follow-up task..."
                          className="flex-1 px-3 py-1.5 rounded-lg bg-surface border border-tint/[0.1] text-xs text-fg"
                        />
                        <DateField label="Task due date" placeholder="Due date" value={newTaskDue || null} onChange={(date) => setNewTaskDue(date)} onClear={() => setNewTaskDue('')} className="h-8" />
                        <button
                          type="submit"
                          disabled={savingDetail || !newTaskTitle.trim()}
                          className="px-3 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-medium text-white disabled:opacity-40"
                        >
                          Add
                        </button>
                      </form>
                      <div className="space-y-1.5">
                        {dealTasks.map((task) => (
                          <div
                            key={task.id}
                            onClick={() => handleToggleTask(task)}
                            className="p-2.5 rounded-lg bg-surface border border-tint/[0.06] flex items-center justify-between gap-2 cursor-pointer hover:border-tint/[0.15]"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                  task.completed
                                    ? 'bg-emerald-600 border-emerald-500 text-white'
                                    : 'border-tint/[0.16]'
                                }`}
                              >
                                {task.completed && <Check className="w-3 h-3" />}
                              </span>
                              <span
                                className={`text-xs truncate ${
                                  task.completed ? 'line-through text-fg-3' : 'text-fg'
                                }`}
                              >
                                {task.title}
                              </span>
                            </div>
                            {task.due_at && (
                              <span className="text-[10px] text-fg-3 inline-flex items-center gap-1 shrink-0">
                                <Calendar className="w-3 h-3" />
                                {new Date(task.due_at).toLocaleDateString()}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Email and WhatsApp messages, newest first */}
                  {(modalTimelineTab === 'all' || modalTimelineTab === 'messages') && dealMessages.length + dealWhatsApp.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[11.5px] font-medium r text-fg-3">
                        Email and WhatsApp messages
                      </div>
                      {[
                        ...dealMessages.map((msg) => ({ at: msg.received_at, email: msg, whatsapp: null })),
                        ...dealWhatsApp.map((msg) => ({ at: msg.sent_at, email: null, whatsapp: msg })),
                      ]
                        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
                        .map(({ email: msg, whatsapp }) =>
                          msg ? (
                            <div
                              key={msg.id}
                              className="p-3 rounded-lg bg-surface border border-tint/[0.07] text-xs space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1.5 min-w-0">
                                  <ChannelBadge channel="email" />
                                  <span className="font-medium text-fg truncate">
                                    {msg.direction === 'inbound' ? `From: ${msg.from_email}` : `Sent to: ${msg.to_email}`}
                                  </span>
                                </span>
                                <span className="text-[10px] text-fg-3 shrink-0">
                                  {new Date(msg.received_at).toLocaleString()}
                                </span>
                              </div>
                              {msg.subject && <div className="text-[11px] text-brand font-medium">{msg.subject}</div>}
                              <div className="text-fg-2 whitespace-pre-wrap line-clamp-4">
                                {msg.body_text || ''}
                              </div>
                            </div>
                          ) : (
                            <WhatsAppMessage key={whatsapp!.id} message={whatsapp!} />
                          )
                        )}
                    </div>
                  )}

                  {/* Activity Log */}
                  {(modalTimelineTab === 'all' || modalTimelineTab === 'notes') && (
                    <div className="space-y-2">
                      <div className="text-[11.5px] font-medium r text-fg-3">
                        Activity & Status Timeline
                      </div>
                      {dealActivities.map((act) => (
                        <div
                          key={act.id}
                          className="p-2.5 rounded-lg bg-surface border border-tint/[0.06] text-xs flex items-center justify-between gap-2"
                        >
                          <span className="text-fg">{act.summary}</span>
                          <span className="text-[10px] text-fg-3 shrink-0">
                            {new Date(act.created_at).toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Right Column: Details, Opportunity Segmented Bar & Company People */}
                <div className="lg:col-span-5 p-5 space-y-5 bg-surface">
                  {/* Details */}
                  <div className="space-y-2.5">
                    <div className="text-[11.5px] font-medium r text-fg-3">
                      Details
                    </div>
                    <div className="p-3.5 rounded-xl bg-surface border border-tint/[0.07] space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-fg-3">Status</span>
                        <span className="font-medium text-brand">
                          {PIPELINE_STAGES.find((s) => s.id === activeDeal.stage)?.label || activeDeal.stage}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-fg-3">Email</span>
                        <span className="text-fg truncate">{activeDeal.contact_email || '—'}</span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-fg-3">Phone</span>
                        <span className="text-fg truncate tabular-nums">{activeDeal.contact_phone || '—'}</span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-fg-3">Company</span>
                        <span className="text-fg truncate">{activeDeal.company || '—'}</span>
                      </div>
                    </div>
                  </div>

                  {/* Opportunity */}
                  <div className="space-y-2.5">
                    <div className="text-[11.5px] font-medium r text-fg-3">
                      Opportunity Stage
                    </div>
                    <div className="p-3.5 rounded-xl bg-surface border border-tint/[0.07] space-y-3">
                      <div className="grid grid-cols-3 gap-1.5">
                        {PIPELINE_STAGES.map((s) => {
                          const isCurrent = activeDeal.stage === s.id;
                          return (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => handleMoveStage(activeDeal.id, s.id)}
                              className={`px-2 py-1.5 rounded-lg text-[10px] font-medium border transition-colors ${
                                isCurrent
                                  ? `${s.accent}`
                                  : 'border-tint/[0.08] bg-canvas text-fg-3 hover:text-fg'
                              }`}
                            >
                              {s.label}
                            </button>
                          );
                        })}
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11.5px] r text-fg-3 mb-1">
                            Deal Value ($)
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={editValueDollars}
                            onChange={(e) => setEditValueDollars(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-lg bg-canvas border border-tint/[0.1] text-xs text-fg font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[11.5px] r text-fg-3 mb-1">
                            Close Date
                          </label>
                          <DateField label="Close date" placeholder="Pick a date" value={editCloseDate || null} onChange={(date) => setEditCloseDate(date)} onClear={() => setEditCloseDate('')} className="w-full h-8 text-xs" />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11.5px] r text-fg-3 mb-1">
                          Deal Notes
                        </label>
                        <textarea
                          rows={2}
                          value={editNotes}
                          onChange={(e) => setEditNotes(e.target.value)}
                          placeholder="Key requirements, decision makers, next steps..."
                          className="w-full px-2.5 py-1.5 rounded-lg bg-canvas border border-tint/[0.1] text-xs text-fg resize-none"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={handleSaveDealDetails}
                        disabled={savingDetail}
                        className="w-full px-3 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-medium text-white disabled:opacity-50"
                      >
                        {savingDetail ? 'Saving...' : 'Save Deal Details'}
                      </button>
                    </div>
                  </div>

                  {/* People at Company */}
                  {companyPeople.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[11.5px] font-medium r text-fg-3">
                        People at {activeDeal.company || activeDeal.contact_email?.split('@')[1]} ({companyPeople.length})
                      </div>
                      <div className="space-y-1.5">
                        {companyPeople.map((p) => {
                          const pName = [p.first_name, p.last_name].filter(Boolean).join(' ').trim() || p.email;
                          const isSame = p.email.toLowerCase() === (activeDeal.contact_email || '').toLowerCase();
                          return (
                            <div
                              key={p.id}
                              className={`p-2.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                                isSame
                                  ? 'bg-brand/10 border-transparent text-fg'
                                  : 'bg-surface border-tint/[0.06] text-fg-2'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="font-medium truncate">{pName}</div>
                                <div className="text-[10px] text-fg-3 truncate">{p.email}</div>
                              </div>
                              {p.job_title && (
                                <span className="text-[10px] text-fg-3 shrink-0">{p.job_title}</span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>,
        document.body
      )}

      <ConfirmDialog
        open={confirmDeleteDealOpen}
        onOpenChange={setConfirmDeleteDealOpen}
        title="Delete Opportunity?"
        description={`This permanently removes "${activeDeal?.title || 'this deal'}" along with its follow-up tasks and activity timeline.`}
        confirmLabel="Delete Deal"
        onConfirm={handleDeleteDeal}
      />

      <ContactDrawer
        leadId={activeContactLeadId}
        onClose={() => setActiveContactLeadId(null)}
        onUpdated={() => fetchDeals(undefined, true)}
        onOpenDeal={(dealId) => {
          setActiveContactLeadId(null);
          setCrmSubTab('opportunities');
          loadDealDetail(dealId);
        }}
      />
    </div>
  );
}
