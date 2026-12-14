'use client';

import React, { useState } from 'react';
import { Moon, Sun, Sparkles, AlertTriangle, Loader2 } from 'lucide-react';
import { MessageBubble } from '@/components/ai/MessageBubble';
import { ToolTimeline } from '@/components/ai/ToolTimeline';
import { ActionCard } from '@/components/ai/ActionCard';
import { ResultCard } from '@/components/ai/ResultCard';
import { SourcesPopover } from '@/components/ai/SourcesPopover';
import { SuggestedChips } from '@/components/ai/SuggestedChips';
import { Composer, type ComposerAttachmentItem } from '@/components/ai/Composer';
import { SafeAiMarkdown } from '@/components/email/SafeAiMarkdown';
import type { AiMessageRecord, PendingActionPayload } from '@/components/ai/types';

const MOCK_CAMPAIGN_ACTION: PendingActionPayload = {
  type: 'create_campaign_from_brief',
  name: 'Q4 Founder Outbound — SaaS',
  timezone: 'America/New_York',
  send_window_start: '09:00',
  send_window_end: '17:00',
  assigned_account_emails: ['alex@scalepods.ai', 'team@scalepods.ai'],
  steps: [
    {
      step_order: 1,
      delay_days: 0,
      variants: [
        {
          label: 'A',
          subject: '{Quick question|Idea} for {{company}}',
          body: 'Hi {{first_name}},\n\nNoticed {{company}} is scaling outbound this quarter. We help B2B teams automate reply triage and inbox rotation.\n\nWorth a 10-min chat?\n\n{{signature}}',
        },
        {
          label: 'B',
          subject: '{{first_name}} — outbound deliverability at {{company}}',
          body: 'Hey {{first_name}},\n\nQuick question: how are you monitoring bounce rates across your sending inboxes?\n\n{{signature}}',
        },
      ],
    },
    {
      step_order: 2,
      delay_days: 3,
      subject: 'Re: {Quick question|Idea} for {{company}}',
      body: 'Hi {{first_name}},\n\nBumping this up in case it got buried. Happy to send a 2-minute Loom.\n\n{{signature}}',
    },
  ],
};

const MOCK_DIFF_ACTION: PendingActionPayload = {
  type: 'update_campaign_settings',
  campaign_name: 'Q4 Founder Outbound — SaaS',
  diff_preview: [
    { field: 'daily_limit', before: '50', after: '120' },
    { field: 'send_window', before: '09:00–17:00', after: '08:30–18:00' },
    { field: 'stop_on_auto_reply', before: 'false', after: 'true' },
  ],
};

const MOCK_RICH_MARKDOWN = `### Deliverability & Inbox Audit

Connected sending inboxes and DNS status:

- naveen@scalepods.tech → Needs reconnect · Google authorization expired
- alex@scalepods.ai → Connected · 42/50 daily sends remaining
- team@scalepods.ai → Warmup active · 98% health score

1. **Sending Window:** Set to \`09:00–17:00\` in \`America/New_York\`.
  - Uses {{first_name}}, {{company}}, and {{signature}} tokens.
2. **Where to fix:** Open \`/dashboard/email?tab=fleet\` or jump to /dashboard/email?tab=campaigns.

> [!WARNING]
> **Needs reconnect:** Re-authorize naveen@scalepods.tech before resuming your Q4 sequence.

| Type | Name | Value |
| :--- | :--- | :--- |
| TXT | @ | \`v=spf1 include:_spf.google.com ~all\` |
| TXT | _dmarc | \`v=DMARC1; p=quarantine; rua=mailto:dmarc@scalepods.ai\` |
| CNAME | track | \`cname.scalepods.ai\` |

\`\`\`json
{
  "campaign": "Q4 Founder Outbound",
  "min_delay_seconds": 60,
  "max_delay_seconds": 180
}
\`\`\`

[DNS, SPF, DKIM & DMARC Deliverability Guide](/help/dns-spf-dkim-dmarc-deliverability)
`;

