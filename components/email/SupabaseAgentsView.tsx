'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { setUrlParams } from '@/lib/email/url-state';
import {
  Bot,
  Plus,
  Search,
  ArrowLeft,
  Save,
  Trash2,
  UploadCloud,
  FileText,
  ShieldCheck,
  Bell,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Sparkles,
  Activity,
  X,
  Power,
  Play,
  Info,
} from 'lucide-react';
import { ResponsiveContainer, AreaChart, Area } from 'recharts';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  Select,
} from '@/components/email/ui';
import {
  ScalePodsOrbitalLoader,
  ScalePodsSignalRadar,
  ScalePodsStatusBeacon,
  ScalePodsEmptyEmblem,
  ScalePodsHealthOrb,
} from '@/components/email/ui/animations';

interface AgentSummary {
  id: string;
  name: string;
  agent_type: 'reply_agent' | 'deliverability_agent';
  status: 'draft' | 'active' | 'paused';
  mode: 'review' | 'autopilot';
  campaign_scope: 'all' | 'selected';
  campaign_ids: string[];
  skip_ooo: boolean;
  skip_auto_replies: boolean;
  skip_not_interested: boolean;
  max_auto_replies_per_lead: number;
  reply_delay_minutes: number;
  calendar_link: string | null;
  tone_instructions: string | null;
  custom_constraints: string | null;
  escalation_email: string | null;
  escalation_triggers: string[];
  knowledge_count: number;
  replies_count: number;
  conversations_count: number;
  signals_checked?: number;
  open_actions_count?: number;
  health_score?: number;
  sparkline: Array<{ day: string; runs: number }>;
  updated_at: string;
}

interface DeliverabilityCycleItem {
  id: string;
  health_score: number;
  signals_checked: number;
  warnings_count: number;
  critical_count: number;
  summary_markdown: string;
  tokens_used: number;
  model_used: string | null;
  created_at: string;
}

interface DeliverabilityRecItem {
  id: string;
  cycle_id: string;
  severity: 'healthy' | 'warning' | 'critical';
  category: string;
  title: string;
  description: string;
  action_type: 'pause_inbox' | 'pause_campaign' | 'none';
  target_id: string | null;
  status: 'open' | 'approved' | 'dismissed';
  created_at: string;
}

interface KbFileItem {
  id: string;
  filename: string;
  mime_type: string | null;
  size_bytes: number;
  char_count: number;
  preview: string;
  created_at: string;
}

interface AgentRunItem {
  id: string;
  outcome: string;
  lead_email: string | null;
  tokens_used: number;
  model_used: string | null;
  classifier_model?: string | null;
  draft_model?: string | null;
  confidence?: number | null;
  summary: string | null;
  created_at: string;
}

interface CampaignOption {
  id: string;
  name: string;
  status: string;
}

const OUTCOME_BADGE: Record<string, string> = {
  auto_replied: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  drafted: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
  escalated: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  skipped_ooo: 'bg-zinc-800 text-zinc-300 border-white/[0.08]',
  skipped_auto_reply: 'bg-zinc-800 text-zinc-300 border-white/[0.08]',
  skipped_negative: 'bg-zinc-800 text-zinc-300 border-white/[0.08]',
  skipped_cap: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  error: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
};

