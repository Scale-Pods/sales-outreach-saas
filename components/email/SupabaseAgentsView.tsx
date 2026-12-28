'use client';

import AgentTestPanel from './AgentTestPanel';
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
  Activity,
  X,
  Power,
  Play,
  Info,
  ChevronDown,
  Users,
  Mail,
} from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { InfoTooltip } from '@/components/email/ui/Tooltip';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { ResponsiveContainer, AreaChart, Area } from 'recharts';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  Select,
  TimezonePicker,
} from '@/components/email/ui';
import {
  GUIDANCE_MAX_CHARS,
  LENGTH_OPTIONS,
  TONE_OPTIONS,
  normalizeReplyLength,
  normalizeTonePreset,
} from '@/lib/email/reply-agent-settings';
import {
  ScalePodsOrbitalLoader,
  ScalePodsSignalRadar,
  ScalePodsStatusBeacon,
  ScalePodsEmptyEmblem,
  ScalePodsHealthOrb,
} from '@/components/email/ui/animations';
import { MAX } from '@/lib/validation/limits';
import { AiMark } from '@/components/platform/ai-mark';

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
  tone_preset?: string | null;
  reply_length?: string | null;
  clarification_guidance?: string | null;
  handover_guidance?: string | null;
  business_days_only?: boolean | null;
  business_timezone?: string | null;
  slack_alerts_connected?: boolean;
  audience?: 'campaign_leads' | 'lead_base';
  reply_only_in_our_threads?: boolean;
  excluded_domains?: string[];
  skip_crm_statuses?: string[];
  daily_ai_run_cap?: number;
  knowledge_count: number;
  replies_count: number;
  conversations_count: number;
  signals_checked?: number;
  open_actions_count?: number;
  health_score?: number;
  sparkline: Array<{ day: string; runs: number }>;
  updated_at: string;
}

interface MailboxDeliverabilityItem {
  account_id: string;
  email: string;
  is_active: boolean;
  sent: number;
  bounced: number;
  bounce_rate: number | null;
  status: 'healthy' | 'warning' | 'critical' | 'paused' | 'not_enough_data' | 'idle';
  note: string;
}

const MAILBOX_STATUS_LABEL: Record<MailboxDeliverabilityItem['status'], { label: string; cls: string }> = {
  critical: { label: 'Pause advised', cls: 'text-danger bg-danger/10 border-transparent' },
  warning: { label: 'Watch', cls: 'text-warning bg-warning/10 border-transparent' },
  healthy: { label: 'Healthy', cls: 'text-success bg-success/10 border-transparent' },
  paused: { label: 'Paused', cls: 'text-fg-3 bg-surface-3 border-tint/[0.1]' },
  not_enough_data: { label: 'Too early', cls: 'text-fg-3 bg-surface-3 border-tint/[0.1]' },
  idle: { label: 'Not sending', cls: 'text-fg-3 bg-surface-3 border-tint/[0.1]' },
};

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

export function groupCyclesByDay<T extends { created_at: string }>(cycles: T[]): Array<{ day: string; items: T[] }> {
  const sorted = [...cycles].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const today = new Date();
  const yest = new Date(today.getTime() - 86_400_000);
  const label = (d: Date) =>
    d.toDateString() === today.toDateString()
      ? 'Today'
      : d.toDateString() === yest.toDateString()
        ? 'Yesterday'
        : d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  const out: Array<{ day: string; items: T[] }> = [];
  for (const c of sorted) {
    const day = label(new Date(c.created_at));
    const last = out[out.length - 1];
    if (last && last.day === day) last.items.push(c);
    else out.push({ day, items: [c] });
  }
  return out;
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
  auto_replied: 'bg-success/15 text-success border-transparent',
  drafted: 'bg-brand/15 text-brand border-transparent',
  escalated: 'bg-warning/15 text-warning border-transparent',
  skipped_ooo: 'bg-surface-3 text-fg-2 border-tint/[0.08]',
  skipped_auto_reply: 'bg-surface-3 text-fg-2 border-tint/[0.08]',
  skipped_negative: 'bg-surface-3 text-fg-2 border-tint/[0.08]',
  skipped_cap: 'bg-warning/15 text-warning border-transparent',
  error: 'bg-danger/15 text-danger border-transparent',
};