const MOCK_MESSAGES: AiMessageRecord[] = [
  {
    id: 'msg-u-greet',
    role: 'user',
    content: 'Hey ScalePods AI!',
  },
  {
    id: 'msg-a-greet',
    role: 'assistant',
    model_used: 'claude-haiku-5-5',
    content: 'Hi there! I can help you diagnose campaign delivery, check inbox health, or draft sequences. What would you like to work on?',
  },
  {
    id: 'msg-u-1',
    role: 'user',
    content: 'Audit my email deliverability and draft a 2-step outbound campaign for {{company}} founders.',
  },
  {
    id: 'msg-a-1',
    role: 'assistant',
    model_used: 'claude-haiku-5-5',
    progress_steps: [
      { id: 's1', label: 'Checked email accounts', status: 'done', durationMs: 420, input: { workspace_id: 'ws_01' }, output: { active: 2, needs_reconnect: 1 } },
      { id: 's2', label: 'Verified SPF & DMARC records', status: 'done', durationMs: 1180 },
      { id: 's3', label: 'Drafted 2-step sequence', status: 'done', durationMs: 500 },
    ],
    content: MOCK_RICH_MARKDOWN,
    sources: [
      { type: 'help_article', title: 'DNS, SPF, DKIM & DMARC Deliverability', url: '/help/dns-spf-dkim-dmarc-deliverability', category: 'Deliverability' },
      { type: 'help_article', title: 'Campaign Sequences, Delays & Daily Limits', url: '/help/campaigns-sequences-delays-limits', category: 'Campaigns' },
    ],
    pending_action: MOCK_CAMPAIGN_ACTION,
    action_status: 'pending',
    follow_up_suggestions: [
      'Reconnect naveen@scalepods.tech',
      'Check SPF/DKIM for scalepods.ai',
      'Open Email Campaigns',
    ],
  },
];

const MOCK_ATTACHMENTS: ComposerAttachmentItem[] = [
  {
    id: 'att-1',
    file_name: 'campaign-brief-q4-enterprise.md',
    mime_type: 'text/markdown',
    file_size: 4280,
    kind: 'document',
    storage_path: 'mock/1',
    status: 'done',
  },
  {
    id: 'att-2',
    file_name: 'inbox-error-screenshot.png',
    mime_type: 'image/png',
    file_size: 184320,
    kind: 'image',
    storage_path: 'mock/2',
    status: 'uploading',
  },
  {
    id: 'att-3',
    file_name: 'oversized-export.csv',
    mime_type: 'text/csv',
    file_size: 12582912,
    kind: 'document',
    storage_path: 'mock/3',
    status: 'error',
    error: 'Too large (>10MB)',
  },
];

