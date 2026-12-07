'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Copy,
  Check,
  Mail,
  Briefcase,
  CheckSquare,
  Ban,
  ExternalLink,
  Calendar,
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
} from 'lucide-react';
import { SkeletonBlock } from '@/components/email/ui';

export interface ContactDrawerProps {
  leadId: string | null;
  onClose: () => void;
  onUpdated?: () => void;
  onOpenDeal?: (dealId: string) => void;
}

const CRM_STAGE_OPTIONS = [
  { value: 'lead', label: 'Lead' },
  { value: 'interested', label: 'Interested' },
  { value: 'meeting_booked', label: 'Meeting Booked' },
  { value: 'meeting_completed', label: 'Meeting Completed' },
  { value: 'proposal_sent', label: 'Proposal Sent' },
  { value: 'won', label: 'Won' },
  { value: 'lost', label: 'Lost' },
  { value: 'not_interested', label: 'Not Interested' },
  { value: 'unsubscribe', label: 'Unsubscribed' },
];

const VERIFY_BADGE: Record<string, string> = {
  valid: 'bg-emerald-950/60 text-emerald-300 border-emerald-500/35',
  safe: 'bg-emerald-950/60 text-emerald-300 border-emerald-500/35',
  risky: 'bg-amber-950/60 text-amber-300 border-amber-500/35',
  catchall: 'bg-amber-950/60 text-amber-300 border-amber-500/35',
  invalid: 'bg-rose-950/60 text-rose-300 border-rose-500/35',
};

