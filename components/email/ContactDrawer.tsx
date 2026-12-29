'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { FaWhatsapp } from 'react-icons/fa';
import { contactLabel, dealTitle, emailThreadHref, whatsappChatHref } from '@/lib/crm/shared';
import {
  X,
  Copy,
  Check,
  Mail,
  Briefcase,
  CheckSquare,
  Ban,
  ExternalLink,
  Building2,
  Phone,
  Globe,
  Tag,
  Plus,
  Send,
  MousePointerClick,
  MailOpen,
  MessageSquare,
  Clock,
  Loader2,
  RefreshCw,
  AlertCircle,
  User,
  DollarSign,
} from 'lucide-react';
import { SkeletonBlock } from '@/components/email/ui';
import { describeTimezoneSource } from '@/lib/email/lead-timezone';
import { getAllTimezoneOptions } from '@/lib/email/timezones';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { MAX } from '@/lib/validation/limits';
import { DateField } from '@/components/whatsapp/date-field';
import { AiMark } from '@/components/platform/ai-mark';

const CONTACT_TIMEZONE_OPTIONS: string[] = getAllTimezoneOptions().map((o) => o.value);

function pickLocation(c: Record<string, any>) {
  return {
    country: c.country ?? null,
    state: c.state ?? null,
    city: c.city ?? null,
    timezone: c.timezone ?? null,
    timezone_source: c.timezone_source ?? null,
    effective_timezone: c.effective_timezone ?? null,
    effective_timezone_source: c.effective_timezone_source ?? null,
  };
}

export interface ContactDrawerProps {
  leadId: string | null;
  onClose: () => void;
  onUpdated?: () => void;
  onOpenDeal?: (dealId: string) => void;
}

const UNASSIGNED_SENTINEL = '__unassigned__';

const CRM_STAGE_OPTIONS = [
  { value: 'lead', label: 'Lead', dot: 'bg-fg-3' },
  { value: 'interested', label: 'Interested', dot: 'bg-emerald-400' },
  { value: 'meeting_booked', label: 'Meeting Booked', dot: 'bg-brand' },
  { value: 'meeting_completed', label: 'Meeting Completed', dot: 'bg-violet2' },
  { value: 'proposal_sent', label: 'Proposal Sent', dot: 'bg-violet-400' },
  { value: 'won', label: 'Won', dot: 'bg-emerald-500' },
  { value: 'lost', label: 'Lost', dot: 'bg-rose-400' },
  { value: 'not_interested', label: 'Not Interested', dot: 'bg-amber-400' },
  { value: 'unsubscribe', label: 'Unsubscribed', dot: 'bg-rose-500' },
];

const VERIFY_BADGE: Record<string, string> = {
  valid: 'bg-success/15 text-success border-transparent',
  safe: 'bg-success/15 text-success border-transparent',
  risky: 'bg-warning/15 text-warning border-transparent',
  catchall: 'bg-warning/15 text-warning border-transparent',
  invalid: 'bg-danger/15 text-danger border-transparent',
};