export default function AiGalleryClient() {
  const [dark, setDark] = useState(true);
  const [panelWidth, setPanelWidth] = useState<360 | 480 | 720>(480);
  const [composerText, setComposerText] = useState('');
  const [attachments, setAttachments] = useState<ComposerAttachmentItem[]>(MOCK_ATTACHMENTS);
  const [noopLog, setNoopLog] = useState<string>('Interact with any card, table cell, or composer control.');

  return (
    <div className={dark ? 'dark' : ''}>
      <div className="min-h-screen bg-canvas text-fg p-6 sm:p-10 transition-colors">
        <div className="max-w-5xl mx-auto space-y-8">
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-line">
            <div>
              <h1 className="text-xl font-semibold text-fg flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-brand" />
                ScalePods AI — Dev UI Gallery
              </h1>
              <p className="text-xs text-fg-3 mt-0.5">{noopLog}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-line bg-surface p-0.5 text-xs">
                {([360, 480, 720] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setPanelWidth(w)}
                    className={`px-2.5 py-1 rounded-md font-mono tabular-nums transition-colors ${
                      panelWidth === w
                        ? 'bg-brand text-white'
                        : 'text-fg-3 hover:text-fg'
                    }`}
                  >
                    {w}px
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setDark((d) => !d)}
                className="h-8 px-3 rounded-lg bg-surface border border-line hover:border-line-strong text-xs font-medium text-fg inline-flex items-center gap-2"
              >
                {dark ? <Sun className="w-3.5 h-3.5 text-warning" /> : <Moon className="w-3.5 h-3.5 text-brand" />}
                <span>{dark ? 'Light' : 'Dark'}</span>
              </button>
            </div>
          </div>

          {/* 1. Full Conversation at Selected Width (360px / 480px / 720px) */}
          <section className="space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-fg-3">
              1. Panel Width Preview ({panelWidth}px): Greeting (no tools) · Duplicate User · Status List · DNS Copy Table · Internal Links · Hero ActionCard
            </h2>
            <div
              style={{ width: `${panelWidth}px`, maxWidth: '100%' }}
              className="rounded-2xl border border-line bg-surface overflow-hidden shadow-lg"
            >
              <div className="p-4 space-y-5">
                {MOCK_MESSAGES.map((m, idx) => (
                  <MessageBubble
                    key={m.id}
                    msg={m}
                    duplicateCount={m.id === 'msg-u-1' ? 2 : 1}
                    showAvatar={m.role === 'assistant'}
                    isLatestAssistant={idx === MOCK_MESSAGES.length - 1}
                    hideSuggestions={composerText.trim().length > 0}
                    runtimeMeta={
                      m.id === 'msg-a-1'
                        ? {
                            tier: 'metered_agent',
                            usage: {
                              tier: 'metered_agent',
                              model: 'claude-haiku-5-5',
                              creditsCharged: 1.5,
                              tokens: { input: 820, cachedInput: 0, output: 310, reasoning: 0 },
                              toolSummary: [{ name: 'read_inboxes', count: 1, weight: 0.5 }],
                            },
                            navActions: [{ route: '/dashboard/email?tab=campaigns', label: 'Open Email Campaigns' }],
                          }
                        : undefined
                    }
                    onNavigateInternal={(r) => setNoopLog(`Navigate -> ${r}`)}
                    onSendPrompt={(p) => setNoopLog(`Send prompt -> ${p}`)}
                    onEditUserMessage={(txt) => {
                      setComposerText(txt);
                      setNoopLog('Loaded message into composer');
                    }}
                    onDecision={(id, d) => setNoopLog(`Decision(${id}) -> ${d}`)}
                    onEditAction={(a) => setNoopLog(`Edit action -> ${a.type}`)}
                    onFeedback={(id, v, r) => setNoopLog(`Feedback(${id}) -> ${v}${r ? ` (${r})` : ''}`)}
                    onRegenerate={(p) => setNoopLog(`Regenerate -> ${p}`)}
                    onOpenSourcesModal={(s) => setNoopLog(`Open sources modal (${s.length})`)}
                    onOpenSupport={() => setNoopLog('Open support modal')}
                  />
                ))}
              </div>

              <Composer
                value={composerText}
                onChange={setComposerText}
                onSubmit={() => {
                  setNoopLog(`Submitted -> ${composerText}`);
                  setComposerText('');
                }}
                onFilesSelected={(files) => setNoopLog(`Selected ${files.length} file(s)`)}
                onRemoveAttachment={(id) =>
                  setAttachments((prev) => prev.filter((a) => a.id !== id))
                }
                onToggleVoice={() => setNoopLog('Toggle voice')}
                pendingAttachments={attachments}
                isSending={false}
                isUploading={false}
                creditsAvailable={8.5}
                contextLabel="Email · Campaigns · Step 1"
                onToggleContextPin={() => setNoopLog('Toggle context pin')}
                onClearContext={() => setNoopLog('Clear context')}
              />
            </div>
          </section>

          {/* 2. ToolTimeline States */}
          <section className="space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-fg-3">
              2. ToolTimeline States (Running / Informative Collapsed / Failed)
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <ToolTimeline
                isStreaming
                defaultExpanded
                steps={[
                  { id: '1', label: 'Searching Help Center…', status: 'done', durationMs: 320 },
                  { id: '2', label: 'Reading campaign settings…', status: 'running' },
                ]}
              />
              <ToolTimeline
                steps={[
                  { id: '1', label: 'Checked email accounts', status: 'done', durationMs: 410 },
                  { id: '2', label: 'Verified DNS records', status: 'done', durationMs: 890 },
                ]}
              />
              <ToolTimeline
                defaultExpanded
                steps={[
                  { id: '1', label: 'Fetch Google Sheet leads', status: 'failed', durationMs: 1200, error: 'HTTP 401: Sheet is restricted.' },
                ]}
                onRetryStep={(s) => setNoopLog(`Retry tool -> ${s.label}`)}
              />
            </div>
          </section>

          {/* 3. ActionCard States + ResultCard */}
          <section className="space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-fg-3">
              3. ActionCard States (Running / Executed / Dismissed / Failed) &amp; ResultCard
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <ActionCard action={MOCK_DIFF_ACTION} status="running" />
              <ActionCard
                action={MOCK_CAMPAIGN_ACTION}
                status="executed"
                executionSummary="Created draft campaign Q4 Founder Outbound — SaaS with 2 steps."
                onNavigate={(r) => setNoopLog(`Navigate -> ${r}`)}
              />
              <ActionCard action={MOCK_DIFF_ACTION} status="cancelled" />
              <ActionCard
                action={MOCK_DIFF_ACTION}
                status="failed"
                errorMessage="Campaign is currently locked while dispatching."
                onRetry={() => setNoopLog('Retry failed action')}
              />
            </div>

            <div className="max-w-lg">
              <ResultCard
                title="Campaign diagnostics complete"
                summary="All 3 inboxes are healthy and ready for dispatch."
                metrics={[
                  { label: 'Active Inboxes', value: '3 / 5' },
                  { label: 'Bounce Rate', value: '0.8%' },
                  { label: 'Queued Leads', value: '142' },
                ]}
                navActions={[
                  { route: '/dashboard/email?tab=campaigns', label: 'Open Campaigns' },
                  { route: '/dashboard/email?tab=fleet', label: 'Check Inboxes' },
                ]}
                onNavigate={(r) => setNoopLog(`Navigate -> ${r}`)}
              />
            </div>
          </section>

          {/* 4. Thinking, Streaming Caret & Errors */}
          <section className="space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-fg-3">
              4. Thinking, Streaming Caret, Error States, Sources &amp; Suggested Chips
            </h2>
            <div className="max-w-[540px] rounded-2xl border border-line bg-surface p-5 space-y-4">
              <div className="inline-flex items-center gap-2 text-[12.5px] text-fg-3">
                <Loader2 className="w-3.5 h-3.5 text-brand animate-spin" />
                <span>Thinking…</span>
                <span className="font-mono text-[11px] tabular-nums text-fg-4">1.4s</span>
              </div>

              <div className="text-[14px] text-fg leading-[1.6]">
                <SafeAiMarkdown content="Checking your active inbox rotation and **SPF/DKIM** records" />
                <span className="inline-block w-1.5 h-4 align-middle ml-0.5 rounded-sm bg-brand animate-pulse" />
              </div>

              <div className="p-3 rounded-xl bg-danger/10 border border-danger/30 text-[12.5px] text-danger flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  Insufficient AI credits (0.00 cr remaining).
                </span>
                <button
                  type="button"
                  onClick={() => setNoopLog('Open Billing')}
                  className="h-7 px-2.5 rounded-lg bg-surface border border-line text-[11.5px] font-medium text-fg"
                >
                  Billing →
                </button>
              </div>

              <SourcesPopover
                sources={[
                  { type: 'help_article', title: 'AI Reply Agent & Autopilot', url: '/help/unibox-and-ai-reply-agent', category: 'Unibox' },
                ]}
              />

              <SuggestedChips
                suggestions={[
                  'Reconnect naveen@scalepods.tech',
                  'Open Email Campaigns',
                  'Check SPF/DKIM for scalepods.ai',
                ]}
                onSelect={(s) => setNoopLog(`Chip -> ${s}`)}
              />
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