function renderInlineCycleMd(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('**') && tok.endsWith('**')) {
      return (
        <strong key={i} className="font-semibold text-white">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (tok.startsWith('`') && tok.endsWith('`')) {
      return (
        <code
          key={i}
          className="px-1 py-0.5 rounded bg-[#101013] border border-white/[0.08] text-[11px] font-mono text-blue-300"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

function CycleMarkdown({ content }: { content: string }) {
  const lines = String(content || '').split(/\r?\n/);
  return (
    <div className="space-y-1.5 text-xs text-zinc-300 leading-relaxed">
      {lines.map((raw, idx) => {
        const line = raw.trim();
        if (!line) return <div key={idx} className="h-1" />;
        if (line.startsWith('### ')) {
          return (
            <h4 key={idx} className="text-xs font-semibold text-white pt-1">
              {renderInlineCycleMd(line.slice(4))}
            </h4>
          );
        }
        if (line.startsWith('## ')) {
          return (
            <h3 key={idx} className="text-[13px] font-semibold text-white pt-1">
              {renderInlineCycleMd(line.slice(3))}
            </h3>
          );
        }
        if (/^[-*]\s+/.test(line)) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="text-blue-400 mt-0.5">•</span>
              <span>{renderInlineCycleMd(line.replace(/^[-*]\s+/, ''))}</span>
            </div>
          );
        }
        return <p key={idx}>{renderInlineCycleMd(line)}</p>;
      })}
    </div>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (val: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 border-b border-white/[0.06] last:border-b-0">
      <div className="min-w-0">
        <div className="text-xs font-medium text-zinc-100">{label}</div>
        <div className="text-[11px] text-zinc-400 mt-0.5">{description}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border transition-colors ${
          checked
            ? 'bg-blue-600 border-blue-500'
            : 'bg-[#16161A] border-white/[0.12]'
        }`}
      >
        <span
          className={`pointer-events-none inline-block h-3.5 w-3.5 rounded-full bg-white shadow transform transition-transform mt-0.5 ${
            checked ? 'translate-x-4 ml-0.5' : 'translate-x-0.5'
          }`}
        />
      </button>
    </div>
  );
}

export function SupabaseAgentsView() {
  const [agents, setAgents] = useState<AgentSummary[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignOption[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const searchParams = useSearchParams();
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(() =>
    searchParams.get('agentId')
  );

  useEffect(() => {
    setUrlParams({ agentId: selectedAgentId });
  }, [selectedAgentId]);
  const [editingAgent, setEditingAgent] = useState<AgentSummary | null>(null);
  const [kbFiles, setKbFiles] = useState<KbFileItem[]>([]);
  const [runs, setRuns] = useState<AgentRunItem[]>([]);
  const [delivCycles, setDelivCycles] = useState<DeliverabilityCycleItem[]>([]);
  const [delivRecs, setDelivRecs] = useState<DeliverabilityRecItem[]>([]);
  const [isRunningDelivCheck, setIsRunningDelivCheck] = useState(false);
  const [resolvingRecId, setResolvingRecId] = useState<string | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);

  const [isCreating, setIsCreating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isTogglingAgentId, setIsTogglingAgentId] = useState<string | null>(null);
  const [isRunningReplies, setIsRunningReplies] = useState(false);
  const [isUploadingKb, setIsUploadingKb] = useState(false);
  const [pasteModalOpen, setPasteModalOpen] = useState(false);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteContent, setPasteContent] = useState('');

  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const kbFileInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = (type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 4000);
  };

  const loadAgentsAndCampaigns = useCallback(async () => {
    try {
      setIsLoading(true);
      const [agRes, cmpRes] = await Promise.all([
        fetch('/api/email/agents'),
        fetch('/api/email/campaigns'),
      ]);
      const [agData, cmpData] = await Promise.all([agRes.json(), cmpRes.json()]);
      if (agData.success) setAgents(agData.agents || []);
      if (cmpData.success) {
        setCampaigns(
          (cmpData.campaigns || []).map((c: any) => ({
            id: c.id,
            name: c.name,
            status: c.status,
          }))
        );
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Failed loading agents');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAgentsAndCampaigns();
    const onMutated = () => loadAgentsAndCampaigns();
    window.addEventListener('scalepods:data-mutated', onMutated);
    return () => window.removeEventListener('scalepods:data-mutated', onMutated);
  }, [loadAgentsAndCampaigns]);

  const openAgentDetail = async (agentId: string) => {
    setSelectedAgentId(agentId);
    setIsLoadingDetail(true);
    try {
      const res = await fetch(`/api/email/agents/${agentId}`);
      const data = await res.json();
      if (data.success) {
        setEditingAgent(data.agent);
        setKbFiles(data.knowledge_files || []);
        setRuns(data.runs || []);
        setDelivCycles(data.deliverability_cycles || []);
        setDelivRecs(data.deliverability_recommendations || []);
      } else {
        showToast('error', data.error || 'Failed loading agent details');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Failed loading agent details');
    } finally {
      setIsLoadingDetail(false);
    }
  };

  const handleCreateReplyAgent = async () => {
    try {
      setIsCreating(true);
      const res = await fetch('/api/email/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: `AI Reply Agent ${agents.length + 1}`,
          agent_type: 'reply_agent',
          status: 'draft',
          mode: 'review',
          campaign_scope: 'all',
          campaign_ids: [],
        }),
      });
      const data = await res.json();
      if (data.success && data.agent) {
        await loadAgentsAndCampaigns();
        await openAgentDetail(data.agent.id);
        showToast('success', 'Created new AI Reply Agent');
      } else {
        showToast('error', data.error || 'Failed creating agent');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Error creating agent');
    } finally {
      setIsCreating(false);
    }
  };

  const handleQuickToggleAgentStatus = async (
    agent: AgentSummary,
    e?: React.MouseEvent
  ) => {
    e?.stopPropagation();
    const nextStatus = agent.status === 'active' ? 'paused' : 'active';
    try {
      setIsTogglingAgentId(agent.id);
      const res = await fetch(`/api/email/agents/${agent.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json();
      if (data.success && data.agent) {
        setAgents((prev) =>
          prev.map((a) => (a.id === agent.id ? { ...a, status: data.agent.status } : a))
        );
        if (editingAgent?.id === agent.id) {
          setEditingAgent({ ...editingAgent, status: data.agent.status });
        }
        showToast(
          'success',
          `${agent.name} is now ${nextStatus === 'active' ? 'Active' : 'Paused'}`
        );
      } else {
        showToast('error', data.error || 'Failed to update agent status');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Error toggling agent status');
    } finally {
      setIsTogglingAgentId(null);
    }
  };

  const handleRunUnhandledReplies = async () => {
    if (!editingAgent) return;
    try {
      setIsRunningReplies(true);
      const res = await fetch(`/api/email/agents/${editingAgent.id}/run-replies`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 20 }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        await openAgentDetail(editingAgent.id);
        await loadAgentsAndCampaigns();
        showToast('success', data.message || `Processed ${data.processed || 0} reply thread(s)`);
      } else {
        showToast('error', data.error || 'Failed processing unhandled replies');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Failed processing unhandled replies');
    } finally {
      setIsRunningReplies(false);
    }
  };

  const handleSaveAgent = async () => {
    if (!editingAgent) return;
    try {
      setIsSaving(true);
      const res = await fetch(`/api/email/agents/${editingAgent.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: editingAgent.name,
          status: editingAgent.status,
          mode: editingAgent.mode,
          campaign_scope: editingAgent.campaign_scope,
          campaign_ids: editingAgent.campaign_ids,
          skip_ooo: editingAgent.skip_ooo,
          skip_auto_replies: editingAgent.skip_auto_replies,
          skip_not_interested: editingAgent.skip_not_interested,
          max_auto_replies_per_lead: editingAgent.max_auto_replies_per_lead,
          reply_delay_minutes: editingAgent.reply_delay_minutes,
          calendar_link: editingAgent.calendar_link,
          tone_instructions: editingAgent.tone_instructions,
          custom_constraints: editingAgent.custom_constraints,
          escalation_email: editingAgent.escalation_email,
          escalation_triggers: editingAgent.escalation_triggers,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setEditingAgent(data.agent);
        await loadAgentsAndCampaigns();
        showToast('success', 'Agent configuration saved');
      } else {
        showToast('error', data.error || 'Failed saving agent');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Error saving agent');
    } finally {
      setIsSaving(false);
    }
  };

  const handleRunDeliverabilityNow = async () => {
    if (!editingAgent) return;
    try {
      setIsRunningDelivCheck(true);
      const res = await fetch(`/api/email/agents/${editingAgent.id}/run-deliverability`, {
        method: 'POST',
      });
      const data = await res.json();
      if (data.success) {
        await openAgentDetail(editingAgent.id);
        await loadAgentsAndCampaigns();
        showToast(
          'success',
          `Deliverability check complete (Score: ${data.cycle?.health_score ?? 100}/100)`
        );
      } else {
        showToast('error', data.error || 'Deliverability check failed');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Deliverability check failed');
    } finally {
      setIsRunningDelivCheck(false);
    }
  };

  const handleResolveRecommendation = async (recId: string, decision: 'approve' | 'dismiss') => {
    try {
      setResolvingRecId(recId);
      const res = await fetch(`/api/email/agents/recommendations/${recId}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
      });
      const data = await res.json();
      if (data.success) {
        setDelivRecs((prev) =>
          prev.map((r) => (r.id === recId ? { ...r, status: data.recommendation.status } : r))
        );
        await loadAgentsAndCampaigns();
        showToast('success', data.actionSummary || `Recommendation ${decision}d`);
      } else {
        showToast('error', data.error || 'Failed resolving recommendation');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Failed resolving recommendation');
    } finally {
      setResolvingRecId(null);
    }
  };

  const handleDeleteAgent = async () => {
    if (!editingAgent) return;
    try {
      const res = await fetch(`/api/email/agents/${editingAgent.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.success) {
        setSelectedAgentId(null);
        setEditingAgent(null);
        await loadAgentsAndCampaigns();
        showToast('success', 'Agent deleted');
      } else {
        showToast('error', data.error || 'Failed deleting agent');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Failed deleting agent');
    }
  };

  const handleUploadKbFile = async (file: File) => {
    if (!editingAgent) return;
    try {
      setIsUploadingKb(true);
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch(`/api/email/agents/${editingAgent.id}/knowledge`, {
        method: 'POST',
        body: fd,
      });
      const data = await res.json();
      if (data.success && data.file) {
        setKbFiles((prev) => [data.file, ...prev]);
        showToast('success', `Uploaded ${data.file.filename}`);
      } else {
        showToast('error', data.error || 'KB upload failed');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'KB upload failed');
    } finally {
      setIsUploadingKb(false);
    }
  };

  const handlePasteKbSubmit = async () => {
    if (!editingAgent || !pasteContent.trim()) return;
    try {
      setIsUploadingKb(true);
      const res = await fetch(`/api/email/agents/${editingAgent.id}/knowledge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: pasteTitle.trim() || 'kb-notes.md',
          content: pasteContent.trim(),
        }),
      });
      const data = await res.json();
      if (data.success && data.file) {
        setKbFiles((prev) => [data.file, ...prev]);
        setPasteModalOpen(false);
        setPasteTitle('');
        setPasteContent('');
        showToast('success', 'Added knowledge base note');
      } else {
        showToast('error', data.error || 'Failed adding KB note');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Failed adding KB note');
    } finally {
      setIsUploadingKb(false);
    }
  };

  const handleDeleteKbFile = async (fileId: string) => {
    if (!editingAgent) return;
    try {
      const res = await fetch(
        `/api/email/agents/${editingAgent.id}/knowledge?fileId=${encodeURIComponent(fileId)}`,
        { method: 'DELETE' }
      );
      const data = await res.json();
      if (data.success) {
        setKbFiles((prev) => prev.filter((f) => f.id !== fileId));
        showToast('success', 'Removed KB document');
      } else {
        showToast('error', data.error || 'Failed deleting KB document');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Failed deleting KB document');
    }
  };

  const toggleCampaignSelection = (campaignId: string) => {
    if (!editingAgent) return;
    const current = Array.isArray(editingAgent.campaign_ids) ? editingAgent.campaign_ids : [];
    const next = current.includes(campaignId)
      ? current.filter((id) => id !== campaignId)
      : [...current, campaignId];
    setEditingAgent({ ...editingAgent, campaign_ids: next });
  };

  const toggleEscalationTrigger = (trigger: string) => {
    if (!editingAgent) return;
    const current = Array.isArray(editingAgent.escalation_triggers)
      ? editingAgent.escalation_triggers
      : [];
    const next = current.includes(trigger)
      ? current.filter((t) => t !== trigger)
      : [...current, trigger];
    setEditingAgent({ ...editingAgent, escalation_triggers: next });
  };

  const filteredAgents = agents.filter((a) => {
    if (typeFilter !== 'all' && a.agent_type !== typeFilter) return false;
    if (statusFilter !== 'all' && a.status !== statusFilter) return false;
    if (searchQuery.trim() && !a.name.toLowerCase().includes(searchQuery.trim().toLowerCase())) {
      return false;
    }
    return true;
  });

  // =========================================================
  // DETAIL / BUILDER VIEW
  // =========================================================
  if (selectedAgentId) {
    return (
      <div className="space-y-5">
        {toast && (
          <div
            className={`p-3 rounded-lg border flex items-center gap-2 text-xs font-medium ${
              toast.type === 'success'
                ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-300'
                : 'bg-rose-950/40 border-rose-500/30 text-rose-300'
            }`}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-400" />
            )}
            <span>{toast.message}</span>
          </div>
        )}

        {isLoadingDetail || !editingAgent ? (
          <div className="p-12 rounded-xl border border-white/[0.08] bg-[#101013] flex items-center justify-center">
            <ScalePodsOrbitalLoader
              size="md"
              label="Loading agent configuration..."
              className="text-blue-400"
            />
          </div>
        ) : (
          <>
            {/* Builder Top Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl border border-white/[0.08] bg-[#101013]">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedAgentId(null);
                    setEditingAgent(null);
                  }}
                  className="p-2 rounded-lg bg-[#16161A] border border-white/[0.08] text-zinc-300 hover:text-white"
                  title="Back to Agents Hub"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <div className="min-w-0">
                  <input
                    type="text"
                    value={editingAgent.name}
                    onChange={(e) => setEditingAgent({ ...editingAgent, name: e.target.value })}
                    className="bg-transparent text-base font-semibold text-white focus:outline-none border-b border-transparent focus:border-blue-500 pb-0.5"
                    aria-label="Agent Name"
                  />
                  <div className="text-[11px] text-zinc-400 mt-0.5">
                    {editingAgent.agent_type === 'deliverability_agent'
                      ? 'Deliverability Agent · Automated DNS, blacklist, bounce & copy monitor'
                      : 'AI Reply Agent · KB-grounded inbox manager'}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2.5 flex-wrap">
                {editingAgent.agent_type === 'deliverability_agent' && (
                  <>
                    <div className="px-3 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs tabular-nums inline-flex items-center gap-2">
                      <ScalePodsHealthOrb score={delivCycles[0]?.health_score ?? 100} size={22} />
                      <span>
                        Health Score:{' '}
                        <strong
                          className={
                            (delivCycles[0]?.health_score ?? 100) >= 80
                              ? 'text-emerald-400'
                              : (delivCycles[0]?.health_score ?? 100) >= 50
                              ? 'text-amber-400'
                              : 'text-rose-400'
                          }
                        >
                          {delivCycles[0]?.health_score ?? 100}/100
                        </strong>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleRunDeliverabilityNow}
                      disabled={isRunningDelivCheck}
                      className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      {isRunningDelivCheck ? (
                        <ScalePodsSignalRadar size={14} fast className="text-white" />
                      ) : (
                        <Activity className="w-3.5 h-3.5" />
                      )}
                      {isRunningDelivCheck ? 'Running Check...' : 'Run Check Now'}
                    </button>
                  </>
                )}
                {editingAgent.agent_type === 'reply_agent' && (
                  <button
                    type="button"
                    onClick={handleRunUnhandledReplies}
                    disabled={isRunningReplies}
                    className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {isRunningReplies ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Play className="w-3.5 h-3.5" />
                    )}
                    {isRunningReplies ? 'Processing...' : 'Run on Unhandled Replies'}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => handleQuickToggleAgentStatus(editingAgent)}
                  disabled={isTogglingAgentId === editingAgent.id}
                  className={`px-3 py-2 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 ${
                    editingAgent.status === 'active'
                      ? 'bg-amber-950/40 hover:bg-amber-950/70 border-amber-500/40 text-amber-300'
                      : 'bg-emerald-600 hover:bg-emerald-500 border-emerald-500 text-white'
                  }`}
                >
                  <Power className="w-3.5 h-3.5" />
                  <span>{editingAgent.status === 'active' ? 'Deactivate' : 'Activate'}</span>
                </button>

                <div className="w-32">
                  <Select
                    value={editingAgent.status}
                    onValueChange={(v) =>
                      setEditingAgent({
                        ...editingAgent,
                        status: v as 'draft' | 'active' | 'paused',
                      })
                    }
                    options={[
                      { value: 'active', label: 'Active' },
                      { value: 'paused', label: 'Paused' },
                      { value: 'draft', label: 'Draft' },
                    ]}
                  />
                </div>

                <button
                  type="button"
                  onClick={handleSaveAgent}
                  disabled={isSaving}
                  className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {isSaving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  Save Agent
                </button>

                <button
                  type="button"
                  onClick={handleDeleteAgent}
                  className="p-2 rounded-lg bg-[#16161A] border border-white/[0.08] hover:border-rose-500/40 text-zinc-400 hover:text-rose-400"
                  title="Delete Agent"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* DELIVERABILITY AGENT DETAIL OR REPLY AGENT 2-COL GRID */}
            {editingAgent.agent_type === 'reply_agent' && (
              <div className="p-3.5 rounded-xl border border-blue-500/20 bg-blue-950/15 flex flex-wrap items-start justify-between gap-3 text-xs text-zinc-300">
                <div className="flex items-start gap-2.5 max-w-3xl">
                  <Info className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-semibold text-white">How Reply Agent Works</div>
                    <p className="text-[11px] text-zinc-400 leading-relaxed">
                      When <strong className="text-zinc-200">Active</strong>, this Reply Agent automatically runs on newly synced prospect replies for{' '}
                      {editingAgent.campaign_scope === 'all'
                        ? 'all workspace campaigns'
                        : `${editingAgent.campaign_ids.length} selected campaign(s)`}
                      . Existing older Unibox replies remain untouched until you click{' '}
                      <strong className="text-emerald-300">Run on Unhandled Replies</strong> above (
                      {editingAgent.mode === 'autopilot'
                        ? 'Autopilot sends replies >= 80% confidence; lower confidence saves as Unibox AI Draft'
                        : 'Review mode stages AI Drafts in Unibox without auto-sending'}
                      ).
                    </p>
                  </div>
                </div>
              </div>
            )}

            {editingAgent.agent_type === 'deliverability_agent' ? (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* Left: Alert Settings + Recommended Actions */}
                <div className="space-y-5">
                  <section className="p-4 rounded-xl border border-white/[0.08] bg-[#101013] space-y-3">
                    <div className="text-xs font-semibold text-white flex items-center gap-2">
                      <Bell className="w-3.5 h-3.5 text-amber-400" />
                      Critical Deliverability Alert Email
                    </div>
                    <input
                      type="email"
                      placeholder="ops@company.com"
                      value={editingAgent.escalation_email || ''}
                      onChange={(e) =>
                        setEditingAgent({ ...editingAgent, escalation_email: e.target.value })
                      }
                      className="w-full px-3 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                    />
                    <div className="text-[11px] text-zinc-400">
                      Runs automatically every 6 hours and alerts this email when critical risks are detected.
                    </div>
                  </section>

                  <section className="p-4 rounded-xl border border-white/[0.08] bg-[#101013] space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="text-xs font-semibold text-white flex items-center gap-2">
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                        Recommended Protective Actions
                      </div>
                      <span className="text-[11px] text-zinc-400 tabular-nums">
                        {delivRecs.filter((r) => r.status === 'open').length} open
                      </span>
                    </div>

                    {delivRecs.filter((r) => r.status === 'open').length === 0 ? (
                      <div className="p-5 rounded-lg bg-[#16161A] border border-white/[0.06] text-xs text-zinc-400 text-center">
                        No open recommendations. Click <strong className="text-white">Run Check Now</strong> to audit your workspace.
                      </div>
                    ) : (
                      <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                        {delivRecs
                          .filter((r) => r.status === 'open')
                          .map((rec) => (
                            <div
                              key={rec.id}
                              className="p-3 rounded-lg bg-[#16161A] border border-white/[0.08] space-y-2"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span
                                      className={`px-1.5 py-0.5 rounded border text-[10px] font-medium uppercase ${
                                        rec.severity === 'critical'
                                          ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                                          : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                                      }`}
                                    >
                                      {rec.severity}
                                    </span>
                                    <span className="text-[10px] uppercase text-zinc-400">
                                      {rec.category.replace('_', ' ')}
                                    </span>
                                  </div>
                                  <div className="text-xs font-semibold text-white mt-1">
                                    {rec.title}
                                  </div>
                                </div>
                              </div>
                              <p className="text-[11px] text-zinc-300 leading-relaxed">
                                {rec.description}
                              </p>
                              <div className="flex items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  disabled={resolvingRecId === rec.id}
                                  onClick={() => handleResolveRecommendation(rec.id, 'approve')}
                                  className="px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-500 text-[11px] font-medium text-white disabled:opacity-50"
                                >
                                  {rec.action_type === 'pause_inbox'
                                    ? 'Approve: Pause Inbox'
                                    : rec.action_type === 'pause_campaign'
                                    ? 'Approve: Pause Campaign'
                                    : 'Acknowledge'}
                                </button>
                                <button
                                  type="button"
                                  disabled={resolvingRecId === rec.id}
                                  onClick={() => handleResolveRecommendation(rec.id, 'dismiss')}
                                  className="px-2.5 py-1 rounded-md bg-[#101013] border border-white/[0.08] hover:border-zinc-600 text-[11px] text-zinc-300 disabled:opacity-50"
                                >
                                  Dismiss
                                </button>
                              </div>
                            </div>
                          ))}
                      </div>
                    )}
                  </section>
                </div>

                {/* Right: Cycle Activity Feed */}
                <section className="p-4 rounded-xl border border-white/[0.08] bg-[#101013] space-y-3">
                  <div className="text-xs font-semibold text-white flex items-center gap-2">
                    <Activity className="w-3.5 h-3.5 text-blue-400" />
                    Diagnostic Cycle Feed
                  </div>
                  {delivCycles.length === 0 ? (
                    <div className="p-6 rounded-lg bg-[#16161A] border border-white/[0.06] text-xs text-zinc-400 text-center">
                      No diagnostic cycles run yet. Click <strong className="text-white">Run Check Now</strong> above.
                    </div>
                  ) : (
                    <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
                      {delivCycles.map((cyc) => (
                        <div
                          key={cyc.id}
                          className="p-3.5 rounded-lg bg-[#16161A] border border-white/[0.06] space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                            <span className="font-semibold text-white">
                              Score {cyc.health_score}/100 · {cyc.signals_checked} signals
                            </span>
                            <span className="text-[11px] text-zinc-400">
                              {new Date(cyc.created_at).toLocaleString()}
                            </span>
                          </div>
                          <CycleMarkdown content={cyc.summary_markdown} />
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* LEFT COLUMN: Mode, Campaign Scope & Knowledge Base */}
              <div className="space-y-5">
                {/* Execution Mode */}
                <section className="p-4 rounded-xl border border-white/[0.08] bg-[#101013] space-y-3">
                  <div className="text-xs font-semibold text-white flex items-center gap-2">
                    <Sparkles className="w-3.5 h-3.5 text-blue-400" />
                    Execution Mode
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setEditingAgent({ ...editingAgent, mode: 'review' })}
                      className={`p-3 rounded-lg border text-left transition-colors ${
                        editingAgent.mode === 'review'
                          ? 'bg-blue-600/10 border-blue-500/50 text-white'
                          : 'bg-[#16161A] border-white/[0.08] text-zinc-300 hover:border-zinc-600'
                      }`}
                    >
                      <div className="text-xs font-semibold">Review in Unibox (Recommended)</div>
                      <div className="text-[11px] text-zinc-400 mt-1">
                        Saves KB-grounded drafts for 1-click human approval.
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingAgent({ ...editingAgent, mode: 'autopilot' })}
                      className={`p-3 rounded-lg border text-left transition-colors ${
                        editingAgent.mode === 'autopilot'
                          ? 'bg-emerald-600/10 border-emerald-500/50 text-white'
                          : 'bg-[#16161A] border-white/[0.08] text-zinc-300 hover:border-zinc-600'
                      }`}
                    >
                      <div className="text-xs font-semibold">Autopilot</div>
                      <div className="text-[11px] text-zinc-400 mt-1">
                        Sends replies automatically in-thread when safety checks pass.
                      </div>
                    </button>
                  </div>
                </section>

                {/* Campaign Assignment */}
                <section className="p-4 rounded-xl border border-white/[0.08] bg-[#101013] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-white">Campaign Assignment</div>
                    <div className="inline-flex rounded-lg border border-white/[0.08] bg-[#16161A] p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setEditingAgent({ ...editingAgent, campaign_scope: 'all' })}
                        className={`px-2.5 py-1 rounded-md font-medium ${
                          editingAgent.campaign_scope === 'all'
                            ? 'bg-blue-600 text-white'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        All Campaigns
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingAgent({ ...editingAgent, campaign_scope: 'selected' })
                        }
                        className={`px-2.5 py-1 rounded-md font-medium ${
                          editingAgent.campaign_scope === 'selected'
                            ? 'bg-blue-600 text-white'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        Selected ({editingAgent.campaign_ids?.length || 0})
                      </button>
                    </div>
                  </div>

                  {editingAgent.campaign_scope === 'all' ? (
                    <div className="p-3 rounded-lg bg-[#16161A] border border-white/[0.06] text-xs text-zinc-400">
                      This agent will handle inbound replies across all active campaigns in your workspace.
                    </div>
                  ) : (
                    <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                      {campaigns.length === 0 ? (
                        <div className="text-xs text-zinc-500 py-2">No campaigns found in workspace.</div>
                      ) : (
                        campaigns.map((cmp) => {
                          const checked = (editingAgent.campaign_ids || []).includes(cmp.id);
                          return (
                            <label
                              key={cmp.id}
                              className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#16161A] border border-white/[0.06] hover:border-white/[0.14] cursor-pointer text-xs"
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleCampaignSelection(cmp.id)}
                                  className="rounded border-zinc-600 bg-[#09090B] text-blue-600"
                                />
                                <span className="truncate text-zinc-200">{cmp.name}</span>
                              </span>
                              <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-[#09090B] border border-white/[0.08] text-zinc-400 shrink-0">
                                {cmp.status}
                              </span>
                            </label>
                          );
                        })
                      )}
                    </div>
                  )}
                </section>

                {/* Knowledge Base */}
                <section className="p-4 rounded-xl border border-white/[0.08] bg-[#101013] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-white">Knowledge Base (KB)</div>
                      <div className="text-[11px] text-zinc-400 tabular-nums">
                        {kbFiles.length} / 5 documents attached (max 50K chars each)
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPasteModalOpen(true)}
                      disabled={kbFiles.length >= 5}
                      className="px-2.5 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] hover:border-zinc-600 text-[11px] font-medium text-zinc-200 disabled:opacity-40"
                    >
                      + Paste KB Text
                    </button>
                  </div>

                  <div
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={async (e) => {
                      e.preventDefault();
                      const file = e.dataTransfer.files?.[0];
                      if (file) await handleUploadKbFile(file);
                    }}
                    className="p-4 rounded-lg border border-dashed border-white/[0.14] bg-[#16161A]/60 text-center space-y-2"
                  >
                    <input
                      ref={kbFileInputRef}
                      type="file"
                      accept=".txt,.md,.csv,.pdf"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (f) await handleUploadKbFile(f);
                        e.target.value = '';
                      }}
                    />
                    <UploadCloud className="w-5 h-5 text-blue-400 mx-auto" />
                    <div className="text-xs text-zinc-300">
                      Drag &amp; drop <span className="text-white font-medium">.txt, .md, .csv, or .pdf</span>
                    </div>
                    <button
                      type="button"
                      disabled={isUploadingKb || kbFiles.length >= 5}
                      onClick={() => kbFileInputRef.current?.click()}
                      className="px-3 py-1.5 rounded-lg bg-[#09090B] border border-white/[0.08] hover:border-zinc-600 text-[11px] text-zinc-200 disabled:opacity-40"
                    >
                      {isUploadingKb ? 'Uploading...' : 'Choose KB File'}
                    </button>
                  </div>

                  {kbFiles.length > 0 && (
                    <div className="space-y-2">
                      {kbFiles.map((file) => (
                        <div
                          key={file.id}
                          className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-[#16161A] border border-white/[0.06] text-xs"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <FileText className="w-4 h-4 text-blue-400 shrink-0" />
                            <div className="min-w-0">
                              <div className="font-medium text-zinc-100 truncate">{file.filename}</div>
                              <div className="text-[11px] text-zinc-400 tabular-nums">
                                {file.char_count.toLocaleString()} chars
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDeleteKbFile(file.id)}
                            className="p-1 text-zinc-500 hover:text-rose-400"
                            title="Delete KB document"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>

              {/* RIGHT COLUMN: Safety Constraints, Escalation & Activity Log */}
              <div className="space-y-5">
                {/* Safety Constraints & Exclusions */}
                <section className="p-4 rounded-xl border border-white/[0.08] bg-[#101013] space-y-3">
                  <div className="text-xs font-semibold text-white flex items-center gap-2">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    Safety Constraints &amp; Exclusions
                  </div>

                  <div>
                    <ToggleRow
                      label="Do not reply to Out-of-Office (OOO)"
                      description="Skips vacation/away messages and logs skipped_ooo."
                      checked={editingAgent.skip_ooo}
                      onChange={(val) => setEditingAgent({ ...editingAgent, skip_ooo: val })}
                    />
                    <ToggleRow
                      label="Do not reply to automated messages"
                      description="Blocks Auto-Submitted, X-Autoreply, and no-reply@ senders."
                      checked={editingAgent.skip_auto_replies}
                      onChange={(val) =>
                        setEditingAgent({ ...editingAgent, skip_auto_replies: val })
                      }
                    />
                    <ToggleRow
                      label="Do not reply to Not Interested / Opt-outs"
                      description="Stops immediately on negative or unsubscribe intent."
                      checked={editingAgent.skip_not_interested}
                      onChange={(val) =>
                        setEditingAgent({ ...editingAgent, skip_not_interested: val })
                      }
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                        Max Auto-Replies Per Lead
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={editingAgent.max_auto_replies_per_lead}
                        onChange={(e) =>
                          setEditingAgent({
                            ...editingAgent,
                            max_auto_replies_per_lead: Math.max(1, Number(e.target.value) || 1),
                          })
                        }
                        className="w-full px-3 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs text-white tabular-nums focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                        Calendar Booking Link
                      </label>
                      <input
                        type="url"
                        placeholder="https://cal.com/your-team/15min"
                        value={editingAgent.calendar_link || ''}
                        onChange={(e) =>
                          setEditingAgent({ ...editingAgent, calendar_link: e.target.value })
                        }
                        className="w-full px-3 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                      Tone &amp; Style Instructions
                    </label>
                    <textarea
                      rows={2}
                      placeholder="e.g. Concise, executive B2B tone. Offer a 15-min call when pricing comes up."
                      value={editingAgent.tone_instructions || ''}
                      onChange={(e) =>
                        setEditingAgent({ ...editingAgent, tone_instructions: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-blue-500 resize-none"
                    />
                  </div>
                </section>

                {/* Escalation Notifications */}
                <section className="p-4 rounded-xl border border-white/[0.08] bg-[#101013] space-y-3">
                  <div className="text-xs font-semibold text-white flex items-center gap-2">
                    <Bell className="w-3.5 h-3.5 text-amber-400" />
                    Escalation Notification
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                      Escalation Email
                    </label>
                    <input
                      type="email"
                      placeholder="founder@company.com"
                      value={editingAgent.escalation_email || ''}
                      onChange={(e) =>
                        setEditingAgent({ ...editingAgent, escalation_email: e.target.value })
                      }
                      className="w-full px-3 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { id: 'interested', label: 'Interested' },
                      { id: 'meeting_booked', label: 'Meeting Booked' },
                      { id: 'human_handoff', label: 'Needs Human Handoff' },
                    ].map((tr) => {
                      const active = (editingAgent.escalation_triggers || []).includes(tr.id);
                      return (
                        <label
                          key={tr.id}
                          className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer inline-flex items-center gap-1.5 ${
                            active
                              ? 'bg-blue-600/15 border-blue-500/40 text-blue-300'
                              : 'bg-[#16161A] border-white/[0.08] text-zinc-400'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={active}
                            onChange={() => toggleEscalationTrigger(tr.id)}
                            className="hidden"
                          />
                          <span>{tr.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </section>

                {/* Recent Activity Log */}
                <section className="p-4 rounded-xl border border-white/[0.08] bg-[#101013] space-y-3">
                  <div className="text-xs font-semibold text-white flex items-center gap-2">
                    <Activity className="w-3.5 h-3.5 text-blue-400" />
                    Recent Activity Log (Last 20 Runs)
                  </div>
                  {runs.length === 0 ? (
                    <div className="p-4 rounded-lg bg-[#16161A] border border-white/[0.06] text-xs text-zinc-500 text-center">
                      No runs recorded yet. Activate this agent and assign campaigns to begin.
                    </div>
                  ) : (
                    <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
                      {runs.map((run) => {
                        const classifierLabel = run.classifier_model || run.model_used || 'heuristic';
                        const confPct =
                          typeof run.confidence === 'number'
                            ? `${Math.round(run.confidence * 100)}%`
                            : null;
                        const drafterLabel = run.draft_model
                          ? run.draft_model
                          : 'Skipped ($0 draft)';

                        return (
                          <div
                            key={run.id}
                            className="p-2.5 rounded-lg bg-[#16161A] border border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${
                                    OUTCOME_BADGE[run.outcome] ||
                                    'bg-zinc-800 text-zinc-300 border-white/[0.08]'
                                  }`}
                                >
                                  {run.outcome}
                                </span>
                                <span className="text-zinc-200 truncate">
                                  {run.lead_email || 'Lead'}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                                <span className="px-1.5 py-0.5 rounded bg-blue-950/40 text-blue-300 border border-blue-500/25">
                                  Classifier: {classifierLabel}
                                  {confPct ? ` · ${confPct}` : ''}
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded border ${
                                    run.draft_model
                                      ? 'bg-emerald-950/40 text-emerald-300 border-emerald-500/25'
                                      : 'bg-zinc-900 text-zinc-400 border-white/[0.08]'
                                  }`}
                                >
                                  Drafter: {drafterLabel}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-zinc-900 text-zinc-300 border border-white/[0.08] tabular-nums">
                                  Tokens: {run.tokens_used}
                                </span>
                              </div>
                              {run.summary && (
                                <div className="text-[11px] text-zinc-400 truncate">
                                  {run.summary}
                                </div>
                              )}
                            </div>
                            <div className="text-right shrink-0 tabular-nums self-end sm:self-center">
                              <div className="text-[10px] text-zinc-500">
                                {new Date(run.created_at).toLocaleDateString()}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            </div>
            )}
          </>
        )}

        {/* Paste KB Modal */}
        <Dialog open={pasteModalOpen} onOpenChange={setPasteModalOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Paste Knowledge Base Text</DialogTitle>
              <DialogDescription>
                Add FAQs, pricing tiers, or objection-handling notes for this agent.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-2">
              <div>
                <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                  Document Title
                </label>
                <input
                  type="text"
                  placeholder="pricing-and-faq.md"
                  value={pasteTitle}
                  onChange={(e) => setPasteTitle(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                  Knowledge Content
                </label>
                <textarea
                  rows={7}
                  placeholder="Paste pricing, SLA, case studies, or product FAQs..."
                  value={pasteContent}
                  onChange={(e) => setPasteContent(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs text-white resize-none"
                />
              </div>
            </div>
            <DialogFooter>
              <button
                type="button"
                onClick={() => setPasteModalOpen(false)}
                className="px-3 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isUploadingKb || !pasteContent.trim()}
                onClick={handlePasteKbSubmit}
                className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white disabled:opacity-50"
              >
                {isUploadingKb ? 'Saving...' : 'Save KB Document'}
              </button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    );
  }

  // =========================================================
  // AGENTS HUB GRID VIEW
  // =========================================================
  return (
    <div className="space-y-5">
      {toast && (
        <div
          className={`p-3 rounded-lg border flex items-center gap-2 text-xs font-medium ${
            toast.type === 'success'
              ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-300'
              : 'bg-rose-950/40 border-rose-500/30 text-rose-300'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-400" />
          )}
          <span>{toast.message}</span>
        </div>
      )}

      {/* Top Filter & Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl border border-white/[0.08] bg-[#101013]">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search agents..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="w-36">
            <Select
              value={typeFilter}
              onValueChange={setTypeFilter}
              options={[
                { value: 'all', label: 'All types' },
                { value: 'reply_agent', label: 'Reply Agent' },
                { value: 'deliverability_agent', label: 'Deliverability' },
              ]}
            />
          </div>

          <div className="w-36">
            <Select
              value={statusFilter}
              onValueChange={setStatusFilter}
              options={[
                { value: 'all', label: 'All statuses' },
                { value: 'active', label: 'Active' },
                { value: 'paused', label: 'Paused' },
                { value: 'draft', label: 'Draft' },
              ]}
            />
          </div>
        </div>

        <button
          type="button"
          onClick={handleCreateReplyAgent}
          disabled={isCreating}
          className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          {isCreating ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Plus className="w-3.5 h-3.5" />
          )}
          Create Reply Agent
        </button>
      </div>

      {/* Agents Card Grid */}
      {isLoading ? (
        <div className="p-12 rounded-xl border border-white/[0.08] bg-[#101013] flex items-center justify-center">
          <ScalePodsOrbitalLoader size="md" label="Loading workspace agents..." className="text-blue-400" />
        </div>
      ) : filteredAgents.length === 0 ? (
        <div className="p-12 rounded-xl border border-white/[0.08] bg-[#101013] text-center space-y-3">
          <ScalePodsEmptyEmblem size={48} icon={<Bot className="w-5 h-5 text-blue-400" />} />
          <h3 className="text-sm font-semibold text-white">No AI Reply Agents yet</h3>
          <p className="text-xs text-zinc-400 max-w-md mx-auto">
            Build a custom Reply Agent grounded in your own pricing, FAQs, and case studies. Assign it to specific campaigns with OOO/auto-reply safety guards and escalation alerts.
          </p>
          <button
            type="button"
            onClick={handleCreateReplyAgent}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            Create Reply Agent
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredAgents.map((agent) => (
            <div
              key={agent.id}
              onClick={() => openAgentDetail(agent.id)}
              className="p-4 rounded-xl border border-white/[0.08] bg-[#101013] hover:border-zinc-600 cursor-pointer transition-colors space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white truncate">{agent.name}</div>
                  <div className="flex items-center gap-1.5 mt-1">
                    <span className="px-2 py-0.5 rounded bg-[#16161A] border border-white/[0.08] text-[10px] text-zinc-300">
                      {agent.agent_type === 'reply_agent' ? 'Reply Agent' : 'Deliverability'}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#16161A] border border-white/[0.08] text-[10px] text-zinc-400">
                      {agent.mode === 'autopilot' ? 'Autopilot' : 'Review'}
                    </span>
                  </div>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[10px] font-medium capitalize shrink-0 ${
                    agent.status === 'active'
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      : agent.status === 'paused'
                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                      : 'bg-zinc-800 text-zinc-300 border-white/[0.08]'
                  }`}
                >
                  <ScalePodsStatusBeacon
                    active={agent.status === 'active'}
                    color={agent.status === 'active' ? 'emerald' : agent.status === 'paused' ? 'amber' : 'zinc'}
                  />
                  <span>{agent.status}</span>
                </span>
              </div>

              {/* 14-day Sparkline */}
              <div className="h-14 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={agent.sparkline}>
                    <Area
                      type="monotone"
                      dataKey="runs"
                      stroke="#3b82f6"
                      strokeWidth={1.5}
                      fill="#2563eb"
                      fillOpacity={0.14}
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>

              <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2 text-[11px] text-zinc-400 tabular-nums">
                {agent.agent_type === 'deliverability_agent' ? (
                  <>
                    <span className="truncate">
                      <strong className="text-zinc-200 font-medium">
                        {agent.signals_checked || 0}
                      </strong>{' '}
                      Signals ·{' '}
                      <strong className="text-zinc-200 font-medium">
                        {agent.open_actions_count || 0}
                      </strong>{' '}
                      Actions
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-emerald-400 font-medium">
                        {agent.health_score ?? 100}/100
                      </span>
                      <button
                        type="button"
                        disabled={isTogglingAgentId === agent.id}
                        onClick={(e) => handleQuickToggleAgentStatus(agent, e)}
                        className={`px-2 py-0.5 rounded border text-[10px] font-semibold transition-colors ${
                          agent.status === 'active'
                            ? 'bg-amber-950/40 border-amber-500/35 text-amber-300 hover:bg-amber-950/70'
                            : 'bg-emerald-600/20 border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/35'
                        }`}
                      >
                        {agent.status === 'active' ? 'Deactivate' : 'Activate'}
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <span className="truncate">
                      <strong className="text-zinc-200 font-medium">{agent.replies_count}</strong>{' '}
                      Replies ·{' '}
                      <strong className="text-zinc-200 font-medium">
                        {agent.conversations_count}
                      </strong>{' '}
                      Convos · {agent.knowledge_count} KB
                    </span>
                    <button
                      type="button"
                      disabled={isTogglingAgentId === agent.id}
                      onClick={(e) => handleQuickToggleAgentStatus(agent, e)}
                      className={`px-2 py-0.5 rounded border text-[10px] font-semibold shrink-0 transition-colors ${
                        agent.status === 'active'
                          ? 'bg-amber-950/40 border-amber-500/35 text-amber-300 hover:bg-amber-950/70'
                          : 'bg-emerald-600/20 border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/35'
                      }`}
                    >
                      {agent.status === 'active' ? 'Deactivate' : 'Activate'}
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