export function ContactDrawer({ leadId, onClose, onUpdated, onOpenDeal }: ContactDrawerProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [savingField, setSavingField] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [activeSection, setActiveSection] = useState<'overview' | 'crm' | 'activity'>('overview');

  const [contact, setContact] = useState<any>(null);
  const [hasSalesCrm, setHasSalesCrm] = useState(true);
  const [deals, setDeals] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [teamMembers, setTeamMembers] = useState<any[]>([]);
  const [timeline, setTimeline] = useState<any[]>([]);
  const [timelineFilter, setTimelineFilter] = useState<'all' | 'email' | 'whatsapp' | 'crm' | 'note'>('all');

  const [copiedEmail, setCopiedEmail] = useState(false);
  const [tagInput, setTagInput] = useState('');
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDue, setTaskDue] = useState('');
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Editable inline properties
  const [crmStatus, setCrmStatus] = useState('lead');
  const [assignedTo, setAssignedTo] = useState('');
  const [dealValueDollars, setDealValueDollars] = useState('0');
  const [phone, setPhone] = useState('');
  const [company, setCompany] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');
  const [country, setCountry] = useState('');
  const [region, setRegion] = useState('');
  const [city, setCity] = useState('');
  const [leadTimezone, setLeadTimezone] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [notes, setNotes] = useState('');

  const loadContact = useCallback(async (id: string) => {
    setLoading(true);
    setLoadError(null);
    setFeedback(null);
    try {
      const res = await fetch(`/api/email/crm/leads/${id}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.contact) {
        const c = data.contact;
        setContact(c);
        setHasSalesCrm(data.has_sales_crm !== false);
        setDeals(data.deals || []);
        setTasks(data.tasks || []);
        setCampaigns(data.campaigns || []);
        setTeamMembers(data.team_members || []);
        setTimeline(data.timeline || []);

        setCrmStatus(c.crm_status || 'lead');
        setAssignedTo(c.assigned_to_user_id || '');
        const primaryDeal = (data.deals || [])[0];
        setDealValueDollars(
          primaryDeal ? String(Math.round(Number(primaryDeal.value_cents || 0) / 100)) : '0'
        );
        setPhone(c.phone || '');
        setCompany(c.company || '');
        setJobTitle(c.job_title || '');
        setLinkedinUrl(c.linkedin_url || '');
        setCountry(c.country || '');
        setRegion(c.state || '');
        setCity(c.city || '');
        setLeadTimezone(c.timezone || '');
        setTags(Array.isArray(c.tags) ? c.tags : []);
        setNotes(c.crm_notes || '');
      } else {
        setContact(null);
        setLoadError(data.error || `Failed to load contact (HTTP ${res.status}).`);
      }
    } catch {
      setContact(null);
      setLoadError('Network error loading contact record.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!leadId) return;
    setContact(null);
    setActiveSection('overview');
    setShowTaskForm(false);
    loadContact(leadId);
  }, [leadId, loadContact]);

  useEffect(() => {
    if (!leadId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [leadId, onClose]);

  const autoSavePatch = async (payload: Record<string, any>): Promise<boolean> => {
    if (!leadId) return false;
    setSavingField('saving');
    try {
      const res = await fetch(`/api/email/crm/leads/${leadId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        setSavingField('saved');
        onUpdated?.();
        setTimeout(() => setSavingField((cur) => (cur === 'saved' ? 'idle' : cur)), 1800);
        return true;
      } else {
        const d = await res.json().catch(() => ({}));
        setSavingField('error');
        if (d.error) {
          setFeedback({ type: 'error', message: d.error });
        }
      }
    } catch {
      setSavingField('error');
    }
    return false;
  };

  // Keeps what was saved, so leaving the same field again doesn't save it twice.
  const saveField = async (key: string, value: string) => {
    if (await autoSavePatch({ [key]: value })) setContact((prev: any) => (prev ? { ...prev, [key]: value } : prev));
  };

  // Saves a location field, then reads back the stored and effective timezone
  // so the drawer shows what the next send will use.
  const saveLocationField = async (payload: Record<string, any>) => {
    const ok = await autoSavePatch(payload);
    if (!ok || !leadId) return;
    try {
      const res = await fetch(`/api/email/crm/leads/${leadId}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.contact) {
        const c = data.contact;
        setContact((prev: any) => (prev ? { ...prev, ...pickLocation(c) } : prev));
        setCountry(c.country || '');
        setRegion(c.state || '');
        setCity(c.city || '');
        setLeadTimezone(c.timezone || '');
      }
    } catch {
      // The save itself worked; the read-back is only for display.
    }
  };

  const handleOpenInUnibox = () => {
    if (!contact) return;
    const targetUrl = contact.thread_key ? emailThreadHref(contact.thread_key) : '/dashboard/email?tab=unibox';
    if (pathname === '/dashboard/email') {
      window.history.pushState(window.history.state, '', targetUrl);
      window.dispatchEvent(new PopStateEvent('popstate'));
    } else {
      router.push(targetUrl);
    }
    onClose();
  };

  const handleCreateOrOpenDeal = async () => {
    if (!contact) return;
    const existing = deals[0];
    if (existing) {
      if (onOpenDeal) {
        onClose();
        onOpenDeal(existing.id);
      } else {
        setActiveSection('crm');
      }
      return;
    }

    setActionBusy('deal');
    try {
      const fullName = [contact.first_name, contact.last_name].filter(Boolean).join(' ').trim();
      const title = dealTitle({ ...contact, company });
      const res = await fetch('/api/email/crm/deals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lead_id: contact.id,
          campaign_lead_id: contact.primary_campaign_lead_id,
          thread_key: contact.thread_key || null,
          title,
          company: company || null,
          contact_name: fullName || null,
          contact_email: contact.email,
          contact_phone: contact.phone_e164 || null,
          stage: ['lead', 'interested', 'meeting_booked', 'meeting_completed', 'proposal_sent', 'won', 'lost'].includes(crmStatus)
            ? crmStatus
            : 'interested',
          value_dollars: Number(dealValueDollars || 0),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setFeedback({ type: 'success', message: 'Deal linked to contact.' });
        setActiveSection('crm');
        await loadContact(contact.id);
        onUpdated?.();
      } else {
        setFeedback({ type: 'error', message: data.error || 'Could not create deal.' });
      }
    } finally {
      setActionBusy(null);
    }
  };

  const handleCreateQuickTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contact || !taskTitle.trim()) return;
    setActionBusy('task');
    try {
      let targetDealId = deals[0]?.id;
      if (!targetDealId) {
        const fullName = [contact.first_name, contact.last_name].filter(Boolean).join(' ').trim();
        const dealRes = await fetch('/api/email/crm/deals', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lead_id: contact.id,
            campaign_lead_id: contact.primary_campaign_lead_id,
            title: dealTitle({ ...contact, company }),
            company: company || null,
            contact_name: fullName || null,
            contact_email: contact.email,
            contact_phone: contact.phone_e164 || null,
            stage: 'interested',
            value_dollars: Number(dealValueDollars || 0),
          }),
        });
        const dealData = await dealRes.json().catch(() => ({}));
        if (!dealRes.ok || !dealData.deal?.id) {
          setFeedback({ type: 'error', message: dealData.error || 'Upgrade plan or link a deal first to add tasks.' });
          return;
        }
        targetDealId = dealData.deal.id;
      }

      const taskRes = await fetch(`/api/email/crm/deals/${targetDealId}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: taskTitle.trim(),
          due_at: taskDue ? new Date(taskDue).toISOString() : null,
        }),
      });
      if (taskRes.ok) {
        setTaskTitle('');
        setTaskDue('');
        setShowTaskForm(false);
        setActiveSection('crm');
        setFeedback({ type: 'success', message: 'Follow-up task added.' });
        await loadContact(contact.id);
        onUpdated?.();
      } else {
        const td = await taskRes.json().catch(() => ({}));
        setFeedback({ type: 'error', message: td.error || 'Failed creating task.' });
      }
    } finally {
      setActionBusy(null);
    }
  };

  const handleToggleTask = async (taskId: string, nextCompleted: boolean) => {
    setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, completed: nextCompleted } : t)));
    try {
      const res = await fetch(`/api/email/crm/tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ completed: nextCompleted }),
      });
      if (res.ok) {
        onUpdated?.();
      } else if (contact?.id) {
        await loadContact(contact.id);
      }
    } catch {
      if (contact?.id) await loadContact(contact.id);
    }
  };

  // both ways of reaching them: the email address and the WhatsApp number
  const toBlock = () =>
    [
      contact?.email && !contact.email_blocked ? { value: contact.email as string, type: 'email' } : null,
      contact?.phone_e164 && !contact.phone_blocked ? { value: contact.phone_e164 as string, type: 'phone' } : null,
    ].filter(Boolean) as { value: string; type: string }[];

  const handleMoveToDnc = async () => {
    if (!contact) return;
    const entries = toBlock();
    if (!entries.length) return;
    setActionBusy('dnc');
    try {
      for (const entry of entries) {
        const res = await fetch('/api/email/blocklist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...entry, reason: 'manual' }),
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          setFeedback({ type: 'error', message: d.error || 'Could not add this contact to your blocklist.' });
          return;
        }
      }
      await autoSavePatch({ crm_status: 'unsubscribe' });
      setCrmStatus('unsubscribe');
      await loadContact(contact.id);
      setFeedback({ type: 'success', message: `${entries.map((e) => e.value).join(' and ')} added to your blocklist.` });
      onUpdated?.();
    } finally {
      setActionBusy(null);
    }
  };

  const filteredTimeline = useMemo(() => {
    if (timelineFilter === 'all') return timeline;
    if (timelineFilter === 'email' || timelineFilter === 'whatsapp') return timeline.filter((t) => t.channel === timelineFilter);
    if (timelineFilter === 'crm') return timeline.filter((t) => t.channel === 'crm' || t.channel === 'task');
    return timeline.filter((t) => t.channel === 'note');
  }, [timeline, timelineFilter]);

  const openTaskCount = useMemo(() => tasks.filter((t) => !t.completed).length, [tasks]);
  const activeStageMeta = useMemo(
    () => CRM_STAGE_OPTIONS.find((s) => s.value === crmStatus) || CRM_STAGE_OPTIONS[0],
    [crmStatus]
  );

  if (!leadId || typeof document === 'undefined') return null;

  const fullName = contact
    ? contactLabel(contact)
    : loading
    ? 'Loading Contact...'
    : 'Contact Unavailable';

  const initials = contact
    ? fullName
        .split(/\s+/)
        .slice(0, 2)
        .map((p: string) => p[0]?.toUpperCase() || '')
        .join('')
    : 'C';

  return createPortal(
    <div
      className="fixed inset-0 z-[80] bg-scrim flex justify-end"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Contact 360 Drawer"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl h-full bg-surface border-l border-line shadow-xl flex flex-col overflow-hidden animate-drawer-in"
      >
        {/* Top Sticky CRM Header */}
        <div className="px-5 pt-5 pb-3 border-b border-tint/[0.08] bg-surface shrink-0 space-y-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-11 h-11 rounded-xl bg-brand/15 border border-transparent text-brand flex items-center justify-center font-semibold text-sm shrink-0">
                {initials || 'C'}
              </div>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <h2 className="text-base font-semibold text-fg truncate">{fullName}</h2>
                  {contact?.verification_status && (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-medium border capitalize ${
                        VERIFY_BADGE[contact.verification_status] ||
                        'bg-tint/[0.05] text-fg-2 border-tint/[0.08]'
                      }`}
                    >
                      {contact.verification_status}
                    </span>
                  )}
                  {contact?.icp_fit_score !== null && contact?.icp_fit_score !== undefined && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-medium tabular-nums bg-brand/10 text-brand">
                      ICP {contact.icp_fit_score}
                    </span>
                  )}
                  {contact?.is_dnc && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-danger/15 text-danger border border-transparent">
                      Blocklisted
                    </span>
                  )}
                </div>

                {(jobTitle || company) && (
                  <p className="text-xs text-fg-3 truncate">
                    {[jobTitle, company].filter(Boolean).join(' · ')}
                  </p>
                )}

                {(contact?.email || phone) && (
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    {contact?.email && (
                    <div className="inline-flex items-center gap-1 min-w-0">
                      <span className="text-xs text-fg-2 truncate">{contact.email}</span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(contact.email);
                          setCopiedEmail(true);
                          setTimeout(() => setCopiedEmail(false), 1800);
                        }}
                        className="p-1 rounded text-fg-3 hover:text-fg transition-colors shrink-0"
                        aria-label="Copy email"
                      >
                        {copiedEmail ? <Check className="w-3 h-3 text-success" /> : <Copy className="w-3 h-3" />}
                      </button>
                    </div>
                    )}
                    {phone && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-fg-3 tabular-nums">
                        <Phone className="w-3 h-3 text-fg-3" />
                        {phone}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {savingField === 'saving' && (
                <span className="text-[11px] text-fg-3 inline-flex items-center gap-1">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Saving
                </span>
              )}
              {savingField === 'saved' && (
                <span className="text-[11px] text-success inline-flex items-center gap-1">
                  <Check className="w-3 h-3" />
                  Saved
                </span>
              )}
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-fg-3 hover:text-fg hover:bg-tint/[0.06] transition-colors"
                aria-label="Close drawer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Quick Actions Bar */}
          {contact && (
            <div className="flex flex-wrap items-center gap-2">
              {contact.email && (
                <button
                  type="button"
                  onClick={handleOpenInUnibox}
                  className="h-9 px-3 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>Reply in Unibox</span>
                </button>
              )}
              {contact.whatsapp_contact && (
                <Link
                  href={whatsappChatHref(contact.whatsapp_contact)}
                  className="h-9 px-3 rounded-lg bg-success/10 border border-transparent text-xs font-semibold text-success inline-flex items-center gap-1.5"
                >
                  <FaWhatsapp className="w-3.5 h-3.5" />
                  <span>Open WhatsApp chat</span>
                </Link>
              )}
              <button
                type="button"
                onClick={handleCreateOrOpenDeal}
                disabled={actionBusy === 'deal'}
                className="h-9 px-3 rounded-lg bg-surface hover:bg-surface-3 border border-tint/[0.08] text-xs font-medium text-fg inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                {actionBusy === 'deal' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Briefcase className="w-3.5 h-3.5 text-fg-3" />
                )}
                <span>{deals[0] ? 'Open Linked Deal' : 'Create Deal'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowTaskForm((v) => !v)}
                className={`h-9 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                  showTaskForm
                    ? 'bg-brand/15 border-transparent text-brand'
                    : 'bg-surface hover:bg-surface-3 border-tint/[0.08] text-fg'
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5" />
                <span>Add Task</span>
              </button>
              <button
                type="button"
                onClick={handleMoveToDnc}
                disabled={actionBusy === 'dnc' || toBlock().length === 0}
                className="h-9 px-3 rounded-lg bg-surface hover:bg-danger/10 border border-tint/[0.08] hover:border-danger/40 text-xs font-medium text-danger inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <Ban className="w-3.5 h-3.5" />
                <span>{toBlock().length === 0 ? 'On your blocklist' : 'Add to blocklist'}</span>
              </button>
            </div>
          )}

          {feedback && (
            <div
              className={`px-3 py-2 rounded-lg text-xs border flex items-center justify-between gap-2 ${
                feedback.type === 'success'
                  ? 'bg-success/10 border-transparent text-success'
                  : 'bg-danger/10 border-transparent text-danger'
              }`}
            >
              <span>{feedback.message}</span>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                className="text-current opacity-70 hover:opacity-100"
                aria-label="Dismiss"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {showTaskForm && contact && (
            <form
              onSubmit={handleCreateQuickTask}
              className="p-3 rounded-xl bg-surface border border-tint/[0.08] flex flex-wrap items-center gap-2"
            >
              <input
                type="text"
                required
                value={taskTitle} maxLength={MAX.title}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder="e.g. Send tailored Loom video..."
                className="flex-1 min-w-[180px] h-9 px-2.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-xs text-fg focus:outline-none focus:border-brand"
              />
              <DateField label="Task due date" placeholder="Due date" value={taskDue || null} onChange={(date) => setTaskDue(date)} onClear={() => setTaskDue('')} className="h-9 text-xs" />
              <button
                type="submit"
                disabled={actionBusy === 'task'}
                className="h-9 px-3 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {actionBusy === 'task' && <Loader2 className="w-3 h-3 animate-spin" />}
                Save Task
              </button>
            </form>
          )}

          {/* CRM Section Tabs */}
          {contact && (
            <div className="flex items-center gap-1 pt-1">
              {[
                { id: 'overview', label: 'Overview & Notes' },
                {
                  id: 'crm',
                  label: 'Deals & Tasks',
                  count: deals.length + openTaskCount,
                },
                {
                  id: 'activity',
                  label: 'Activity',
                  count: timeline.length,
                },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveSection(tab.id as any)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                    activeSection === tab.id
                      ? 'bg-surface-3 text-fg border border-tint/[0.1]'
                      : 'text-fg-3 hover:text-fg hover:bg-tint/[0.04]'
                  }`}
                >
                  <span>{tab.label}</span>
                  {typeof tab.count === 'number' && (
                    <span className="px-1.5 py-0.2 rounded-full bg-tint/[0.06] text-[10px] tabular-nums text-fg-2">
                      {tab.count}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 bg-canvas/60">
          {loading && !contact ? (
            <div className="space-y-4">
              <SkeletonBlock className="h-28 w-full" />
              <SkeletonBlock className="h-44 w-full" />
              <SkeletonBlock className="h-32 w-full" />
            </div>
          ) : !contact ? (
            <div className="rounded-xl border border-transparent bg-danger/10 p-5 text-center space-y-3">
              <AlertCircle className="w-6 h-6 text-danger mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-fg">Unable to load contact</p>
                <p className="text-xs text-fg-3">{loadError || 'This contact could not be found.'}</p>
              </div>
              <button
                type="button"
                onClick={() => leadId && loadContact(leadId)}
                className="h-9 px-3.5 rounded-lg bg-surface border border-tint/[0.08] hover:bg-surface-3 text-xs font-medium text-fg inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry
              </button>
            </div>
          ) : activeSection === 'overview' ? (
            <>
              {/* Pipeline & Ownership Card */}
              <section className="rounded-xl bg-surface border border-tint/[0.08] p-4 space-y-3.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className={`w-2 h-2 rounded-full ${activeStageMeta.dot}`} />
                    <h3 className="text-xs font-semibold text-fg">Pipeline &amp; Ownership</h3>
                  </div>
                  <span className="text-[11px] text-fg-3">Auto-saves on change</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="min-w-0">
                    <label className="text-[11px] text-fg-3 block mb-1.5">CRM Stage</label>
                    <Select
                      value={crmStatus}
                      onValueChange={(next) => {
                        setCrmStatus(next);
                        autoSavePatch({ crm_status: next });
                      }}
                    >
                      <SelectTrigger className="h-9 w-full min-w-0 truncate bg-surface border-tint/[0.08] text-xs text-fg">
                        <SelectValue placeholder="Select stage" />
                      </SelectTrigger>
                      <SelectContent className="sp-solid z-[95] bg-surface text-fg border border-line shadow-xl">
                        {CRM_STAGE_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            <span className="inline-flex items-center gap-2">
                              <span className={`w-1.5 h-1.5 rounded-full ${opt.dot}`} />
                              <span>{opt.label}</span>
                            </span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="min-w-0">
                    <label className="text-[11px] text-fg-3 block mb-1.5">Assigned Owner</label>
                    <Select
                      value={assignedTo || UNASSIGNED_SENTINEL}
                      onValueChange={(val) => {
                        const next = val === UNASSIGNED_SENTINEL ? '' : val;
                        setAssignedTo(next);
                        autoSavePatch({ assigned_to_user_id: next || null });
                      }}
                    >
                      <SelectTrigger className="h-9 w-full min-w-0 truncate bg-surface border-tint/[0.08] text-xs text-fg">
                        <User className="w-3.5 h-3.5 text-fg-3 mr-1.5 shrink-0" />
                        <SelectValue placeholder="Unassigned" />
                      </SelectTrigger>
                      <SelectContent className="sp-solid z-[95] bg-surface text-fg border border-line shadow-xl">
                        <SelectItem value={UNASSIGNED_SENTINEL}>Unassigned</SelectItem>
                        {teamMembers.map((m) => (
                          <SelectItem key={m.user_id} value={m.user_id}>
                            {m.full_name ? `${m.full_name} (${m.email})` : m.email}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="min-w-0">
                    <label className="text-[11px] text-fg-3 block mb-1.5">Deal Value ($)</label>
                    <div className="relative flex items-center">
                      <DollarSign className="w-3.5 h-3.5 text-fg-3 absolute left-2.5 pointer-events-none" />
                      <input
                        type="number"
                        min={0}
                        disabled={!hasSalesCrm}
                        value={dealValueDollars}
                        onChange={(e) => setDealValueDollars(e.target.value)}
                        onBlur={() =>
                          hasSalesCrm &&
                          Number(dealValueDollars || 0) !== Math.round(Number(deals[0]?.value_cents || 0) / 100) &&
                          autoSavePatch({ deal_value_dollars: Number(dealValueDollars || 0) })
                        }
                        title={hasSalesCrm ? 'Estimated deal value in USD' : 'Upgrade plan to track Deal Values'}
                        className="h-9 w-full min-w-0 pl-7 pr-2.5 rounded-lg bg-surface border border-tint/[0.08] text-xs font-mono tabular-nums text-fg focus:outline-none focus:border-brand disabled:opacity-50"
                      />
                    </div>
                  </div>
                </div>
              </section>

              {/* Contact & Company Details */}
              <section className="rounded-xl bg-surface border border-tint/[0.08] p-4 space-y-3.5">
                <h3 className="text-xs font-semibold text-fg">Contact &amp; Company</h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="min-w-0">
                    <label className="text-[11px] text-fg-3 block mb-1.5">Company</label>
                    <div className="relative flex items-center">
                      <Building2 className="w-3.5 h-3.5 text-fg-3 absolute left-2.5 pointer-events-none" />
                      <input
                        type="text"
                        value={company}
                        onChange={(e) => setCompany(e.target.value)}
                        onBlur={() => company !== (contact?.company || '') && saveField('company', company)}
                        placeholder="Company name"
                        className="h-9 w-full min-w-0 pl-8 pr-2.5 rounded-lg bg-surface border border-tint/[0.08] text-xs text-fg focus:outline-none focus:border-brand"
                      />
                    </div>
                  </div>

                  <div className="min-w-0">
                    <label className="text-[11px] text-fg-3 block mb-1.5">Job Title</label>
                    <input
                      type="text"
                      value={jobTitle} maxLength={MAX.title}
                      onChange={(e) => setJobTitle(e.target.value)}
                      onBlur={() => jobTitle !== (contact?.job_title || '') && saveField('job_title', jobTitle)}
                      placeholder="Role / title"
                      className="h-9 w-full min-w-0 px-2.5 rounded-lg bg-surface border border-tint/[0.08] text-xs text-fg focus:outline-none focus:border-brand"
                    />
                  </div>

                  <div className="min-w-0">
                    <label className="text-[11px] text-fg-3 block mb-1.5">Phone</label>
                    <div className="relative flex items-center">
                      <Phone className="w-3.5 h-3.5 text-fg-3 absolute left-2.5 pointer-events-none" />
                      <input
                        type="text"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        onBlur={() => phone !== (contact?.phone || '') && saveField('phone', phone)}
                        placeholder="+1 (555) 000-0000"
                        className="h-9 w-full min-w-0 pl-8 pr-2.5 rounded-lg bg-surface border border-tint/[0.08] text-xs font-mono text-fg focus:outline-none focus:border-brand"
                      />
                    </div>
                  </div>

                  <div className="min-w-0">
                    <label className="text-[11px] text-fg-3 block mb-1.5">LinkedIn URL</label>
                    <div className="relative flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5 text-fg-3 absolute left-2.5 pointer-events-none" />
                      <input
                        type="url"
                        value={linkedinUrl}
                        onChange={(e) => setLinkedinUrl(e.target.value)}
                        onBlur={() => linkedinUrl !== (contact?.linkedin_url || '') && saveField('linkedin_url', linkedinUrl)}
                        placeholder="https://linkedin.com/in/..."
                        className="h-9 w-full min-w-0 pl-8 pr-2.5 rounded-lg bg-surface border border-tint/[0.08] text-xs text-fg focus:outline-none focus:border-brand"
                      />
                      {linkedinUrl && (
                        <a
                          href={linkedinUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="h-9 w-9 inline-flex items-center justify-center rounded-lg bg-surface border border-tint/[0.08] text-fg-3 hover:text-fg shrink-0"
                          aria-label="Open LinkedIn"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                  </div>
                </div>

                {/* Location & timezone */}
                {contact?.location_supported !== false && (
                  <div className="space-y-2 pt-1">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                      <div className="min-w-0">
                        <label className="text-[11px] text-fg-3 block mb-1.5">Country</label>
                        <input
                          type="text"
                          value={country}
                          onChange={(e) => setCountry(e.target.value)}
                          onBlur={() => country !== (contact?.country || '') && saveLocationField({ country })}
                          placeholder="e.g. US, Germany"
                          className="h-9 w-full min-w-0 px-2.5 rounded-lg bg-surface border border-tint/[0.08] text-xs text-fg focus:outline-none focus:border-brand"
                        />
                      </div>
                      <div className="min-w-0">
                        <label className="text-[11px] text-fg-3 block mb-1.5">State / Region</label>
                        <input
                          type="text"
                          value={region}
                          onChange={(e) => setRegion(e.target.value)}
                          onBlur={() => region !== (contact?.state || '') && saveLocationField({ state: region })}
                          placeholder="e.g. California"
                          className="h-9 w-full min-w-0 px-2.5 rounded-lg bg-surface border border-tint/[0.08] text-xs text-fg focus:outline-none focus:border-brand"
                        />
                      </div>
                      <div className="min-w-0">
                        <label className="text-[11px] text-fg-3 block mb-1.5">City</label>
                        <input
                          type="text"
                          value={city}
                          onChange={(e) => setCity(e.target.value)}
                          onBlur={() => city !== (contact?.city || '') && saveLocationField({ city })}
                          placeholder="e.g. Austin"
                          className="h-9 w-full min-w-0 px-2.5 rounded-lg bg-surface border border-tint/[0.08] text-xs text-fg focus:outline-none focus:border-brand"
                        />
                      </div>
                    </div>
                    <div className="min-w-0">
                      <label className="text-[11px] text-fg-3 block mb-1.5">Timezone</label>
                      <div className="relative flex items-center">
                        <Clock className="w-3.5 h-3.5 text-fg-3 absolute left-2.5 pointer-events-none" />
                        <input
                          type="text"
                          list="contact-timezone-options"
                          value={leadTimezone}
                          onChange={(e) => setLeadTimezone(e.target.value)}
                          onBlur={() => leadTimezone !== (contact?.timezone || '') && saveLocationField({ timezone: leadTimezone })}
                          placeholder={contact?.effective_timezone || 'Worked out from location'}
                          className="h-9 w-full min-w-0 pl-8 pr-2.5 rounded-lg bg-surface border border-tint/[0.08] text-xs font-mono text-fg focus:outline-none focus:border-brand"
                        />
                        <datalist id="contact-timezone-options">
                          {CONTACT_TIMEZONE_OPTIONS.map((tz) => (
                            <option key={tz} value={tz} />
                          ))}
                        </datalist>
                      </div>
                      <p className="text-[11px] text-fg-3 mt-1.5">
                        {contact?.effective_timezone
                          ? `Campaigns set to send in each lead's local time use ${contact.effective_timezone} (${describeTimezoneSource(contact.effective_timezone_source)}).`
                          : "No timezone yet. Add a country or timezone, otherwise campaigns use their own timezone."}
                      </p>
                    </div>
                  </div>
                )}

                {/* Tags */}
                <div className="space-y-1.5 pt-1">
                  <label className="text-[11px] text-fg-3 block">Tags</label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {tags.map((tag) => (
                      <span
                        key={tag}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-surface border border-tint/[0.08] text-[11px] text-fg"
                      >
                        <Tag className="w-2.5 h-2.5 text-brand" />
                        <span>{tag}</span>
                        <button
                          type="button"
                          onClick={() => {
                            const nextTags = tags.filter((t) => t !== tag);
                            setTags(nextTags);
                            autoSavePatch({ tags: nextTags });
                          }}
                          className="text-fg-3 hover:text-fg ml-0.5"
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      </span>
                    ))}
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const clean = tagInput.trim();
                        if (!clean || tags.includes(clean)) return;
                        const nextTags = [...tags, clean];
                        setTags(nextTags);
                        setTagInput('');
                        autoSavePatch({ tags: nextTags });
                      }}
                      className="inline-flex items-center gap-1"
                    >
                      <input
                        type="text"
                        value={tagInput}
                        onChange={(e) => setTagInput(e.target.value)}
                        placeholder="+ Add tag"
                        className="h-7 w-28 px-2 rounded-md bg-surface border border-tint/[0.08] text-[11px] text-fg placeholder-zinc-500 focus:outline-none focus:border-brand"
                      />
                      {tagInput.trim() && (
                        <button
                          type="submit"
                          className="h-7 w-7 inline-flex items-center justify-center rounded-md bg-brand-solid text-white"
                          aria-label="Add tag"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      )}
                    </form>
                  </div>
                </div>

                {/* Enrolled Campaigns */}
                {campaigns.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-tint/[0.06]">
                    <span className="text-[11px] text-fg-3 block">
                      Enrolled Campaigns ({campaigns.length})
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {campaigns.map((c) => (
                        <span
                          key={c.campaign_lead_id}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface border border-tint/[0.08] text-[11px] text-fg"
                        >
                          <span className="truncate max-w-[200px]">{c.campaign_name}</span>
                          <span className="px-1.5 py-0.5 rounded bg-tint/[0.06] text-[10px] text-fg-3 capitalize">
                            {c.status}
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </section>

              {/* CRM Notes */}
              <section className="rounded-xl bg-surface border border-tint/[0.08] p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-fg">CRM Notes</h3>
                  <button
                    type="button"
                    onClick={() => autoSavePatch({ crm_notes: notes })}
                    disabled={savingField === 'saving'}
                    className="px-2.5 py-1 rounded-md bg-surface hover:bg-surface-3 border border-tint/[0.08] text-[11px] font-medium text-fg disabled:opacity-50"
                  >
                    Save Note
                  </button>
                </div>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  onBlur={() => notes !== (contact?.crm_notes || '') && saveField('crm_notes', notes)}
                  placeholder="Capture call notes, objections, budget, or next steps..."
                  className="w-full px-3 py-2 rounded-lg bg-surface border border-tint/[0.08] text-xs text-fg placeholder-zinc-500 focus:outline-none focus:border-brand leading-relaxed"
                />
              </section>
            </>
          ) : activeSection === 'crm' ? (
            <div className="space-y-4">
              {!hasSalesCrm && deals.length === 0 && tasks.length === 0 && (
                <div className="rounded-xl bg-brand/10 border border-transparent p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-xs font-semibold text-brand inline-flex items-center gap-1.5">
                      <AiMark className="w-3.5 h-3.5 text-brand" />
                      Sales CRM Pipeline (Deals &amp; Tasks)
                    </p>
                    <p className="text-[11px] text-fg-2">
                      Contact properties, stage, tags, and notes are active. Upgrade to unlock Deal cards &amp; Follow-up Tasks.
                    </p>
                  </div>
                  <Link
                    href="/dashboard/billing"
                    className="h-8 px-3 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-semibold text-white inline-flex items-center shrink-0"
                  >
                    Upgrade Plan
                  </Link>
                </div>
              )}

              {/* Deals Section */}
              <section className="rounded-xl bg-surface border border-tint/[0.08] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-fg">
                    Linked Deals ({deals.length})
                  </h3>
                  {!deals[0] && (
                    <button
                      type="button"
                      onClick={handleCreateOrOpenDeal}
                      disabled={actionBusy === 'deal'}
                      className="h-8 px-2.5 rounded-lg bg-surface hover:bg-surface-3 border border-tint/[0.08] text-[11px] font-medium text-fg inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-3 h-3" />
                      Create Deal
                    </button>
                  )}
                </div>

                {deals.length === 0 ? (
                  <p className="text-xs text-fg-3 py-3">
                    No deals linked to this contact yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {deals.map((deal) => (
                      <div
                        key={deal.id}
                        className="p-3 rounded-lg bg-surface border border-tint/[0.08] flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-xs font-medium text-fg truncate">{deal.title}</p>
                          <div className="flex items-center gap-2 text-[11px] text-fg-3">
                            <span className="capitalize">{String(deal.stage || 'lead').replace(/_/g, ' ')}</span>
                            <span>·</span>
                            <span className="font-mono tabular-nums text-success">
                              ${Math.round(Number(deal.value_cents || 0) / 100).toLocaleString()}
                            </span>
                          </div>
                        </div>
                        {onOpenDeal && (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenDeal(deal.id);
                            }}
                            className="h-8 px-2.5 rounded-lg bg-surface-3 hover:bg-tint/[0.1] border border-tint/[0.08] text-[11px] font-medium text-fg shrink-0"
                          >
                            Open Deal
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Tasks Section */}
              <section className="rounded-xl bg-surface border border-tint/[0.08] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-fg">
                    Follow-Up Tasks ({tasks.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowTaskForm(true)}
                    className="h-8 px-2.5 rounded-lg bg-surface hover:bg-surface-3 border border-tint/[0.08] text-[11px] font-medium text-fg inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-3 h-3" />
                    Add Task
                  </button>
                </div>

                {tasks.length === 0 ? (
                  <p className="text-xs text-fg-3 py-3">
                    No follow-up tasks scheduled.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {tasks.map((task) => (
                      <div
                        key={task.id}
                        className="p-3 rounded-lg bg-surface border border-tint/[0.08] flex items-center justify-between gap-3"
                      >
                        <label className="flex items-center gap-2.5 min-w-0 cursor-pointer">
                          <Checkbox
                            checked={Boolean(task.completed)}
                            onCheckedChange={(checked) => handleToggleTask(task.id, Boolean(checked))}
                          />
                          <span
                            className={`text-xs truncate ${
                              task.completed ? 'line-through text-fg-3' : 'text-fg'
                            }`}
                          >
                            {task.title}
                          </span>
                        </label>
                        {task.due_at && (
                          <span className="text-[11px] tabular-nums text-fg-3 shrink-0">
                            {new Date(task.due_at).toLocaleDateString()}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          ) : (
            /* Activity Timeline Section */
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-fg">Activity Timeline</h3>
                <div className="inline-flex items-center gap-1 rounded-lg bg-surface border border-tint/[0.08] p-0.5 text-[11px]">
                  {[
                    { id: 'all', label: 'All' },
                    { id: 'email', label: 'Email' },
                    { id: 'whatsapp', label: 'WhatsApp' },
                    { id: 'crm', label: 'Deals & Tasks' },
                    { id: 'note', label: 'Notes' },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setTimelineFilter(tab.id as any)}
                      className={`px-2.5 py-1 rounded-md transition-colors ${
                        timelineFilter === tab.id
                          ? 'bg-surface-3 text-fg font-medium'
                          : 'text-fg-3 hover:text-fg'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredTimeline.length === 0 ? (
                <div className="py-10 text-center rounded-xl border border-dashed border-tint/[0.08] text-xs text-fg-3">
                  No activity recorded in this channel yet.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredTimeline.map((item) => {
                    const ChannelIcon =
                      item.channel === 'whatsapp'
                        ? FaWhatsapp
                        : item.kind === 'email_opened'
                        ? MailOpen
                        : item.kind === 'link_clicked'
                        ? MousePointerClick
                        : item.kind === 'reply_received'
                        ? MessageSquare
                        : item.channel === 'email'
                        ? Send
                        : item.channel === 'task'
                        ? CheckSquare
                        : Briefcase;

                    return (
                      <div
                        key={item.id}
                        className="p-3.5 rounded-xl bg-surface border border-tint/[0.08] space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="p-1.5 rounded-lg bg-surface border border-tint/[0.08] text-brand shrink-0">
                              <ChannelIcon className="w-3.5 h-3.5" />
                            </span>
                            <div className="min-w-0 flex items-center gap-1.5">
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-tint/[0.05] border border-tint/[0.08] text-fg-2 capitalize">
                                {item.channel === 'whatsapp' ? 'WhatsApp' : item.channel}
                              </span>
                              <span className="text-xs font-medium text-fg truncate">
                                {item.title}
                              </span>
                            </div>
                          </div>
                          <span className="text-[10px] text-fg-3 tabular-nums shrink-0 inline-flex items-center gap-1">
                            <Clock className="w-2.5 h-2.5" />
                            {new Date(item.timestamp).toLocaleDateString()}
                          </span>
                        </div>
                        {item.body && (
                          <p className="text-[11px] text-fg-3 leading-relaxed pl-9 line-clamp-3">
                            {item.body}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>
      </aside>
    </div>,
    document.body
  );
}
