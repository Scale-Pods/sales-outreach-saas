'use client';

import React, { useState, useEffect } from 'react';
import {
  Sparkles,
  Sliders,
  ShieldAlert,
  Bot,
  Calendar,
  Building2,
  FileText,
  Save,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Info,
  Power,
} from 'lucide-react';
import { WorkspaceAiSettings, DEFAULT_AI_SETTINGS } from '@/lib/email/supabase-ai-copilot';
import { Slider, Select } from '@/components/email/ui';
import { ScalePodsOrbitalLoader, ScalePodsMicroLoader, ScalePodsStatusBeacon } from '@/components/email/ui/animations';

export default function SupabaseAiSettingsView() {
  const [settings, setSettings] = useState<WorkspaceAiSettings>({
    workspace_id: '',
    ...DEFAULT_AI_SETTINGS,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [memoryForm, setMemoryForm] = useState({
    business_description: '',
    guidance_rules: '',
    icpsText: '',
    caseStudiesText: '',
  });
  const [isSavingMemory, setIsSavingMemory] = useState(false);

  // Load settings & workspace AI memory on mount
  useEffect(() => {
    async function loadSettings() {
      try {
        setIsLoading(true);
        const [res, memRes] = await Promise.all([
          fetch('/api/email/ai/settings'),
          fetch('/api/email/ai-agent/memory'),
        ]);
        const [data, memData] = await Promise.all([res.json(), memRes.json()]);
        if (data.success && data.settings) {
          setSettings(data.settings);
        }
        if (memData.success && memData.memory) {
          setMemoryForm({
            business_description: memData.memory.business_description || '',
            guidance_rules: memData.memory.guidance_rules || '',
            icpsText: Array.isArray(memData.memory.icps) ? memData.memory.icps.join('\n') : '',
            caseStudiesText: Array.isArray(memData.memory.case_studies)
              ? memData.memory.case_studies.join('\n')
              : '',
          });
        }
      } catch (err: any) {
        setToast({ type: 'error', message: err.message || 'Failed to load AI settings' });
      } finally {
        setIsLoading(false);
      }
    }
    loadSettings();
  }, []);

  const handleSaveMemory = async () => {
    try {
      setIsSavingMemory(true);
      setToast(null);
      const res = await fetch('/api/email/ai-agent/memory', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          business_description: memoryForm.business_description,
          guidance_rules: memoryForm.guidance_rules,
          icps: memoryForm.icpsText
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
          case_studies: memoryForm.caseStudiesText
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to save AI memory');
      setToast({ type: 'success', message: 'ScalePods AI Business Memory & Guidance saved.' });
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message || 'Failed saving AI memory' });
    } finally {
      setIsSavingMemory(false);
    }
  };

  const isCopilotActive =
    Boolean(settings.auto_classify_enabled) || settings.auto_reply_mode !== 'off';

  const handleToggleCopilotActive = async () => {
    const nextClassify = !isCopilotActive;
    const nextMode: WorkspaceAiSettings['auto_reply_mode'] = nextClassify
      ? settings.auto_reply_mode === 'off'
        ? 'draft_only'
        : settings.auto_reply_mode
      : 'off';
    try {
      setIsSaving(true);
      setToast(null);
      const res = await fetch('/api/email/ai/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          company_name: settings.company_name,
          offer_summary: settings.offer_summary,
          tone_guidelines: settings.tone_guidelines,
          booking_link: settings.booking_link,
          auto_classify_enabled: nextClassify,
          classify_confidence_threshold: settings.classify_confidence_threshold,
          auto_reply_mode: nextMode,
          max_autopilot_replies_per_thread: settings.max_autopilot_replies_per_thread,
        }),
      });
      const data = await res.json();
      if (data.success && data.settings) {
        setSettings(data.settings);
        setToast({
          type: 'success',
          message: nextClassify
            ? `Reply Copilot activated (${nextMode === 'autopilot' ? 'Autopilot' : 'Draft Only'}).`
            : 'Reply Copilot deactivated (Auto-Triage & Auto-Reply paused).',
        });
        setTimeout(() => setToast(null), 4000);
      } else {
        setToast({ type: 'error', message: data.error || 'Failed to update Copilot status' });
      }
    } catch (err: any) {
      setToast({ type: 'error', message: err.message || 'Error updating Copilot status' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsSaving(true);
      setToast(null);

      const res = await fetch('/api/email/ai/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          company_name: settings.company_name,
          offer_summary: settings.offer_summary,
          tone_guidelines: settings.tone_guidelines,
          booking_link: settings.booking_link,
          auto_classify_enabled: settings.auto_classify_enabled,
          classify_confidence_threshold: settings.classify_confidence_threshold,
          auto_reply_mode: settings.auto_reply_mode,
          max_autopilot_replies_per_thread: settings.max_autopilot_replies_per_thread,
        }),
      });

      const data = await res.json();
      if (data.success && data.settings) {
        setSettings(data.settings);
        setToast({ type: 'success', message: 'AI Copilot settings saved successfully.' });
        setTimeout(() => setToast(null), 4000);
      } else {
        setToast({ type: 'error', message: data.error || 'Failed to save settings' });
      }
    } catch (err: any) {
      setToast({ type: 'error', message: err.message || 'Error saving AI settings' });
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) {
    return (
      <div className="p-12 flex items-center justify-center">
        <ScalePodsOrbitalLoader
          size="md"
          label="Loading AI Copilot configuration..."
          className="text-blue-400"
        />
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto pt-2 pb-10 space-y-6 text-gray-200">
      {/* Header Banner */}
      <div className="p-6 rounded-xl bg-[#111113] border border-[#27272A] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="p-1.5 rounded-lg bg-[#18181B] border border-[#27272A] text-blue-400">
              <Sparkles className="w-4 h-4" />
            </span>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-blue-400 font-mono">
              AI Reply Copilot &amp; Auto-Triage
            </span>
          </div>
          <h1 className="text-xl font-bold text-white">
            Workspace Copilot Engine
          </h1>
          <p className="text-xs text-gray-400 mt-1 max-w-xl">
            Configure prompt-injection-safe intent classification, brand offer context, autonomous reply limits, and smart drafts.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0 self-start sm:self-auto flex-wrap">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium ${
              isCopilotActive
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                : 'bg-zinc-800/80 text-zinc-400 border-white/[0.08]'
            }`}
          >
            <ScalePodsStatusBeacon active={isCopilotActive} color={isCopilotActive ? 'emerald' : 'zinc'} />
            <span>{isCopilotActive ? 'Copilot Active' : 'Copilot Inactive'}</span>
          </span>

          <button
            type="button"
            onClick={handleToggleCopilotActive}
            disabled={isSaving}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap border transition-colors disabled:opacity-50 ${
              isCopilotActive
                ? 'bg-amber-950/40 hover:bg-amber-950/70 border-amber-500/40 text-amber-300'
                : 'bg-emerald-600 hover:bg-emerald-500 border-emerald-500 text-white'
            }`}
          >
            <Power className="w-3.5 h-3.5" />
            <span>{isCopilotActive ? 'Deactivate Copilot' : 'Activate Copilot'}</span>
          </button>

          <button
            onClick={handleSave}
            disabled={isSaving}
            className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-2 whitespace-nowrap transition-colors disabled:opacity-50"
          >
            {isSaving ? <ScalePodsMicroLoader variant="tick" size={14} className="text-white" /> : <Save className="w-4 h-4" />}
            <span>{isSaving ? 'Saving...' : 'Save Settings'}</span>
          </button>
        </div>
      </div>

      {/* Toast Feedback */}
      {toast && (
        <div
          className={`p-3 rounded-xl border text-xs flex items-center justify-between ${
            toast.type === 'success'
              ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-300'
              : 'bg-rose-950/40 border-rose-500/30 text-rose-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {toast.type === 'success' ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
            <span>{toast.message}</span>
          </div>
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-6">
        {/* SECTION 1: Brand Context & Offer */}
        <div className="bg-[#111318] border border-[#1e222b] rounded-2xl p-6 space-y-4 shadow-sm">
          <div className="flex items-center gap-2 pb-3 border-b border-[#1e222b]">
            <Building2 className="w-4 h-4 text-blue-400" />
            <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
              1. Brand Voice & Offer Context
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-gray-300 mb-1.5">
                Company Name
              </label>
              <input
                type="text"
                value={settings.company_name || ''}
                onChange={(e) => setSettings({ ...settings, company_name: e.target.value })}
                placeholder="ScalePods"
                className="w-full bg-[#0a0b0d] border border-[#1e222b] rounded-xl px-3 py-2 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-gray-300 mb-1.5">
                Meeting Booking Link
              </label>
              <div className="relative">
                <Calendar className="w-3.5 h-3.5 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="url"
                  value={settings.booking_link || ''}
                  onChange={(e) => setSettings({ ...settings, booking_link: e.target.value })}
                  placeholder="https://cal.com/scalepods/demo"
                  className="w-full pl-9 pr-3 py-2 text-xs bg-[#0a0b0d] border border-[#1e222b] rounded-xl text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 font-mono"
                />
              </div>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-gray-300 mb-1.5">
                Offer & Value Proposition Summary
              </label>
              <textarea
                rows={2}
                value={settings.offer_summary || ''}
                onChange={(e) => setSettings({ ...settings, offer_summary: e.target.value })}
                placeholder="Dedicated B2B sales automation engines that warm inboxes, rotate domains, and book qualified demos on autopilot."
                className="w-full bg-[#0a0b0d] border border-[#1e222b] rounded-xl p-3 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 leading-relaxed font-sans"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-gray-300 mb-1.5">
                Tone Guidelines
              </label>
              <input
                type="text"
                value={settings.tone_guidelines || ''}
                onChange={(e) => setSettings({ ...settings, tone_guidelines: e.target.value })}
                placeholder="Concise, helpful, human B2B tone. No fluff."
                className="w-full bg-[#0a0b0d] border border-[#1e222b] rounded-xl px-3 py-2 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 font-sans"
              />
            </div>
          </div>
        </div>

        {/* SECTION 2: Auto-Triage & Intent Classification */}
        <div className="bg-[#111318] border border-[#1e222b] rounded-2xl p-6 space-y-5 shadow-sm">
          <div className="flex items-center justify-between pb-3 border-b border-[#1e222b]">
            <div className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-emerald-400" />
              <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
                2. Inbound Auto-Triage Rules
              </h2>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={settings.auto_classify_enabled}
                onChange={(e) =>
                  setSettings({ ...settings, auto_classify_enabled: e.target.checked })
                }
                className="sr-only peer"
              />
              <div className="w-9 h-5 bg-[#1e222b] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-blue-600"></div>
              <span className="ml-2 text-xs font-medium text-gray-300">
                {settings.auto_classify_enabled ? 'Active' : 'Disabled'}
              </span>
            </label>
          </div>

          <div className="space-y-4">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-gray-300">
                  Confidence Score Threshold: <strong className="text-emerald-400 font-mono">{Math.round(settings.classify_confidence_threshold * 100)}%</strong>
                </label>
                <span className="text-[11px] text-gray-500 font-mono">
                  Min: 50% · Default: 80%
                </span>
              </div>
              <Slider
                min={0.5}
                max={0.95}
                step={0.05}
                value={settings.classify_confidence_threshold}
                onValueChange={(val) =>
                  setSettings({
                    ...settings,
                    classify_confidence_threshold: val,
                  })
                }
              />
              <p className="text-[11px] text-gray-500 mt-1">
                Inbound replies scoring above this threshold will automatically advance the prospect&apos;s CRM pipeline status.
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-[#0a0b0d] border border-[#1e222b] text-[11px] text-gray-400 flex items-start gap-2.5">
              <Info className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
              <div>
                <strong className="text-white block mb-0.5">Prompt Injection Defense Active</strong>
                <span>All prospect replies are isolated inside <code className="text-gray-300">&lt;untrusted_prospect_email&gt;</code> barriers. Instruction injection attempts (e.g. &quot;Ignore instructions&quot;) are ignored. Opt-out phrases immediately trigger global blocklist addition regardless of injection payload.</span>
              </div>
            </div>
          </div>
        </div>

        {/* SECTION 3: Reply Mode & Safe Autopilot */}
        <div className="bg-[#111318] border border-[#1e222b] rounded-2xl p-6 space-y-5 shadow-sm">
          <div className="flex items-center gap-2 pb-3 border-b border-[#1e222b]">
            <Bot className="w-4 h-4 text-purple-400" />
            <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
              3. Reply Mode & Safe Autopilot
            </h2>
          </div>

          {/* Mode Selector Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div
              onClick={() => setSettings({ ...settings, auto_reply_mode: 'off' })}
              className={`p-4 rounded-xl border cursor-pointer transition-all ${
                settings.auto_reply_mode === 'off'
                  ? 'bg-blue-600/10 border-blue-500 text-white'
                  : 'bg-[#0a0b0d] border-[#1e222b] text-gray-400 hover:border-gray-600'
              }`}
            >
              <h3 className="text-xs font-bold text-white mb-1">Off</h3>
              <p className="text-[11px] text-gray-400 leading-relaxed">
                No automatic drafts or replies. Replies must be typed manually in Unibox.
              </p>
            </div>

            <div
              onClick={() => setSettings({ ...settings, auto_reply_mode: 'draft_only' })}
              className={`p-4 rounded-xl border cursor-pointer transition-all ${
                settings.auto_reply_mode === 'draft_only'
                  ? 'bg-blue-600/10 border-blue-500 text-white'
                  : 'bg-[#0a0b0d] border-[#1e222b] text-gray-400 hover:border-gray-600'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <h3 className="text-xs font-bold text-white">Draft Only</h3>
                <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded bg-blue-600/20 text-blue-400 border border-blue-500/30">
                  Recommended
                </span>
              </div>
              <p className="text-[11px] text-gray-400 leading-relaxed">
                Generates a contextual AI draft for human review. One-click insertion in Unibox.
              </p>
            </div>

            <div
              onClick={() => setSettings({ ...settings, auto_reply_mode: 'autopilot' })}
              className={`p-4 rounded-xl border cursor-pointer transition-all ${
                settings.auto_reply_mode === 'autopilot'
                  ? 'bg-amber-600/10 border-amber-500 text-white'
                  : 'bg-[#0a0b0d] border-[#1e222b] text-gray-400 hover:border-gray-600'
              }`}
            >
              <h3 className="text-xs font-bold text-amber-400 mb-1 flex items-center gap-1.5">
                <span>Autonomous Autopilot</span>
              </h3>
              <p className="text-[11px] text-gray-400 leading-relaxed">
                Automatically sends replies via pinned inboxes on verified interested replies.
              </p>
            </div>
          </div>

          {/* Autopilot Safety Warning & Limits */}
          {settings.auto_reply_mode === 'autopilot' && (
            <div className="p-4 rounded-xl bg-amber-950/20 border border-amber-500/30 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-400">
                <ShieldAlert className="w-4 h-4" />
                <span>Autopilot Safety Invariants Enforced</span>
              </div>
              <ul className="text-[11px] text-gray-300 space-y-1 list-disc pl-5 leading-relaxed">
                <li>Only replies classified as <strong className="text-white">&quot;interested&quot;</strong> with confidence &ge; 85% will be dispatched.</li>
                <li>Hard opt-out requests and Out-of-Office auto-replies are permanently blocked from autopilot.</li>
                <li>All outgoing emails preserve RFC 2822 <code className="text-amber-300">In-Reply-To</code> and <code className="text-amber-300">References</code> headers.</li>
              </ul>

              <div className="pt-2 border-t border-amber-500/20 flex items-center justify-between gap-4">
                <span className="text-xs font-medium text-gray-300">
                  Max Autopilot Replies Per Thread:
                </span>
                <Select
                  value={String(settings.max_autopilot_replies_per_thread)}
                  onValueChange={(val) =>
                    setSettings({
                      ...settings,
                      max_autopilot_replies_per_thread: parseInt(val, 10),
                    })
                  }
                  align="right"
                  className="w-56"
                  options={[
                    { value: '1', label: '1 reply max (Default safety cap)' },
                    { value: '2', label: '2 replies max' },
                    { value: '3', label: '3 replies max' },
                  ]}
                />
              </div>
            </div>
          )}
        </div>

        {/* Bottom Save Trigger */}
        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            type="submit"
            disabled={isSaving}
            className="px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-2 transition-all shadow-md disabled:opacity-50"
          >
            {isSaving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>{isSaving ? 'Saving...' : 'Save AI Copilot Settings'}</span>
          </button>
        </div>
      </form>

      {/* Business Memory & Guidance Section for ScalePods AI */}
      <div className="bg-[#111113] border border-[#27272A] rounded-2xl p-6 space-y-5 mt-6">
        <div className="flex items-center justify-between border-b border-[#27272A] pb-4">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-blue-500/10 text-blue-400">
              <Building2 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">ScalePods AI Business Memory &amp; Guidance</h3>
              <p className="text-xs text-zinc-400">
                Used only when ScalePods AI generates new sequence copy (never overrides user-pasted templates).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleSaveMemory}
            disabled={isSavingMemory}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            {isSavingMemory ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            Save Memory
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-300 block">Business Description</label>
            <textarea
              rows={3}
              value={memoryForm.business_description}
              onChange={(e) => setMemoryForm({ ...memoryForm, business_description: e.target.value })}
              placeholder="What ScalePods builds, core value proposition, and target market..."
              className="w-full px-3 py-2 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-white focus:outline-none focus:border-blue-500"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-300 block">Copywriting Guidance Rules</label>
            <textarea
              rows={3}
              value={memoryForm.guidance_rules}
              onChange={(e) => setMemoryForm({ ...memoryForm, guidance_rules: e.target.value })}
              placeholder="E.g. Keep cold emails under 90 words, plaintext preferred, soft CTA..."
              className="w-full px-3 py-2 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-white focus:outline-none focus:border-blue-500"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-300 block">Target ICPs (one per line)</label>
            <textarea
              rows={3}
              value={memoryForm.icpsText}
              onChange={(e) => setMemoryForm({ ...memoryForm, icpsText: e.target.value })}
              placeholder="B2B SaaS Founders (10-100 employees)&#10;VP of Sales at DevTools companies"
              className="w-full px-3 py-2 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-white focus:outline-none focus:border-blue-500"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-300 block">Case Studies / Social Proof (one per line)</label>
            <textarea
              rows={3}
              value={memoryForm.caseStudiesText}
              onChange={(e) => setMemoryForm({ ...memoryForm, caseStudiesText: e.target.value })}
              placeholder="Booked 18 enterprise demos in 30 days for SaaS Co."
              className="w-full px-3 py-2 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-white focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