function renderInlineCycleMd(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('**') && tok.endsWith('**')) {
      return (
        <strong key={i} className="font-semibold text-fg">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (tok.startsWith('`') && tok.endsWith('`')) {
      return (
        <code
          key={i}
          className="px-1 py-0.5 rounded bg-surface border border-tint/[0.08] text-[11px] font-mono text-brand"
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
    <div className="space-y-1.5 text-xs text-fg-2 leading-relaxed">
      {lines.map((raw, idx) => {
        const line = raw.trim();
        if (!line) return <div key={idx} className="h-1" />;
        if (line.startsWith('### ')) {
          return (
            <h4 key={idx} className="text-xs font-semibold text-fg pt-1">
              {renderInlineCycleMd(line.slice(4))}
            </h4>
          );
        }
        if (line.startsWith('## ')) {
          return (
            <h3 key={idx} className="text-[13px] font-semibold text-fg pt-1">
              {renderInlineCycleMd(line.slice(3))}
            </h3>
          );
        }
        if (/^[-*]\s+/.test(line)) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="text-brand mt-0.5">•</span>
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
    <div className="flex items-start justify-between gap-4 py-2.5 border-b border-tint/[0.06] last:border-b-0">
      <div className="min-w-0">
        <div className="text-xs font-medium text-fg">{label}</div>
        <div className="text-[11px] text-fg-3 mt-0.5">{description}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border transition-colors ${
          checked
            ? 'bg-brand-solid border-brand'
            : 'bg-surface-2 border-tint/[0.12]'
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
  const [delivMailboxes, setDelivMailboxes] = useState<MailboxDeliverabilityItem[]>([]);
  const [delivTrend, setDelivTrend] = useState<{ direction: 'up' | 'down' | 'flat'; text: string } | null>(null);
  const [delivRecs, setDelivRecs] = useState<DeliverabilityRecItem[]>([]);
  const [isRunningDelivCheck, setIsRunningDelivCheck] = useState(false);
  // Slack webhook is write-only: the server never sends it back, only whether one is set.
  const [slackWebhookDraft, setSlackWebhookDraft] = useState('');
  const [slackRemove, setSlackRemove] = useState(false);
  const [isTestingSlack, setIsTestingSlack] = useState(false);
  const [resolvingRecId, setResolvingRecId] = useState<string | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);

  const [isCreating, setIsCreating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isTogglingAgentId, setIsTogglingAgentId] = useState<string | null>(null);
  const [isRunningReplies, setIsRunningReplies] = useState(false);
  const [audienceAdvancedOpen, setAudienceAdvancedOpen] = useState(false);
  const [excludedDomainDraft, setExcludedDomainDraft] = useState('');
  const [isUploadingKb, setIsUploadingKb] = useState(false);
  const [pasteModalOpen, setPasteModalOpen] = useState(false);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteContent, setPasteContent] = useState('');
  const [kbTestQuestion, setKbTestQuestion] = useState('');
  const [kbTestResult, setKbTestResult] = useState<{
    mode: string;
    approx_tokens: number;
    sections: Array<{ filename: string; heading: string; score: number }>;
    text: string;
  } | null>(null);
  const [isTestingKb, setIsTestingKb] = useState(false);
  useEffect(() => {
    setKbTestResult(null);
    setKbTestQuestion('');
  }, [selectedAgentId]);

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
        setDelivMailboxes(Array.isArray(data.deliverability_mailboxes) ? data.deliverability_mailboxes : []);
        setDelivTrend(data.deliverability_trend || null);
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
          ...(editingAgent.agent_type === 'reply_agent'
            ? {
                tone_preset: normalizeTonePreset(editingAgent.tone_preset),
                reply_length: normalizeReplyLength(editingAgent.reply_length),
                clarification_guidance: editingAgent.clarification_guidance ?? null,
                handover_guidance: editingAgent.handover_guidance ?? null,
                business_days_only: Boolean(editingAgent.business_days_only),
                business_timezone: editingAgent.business_timezone || null,
              }
            : {}),
          ...(editingAgent.agent_type === 'deliverability_agent'
            ? slackRemove
              ? { slack_webhook_url: null }
              : slackWebhookDraft.trim()
              ? { slack_webhook_url: slackWebhookDraft.trim() }
              : {}
            : {}),
          escalation_email: editingAgent.escalation_email,
          escalation_triggers: editingAgent.escalation_triggers,
          audience: editingAgent.audience || 'campaign_leads',
          reply_only_in_our_threads: editingAgent.reply_only_in_our_threads ?? true,
          excluded_domains: editingAgent.excluded_domains || [],
          skip_crm_statuses:
            editingAgent.skip_crm_statuses || ['not_interested', 'unsubscribed', 'wrong_person'],
          daily_ai_run_cap: editingAgent.daily_ai_run_cap ?? 200,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setEditingAgent(data.agent);
        setSlackWebhookDraft('');
        setSlackRemove(false);
        await loadAgentsAndCampaigns();
        if (data.warning) showToast('error', data.warning);
        else showToast('success', 'Agent configuration saved');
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

  const handleTestSlack = async () => {
    if (!editingAgent) return;
    try {
      setIsTestingSlack(true);
      const res = await fetch(`/api/email/agents/${editingAgent.id}/test-slack`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (data.success) showToast('success', 'Test message sent to Slack');
      else showToast('error', data.error || 'Slack test failed');
    } catch (err: any) {
      showToast('error', err?.message || 'Slack test failed');
    } finally {
      setIsTestingSlack(false);
    }
  };

  useEffect(() => {
    setSlackWebhookDraft('');
    setSlackRemove(false);
  }, [editingAgent?.id]);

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
        showToast(data.warning ? 'error' : 'success', data.warning ? `Uploaded ${data.file.filename}. ${data.warning}` : `Uploaded ${data.file.filename}`);
      } else {
        showToast('error', data.error || 'KB upload failed');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'KB upload failed');
    } finally {
      setIsUploadingKb(false);
    }
  };

  const handleTestKb = async () => {
    if (!editingAgent || !kbTestQuestion.trim()) return;
    try {
      setIsTestingKb(true);
      const res = await fetch(`/api/email/agents/${editingAgent.id}/knowledge/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: kbTestQuestion.trim() }),
      });
      const data = await res.json();
      if (data.success) setKbTestResult(data);
      else showToast('error', data.error || 'Test failed');
    } catch (err: any) {
      showToast('error', err?.message || 'Test failed');
    } finally {
      setIsTestingKb(false);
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
        showToast(data.warning ? 'error' : 'success', data.warning ? `Added note. ${data.warning}` : 'Added knowledge base note');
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
                ? 'bg-success/10 border-transparent text-success'
                : 'bg-danger/10 border-transparent text-danger'
            }`}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-success" />
            ) : (
              <AlertCircle className="w-4 h-4 text-danger" />
            )}
            <span>{toast.message}</span>
          </div>
        )}

        {isLoadingDetail || !editingAgent ? (
          <div className="p-12 rounded-xl border border-tint/[0.08] bg-surface flex items-center justify-center">
            <ScalePodsOrbitalLoader
              size="md"
              label="Loading agent configuration..."
              className="text-brand"
            />
          </div>
        ) : (
          <>
            {/* Builder Top Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl border border-tint/[0.08] bg-surface">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedAgentId(null);
                    setEditingAgent(null);
                  }}
                  className="p-2 rounded-lg bg-surface-2 border border-tint/[0.08] text-fg-2 hover:text-fg"
                  title="Back to Agents Hub"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <div className="min-w-0">
                  <input
                    type="text"
                    value={editingAgent.name} maxLength={MAX.name}
                    onChange={(e) => setEditingAgent({ ...editingAgent, name: e.target.value })}
                    className="bg-transparent text-base font-semibold text-fg focus:outline-none border-b border-transparent focus:border-brand pb-0.5"
                    aria-label="Agent Name"
                  />
                  <div className="text-[11px] text-fg-3 mt-0.5">
                    {editingAgent.agent_type === 'deliverability_agent'
                      ? 'Deliverability Agent · Automated DNS, blacklist, bounce & copy monitor'
                      : 'AI Reply Agent · KB-grounded inbox manager'}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2.5 flex-wrap">
                {editingAgent.agent_type === 'deliverability_agent' && (
                  <>
                    <div className="px-3 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-xs tabular-nums inline-flex items-center gap-2">
                      <ScalePodsHealthOrb score={delivCycles[0]?.health_score ?? 100} size={22} />
                      <span>
                        Health Score:{' '}
                        <strong
                          className={
                            (delivCycles[0]?.health_score ?? 100) >= 80
                              ? 'text-success'
                              : (delivCycles[0]?.health_score ?? 100) >= 50
                              ? 'text-warning'
                              : 'text-danger'
                          }
                        >
                          {delivCycles[0]?.health_score ?? 100}/100
                        </strong>
                      </span>
                      {delivTrend && (
                        <span
                          className={`text-[11px] ${
                            delivTrend.direction === 'up' ? 'text-success' : delivTrend.direction === 'down' ? 'text-danger' : 'text-fg-3'
                          }`}
                          title={delivTrend.text}
                        >
                          <span aria-hidden="true">{delivTrend.direction === 'up' ? '▲' : delivTrend.direction === 'down' ? '▼' : '='} </span>
                          {delivTrend.text}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={handleRunDeliverabilityNow}
                      disabled={isRunningDelivCheck}
                      className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      {isRunningDelivCheck ? (
                        <ScalePodsSignalRadar size={14} fast className="text-fg" />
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
                      ? 'bg-warning/10 hover:bg-warning/10 border-transparent text-warning'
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
                  className="px-3.5 py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-50"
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
                  className="p-2 rounded-lg bg-surface-2 border border-tint/[0.08] hover:border-danger/40 text-fg-3 hover:text-danger"
                  title="Delete Agent"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* DELIVERABILITY AGENT DETAIL OR REPLY AGENT 2-COL GRID */}
            {editingAgent.agent_type === 'reply_agent' && (
              <div className="p-3.5 rounded-xl border border-transparent bg-brand/10 flex flex-wrap items-start justify-between gap-3 text-xs text-fg-2">
                <div className="flex items-start gap-2.5 max-w-3xl">
                  <Info className="w-4 h-4 text-brand shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-semibold text-fg">How Reply Agent Works</div>
                    <p className="text-[11px] text-fg-3 leading-relaxed">
                      When <strong className="text-fg">Active</strong>, this Reply Agent acts only on its configured audience (
                      {(editingAgent.audience || 'campaign_leads') === 'campaign_leads'
                        ? editingAgent.campaign_scope === 'all'
                          ? 'leads in all workspace campaigns'
                          : `leads in ${editingAgent.campaign_ids.length} selected campaign(s)`
                        : 'contacts in your workspace lead base'}
                      ). Messages outside this audience never reach the AI and cost zero credits. Existing older Unibox replies remain untouched until you click{' '}
                      <strong className="text-success">Run on Unhandled Replies</strong> above (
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
                  <section className="p-4 rounded-xl border border-tint/[0.08] bg-surface space-y-3">
                    <div className="text-xs font-semibold text-fg flex items-center gap-2">
                      <Bell className="w-3.5 h-3.5 text-warning" />
                      Critical issue alerts
                    </div>
                    <label className="block text-[11px] font-medium text-fg-3">Email</label>
                    <input
                      type="email"
                      placeholder="ops@company.com"
                      value={editingAgent.escalation_email || ''}
                      onChange={(e) =>
                        setEditingAgent({ ...editingAgent, escalation_email: e.target.value })
                      }
                      className="w-full px-3 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-xs text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand"
                    />
                    <div className="space-y-1.5">
                      <label className="flex items-center gap-1 text-[11px] font-medium text-fg-3">
                        Slack
                        <InfoTooltip
                          label="About Slack alerts"
                          content="In Slack, add the Incoming Webhooks app to a channel and paste its webhook URL here. We keep it encrypted and never show it again."
                        />
                      </label>
                      {editingAgent.slack_alerts_connected && !slackRemove ? (
                        <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08]">
                          <span className="text-xs text-fg">Slack channel connected</span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={handleTestSlack}
                              disabled={isTestingSlack}
                              className="text-[11px] font-medium text-brand hover:underline disabled:opacity-50"
                            >
                              {isTestingSlack ? 'Sending…' : 'Send test'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setSlackRemove(true)}
                              className="text-[11px] font-medium text-fg-3 hover:text-danger"
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      ) : (
                        <input
                          type="url"
                          autoComplete="off"
                          placeholder="https://hooks.slack.com/services/..."
                          value={slackWebhookDraft}
                          onChange={(e) => {
                            setSlackWebhookDraft(e.target.value);
                            setSlackRemove(false);
                          }}
                          className="w-full px-3 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-xs text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand"
                        />
                      )}
                      {slackRemove && (
                        <div className="text-[11px] text-warning">Slack alerts will stop when you save.</div>
                      )}
                    </div>
                    <div className="text-[11px] text-fg-3">
                      Checks SPF, DKIM, DMARC and blocklists once a day. You get an alert when a critical issue first
                      appears, then one reminder a day while it stays open.
                    </div>
                  </section>

                  <section className="p-4 rounded-xl border border-tint/[0.08] bg-surface space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="text-xs font-semibold text-fg flex items-center gap-2">
                        <ShieldCheck className="w-3.5 h-3.5 text-success" />
                        Recommended Protective Actions
                      </div>
                      <span className="text-[11px] text-fg-3 tabular-nums">
                        {delivRecs.filter((r) => r.status === 'open').length} open
                      </span>
                    </div>

                    {delivRecs.filter((r) => r.status === 'open').length === 0 ? (
                      <div className="p-5 rounded-lg bg-surface-2 border border-tint/[0.06] text-xs text-fg-3 text-center">
                        No open recommendations. Click <strong className="text-fg">Run Check Now</strong> to audit your workspace.
                      </div>
                    ) : (
                      <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                        {delivRecs
                          .filter((r) => r.status === 'open')
                          .map((rec) => (
                            <div
                              key={rec.id}
                              className="p-3 rounded-lg bg-surface-2 border border-tint/[0.08] space-y-2"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span
                                      className={`px-1.5 py-0.5 rounded border text-[11.5px] font-medium ${
                                        rec.severity === 'critical'
                                          ? 'bg-danger/15 text-danger border-transparent'
                                          : 'bg-warning/15 text-warning border-transparent'
                                      }`}
                                    >
                                      {rec.severity}
                                    </span>
                                    <span className="text-[11.5px] text-fg-3">
                                      {rec.category.replace('_', ' ')}
                                    </span>
                                  </div>
                                  <div className="text-xs font-semibold text-fg mt-1">
                                    {rec.title}
                                  </div>
                                </div>
                              </div>
                              <p className="text-[11px] text-fg-2 leading-relaxed">
                                {rec.description}
                              </p>
                              <div className="flex items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  disabled={resolvingRecId === rec.id}
                                  onClick={() => handleResolveRecommendation(rec.id, 'approve')}
                                  className="px-2.5 py-1 rounded-md bg-brand-solid hover:bg-brand-solid-hover text-[11px] font-medium text-white disabled:opacity-50"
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
                                  className="px-2.5 py-1 rounded-md bg-surface border border-tint/[0.08] hover:border-tint/[0.16] text-[11px] text-fg-2 disabled:opacity-50"
                                >
                                  Dismiss
                                </button>
                              </div>
                            </div>
                          ))}
                      </div>
                    )}
                  </section>

                  {/* Per-mailbox bounce view (last 30 days, worst first) */}
                  <section className="p-4 rounded-xl border border-tint/[0.08] bg-surface space-y-3">
                    <div className="text-xs font-semibold text-fg flex items-center gap-2">
                      <Mail className="w-3.5 h-3.5 text-brand" />
                      Mailboxes, last 30 days
                      <InfoTooltip content="Emails sent and bounced per inbox. Under 3% bounced is healthy; over 5% can hurt your domain. An inbox needs at least 10 sends before it's judged." />
                    </div>
                    {delivMailboxes.length === 0 ? (
                      <div className="p-4 rounded-lg bg-surface-2 border border-tint/[0.06] text-xs text-fg-3 text-center">
                        No sending inboxes connected yet.
                      </div>
                    ) : (
                      <div className="overflow-x-auto max-h-[360px] overflow-y-auto">
                        <table className="w-full text-xs">
                          <thead className="text-[11px] text-fg-3 text-left">
                            <tr>
                              <th className="py-1.5 pr-2 font-medium">Inbox</th>
                              <th className="py-1.5 px-2 font-medium text-right">Sent</th>
                              <th className="py-1.5 px-2 font-medium text-right">Bounced</th>
                              <th className="py-1.5 pl-2 font-medium">Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {delivMailboxes.map((m) => {
                              const st = MAILBOX_STATUS_LABEL[m.status] || MAILBOX_STATUS_LABEL.idle;
                              return (
                                <tr key={m.account_id} className="border-t border-tint/[0.06] align-top">
                                  <td className="py-2 pr-2">
                                    <div className="text-fg truncate max-w-[220px]" title={m.email}>{m.email}</div>
                                    <div className="text-[11px] text-fg-3 mt-0.5">{m.note}</div>
                                  </td>
                                  <td className="py-2 px-2 text-right tabular-nums">{m.sent}</td>
                                  <td className="py-2 px-2 text-right tabular-nums">
                                    {m.bounced}
                                    {m.bounce_rate !== null && m.sent > 0 && (
                                      <span className="text-fg-3"> ({(m.bounce_rate * 100).toFixed(1)}%)</span>
                                    )}
                                  </td>
                                  <td className="py-2 pl-2">
                                    <span className={`inline-block px-1.5 py-0.5 rounded border text-[10px] whitespace-nowrap ${st.cls}`}>{st.label}</span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                </div>

                {/* Right: daily log, newest first, grouped by day */}
                <section className="rounded-xl border border-line bg-surface">
                  <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
                    <div className="text-xs font-semibold text-fg flex items-center gap-2">
                      <Activity className="w-3.5 h-3.5 text-brand" />
                      Daily log
                    </div>
                    {delivCycles.length > 0 && (
                      <span className="text-[11px] text-fg-3 tabular-nums">{delivCycles.length} checks</span>
                    )}
                  </div>
                  {delivCycles.length === 0 ? (
                    <div className="px-4 py-8 text-xs text-fg-3 text-center">
                      No checks yet. Press <strong className="text-fg">Run check now</strong> above, or wait for the daily run.
                    </div>
                  ) : (
                    <div className="max-h-[560px] overflow-y-auto" data-testid="deliverability-log">
                      {groupCyclesByDay(delivCycles).map(({ day, items }, dayIdx) => (
                        <div key={day}>
                          <div className="sticky top-0 z-[1] bg-surface-2 px-4 py-1.5 text-[11px] font-medium text-fg-3 border-b border-line">
                            {day}
                          </div>
                          <ol className="divide-y divide-line">
                            {items.map((cyc, idx) => {
                              const tone =
                                cyc.critical_count > 0 || cyc.health_score < 50
                                  ? 'danger'
                                  : cyc.warnings_count > 0 || cyc.health_score < 80
                                    ? 'warning'
                                    : 'success';
                              const dot = tone === 'danger' ? 'bg-danger' : tone === 'warning' ? 'bg-warning' : 'bg-success';
                              const txt = tone === 'danger' ? 'text-danger' : tone === 'warning' ? 'text-warning' : 'text-success';
                              return (
                                <li key={cyc.id}>
                                  <details className="group/cyc" open={dayIdx === 0 && idx === 0}>
                                    <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-2.5 text-xs hover:bg-tint/[0.03] [&::-webkit-details-marker]:hidden">
                                      <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} />
                                      <span className="w-14 shrink-0 text-fg-3 tabular-nums">
                                        {new Date(cyc.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                      </span>
                                      <span className={`font-semibold tabular-nums ${txt}`}>{cyc.health_score}/100</span>
                                      <span className="min-w-0 flex-1 truncate text-fg-2">
                                        {cyc.critical_count > 0
                                          ? `${cyc.critical_count} critical, ${cyc.warnings_count} warnings`
                                          : cyc.warnings_count > 0
                                            ? `${cyc.warnings_count} warning${cyc.warnings_count === 1 ? '' : 's'}`
                                            : 'All clear'}
                                        <span className="text-fg-3"> · {cyc.signals_checked} checks</span>
                                      </span>
                                      <ChevronDown className="w-3.5 h-3.5 shrink-0 text-fg-3 transition-transform group-open/cyc:rotate-180" />
                                    </summary>
                                    <div className="px-4 pb-3 pl-[52px]">
                                      <CycleMarkdown content={cyc.summary_markdown} />
                                    </div>
                                  </details>
                                </li>
                              );
                            })}
                          </ol>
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
                <section className="p-4 rounded-xl border border-tint/[0.08] bg-surface space-y-3">
                  <div className="text-xs font-semibold text-fg flex items-center gap-2">
                    <AiMark className="w-3.5 h-3.5 text-brand" />
                    How replies go out
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setEditingAgent({ ...editingAgent, mode: 'review' })}
                      className={`p-3 rounded-lg border text-left transition-colors ${
                        editingAgent.mode === 'review'
                          ? 'bg-brand/10 border-transparent text-fg'
                          : 'bg-surface-2 border-tint/[0.08] text-fg-2 hover:border-tint/[0.16]'
                      }`}
                    >
                      <div className="text-xs font-semibold">Review in Unibox (Recommended)</div>
                      <div className="text-[11px] text-fg-3 mt-1">
                        Writes a draft from your knowledge base. You check it in Unibox and send it with one click.
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingAgent({ ...editingAgent, mode: 'autopilot' })}
                      className={`p-3 rounded-lg border text-left transition-colors ${
                        editingAgent.mode === 'autopilot'
                          ? 'bg-success/10 border-transparent text-fg'
                          : 'bg-surface-2 border-tint/[0.08] text-fg-2 hover:border-tint/[0.16]'
                      }`}
                    >
                      <div className="text-xs font-semibold">Autopilot</div>
                      <div className="text-[11px] text-fg-3 mt-1">
                        Sends the reply for you, in the same email thread, when all safety checks pass. Only owners and admins can turn this on.
                      </div>
                    </button>
                  </div>
                  {editingAgent.mode === 'autopilot' && (
                    <div className="pt-1 space-y-2">
                      <ToggleRow
                        label="Reply on business days only"
                        description="Replies that would go out on a Saturday or Sunday wait until Monday, between 9:00 and 9:45 in the morning."
                        checked={Boolean(editingAgent.business_days_only)}
                        onChange={(val) => setEditingAgent({ ...editingAgent, business_days_only: val })}
                      />
                      {editingAgent.business_days_only && (
                        <div>
                          <label className="flex items-center gap-1 text-[11px] font-medium text-fg-3 mb-1">
                            Time zone for business days
                            <InfoTooltip
                              label="About the business days time zone"
                              content="Which time zone decides when the weekend starts and ends. Leave it on the campaign's time zone to follow each campaign's own setting."
                            />
                          </label>
                          {editingAgent.business_timezone ? (
                            <div className="flex items-center gap-2">
                              <div className="flex-1 min-w-0">
                                <TimezonePicker
                                  value={editingAgent.business_timezone}
                                  onValueChange={(tz) => setEditingAgent({ ...editingAgent, business_timezone: tz })}
                                  ariaLabel="Time zone for business days"
                                />
                              </div>
                              <button
                                type="button"
                                onClick={() => setEditingAgent({ ...editingAgent, business_timezone: null })}
                                className="text-[11px] text-brand hover:underline shrink-0"
                              >
                                Use campaign&apos;s
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-xs text-fg-2">
                              <span>Each campaign&apos;s own time zone</span>
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingAgent({
                                    ...editingAgent,
                                    business_timezone:
                                      Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
                                  })
                                }
                                className="text-[11px] text-brand hover:underline shrink-0"
                              >
                                Pick one time zone
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </section>

                {/* How the agent writes: tone, length and guidance */}
                {editingAgent.agent_type === 'reply_agent' && (
                  <section className="p-4 rounded-xl border border-tint/[0.08] bg-surface space-y-3">
                    <div className="text-xs font-semibold text-fg flex items-center gap-2">
                      <AiMark className="w-3.5 h-3.5 text-brand" />
                      How the agent writes
                    </div>
                    <div>
                      <div className="text-[11px] font-medium text-fg-3 mb-1.5">Tone</div>
                      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Tone">
                        {TONE_OPTIONS.map((opt) => {
                          const active = normalizeTonePreset(editingAgent.tone_preset) === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              title={opt.hint}
                              onClick={() => setEditingAgent({ ...editingAgent, tone_preset: opt.id })}
                              className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-colors ${
                                active
                                  ? 'bg-brand/15 border-transparent text-brand'
                                  : 'bg-surface-2 border-tint/[0.08] text-fg-3 hover:border-tint/[0.16]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                      <div className="text-[11px] text-fg-3 mt-1">
                        {TONE_OPTIONS.find((o) => o.id === normalizeTonePreset(editingAgent.tone_preset))?.hint}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] font-medium text-fg-3 mb-1.5">Length</div>
                      <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Reply length">
                        {LENGTH_OPTIONS.map((opt) => {
                          const active = normalizeReplyLength(editingAgent.reply_length) === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              onClick={() => setEditingAgent({ ...editingAgent, reply_length: opt.id })}
                              className={`p-2 rounded-lg border text-left transition-colors ${
                                active
                                  ? 'bg-brand/15 border-transparent text-fg'
                                  : 'bg-surface-2 border-tint/[0.08] text-fg-3 hover:border-tint/[0.16]'
                              }`}
                            >
                              <div className="text-[11px] font-semibold">{opt.label}</div>
                              <div className="text-[10px] text-fg-3 mt-0.5">{opt.hint}</div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    {(
                      [
                        {
                          key: 'tone_instructions',
                          label: 'Style',
                          help: 'Words to use or avoid, how formal to be, how to sign off.',
                          placeholder: 'e.g. Use first names. Avoid the word "synergy". Mention our 14-day free trial when it fits.',
                        },
                        {
                          key: 'clarification_guidance',
                          label: 'When to ask a question back',
                          help: 'When the agent should ask the prospect something instead of answering straight away.',
                          placeholder: 'e.g. If they ask about pricing without saying their team size, ask how many seats they need.',
                        },
                        {
                          key: 'handover_guidance',
                          label: 'When to hand over to you',
                          help: 'Situations where the agent stops and flags the reply for a person. These reach your escalation email when "Needs Human Handoff" is ticked.',
                          placeholder: 'e.g. Hand over anything about contracts, refunds, or deals above 50 seats.',
                        },
                        {
                          key: 'custom_constraints',
                          label: 'Other rules',
                          help: 'Anything else the agent must always or never do.',
                          placeholder: 'e.g. Never promise delivery dates. Never quote prices that are not in the knowledge base.',
                        },
                      ] as const
                    ).map((field) => {
                      const value = (editingAgent[field.key] as string | null | undefined) || '';
                      return (
                        <div key={field.key}>
                          <label className="flex items-center gap-1 text-[11px] font-medium text-fg-3 mb-1">
                            {field.label}
                            <InfoTooltip label={`About ${field.label}`} content={field.help} />
                          </label>
                          <textarea
                            rows={2}
                            maxLength={GUIDANCE_MAX_CHARS}
                            placeholder={field.placeholder}
                            value={value}
                            onChange={(e) => setEditingAgent({ ...editingAgent, [field.key]: e.target.value })}
                            className="w-full px-3 py-2 rounded-lg bg-surface-2 border border-tint/[0.08] text-xs text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand resize-y"
                          />
                          {value.length > GUIDANCE_MAX_CHARS - 200 && (
                            <div className="text-[10px] text-fg-3 text-right tabular-nums">
                              {value.length}/{GUIDANCE_MAX_CHARS}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </section>
                )}

                {/* Campaign Assignment */}
                <section className="p-4 rounded-xl border border-tint/[0.08] bg-surface space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-fg">Campaign Assignment</div>
                    <div className="inline-flex rounded-lg border border-tint/[0.08] bg-surface-2 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setEditingAgent({ ...editingAgent, campaign_scope: 'all' })}
                        className={`px-2.5 py-1 rounded-md font-medium ${
                          editingAgent.campaign_scope === 'all'
                            ? 'bg-brand-solid text-white'
                            : 'text-fg-3 hover:text-fg'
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
                            ? 'bg-brand-solid text-white'
                            : 'text-fg-3 hover:text-fg'
                        }`}
                      >
                        Selected ({editingAgent.campaign_ids?.length || 0})
                      </button>
                    </div>
                  </div>

                  {editingAgent.campaign_scope === 'all' ? (
                    <div className="p-3 rounded-lg bg-surface-2 border border-tint/[0.06] text-xs text-fg-3">
                      This agent will handle inbound replies across all active campaigns in your workspace.
                    </div>
                  ) : (
                    <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                      {campaigns.length === 0 ? (
                        <div className="text-xs text-fg-3 py-2">No campaigns found in workspace.</div>
                      ) : (
                        campaigns.map((cmp) => {
                          const checked = (editingAgent.campaign_ids || []).includes(cmp.id);
                          return (
                            <label
                              key={cmp.id}
                              className="flex items-center justify-between gap-2 p-2 rounded-lg bg-surface-2 border border-tint/[0.06] hover:border-tint/[0.14] cursor-pointer text-xs"
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <Checkbox checked={checked} onCheckedChange={() => toggleCampaignSelection(cmp.id)} aria-label={cmp.name} />
                                <span className="truncate text-fg">{cmp.name}</span>
                              </span>
                              <span className="text-[11.5px] px-1.5 py-0.5 rounded bg-canvas border border-tint/[0.08] text-fg-3 shrink-0">
                                {cmp.status}
                              </span>
                            </label>
                          );
                        })
                      )}
                    </div>
                  )}
                </section>

                {/* Audience & Cost Guard */}
                <section
                  aria-labelledby="agent-audience-heading"
                  className="p-4 rounded-xl border border-tint/[0.08] bg-surface space-y-3.5 min-w-0"
                >
                  <div
                    id="agent-audience-heading"
                    className="text-xs font-semibold text-fg flex items-center gap-2"
                  >
                    <Users className="w-3.5 h-3.5 text-brand shrink-0" />
                    <span>Who should this agent reply to?</span>
                  </div>

                  <div
                    role="radiogroup"
                    aria-labelledby="agent-audience-heading"
                    className="space-y-2"
                  >
                    {[
                      {
                        value: 'campaign_leads' as const,
                        title: 'Leads in my campaigns',
                        badge: 'Recommended',
                        desc: 'Replies only to people you emailed through a campaign. Newsletters, job alerts and other mail never use AI or credits.',
                      },
                      {
                        value: 'lead_base' as const,
                        title: 'Anyone in my lead base',
                        badge: null,
                        desc: 'Also replies to contacts in your Leads list who write to you, even if they are not in a campaign yet.',
                      },
                    ].map((opt, idx, opts) => {
                      const currentAudience = editingAgent.audience || 'campaign_leads';
                      const isSelected = currentAudience === opt.value;
                      const labelId = `agent-audience-label-${opt.value}`;
                      const descId = `agent-audience-desc-${opt.value}`;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="radio"
                          tabIndex={isSelected ? 0 : -1}
                          aria-checked={isSelected}
                          aria-labelledby={labelId}
                          aria-describedby={descId}
                          onClick={() =>
                            setEditingAgent({ ...editingAgent, audience: opt.value })
                          }
                          onKeyDown={(e) => {
                            if (
                              e.key === 'ArrowDown' ||
                              e.key === 'ArrowRight' ||
                              e.key === 'ArrowUp' ||
                              e.key === 'ArrowLeft'
                            ) {
                              e.preventDefault();
                              const nextIdx =
                                e.key === 'ArrowDown' || e.key === 'ArrowRight'
                                  ? (idx + 1) % opts.length
                                  : (idx - 1 + opts.length) % opts.length;
                              const nextOpt = opts[nextIdx];
                              setEditingAgent({ ...editingAgent, audience: nextOpt.value });
                              const radios =
                                e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
                                  '[role="radio"]'
                                );
                              radios?.[nextIdx]?.focus();
                            } else if (e.key === ' ' || e.key === 'Enter') {
                              e.preventDefault();
                              setEditingAgent({ ...editingAgent, audience: opt.value });
                            }
                          }}
                          className={`w-full p-3 rounded-lg border text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                            isSelected
                              ? 'bg-brand/10 border-transparent text-fg'
                              : 'bg-surface-2 border-tint/[0.08] text-fg-2 hover:border-tint/[0.16]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span id={labelId} className="text-xs font-semibold">
                              {opt.title}
                            </span>
                            {opt.badge && (
                              <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                                {opt.badge}
                              </Badge>
                            )}
                          </div>
                          <p id={descId} className="text-[11px] text-fg-3 mt-1 leading-relaxed">
                            {opt.desc}
                          </p>
                        </button>
                      );
                    })}
                  </div>

                  <div
                    aria-live="polite"
                    className="text-[11px] text-fg-3 px-1"
                  >
                    Active scope:{' '}
                    {(editingAgent.audience || 'campaign_leads') === 'campaign_leads'
                      ? 'Campaign leads only'
                      : 'Workspace lead base'}{' '}
                    ·{' '}
                    {(editingAgent.reply_only_in_our_threads ?? true)
                      ? 'only inside threads we started'
                      : 'including fresh inbound threads'}
                  </div>

                  <div className="flex items-center justify-between gap-3 p-2.5 rounded-lg bg-surface-2 border border-tint/[0.08]">
                    <span className="text-xs text-fg min-w-0">
                      Only reply inside conversations we started
                    </span>
                    <Switch
                      checked={editingAgent.reply_only_in_our_threads ?? true}
                      onCheckedChange={(checked) =>
                        setEditingAgent({ ...editingAgent, reply_only_in_our_threads: checked })
                      }
                      aria-label="Only reply inside conversations we started"
                    />
                  </div>

                  <Collapsible open={audienceAdvancedOpen} onOpenChange={setAudienceAdvancedOpen}>
                    <CollapsibleTrigger asChild>
                      <button
                        type="button"
                        className="flex items-center justify-between w-full text-[11px] font-medium text-fg-2 hover:text-fg py-1"
                      >
                        <span>Advanced audience controls</span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform ${
                            audienceAdvancedOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                    </CollapsibleTrigger>
                    <CollapsibleContent className="space-y-3 pt-2">
                      {/* Excluded domains */}
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-medium text-fg-2">Excluded domains</div>
                        <div className="flex items-center gap-2">
                          <Input
                            value={excludedDomainDraft}
                            onChange={(e) => setExcludedDomainDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                const clean = excludedDomainDraft.trim().toLowerCase().replace(/^@+/, '');
                                if (!clean) return;
                                const existing = editingAgent.excluded_domains || [];
                                if (!existing.includes(clean)) {
                                  setEditingAgent({
                                    ...editingAgent,
                                    excluded_domains: [...existing, clean],
                                  });
                                }
                                setExcludedDomainDraft('');
                              }
                            }}
                            placeholder="competitor.com"
                            className="h-8 text-xs bg-surface-2 border-tint/[0.08]"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const clean = excludedDomainDraft.trim().toLowerCase().replace(/^@+/, '');
                              if (!clean) return;
                              const existing = editingAgent.excluded_domains || [];
                              if (!existing.includes(clean)) {
                                setEditingAgent({
                                  ...editingAgent,
                                  excluded_domains: [...existing, clean],
                                });
                              }
                              setExcludedDomainDraft('');
                            }}
                            className="px-2.5 h-8 rounded-md bg-surface-2 border border-tint/[0.08] text-xs text-fg hover:border-tint/[0.16] shrink-0"
                          >
                            Add
                          </button>
                        </div>
                        {(editingAgent.excluded_domains || []).length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {(editingAgent.excluded_domains || []).map((dom) => (
                              <Badge
                                key={dom}
                                variant="secondary"
                                className="text-[11px] gap-1 pr-1"
                              >
                                <span>{dom}</span>
                                <button
                                  type="button"
                                  aria-label={`Remove ${dom}`}
                                  onClick={() =>
                                    setEditingAgent({
                                      ...editingAgent,
                                      excluded_domains: (editingAgent.excluded_domains || []).filter(
                                        (d) => d !== dom
                                      ),
                                    })
                                  }
                                  className="hover:text-fg"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </Badge>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Skip CRM statuses */}
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-medium text-fg-2">
                          Don&apos;t reply when the lead is marked
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {[
                            { id: 'not_interested', label: 'Not Interested' },
                            { id: 'unsubscribed', label: 'Unsubscribed' },
                            { id: 'wrong_person', label: 'Wrong Person' },
                            { id: 'meeting_booked', label: 'Meeting Booked' },
                            { id: 'meeting_completed', label: 'Meeting Done' },
                            { id: 'won', label: 'Won' },
                          ].map((st) => {
                            const activeList =
                              editingAgent.skip_crm_statuses || [
                                'not_interested',
                                'unsubscribed',
                                'wrong_person',
                              ];
                            const checked = activeList.includes(st.id);
                            return (
                              <div
                                key={st.id}
                                className="flex items-center gap-2 p-2 rounded-md bg-surface-2 border border-tint/[0.08] text-[11px] text-fg-2"
                              >
                                <Checkbox
                                  id={`skip-crm-${st.id}`}
                                  checked={checked}
                                  onCheckedChange={(isChecked) => {
                                    const next = isChecked
                                      ? Array.from(new Set([...activeList, st.id]))
                                      : activeList.filter((x) => x !== st.id);
                                    setEditingAgent({ ...editingAgent, skip_crm_statuses: next });
                                  }}
                                />
                                <label
                                  htmlFor={`skip-crm-${st.id}`}
                                  className="cursor-pointer truncate"
                                >
                                  {st.label}
                                </label>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Daily AI run cap */}
                      <div className="space-y-1">
                        <div className="text-[11px] font-medium text-fg-2 inline-flex items-center gap-1">
                          Daily limit of AI replies
                          <InfoTooltip label="About the daily limit" content="The most replies this agent handles in one day (the day resets at midnight UTC). Replies past the limit wait in Unibox for you, and you get one alert." />
                        </div>
                        <Input
                          type="number"
                          min={1}
                          max={10000}
                          value={editingAgent.daily_ai_run_cap ?? 200}
                          onChange={(e) =>
                            setEditingAgent({
                              ...editingAgent,
                              daily_ai_run_cap: Math.max(1, Number(e.target.value) || 1),
                            })
                          }
                          className="h-8 text-xs tabular-nums bg-surface-2 border-tint/[0.08]"
                        />
                        <p className="text-[11px] text-fg-3">
                          When this limit is reached the agent stops and you get a notification.
                        </p>
                      </div>
                    </CollapsibleContent>
                  </Collapsible>

                  <p className="text-[11px] text-fg-3 border-t border-tint/[0.06] pt-2.5">
                    Messages outside this audience are never sent to the AI and cost no credits.
                  </p>
                </section>

                {/* Knowledge Base */}
                <section className="p-4 rounded-xl border border-tint/[0.08] bg-surface space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-fg">Knowledge Base (KB)</div>
                      <div className="text-[11px] text-fg-3 tabular-nums">
                        {kbFiles.length} / 5 documents attached (up to 120K characters each; only the parts that match each reply are sent to the AI)
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPasteModalOpen(true)}
                      disabled={kbFiles.length >= 5}
                      className="px-2.5 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] hover:border-tint/[0.16] text-[11px] font-medium text-fg disabled:opacity-40"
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
                    className="p-4 rounded-lg border border-dashed border-tint/[0.14] bg-surface-2/60 text-center space-y-2"
                  >
                    <input
                      ref={kbFileInputRef}
                      type="file"
                      accept=".txt,.md,.csv,.pdf,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (f) await handleUploadKbFile(f);
                        e.target.value = '';
                      }}
                    />
                    <UploadCloud className="w-5 h-5 text-brand mx-auto" />
                    <div className="text-xs text-fg-2">
                      Drag &amp; drop <span className="text-fg font-medium">.txt, .md, .csv, .pdf or Word (.docx)</span>
                    </div>
                    <button
                      type="button"
                      disabled={isUploadingKb || kbFiles.length >= 5}
                      onClick={() => kbFileInputRef.current?.click()}
                      className="px-3 py-1.5 rounded-lg bg-canvas border border-tint/[0.08] hover:border-tint/[0.16] text-[11px] text-fg disabled:opacity-40"
                    >
                      {isUploadingKb ? 'Uploading...' : 'Choose KB File'}
                    </button>
                  </div>

                  {kbFiles.length > 0 && (
                    <div className="space-y-2">
                      {kbFiles.map((file) => (
                        <div
                          key={file.id}
                          className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-surface-2 border border-tint/[0.06] text-xs"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <FileText className="w-4 h-4 text-brand shrink-0" />
                            <div className="min-w-0">
                              <div className="font-medium text-fg truncate">{file.filename}</div>
                              <div className="text-[11px] text-fg-3 tabular-nums">
                                {file.char_count.toLocaleString()} chars
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDeleteKbFile(file.id)}
                            className="p-1 text-fg-3 hover:text-danger"
                            title="Delete KB document"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {kbFiles.length > 0 && (
                    <div className="pt-2 border-t border-tint/[0.06] space-y-2">
                      <div>
                        <div className="text-[11px] font-semibold text-fg">Test your knowledge base</div>
                        <div className="text-[11px] text-fg-3">
                          Type a question a prospect might ask. You&apos;ll see which parts of your documents the agent would use. Free, no AI credits used.
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={kbTestQuestion}
                          maxLength={2000}
                          onChange={(e) => setKbTestQuestion(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleTestKb();
                            }
                          }}
                          placeholder="e.g. How much does the Growth plan cost?"
                          aria-label="Sample prospect question"
                          className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-canvas border border-tint/[0.08] focus:border-brand/50 outline-none text-xs text-fg placeholder:text-fg-3"
                        />
                        <button
                          type="button"
                          onClick={() => void handleTestKb()}
                          disabled={isTestingKb || !kbTestQuestion.trim()}
                          className="px-3 py-1.5 rounded-lg bg-brand-solid text-white text-[11px] font-medium disabled:opacity-40"
                        >
                          {isTestingKb ? 'Checking...' : 'Test'}
                        </button>
                      </div>
                      {kbTestResult && (
                        <div className="space-y-1.5" aria-live="polite">
                          <div className="text-[11px] text-fg-2">
                            {kbTestResult.mode === 'whole'
                              ? 'Your knowledge base is small, so the agent reads all of it on every reply.'
                              : !kbTestResult.sections.some((sec) => sec.score > 0)
                              ? 'Nothing in your documents matched this question. The agent would only see your company overview, so add this answer to your knowledge base.'
                              : `The agent would read ${kbTestResult.sections.length} sections (about ${kbTestResult.approx_tokens.toLocaleString()} tokens):`}
                          </div>
                          {kbTestResult.mode === 'retrieved' && (
                            <ul className="flex flex-wrap gap-1.5">
                              {kbTestResult.sections.map((sec, i) => (
                                <li
                                  key={`${sec.filename}-${sec.heading}-${i}`}
                                  className="px-2 py-0.5 rounded-md bg-surface-2 border border-tint/[0.08] text-[10px] text-fg-2"
                                  title={sec.filename}
                                >
                                  {sec.heading}
                                </li>
                              ))}
                            </ul>
                          )}
                          <details className="text-[11px]">
                            <summary className="cursor-pointer text-brand">Show the exact text</summary>
                            <pre className="mt-1.5 max-h-56 overflow-auto whitespace-pre-wrap p-2 rounded-lg bg-canvas border border-tint/[0.06] text-fg-2 font-sans">
                              {kbTestResult.text}
                            </pre>
                          </details>
                        </div>
                      )}
                    </div>
                  )}
                </section>

                <AgentTestPanel
                  agentId={editingAgent.id}
                  settings={{
                    mode: editingAgent.mode,
                    skip_ooo: editingAgent.skip_ooo,
                    skip_auto_replies: editingAgent.skip_auto_replies,
                    skip_not_interested: editingAgent.skip_not_interested,
                    max_auto_replies_per_lead: editingAgent.max_auto_replies_per_lead,
                    reply_delay_minutes: editingAgent.reply_delay_minutes,
                    calendar_link: editingAgent.calendar_link,
                    tone_instructions: editingAgent.tone_instructions,
                    custom_constraints: editingAgent.custom_constraints,
                    escalation_email: editingAgent.escalation_email,
                    escalation_triggers: editingAgent.escalation_triggers || [],
                    ...(editingAgent.tone_preset ? { tone_preset: editingAgent.tone_preset } : {}),
                    ...(editingAgent.reply_length ? { reply_length: editingAgent.reply_length } : {}),
                    clarification_guidance: editingAgent.clarification_guidance ?? null,
                    handover_guidance: editingAgent.handover_guidance ?? null,
                    business_days_only: editingAgent.business_days_only ?? null,
                    business_timezone: editingAgent.business_timezone ?? null,
                    ...(editingAgent.excluded_domains ? { excluded_domains: editingAgent.excluded_domains } : {}),
                  }}
                />
              </div>

              {/* RIGHT COLUMN: Safety Constraints, Escalation & Activity Log */}
              <div className="space-y-5">
                {/* Safety Constraints & Exclusions */}
                <section className="p-4 rounded-xl border border-tint/[0.08] bg-surface space-y-3">
                  <div className="text-xs font-semibold text-fg flex items-center gap-2">
                    <ShieldCheck className="w-3.5 h-3.5 text-success" />
                    Safety Constraints &amp; Exclusions
                  </div>

                  <div>
                    <ToggleRow
                      label="Do not reply to Out-of-Office (OOO)"
                      description="Doesn't answer holiday or away messages."
                      checked={editingAgent.skip_ooo}
                      onChange={(val) => setEditingAgent({ ...editingAgent, skip_ooo: val })}
                    />
                    <ToggleRow
                      label="Do not reply to automated messages"
                      description="Doesn't answer automatic emails or no-reply addresses."
                      checked={editingAgent.skip_auto_replies}
                      onChange={(val) =>
                        setEditingAgent({ ...editingAgent, skip_auto_replies: val })
                      }
                    />
                    <ToggleRow
                      label="Do not reply to Not Interested / Opt-outs"
                      description="Stops straight away when someone says no or asks to be removed."
                      checked={editingAgent.skip_not_interested}
                      onChange={(val) =>
                        setEditingAgent({ ...editingAgent, skip_not_interested: val })
                      }
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="flex items-center gap-1 text-[11px] font-medium text-fg-3 mb-1">
                        Max AI replies per person
                        <InfoTooltip label="About max replies per person" content="After this many AI replies to the same person, the agent stops and leaves the conversation to you." />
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
                        className="w-full px-3 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-xs text-fg tabular-nums focus:outline-none focus:border-brand"
                      />
                    </div>
                    <div>
                      <label className="flex items-center gap-1 text-[11px] font-medium text-fg-3 mb-1">
                        Calendar booking link
                        <InfoTooltip label="About the booking link" content="Your scheduling page. The AI offers it when someone wants a call. Leave it empty and the AI won't offer one." />
                      </label>
                      <input
                        type="url"
                        placeholder="https://cal.com/your-team/15min"
                        value={editingAgent.calendar_link || ''}
                        onChange={(e) =>
                          setEditingAgent({ ...editingAgent, calendar_link: e.target.value })
                        }
                        className="w-full px-3 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-xs text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand"
                      />
                    </div>
                  </div>

                </section>

                {/* Escalation Notifications */}
                <section className="p-4 rounded-xl border border-tint/[0.08] bg-surface space-y-3">
                  <div className="text-xs font-semibold text-fg flex items-center gap-2">
                    <Bell className="w-3.5 h-3.5 text-warning" />
                    Escalation Notification
                  </div>
                  <div>
                    <label className="flex items-center gap-1 text-[11px] font-medium text-fg-3 mb-1">
                      Escalation email
                      <InfoTooltip label="About the escalation email" content="Where we email you when a reply looks like it needs a person, for example a complaint, a legal question or a big deal." />
                    </label>
                    <input
                      type="email"
                      placeholder="founder@company.com"
                      value={editingAgent.escalation_email || ''}
                      onChange={(e) =>
                        setEditingAgent({ ...editingAgent, escalation_email: e.target.value })
                      }
                      className="w-full px-3 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-xs text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand"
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
                              ? 'bg-brand/15 border-transparent text-brand'
                              : 'bg-surface-2 border-tint/[0.08] text-fg-3'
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
                <section className="p-4 rounded-xl border border-tint/[0.08] bg-surface space-y-3">
                  <div className="text-xs font-semibold text-fg flex items-center gap-2">
                    <Activity className="w-3.5 h-3.5 text-brand" />
                    Recent Activity Log (Last 20 Runs)
                  </div>
                  {runs.length === 0 ? (
                    <div className="p-4 rounded-lg bg-surface-2 border border-tint/[0.06] text-xs text-fg-3 text-center">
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
                            className="p-2.5 rounded-lg bg-surface-2 border border-tint/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${
                                    OUTCOME_BADGE[run.outcome] ||
                                    'bg-surface-3 text-fg-2 border-tint/[0.08]'
                                  }`}
                                >
                                  {run.outcome}
                                </span>
                                <span className="text-fg truncate">
                                  {run.lead_email || 'Lead'}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                                <span className="px-1.5 py-0.5 rounded bg-brand/10 text-brand border border-transparent">
                                  Classifier: {classifierLabel}
                                  {confPct ? ` · ${confPct}` : ''}
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded border ${
                                    run.draft_model
                                      ? 'bg-success/10 text-success border-transparent'
                                      : 'bg-surface text-fg-3 border-tint/[0.08]'
                                  }`}
                                >
                                  Drafter: {drafterLabel}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-surface text-fg-2 border border-tint/[0.08] tabular-nums">
                                  Tokens: {run.tokens_used}
                                </span>
                              </div>
                              {run.summary && (
                                <div className="text-[11px] text-fg-3 truncate">
                                  {run.summary}
                                </div>
                              )}
                            </div>
                            <div className="text-right shrink-0 tabular-nums self-end sm:self-center">
                              <div className="text-[10px] text-fg-3">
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
                <label className="block text-[11px] font-medium text-fg-3 mb-1">
                  Document Title
                </label>
                <input
                  type="text"
                  placeholder="pricing-and-faq.md"
                  value={pasteTitle} maxLength={MAX.name}
                  onChange={(e) => setPasteTitle(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-xs text-fg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-fg-3 mb-1">
                  Knowledge Content
                </label>
                <textarea
                  rows={7}
                  placeholder="Paste pricing, SLA, case studies, or product FAQs..."
                  value={pasteContent}
                  onChange={(e) => setPasteContent(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-surface-2 border border-tint/[0.08] text-xs text-fg resize-none"
                />
              </div>
            </div>
            <DialogFooter>
              <button
                type="button"
                onClick={() => setPasteModalOpen(false)}
                className="px-3 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-xs text-fg-2"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isUploadingKb || !pasteContent.trim()}
                onClick={handlePasteKbSubmit}
                className="px-3.5 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-medium text-white disabled:opacity-50"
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
              ? 'bg-success/10 border-transparent text-success'
              : 'bg-danger/10 border-transparent text-danger'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-success" />
          ) : (
            <AlertCircle className="w-4 h-4 text-danger" />
          )}
          <span>{toast.message}</span>
        </div>
      )}

      {/* Top Filter & Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl border border-tint/[0.08] bg-surface">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-fg-3 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search agents..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-xs text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand"
            />
          </div>

          <div className="w-36">
            <Select
              value={typeFilter}
              onValueChange={setTypeFilter}
              options={[
                { value: 'all', label: 'All types' },
                { value: 'reply_agent', label: 'Reply Agent' },
                { value: 'deliverability_agent', label: 'Inbox health' },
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
          className="px-3.5 py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-50"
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
        <div className="p-12 rounded-xl border border-tint/[0.08] bg-surface flex items-center justify-center">
          <ScalePodsOrbitalLoader size="md" label="Loading workspace agents..." className="text-brand" />
        </div>
      ) : filteredAgents.length === 0 ? (
        <div className="p-12 rounded-xl border border-tint/[0.08] bg-surface text-center space-y-3">
          <ScalePodsEmptyEmblem size={48} icon={<Bot className="w-5 h-5 text-brand" />} />
          <h3 className="text-sm font-semibold text-fg">No AI Reply Agents yet</h3>
          <p className="text-xs text-fg-3 max-w-md mx-auto">
            A reply agent answers replies to your campaigns using your own pricing, FAQs and case studies. It skips out-of-office and automatic emails, and tells you when a person should step in.
          </p>
          <button
            type="button"
            onClick={handleCreateReplyAgent}
            className="px-4 py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-semibold text-white inline-flex items-center gap-1.5"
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
              className="p-4 rounded-xl border border-tint/[0.08] bg-surface hover:border-tint/[0.16] cursor-pointer transition-colors space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-fg truncate">{agent.name}</div>
                  <div className="flex items-center gap-1.5 mt-1">
                    <span className="px-2 py-0.5 rounded bg-surface-2 border border-tint/[0.08] text-[10px] text-fg-2">
                      {agent.agent_type === 'reply_agent' ? 'Reply Agent' : 'Deliverability'}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-surface-2 border border-tint/[0.08] text-[10px] text-fg-3">
                      {agent.mode === 'autopilot' ? 'Autopilot' : 'Review'}
                    </span>
                  </div>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[10px] font-medium capitalize shrink-0 ${
                    agent.status === 'active'
                      ? 'bg-success/15 text-success border-transparent'
                      : agent.status === 'paused'
                      ? 'bg-warning/15 text-warning border-transparent'
                      : 'bg-surface-3 text-fg-2 border-tint/[0.08]'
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

              <div className="pt-2 border-t border-tint/[0.06] flex items-center justify-between gap-2 text-[11px] text-fg-3 tabular-nums">
                {agent.agent_type === 'deliverability_agent' ? (
                  <>
                    <span className="truncate">
                      <strong className="text-fg font-medium">
                        {agent.signals_checked || 0}
                      </strong>{' '}
                      Signals ·{' '}
                      <strong className="text-fg font-medium">
                        {agent.open_actions_count || 0}
                      </strong>{' '}
                      Actions
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-success font-medium">
                        {agent.health_score ?? 100}/100
                      </span>
                      <button
                        type="button"
                        disabled={isTogglingAgentId === agent.id}
                        onClick={(e) => handleQuickToggleAgentStatus(agent, e)}
                        className={`px-2 py-0.5 rounded border text-[10px] font-semibold transition-colors ${
                          agent.status === 'active'
                            ? 'bg-warning/10 border-transparent text-warning hover:bg-warning/10'
                            : 'bg-emerald-600/20 border-success/40 text-success hover:bg-emerald-600/35'
                        }`}
                      >
                        {agent.status === 'active' ? 'Deactivate' : 'Activate'}
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <span className="truncate">
                      <strong className="text-fg font-medium">{agent.replies_count}</strong>{' '}
                      Replies ·{' '}
                      <strong className="text-fg font-medium">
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
                          ? 'bg-warning/10 border-transparent text-warning hover:bg-warning/10'
                          : 'bg-emerald-600/20 border-success/40 text-success hover:bg-emerald-600/35'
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