export function ContactDrawer({ leadId, onClose, onUpdated, onOpenDeal }: ContactDrawerProps) {
  const [loading, setLoading] = useState(false);
  const [savingField, setSavingField] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [contact, setContact] = useState<any>(null);
  const [deals, setDeals] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [teamMembers, setTeamMembers] = useState<any[]>([]);
  const [timeline, setTimeline] = useState<any[]>([]);
  const [timelineFilter, setTimelineFilter] = useState<'all' | 'email' | 'crm' | 'note'>('all');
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
  const [tags, setTags] = useState<string[]>([]);
  const [notes, setNotes] = useState('');

  const loadContact = useCallback(async (id: string) => {
    setLoading(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/email/crm/leads/${id}`);
      const data = await res.json();
      if (res.ok && data.success && data.contact) {
        const c = data.contact;
        setContact(c);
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
        setTags(Array.isArray(c.tags) ? c.tags : []);
        setNotes(c.crm_notes || '');
      }
    } catch {
      setFeedback({ type: 'error', message: 'Failed loading contact record.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!leadId) return;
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

  const autoSavePatch = async (payload: Record<string, any>) => {
    if (!leadId) return;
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
      } else {
        setSavingField('error');
      }
    } catch {
      setSavingField('error');
    }
  };

  const handleOpenInUnibox = () => {
    if (!contact) return;
    const targetUrl = contact.thread_key
      ? `/dashboard/email?tab=unibox&thread=${encodeURIComponent(contact.thread_key)}`
      : `/dashboard/email?tab=unibox`;
    window.history.pushState(window.history.state, '', targetUrl);
    window.dispatchEvent(new PopStateEvent('popstate'));
    onClose();
  };

  const handleCreateOrOpenDeal = async () => {
    if (!contact) return;
    const existing = deals[0];
    if (existing) {
      if (onOpenDeal) {
        onClose();
        onOpenDeal(existing.id);
      }
      return;
    }

    setActionBusy('deal');
    try {
      const fullName = [contact.first_name, contact.last_name].filter(Boolean).join(' ').trim();
      const title = company ? `${company}${fullName ? ` — ${fullName}` : ''}` : fullName || contact.email;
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
          stage: ['lead', 'interested', 'meeting_booked', 'meeting_completed', 'proposal_sent', 'won', 'lost'].includes(crmStatus)
            ? crmStatus
            : 'interested',
          value_dollars: Number(dealValueDollars || 0),
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setFeedback({ type: 'success', message: 'Deal linked to contact.' });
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
            title: company ? `${company} — ${fullName || contact.email}` : fullName || contact.email,
            company: company || null,
            contact_name: fullName || null,
            contact_email: contact.email,
            stage: 'interested',
            value_dollars: Number(dealValueDollars || 0),
          }),
        });
        const dealData = await dealRes.json();
        if (!dealRes.ok || !dealData.deal?.id) {
          setFeedback({ type: 'error', message: dealData.error || 'Upgrade or link deal first to add task.' });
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
        setFeedback({ type: 'success', message: 'Follow-up task added.' });
        await loadContact(contact.id);
        onUpdated?.();
      }
    } finally {
      setActionBusy(null);
    }
  };

  const handleMoveToDnc = async () => {
    if (!contact) return;
    setActionBusy('dnc');
    try {
      const res = await fetch('/api/email/blocklist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          value: contact.email,
          type: 'email',
          reason: 'manual',
        }),
      });
      if (res.ok) {
        await autoSavePatch({ crm_status: 'unsubscribe' });
        setCrmStatus('unsubscribe');
        setFeedback({ type: 'success', message: `${contact.email} added to Global Blocklist (DNC).` });
        await loadContact(contact.id);
        onUpdated?.();
      } else {
        const d = await res.json().catch(() => ({}));
        setFeedback({ type: 'error', message: d.error || 'Failed moving contact to DNC.' });
      }
    } finally {
      setActionBusy(null);
    }
  };

  const filteredTimeline = useMemo(() => {
    if (timelineFilter === 'all') return timeline;
    if (timelineFilter === 'email') return timeline.filter((t) => t.channel === 'email');
    if (timelineFilter === 'crm') return timeline.filter((t) => t.channel === 'crm' || t.channel === 'task');
    return timeline.filter((t) => t.channel === 'note');
  }, [timeline, timelineFilter]);

  if (!leadId || typeof document === 'undefined') return null;

  const fullName = contact
    ? [contact.first_name, contact.last_name].filter(Boolean).join(' ').trim() || contact.email
    : 'Loading Contact...';
  const initials = fullName
    .split(/\s+/)
    .slice(0, 2)
    .map((p: string) => p[0]?.toUpperCase() || '')
    .join('');

  return createPortal(
    <div
      className="fixed inset-0 z-[80] bg-black/65 backdrop-blur-[2px] flex justify-end"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Contact 360 Drawer"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl h-full bg-[#101013] border-l border-white/[0.08] shadow-2xl flex flex-col overflow-hidden animate-drawer-in"
      >
        {/* Top Header */}
        <div className="p-5 border-b border-white/[0.08] bg-[#101013] shrink-0 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-blue-600/15 border border-blue-500/30 text-blue-300 flex items-center justify-center font-semibold text-xs shrink-0">
                {initials || 'C'}
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <h2 className="text-base font-semibold text-white truncate">{fullName}</h2>
                  {contact?.verification_status && (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-medium border capitalize ${
                        VERIFY_BADGE[contact.verification_status] ||
                        'bg-white/[0.05] text-zinc-300 border-white/[0.1]'
                      }`}
                    >
                      {contact.verification_status}
                    </span>
                  )}
                  {contact?.icp_fit_score !== null && contact?.icp_fit_score !== undefined && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-mono tabular-nums bg-blue-950/50 text-blue-300 border border-blue-500/30">
                      Score {contact.icp_fit_score}
                    </span>
                  )}
                  {contact?.is_dnc && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-950/60 text-rose-300 border border-rose-500/35">
                      DNC
                    </span>
                  )}
                </div>
                {(jobTitle || company) && (
                  <p className="text-xs text-zinc-400 truncate mt-0.5">
                    {[jobTitle, company].filter(Boolean).join(' · ')}
                  </p>
                )}
                {contact?.email && (
                  <div className="flex items-center gap-1.5 mt-1 min-w-0">
                    <span className="text-xs font-mono text-zinc-300 truncate">{contact.email}</span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(contact.email);
                        setCopiedEmail(true);
                        setTimeout(() => setCopiedEmail(false), 1800);
                      }}
                      className="p-1 rounded text-zinc-500 hover:text-white transition-colors shrink-0"
                      aria-label="Copy email"
                    >
                      {copiedEmail ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {savingField === 'saving' && (
                <span className="text-[11px] text-zinc-400 inline-flex items-center gap-1">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Saving
                </span>
              )}
              {savingField === 'saved' && (
                <span className="text-[11px] text-emerald-400 inline-flex items-center gap-1">
                  <Check className="w-3 h-3" />
                  Saved
                </span>
              )}
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06] transition-colors"
                aria-label="Close drawer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Quick Actions Bar */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleOpenInUnibox}
              className="px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-blue-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors"
            >
              <Mail className="w-3.5 h-3.5" />
              <span>Reply in Unibox</span>
            </button>
            <button
              type="button"
              onClick={handleCreateOrOpenDeal}
              disabled={actionBusy === 'deal'}
              className="px-3 py-1.5 rounded-lg bg-[#16161A] hover:bg-white/[0.08] border border-white/[0.08] text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <Briefcase className="w-3.5 h-3.5 text-zinc-400" />
              <span>{deals[0] ? 'Open Linked Deal' : 'Create Deal'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowTaskForm((v) => !v)}
              className="px-3 py-1.5 rounded-lg bg-[#16161A] hover:bg-white/[0.08] border border-white/[0.08] text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 transition-colors"
            >
              <CheckSquare className="w-3.5 h-3.5 text-zinc-400" />
              <span>Add Task</span>
            </button>
            <button
              type="button"
              onClick={handleMoveToDnc}
              disabled={actionBusy === 'dnc' || contact?.is_dnc}
              className="px-3 py-1.5 rounded-lg bg-[#16161A] hover:bg-rose-950/40 border border-white/[0.08] hover:border-rose-500/40 text-xs font-medium text-rose-300 inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <Ban className="w-3.5 h-3.5" />
              <span>{contact?.is_dnc ? 'Blocked (DNC)' : 'Move to DNC'}</span>
            </button>
          </div>

          {feedback && (
            <div
              className={`px-3 py-2 rounded-lg text-xs border ${
                feedback.type === 'success'
                  ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-950/40 border-rose-500/30 text-rose-300'
              }`}
            >
              {feedback.message}
            </div>
          )}

          {showTaskForm && (
            <form
              onSubmit={handleCreateQuickTask}
              className="p-3 rounded-xl bg-[#16161A] border border-white/[0.08] flex flex-wrap items-center gap-2"
            >
              <input
                type="text"
                required
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder="e.g. Send tailored Loom video..."
                className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg bg-[#09090B] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-blue-500"
              />
              <input
                type="date"
                value={taskDue}
                onChange={(e) => setTaskDue(e.target.value)}
                className="px-2 py-1.5 rounded-lg bg-[#09090B] border border-white/[0.08] text-xs text-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={actionBusy === 'task'}
                className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white disabled:opacity-50"
              >
                Save Task
              </button>
            </form>
          )}
        </div>

        {/* Scrollable Body: Inline Properties + Omnichannel Timeline */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {loading && !contact ? (
            <div className="space-y-4">
              <SkeletonBlock className="h-24 w-full" />
              <SkeletonBlock className="h-40 w-full" />
            </div>
          ) : (
            <>
              {/* Inline Editable Properties */}
              <section className="rounded-xl bg-[#09090B] border border-white/[0.08] p-4 space-y-3.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    Contact Properties
                  </h3>
                  <span className="text-[10px] text-zinc-500">Auto-saves on edit</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="min-w-0">
                    <label className="text-[11px] text-zinc-400 block mb-1">CRM Stage</label>
                    <select
                      value={crmStatus}
                      onChange={(e) => {
                        const next = e.target.value;
                        setCrmStatus(next);
                        autoSavePatch({ crm_status: next });
                      }}
                      className="w-full min-w-0 truncate pl-2.5 pr-8 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-blue-500"
                    >
                      {CRM_STAGE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value} className="bg-[#101013]">
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="min-w-0">
                    <label className="text-[11px] text-zinc-400 block mb-1">Assigned Owner</label>
                    <select
                      value={assignedTo}
                      onChange={(e) => {
                        const next = e.target.value;
                        setAssignedTo(next);
                        autoSavePatch({ assigned_to_user_id: next || null });
                      }}
                      className="w-full min-w-0 truncate pl-2.5 pr-8 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-blue-500"
                    >
                      <option value="" className="bg-[#101013]">Unassigned</option>
                      {teamMembers.map((m) => (
                        <option key={m.user_id} value={m.user_id} className="bg-[#101013]">
                          {m.full_name ? `${m.full_name} (${m.email})` : m.email}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="min-w-0">
                    <label className="text-[11px] text-zinc-400 block mb-1">Deal Value ($)</label>
                    <input
                      type="number"
                      min={0}
                      value={dealValueDollars}
                      onChange={(e) => setDealValueDollars(e.target.value)}
                      onBlur={() => autoSavePatch({ deal_value_dollars: Number(dealValueDollars || 0) })}
                      className="w-full min-w-0 px-2.5 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs font-mono tabular-nums text-white focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <div className="min-w-0">
                    <label className="text-[11px] text-zinc-400 block mb-1">Phone</label>
                    <div className="relative flex items-center">
                      <Phone className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 pointer-events-none" />
                      <input
                        type="text"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        onBlur={() => autoSavePatch({ phone })}
                        placeholder="+1 (555) 000-0000"
                        className="w-full min-w-0 pl-8 pr-2.5 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs font-mono text-white focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>

                  <div className="min-w-0">
                    <label className="text-[11px] text-zinc-400 block mb-1">Company</label>
                    <div className="relative flex items-center">
                      <Building2 className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 pointer-events-none" />
                      <input
                        type="text"
                        value={company}
                        onChange={(e) => setCompany(e.target.value)}
                        onBlur={() => autoSavePatch({ company })}
                        placeholder="Acme Corp"
                        className="w-full min-w-0 pl-8 pr-2.5 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>

                  <div className="min-w-0">
                    <label className="text-[11px] text-zinc-400 block mb-1">Job Title</label>
                    <input
                      type="text"
                      value={jobTitle}
                      onChange={(e) => setJobTitle(e.target.value)}
                      onBlur={() => autoSavePatch({ job_title: jobTitle })}
                      placeholder="VP of Growth"
                      className="w-full min-w-0 px-2.5 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <div className="min-w-0">
                  <label className="text-[11px] text-zinc-400 block mb-1">LinkedIn URL</label>
                  <div className="relative flex items-center gap-2">
                    <Globe className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 pointer-events-none" />
                    <input
                      type="url"
                      value={linkedinUrl}
                      onChange={(e) => setLinkedinUrl(e.target.value)}
                      onBlur={() => autoSavePatch({ linkedin_url: linkedinUrl })}
                      placeholder="https://linkedin.com/in/prospect"
                      className="w-full min-w-0 pl-8 pr-2.5 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-blue-500"
                    />
                    {linkedinUrl && (
                      <a
                        href={linkedinUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-zinc-400 hover:text-white shrink-0"
                        aria-label="Open LinkedIn"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                </div>

                {/* Custom Tags */}
                <div className="space-y-1.5">
                  <label className="text-[11px] text-zinc-400 block">Tags</label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {tags.map((tag) => (
                      <span
                        key={tag}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#16161A] border border-white/[0.08] text-[11px] text-zinc-200"
                      >
                        <Tag className="w-2.5 h-2.5 text-blue-400" />
                        <span>{tag}</span>
                        <button
                          type="button"
                          onClick={() => {
                            const nextTags = tags.filter((t) => t !== tag);
                            setTags(nextTags);
                            autoSavePatch({ tags: nextTags });
                          }}
                          className="text-zinc-500 hover:text-white ml-0.5"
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
                        className="w-24 px-2 py-0.5 rounded-md bg-[#16161A] border border-white/[0.08] text-[11px] text-white placeholder-zinc-500 focus:outline-none focus:border-blue-500"
                      />
                      {tagInput.trim() && (
                        <button
                          type="submit"
                          className="p-1 rounded bg-blue-600 text-white"
                          aria-label="Add tag"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      )}
                    </form>
                  </div>
                </div>

                <div>
                  <label className="text-[11px] text-zinc-400 block mb-1">Notes</label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    onBlur={() => autoSavePatch({ crm_notes: notes })}
                    placeholder="Capture call notes, objections, or next steps..."
                    className="w-full px-2.5 py-2 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-blue-500"
                  />
                </div>
              </section>

              {/* Enrolled Campaigns Summary */}
              {campaigns.length > 0 && (
                <section className="space-y-2">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    Campaign Sequences ({campaigns.length})
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {campaigns.map((c) => (
                      <span
                        key={c.campaign_lead_id}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#09090B] border border-white/[0.08] text-[11px] text-zinc-200"
                      >
                        <span className="truncate max-w-[180px]">{c.campaign_name}</span>
                        <span className="px-1.5 py-0.2 rounded bg-white/[0.06] text-[10px] text-zinc-400 capitalize">
                          {c.status}
                        </span>
                      </span>
                    ))}
                  </div>
                </section>
              )}

              {/* Unified Omnichannel Activity Timeline */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    Activity Timeline
                  </h3>
                  <div className="inline-flex items-center gap-1 rounded-lg bg-[#09090B] border border-white/[0.08] p-0.5 text-[11px]">
                    {[
                      { id: 'all', label: 'All' },
                      { id: 'email', label: 'Email' },
                      { id: 'crm', label: 'Deals & Tasks' },
                      { id: 'note', label: 'Notes' },
                    ].map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setTimelineFilter(tab.id as any)}
                        className={`px-2 py-1 rounded-md transition-colors ${
                          timelineFilter === tab.id
                            ? 'bg-[#16161A] text-white font-medium'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredTimeline.length === 0 ? (
                  <div className="py-8 text-center rounded-xl border border-dashed border-white/[0.08] text-xs text-zinc-500">
                    No activity recorded in this channel yet.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {filteredTimeline.map((item) => {
                      const ChannelIcon =
                        item.kind === 'email_opened'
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
                          className="p-3 rounded-xl bg-[#09090B] border border-white/[0.08] space-y-1.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="p-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-blue-400 shrink-0">
                                <ChannelIcon className="w-3.5 h-3.5" />
                              </span>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="px-1.5 py-0.2 rounded text-[9px] uppercase font-semibold bg-white/[0.05] border border-white/[0.08] text-zinc-300">
                                    {item.channel}
                                  </span>
                                  <span className="text-xs font-medium text-white truncate">
                                    {item.title}
                                  </span>
                                </div>
                              </div>
                            </div>
                            <span className="text-[10px] text-zinc-500 font-mono tabular-nums shrink-0 inline-flex items-center gap-1">
                              <Clock className="w-2.5 h-2.5" />
                              {new Date(item.timestamp).toLocaleDateString()}
                            </span>
                          </div>
                          {item.body && (
                            <p className="text-[11px] text-zinc-400 leading-relaxed pl-8 line-clamp-3">
                              {item.body}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </aside>
    </div>,
    document.body
  );
}
