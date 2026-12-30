'use client';

import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import {
  Sliders,
  ShieldAlert,
  Bot,
  Calendar,
  Building2,
  Save,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Info,
  Power,
  Brain,
} from 'lucide-react';
import { FaWhatsapp } from 'react-icons/fa';
import { usePersistentState } from '@/lib/saas/store';
import { BUSINESS_PROFILE_KEY, type BusinessSharing } from '@/lib/ai/business-profile';
import { WorkspaceAiSettings, DEFAULT_AI_SETTINGS } from '@/lib/email/ai-settings-defaults';
import { Slider, Select } from '@/components/email/ui';
import { ScalePodsOrbitalLoader, ScalePodsStatusBeacon } from '@/components/email/ui/animations';
import { MAX } from '@/lib/validation/limits';
import { HOLDING_MAX_CHARS } from '@/lib/agents/reply-policy';
import { AiMark } from '@/components/platform/ai-mark';

/**
 * The AI copilot's settings for the whole app (/dashboard/copilot): 'business' is the profile email and
 * WhatsApp share, 'email' is how email replies are sorted and answered. It stays mounted while another
 * tab is open, so unsaved changes aren't lost; `part` null hides it.
 */
export default function SupabaseAiSettingsView({ part }: { part: 'business' | 'email' | null }) {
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
  // last saved copies, so the save bar knows what changed
  const [savedSettings, setSavedSettings] = useState<string>('');
  const [savedMemory, setSavedMemory] = useState<string>('');
  // whether WhatsApp uses the business profile; null until the team has saved this page once
  const [sharing, patchSharing, , sharingLoaded] = usePersistentState<BusinessSharing>(BUSINESS_PROFILE_KEY, { whatsapp: null });
  const [shareDraft, setShareDraft] = useState<boolean | null>(null);
  const shareWithWhatsApp = shareDraft ?? sharing.whatsapp ?? true;
  const sharingDirty = sharingLoaded && shareWithWhatsApp !== sharing.whatsapp;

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
          setSavedSettings(settingsKey(data.settings));
        }
        if (memData.success && memData.memory) {
          const nextMemory = {
            business_description: memData.memory.business_description || '',
            guidance_rules: memData.memory.guidance_rules || '',
            icpsText: Array.isArray(memData.memory.icps) ? memData.memory.icps.join('\n') : '',
            caseStudiesText: Array.isArray(memData.memory.case_studies)
              ? memData.memory.case_studies.join('\n')
              : '',
          };
          setMemoryForm(nextMemory);
          setSavedMemory(JSON.stringify(nextMemory));
        } else {
          setSavedMemory(JSON.stringify({ business_description: '', guidance_rules: '', icpsText: '', caseStudiesText: '' }));
        }
      } catch (err: any) {
        setToast({ type: 'error', message: err.message || 'Failed to load AI settings' });
      } finally {
        setIsLoading(false);
      }
    }
    loadSettings();
  }, []);

  const handleSaveMemory = async (): Promise<boolean> => {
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
      setSavedMemory(JSON.stringify(memoryForm));
      setToast({ type: 'success', message: 'Business memory saved.' });
      setTimeout(() => setToast(null), 4000);
      return true;
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message || 'Failed saving AI memory' });
      return false;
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
        setSavedSettings(settingsKey(data.settings));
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

  const handleSave = async (e?: React.FormEvent): Promise<boolean> => {
    e?.preventDefault();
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
          autopilot_answers: settings.autopilot_answers,
          holding_message: settings.holding_message,
        }),
      });

      const data = await res.json();
      if (data.success && data.settings) {
        setSettings(data.settings);
        setSavedSettings(settingsKey(data.settings));
        setToast({ type: 'success', message: 'AI copilot settings saved.' });
        setTimeout(() => setToast(null), 4000);
        return true;
      }
      setToast({ type: 'error', message: data.error || 'Failed to save settings' });
      return false;
    } catch (err: any) {
      setToast({ type: 'error', message: err.message || 'Error saving AI settings' });
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const settingsDirty = savedSettings !== '' && settingsKey(settings) !== savedSettings;
  const memoryDirty = savedMemory !== '' && JSON.stringify(memoryForm) !== savedMemory;
  // a never-saved sharing choice can be saved, but isn't an edit they made
  const edited = settingsDirty || memoryDirty || (shareDraft !== null && shareDraft !== sharing.whatsapp);
  const anyDirty = edited || sharingDirty;
  const savingAny = isSaving || isSavingMemory;

  const handleSaveAll = async () => {
    if (settingsDirty) {
      const ok = await handleSave();
      if (!ok) return;
    }
    if (memoryDirty) {
      const ok = await handleSaveMemory();
      if (!ok) return;
    }
    if (sharingDirty) {
      patchSharing({ whatsapp: shareWithWhatsApp });
      setShareDraft(null);
      if (!settingsDirty && !memoryDirty) {
        setToast({ type: 'success', message: shareWithWhatsApp ? 'WhatsApp now uses your business profile.' : 'WhatsApp keeps its own settings only.' });
        setTimeout(() => setToast(null), 4000);
      }
    }
  };

  if (isLoading) {
    if (!part) return null;
    return (
      <div className="p-12 flex items-center justify-center">
        <ScalePodsOrbitalLoader
          size="md"
          label="Loading AI Copilot configuration..."
          className="text-brand"
        />
      </div>
    );
  }

  const inputCls =
    'w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg placeholder:text-fg-4 transition-colors focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20';

  const modes: Array<{
    value: WorkspaceAiSettings['auto_reply_mode'];
    title: string;
    body: string;
    badge?: string;
    warn?: boolean;
  }> = [
    { value: 'off', title: 'Off', body: 'No drafts or replies. You write every reply yourself in Unibox.' },
    {
      value: 'draft_only',
      title: 'Draft only',
      body: 'The AI writes a draft for you to check. Insert it in Unibox with one click.',
      badge: 'Recommended',
    },
    {
      value: 'autopilot',
      title: 'Autopilot',
      body: 'The AI sends replies itself, only to clearly interested prospects.',
      warn: true,
    },
  ];

  return (
    <div className="mx-auto w-full max-w-[880px] space-y-5 pb-10 pt-1 text-fg" hidden={!part}>
      {part === 'email' && (
        <div className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand">
              <AiMark className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold tracking-tight text-fg">Email replies</h2>
              <p className="mt-0.5 max-w-xl text-[12.5px] leading-relaxed text-fg-3">
                How the AI sorts email replies and how much it may answer on its own.
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-medium ${
                isCopilotActive ? 'border-transparent bg-success/10 text-success' : 'border-line bg-surface-2 text-fg-3'
              }`}
            >
              <ScalePodsStatusBeacon active={isCopilotActive} color={isCopilotActive ? 'emerald' : 'zinc'} />
              {isCopilotActive ? 'On' : 'Off'}
            </span>
            <button
              type="button"
              onClick={handleToggleCopilotActive}
              disabled={savingAny}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                isCopilotActive
                  ? 'border-line bg-surface-2 text-fg-2 hover:border-warning/40 hover:text-warning'
                  : 'border-transparent bg-success/15 text-success hover:bg-success/25'
              }`}
            >
              <Power className="h-3.5 w-3.5" />
              {isCopilotActive ? 'Turn off' : 'Turn on'}
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div
          role="status"
          className={`flex items-center gap-2 rounded-lg border px-3 py-2.5 text-xs ${
            toast.type === 'success' ? 'border-transparent bg-success/10 text-success' : 'border-transparent bg-danger/10 text-danger'
          }`}
        >
          {toast.type === 'success' ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertCircle className="h-4 w-4 shrink-0" />}
          <span>{toast.message}</span>
        </div>
      )}

      <form onSubmit={(e) => { e.preventDefault(); void handleSaveAll(); }} className="space-y-5">
        {/* Brand voice */}
        {part === 'business' && (
        <Section icon={Building2} tone="brand" title="Your business" description="Used by the AI in email replies, WhatsApp and the sidebar assistant.">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Company name">
              <input
                type="text"
                value={settings.company_name || ''} maxLength={MAX.title}
                onChange={(e) => setSettings({ ...settings, company_name: e.target.value })}
                placeholder="ScalePods"
                className={inputCls}
              />
            </Field>
            <Field label="Meeting booking link">
              <div className="relative">
                <Calendar className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-3" />
                <input
                  type="url"
                  value={settings.booking_link || ''}
                  onChange={(e) => setSettings({ ...settings, booking_link: e.target.value })}
                  placeholder="https://cal.com/your-name/intro"
                  className={`${inputCls} pl-9`}
                />
              </div>
            </Field>
            <Field label="What you offer" className="sm:col-span-2">
              <AutoTextarea
                minRows={2}
                value={settings.offer_summary || ''}
                onChange={(v) => setSettings({ ...settings, offer_summary: v })}
                placeholder="Dedicated B2B sales automation engines that warm inboxes, rotate domains, and book qualified demos."
                className={inputCls}
              />
            </Field>
            <Field label="Tone" className="sm:col-span-2">
              <input
                type="text"
                value={settings.tone_guidelines || ''}
                onChange={(e) => setSettings({ ...settings, tone_guidelines: e.target.value })}
                placeholder="Concise, helpful, human B2B tone. No fluff."
                className={inputCls}
              />
            </Field>
          </div>
        </Section>
        )}

        {part === 'business' && (
        <Section
          icon={FaWhatsapp}
          tone="success"
          title="Use on WhatsApp too"
          description="WhatsApp takes these only where its own field is empty. What you filled in there stays."
          action={
            <label className="inline-flex cursor-pointer items-center gap-2">
              <span className="text-xs font-medium text-fg-2">{shareWithWhatsApp ? 'On' : 'Off'}</span>
              <input
                type="checkbox"
                aria-label="Use the business profile on WhatsApp too"
                checked={shareWithWhatsApp}
                disabled={!sharingLoaded}
                onChange={(e) => setShareDraft(e.target.checked)}
                className="peer sr-only"
              />
              <span className="relative h-5 w-9 rounded-full bg-surface-3 transition-colors after:absolute after:left-[2px] after:top-[2px] after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-all after:content-[''] peer-checked:bg-brand-solid peer-checked:after:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-brand/50" />
            </label>
          }
        >
          <ul className="list-disc space-y-1 pl-5 text-[12px] leading-relaxed text-fg-3">
            <li>Company name and booking link go into WhatsApp replies and campaign lines.</li>
            <li>Offer and business description are used when &ldquo;About your company&rdquo; on WhatsApp is empty.</li>
            <li>Tone is used until you pick a tone on the WhatsApp replies tab.</li>
          </ul>
          {sharingLoaded && sharing.whatsapp === null && (
            <p className="mt-3 rounded-lg bg-warning/10 px-3 py-2 text-[12px] text-warning">
              WhatsApp doesn&apos;t use this yet. Press Save changes to start.
            </p>
          )}
        </Section>
        )}

        {/* Auto-triage */}
        {part === 'email' && (
        <Section
          icon={Sliders}
          tone="success"
          title="Sort incoming replies"
          description="The AI reads each reply and moves the lead to the right CRM stage."
          action={
            <label className="inline-flex cursor-pointer items-center gap-2">
              <span className="text-xs font-medium text-fg-2">{settings.auto_classify_enabled ? 'On' : 'Off'}</span>
              <input
                type="checkbox"
                checked={settings.auto_classify_enabled}
                onChange={(e) => setSettings({ ...settings, auto_classify_enabled: e.target.checked })}
                className="peer sr-only"
              />
              <span className="relative h-5 w-9 rounded-full bg-surface-3 transition-colors after:absolute after:left-[2px] after:top-[2px] after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-all after:content-[''] peer-checked:bg-brand-solid peer-checked:after:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-brand/50" />
            </label>
          }
        >
          <div className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-xs font-medium text-fg-2">
                Only act when the AI is at least{' '}
                <strong className="font-semibold text-fg tabular-nums">{Math.round(settings.classify_confidence_threshold * 100)}%</strong> sure
              </span>
              <span className="text-[11px] text-fg-3">50% to 95%, default 80%</span>
            </div>
            <Slider
              min={0.5}
              max={0.95}
              step={0.05}
              value={settings.classify_confidence_threshold}
              onValueChange={(val) => setSettings({ ...settings, classify_confidence_threshold: val })}
            />
            <div className="flex items-start gap-2.5 rounded-lg border border-line bg-surface-2 p-3 text-[11.5px] leading-relaxed text-fg-3">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand" />
              <span>
                Replies are read as untrusted text, so a prospect can&apos;t give the AI instructions. Opt-out requests always go to
                the blocklist.
              </span>
            </div>
          </div>
        </Section>
        )}

        {/* Reply mode */}
        {part === 'email' && (
        <Section icon={Bot} tone="violet" title="Reply mode" description="How much the AI may answer on its own.">
          <div role="radiogroup" aria-label="Reply mode" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {modes.map((m) => {
              const selected = settings.auto_reply_mode === m.value;
              return (
                <button
                  key={m.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setSettings({ ...settings, auto_reply_mode: m.value })}
                  className={`flex flex-col items-start gap-1 rounded-xl border p-3.5 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/50 ${
                    selected
                      ? m.warn
                        ? 'border-transparent bg-warning/10'
                        : 'border-transparent bg-brand/10'
                      : 'border-line bg-surface-2 hover:border-tint/[0.18]'
                  }`}
                >
                  <span className="flex w-full items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-[13px] font-semibold text-fg">
                      <span
                        className={`flex h-3.5 w-3.5 items-center justify-center rounded-full border ${
                          selected ? (m.warn ? 'border-warning' : 'border-brand') : 'border-tint/[0.3]'
                        }`}
                      >
                        {selected && <span className={`h-1.5 w-1.5 rounded-full ${m.warn ? 'bg-warning' : 'bg-brand'}`} />}
                      </span>
                      {m.title}
                    </span>
                    {m.badge && (
                      <span className="rounded-full bg-brand/15 px-1.5 py-0.5 text-[10px] font-medium text-brand">{m.badge}</span>
                    )}
                  </span>
                  <span className="text-[11.5px] leading-relaxed text-fg-3">{m.body}</span>
                </button>
              );
            })}
          </div>

          {settings.auto_reply_mode === 'autopilot' && (
            <div className="mt-4 space-y-3 rounded-lg border border-line bg-surface-2 p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-fg">
                <ShieldAlert className="h-4 w-4 text-fg-3" />
                What the AI sticks to when it replies by itself
              </div>
              <ul className="list-disc space-y-1 pl-5 text-[11.5px] leading-relaxed text-fg-2">
                <li>It never answers people who ask to stop or say no, away messages or other automatic mail.</li>
                <li>Its answer stays in the same email conversation.</li>
              </ul>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
                <span className="text-xs font-medium text-fg-2">Most automatic replies per conversation</span>
                <Select
                  value={String(settings.max_autopilot_replies_per_thread)}
                  onValueChange={(val) => setSettings({ ...settings, max_autopilot_replies_per_thread: parseInt(val, 10) })}
                  align="right"
                  className="w-48"
                  options={[
                    { value: '1', label: '1 reply' },
                    { value: '2', label: '2 replies' },
                    { value: '3', label: '3 replies' },
                    { value: '5', label: '5 replies' },
                    { value: '10', label: '10 replies' },
                  ]}
                />
              </div>
            </div>
          )}

          {settings.auto_reply_mode !== 'off' && (
            <div className="mt-4 space-y-4 rounded-lg border border-line bg-surface-2 p-4">
              <div className="text-xs font-semibold text-fg">
                So nobody is left without an answer
                <p className="mt-1 text-[11.5px] font-normal text-fg-3">Used by autopilot, here and in your Reply Agents.</p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs font-medium text-fg-2">What autopilot answers</span>
                <Select
                  value={settings.autopilot_answers || 'everyone'}
                  onValueChange={(val) => setSettings({ ...settings, autopilot_answers: val === 'careful' ? 'careful' : 'everyone' })}
                  align="right"
                  className="w-56"
                  options={[
                    { value: 'everyone', label: 'Everyone who writes' },
                    { value: 'careful', label: 'Only clear cases' },
                  ]}
                />
              </div>
              <p className="text-[11.5px] text-fg-3">
                {settings.autopilot_answers === 'careful'
                  ? 'Anything the AI is unsure about waits for you.'
                  : 'A hello or an unclear message gets an answer that asks what they need.'}
              </p>
              <Field label="Sent while a message waits for your team" hint="Empty sends nothing">
                <AutoTextarea
                  minRows={2}
                  value={settings.holding_message ?? ''}
                  onChange={(v) => setSettings({ ...settings, holding_message: v.slice(0, HOLDING_MAX_CHARS) })}
                  placeholder="Nothing is sent"
                  className={inputCls}
                />
              </Field>
              <p className="text-[11.5px] text-fg-3">With the greeting and sign-off added. At most once a day per conversation, and the message stays unread for you to answer.</p>
            </div>
          )}
        </Section>
        )}

        {/* Business memory */}
        {part === 'business' && (
        <Section
          icon={Brain}
          tone="brand"
          title="Business memory"
          description="Used when the AI writes new campaign copy. It never changes templates you pasted yourself."
        >
          <div className="space-y-4">
            <Field label="Business description">
              <AutoTextarea
                minRows={3}
                value={memoryForm.business_description}
                onChange={(v) => setMemoryForm({ ...memoryForm, business_description: v })}
                placeholder="What you build, the value you bring, and who you sell to."
                className={inputCls}
              />
            </Field>
            <Field label="Copywriting rules">
              <AutoTextarea
                minRows={3}
                value={memoryForm.guidance_rules}
                onChange={(v) => setMemoryForm({ ...memoryForm, guidance_rules: v })}
                placeholder="Keep cold emails under 90 words, plain text, soft call to action."
                className={inputCls}
              />
            </Field>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Field label="Ideal customers" hint="One per line">
                <AutoTextarea
                  minRows={4}
                  value={memoryForm.icpsText}
                  onChange={(v) => setMemoryForm({ ...memoryForm, icpsText: v })}
                  placeholder={'B2B SaaS founders (10-100 employees)\nVP of Sales at DevTools companies'}
                  className={inputCls}
                />
              </Field>
              <Field label="Case studies and proof" hint="One per line">
                <AutoTextarea
                  minRows={4}
                  value={memoryForm.caseStudiesText}
                  onChange={(v) => setMemoryForm({ ...memoryForm, caseStudiesText: v })}
                  placeholder="Booked 18 enterprise demos in 30 days for SaaS Co."
                  className={inputCls}
                />
              </Field>
            </div>
          </div>
        </Section>
        )}

        {/* One save bar for the whole page */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3 shadow-lg">
          <span className="text-xs text-fg-3">
            {edited ? 'You have unsaved changes.' : part === 'business' && anyDirty ? 'Press Save to use these on WhatsApp too.' : 'All changes saved.'}
          </span>
          <button
            type="submit"
            disabled={savingAny || !anyDirty}
            className="inline-flex items-center gap-2 rounded-lg bg-brand-solid px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-solid-hover disabled:opacity-50"
          >
            {savingAny ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            {savingAny ? 'Saving...' : 'Save changes'}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Fields the save request sends; used to tell whether anything changed. */
function settingsKey(s: WorkspaceAiSettings): string {
  return JSON.stringify([
    s.company_name || '',
    s.offer_summary || '',
    s.tone_guidelines || '',
    s.booking_link || '',
    Boolean(s.auto_classify_enabled),
    s.classify_confidence_threshold,
    s.auto_reply_mode,
    s.max_autopilot_replies_per_thread,
    s.autopilot_answers || '',
    s.holding_message ?? '',
  ]);
}

const TONES = {
  brand: 'bg-brand/10 text-brand',
  success: 'bg-success/10 text-success',
  violet: 'bg-violet2/10 text-violet2',
} as const;

function Section({
  icon: Icon,
  tone,
  title,
  description,
  action,
  children,
}: {
  icon: React.ElementType;
  tone: keyof typeof TONES;
  title: string;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-line bg-surface">
      <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${TONES[tone]}`}>
            <Icon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-[13.5px] font-semibold text-fg">{title}</h2>
            {description && <p className="mt-0.5 text-[12px] leading-relaxed text-fg-3">{description}</p>}
          </div>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </header>
      <div className="p-5">{children}</div>
    </section>
  );
}

function Field({
  label,
  hint,
  className = '',
  children,
}: {
  label: string;
  hint?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`space-y-1.5 ${className}`}>
      <div className="flex items-baseline justify-between gap-2">
        <label className="block text-xs font-medium text-fg-2">{label}</label>
        {hint && <span className="text-[11px] text-fg-4">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

/** Grows with its text, so long answers never get a tiny inner scrollbar. */
function AutoTextarea({
  value,
  onChange,
  minRows = 3,
  placeholder,
  className = '',
}: {
  value: string;
  onChange: (v: string) => void;
  minRows?: number;
  placeholder?: string;
  className?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={minRows}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={`${className} block resize-none overflow-hidden leading-relaxed`}
    />
  );
}
