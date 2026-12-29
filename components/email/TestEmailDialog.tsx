'use client';

/**
 * Preview and test one campaign email: choose the inbox, the recipient, the step and version, the
 * values it is filled with and how it is formatted, see exactly what will arrive, then send it to
 * yourself or a teammate. The preview is rendered by the same server code that sends.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Dices, RefreshCw, Send } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Select,
} from '@/components/email/ui';
import { extractTemplateVariables, normalizeVariableKey } from '@/lib/email/spintax';

export interface TestEmailStep {
  step_order: number;
  text_only?: boolean | null;
  variants: Array<{ subject?: string | null; body?: string | null }>;
}

export interface TestEmailCampaign {
  id: string;
  name: string;
  steps?: TestEmailStep[];
  text_only_first_touch?: boolean | null;
  insert_unsubscribe_header?: boolean | null;
  append_unsubscribe_footer?: boolean | null;
  include_physical_address?: boolean | null;
}

export interface TestEmailAccount {
  id: string;
  email: string;
  display_name?: string | null;
}

export interface TestEmailLead {
  id: string;
  email: string;
  first_name?: string | null;
  last_name?: string | null;
  company?: string | null;
  job_title?: string | null;
  website?: string | null;
  phone?: string | null;
  custom_fields?: Record<string, unknown> | null;
  custom_variables?: Record<string, unknown> | null;
}

interface Preview {
  subject: string;
  body: string;
  isHtml: boolean;
  plain: boolean;
  from: string;
  fromName: string;
  replyTo: string | null;
  to: string;
  listUnsubscribe: boolean;
  hasPhysicalAddress: boolean;
}

type Format = 'campaign' | 'html' | 'text';

const FIELDS: Array<{ key: string; label: string; always?: boolean }> = [
  { key: 'first_name', label: 'First name', always: true },
  { key: 'last_name', label: 'Last name', always: true },
  { key: 'company', label: 'Company', always: true },
  { key: 'job_title', label: 'Job title', always: true },
  { key: 'website', label: 'Website' },
  { key: 'phone', label: 'Phone' },
];
// filled by the send itself, so there is nothing to type for them
const AUTOMATIC = new Set(['email', 'sender_name', 'sender_first_name', 'sender_email', 'signature', 'physical_address', 'unsubscribe_url', 'unsubscribe_link', 'unsubscribe']);
const SAMPLE: Record<string, string> = {
  first_name: 'Alex',
  last_name: 'Rider',
  company: 'Acme Global',
  job_title: 'Founder',
  website: 'acme.example',
  phone: '+1 555 014 8820',
  icebreaker: 'Loved your recent launch!',
};

const newSeed = () => Math.floor(Math.random() * 2_000_000_000) + 1;

/** An email client's plain white page. Links stay inert: this is only for reading. */
const frame = (body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:16px;background:#fff;color:#18181b;font:14px/1.6 Arial,Helvetica,sans-serif;overflow-wrap:anywhere}img{max-width:100%;height:auto}a{pointer-events:none}</style></head><body>${body}</body></html>`;

const inputClass =
  'w-full h-8 px-2.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-xs text-fg placeholder:text-fg-4 focus:outline-none focus:border-brand';

function Label({ children }: { children: React.ReactNode }) {
  return <span className="block text-[11.5px] font-medium text-fg-3 mb-1">{children}</span>;
}

function Option({ title, hint, checked, disabled, onChange }: { title: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className={`flex items-start justify-between gap-3 py-2 ${disabled ? 'opacity-60' : 'cursor-pointer'}`}>
      <span className="min-w-0">
        <span className="block text-xs text-fg">{title}</span>
        {hint && <span className="block text-[11px] text-fg-3 leading-snug">{hint}</span>}
      </span>
      <Switch checked={checked} disabled={disabled} onCheckedChange={onChange} aria-label={title} />
    </label>
  );
}

export function TestEmailDialog({
  open,
  onOpenChange,
  campaign,
  accounts,
  leads,
  initialStepIndex,
  initialVariantIndex,
  initialAccountId,
  canSend,
  onSent,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  campaign: TestEmailCampaign;
  accounts: TestEmailAccount[];
  leads: TestEmailLead[];
  initialStepIndex: number;
  initialVariantIndex: number;
  initialAccountId?: string;
  canSend: boolean;
  onSent?: (message: string) => void;
}) {
  const steps = campaign.steps || [];
  const [stepIndex, setStepIndex] = useState(initialStepIndex);
  const [variantIndex, setVariantIndex] = useState(initialVariantIndex);
  const [accountId, setAccountId] = useState(initialAccountId || '');
  const [to, setTo] = useState('');
  const [recipients, setRecipients] = useState<string[]>([]);
  const [me, setMe] = useState('');
  const [leadId, setLeadId] = useState('sample');
  const [values, setValues] = useState<Record<string, string>>({ ...SAMPLE });
  const [format, setFormat] = useState<Format>('campaign');
  const [header, setHeader] = useState(campaign.insert_unsubscribe_header !== false);
  const [footer, setFooter] = useState(
    campaign.insert_unsubscribe_header !== false && campaign.append_unsubscribe_footer !== false,
  );
  const [address, setAddress] = useState(Boolean(campaign.include_physical_address));
  const [markAsTest, setMarkAsTest] = useState(false);
  const [seed, setSeed] = useState(newSeed);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [rendering, setRendering] = useState(false);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const haveRecipients = useRef(false);

  const step = steps[stepIndex] || steps[0];
  const variants = step?.variants || [];
  const variant = variants[variantIndex] || variants[0];
  const account = accounts.find((a) => a.id === accountId) || accounts[0];

  // start from what is open in the editor each time the dialog is opened
  useEffect(() => {
    if (!open) return;
    setStepIndex(initialStepIndex);
    setVariantIndex(initialVariantIndex);
    setAccountId((current) => initialAccountId || current);
    setSeed(newSeed());
    setResult(null);
    // another campaign may be open now: don't show its predecessor's preview or lead
    setPreview(null);
    setPreviewError('');
    setLeadId('sample');
    setValues({ ...SAMPLE });
    setFormat('campaign');
    setMarkAsTest(false);
    setHeader(campaign.insert_unsubscribe_header !== false);
    setFooter(campaign.insert_unsubscribe_header !== false && campaign.append_unsubscribe_footer !== false);
    setAddress(Boolean(campaign.include_physical_address));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const template = `${variant?.subject || ''}\n${variant?.body || ''}`;
  const { fields, customKeys } = useMemo(() => {
    const used = new Set<string>();
    const custom: string[] = [];
    for (const raw of extractTemplateVariables(template)) {
      const bare = raw.replace(/^(custom_variables|custom_fields)\./i, '').trim();
      const key = normalizeVariableKey(bare);
      if (AUTOMATIC.has(key.toLowerCase())) continue;
      if (FIELDS.some((f) => f.key === key)) used.add(key);
      else if (!custom.includes(bare)) custom.push(bare);
    }
    return { fields: FIELDS.filter((f) => f.always || used.has(f.key)), customKeys: custom };
  }, [template]);
  const hasSpintax = /\{[^{}]*\|[^{}]*\}/.test(template) || /\{\{\s*RANDOM\s*\|/i.test(template);

  const chooseLead = (id: string) => {
    setLeadId(id);
    setResult(null);
    const lead = leads.find((l) => l.id === id);
    if (!lead) {
      setValues({ ...SAMPLE });
      return;
    }
    const next: Record<string, string> = {};
    for (const f of FIELDS) next[f.key] = String((lead as unknown as Record<string, unknown>)[f.key] ?? '');
    for (const source of [lead.custom_fields, lead.custom_variables]) {
      for (const [k, v] of Object.entries(source || {})) next[k] = v == null ? '' : String(v);
    }
    setValues(next);
  };

  const payload = useMemo(() => {
    const lead: Record<string, unknown> = {};
    for (const f of FIELDS) lead[f.key] = values[f.key] ?? '';
    const custom: Record<string, string> = {};
    for (const key of customKeys) custom[key] = values[key] ?? '';
    lead.custom_variables = custom;
    return {
      accountId: account?.id,
      toEmail: to || undefined,
      stepOrder: step?.step_order ?? 1,
      subject: variant?.subject || '',
      firstSubject: steps.find((s) => s.step_order === 1)?.variants?.[0]?.subject || '',
      body: variant?.body || '',
      textOnly: Boolean(step?.text_only),
      format,
      lead,
      seed,
      unsubscribeHeader: header,
      unsubscribeFooter: footer,
      includeAddress: address,
      markAsTest,
    };
  }, [account?.id, to, step, variant, steps, format, values, customKeys, seed, header, footer, address, markAsTest]);
  const key = JSON.stringify(payload);
  const latest = useRef(payload);
  latest.current = payload;

  const post = useCallback(
    async (body: unknown, signal?: AbortSignal) => {
      const res = await fetch(`/api/email/campaigns/${campaign.id}/test-send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) throw new Error(data?.error || `Something went wrong (${res.status}).`);
      return data;
    },
    [campaign.id],
  );

  useEffect(() => {
    if (!open || !variant || !account) return;
    const controller = new AbortController();
    setRendering(true);
    const timer = setTimeout(async () => {
      try {
        const data = await post(
          { ...latest.current, action: 'preview', withRecipients: !haveRecipients.current },
          controller.signal,
        );
        setPreview(data.preview);
        setPreviewError('');
        if (data.recipients) {
          haveRecipients.current = true;
          setRecipients(data.recipients);
          setMe(data.me || '');
          setTo((current) => current || data.me || data.recipients[0] || '');
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setPreviewError(err instanceof Error ? err.message : 'The preview could not be made.');
      } finally {
        if (!controller.signal.aborted) setRendering(false);
      }
    }, 300);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [open, key, post, Boolean(variant), Boolean(account)]); // eslint-disable-line react-hooks/exhaustive-deps

  // "Sent" stays on the button for a while, so the same test isn't sent twice by accident
  const [cooling, setCooling] = useState(false);
  const justSent = cooling && Boolean(result?.ok);
  useEffect(() => {
    if (!cooling) return;
    const timer = setTimeout(() => setCooling(false), 15_000);
    return () => clearTimeout(timer);
  }, [cooling]);

  const send = async () => {
    setSending(true);
    setResult(null);
    try {
      const data = await post({ ...latest.current, action: 'send' });
      const text = `Sent to ${data.to} from ${data.from}. If it isn't there in a minute, look in spam.`;
      setResult({ ok: true, text });
      setCooling(true);
      onSent?.(`Test email sent to ${data.to}`);
    } catch (err) {
      setResult({ ok: false, text: err instanceof Error ? err.message : 'The test could not be sent.' });
    } finally {
      setSending(false);
    }
  };

  const edit = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setResult(null);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl h-[85vh]">
        <DialogHeader>
          <DialogTitle>Preview and test</DialogTitle>
          <DialogDescription>
            Send this email to yourself before any lead gets it. The preview is exactly what will be sent.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto lg:overflow-hidden lg:grid lg:grid-cols-[340px_minmax(0,1fr)]">
          {/* ── Settings ───────────────────────────────────────────── */}
          <div className="lg:overflow-y-auto lg:border-r border-tint/[0.08] px-5 py-4 space-y-4">
            <div>
              <Label>Send from</Label>
              <Select
                value={account?.id || ''}
                onValueChange={edit(setAccountId)}
                disabled={!accounts.length}
                options={
                  accounts.length
                    ? accounts.map((a) => ({ value: a.id, label: a.display_name ? `${a.display_name} · ${a.email}` : a.email }))
                    : [{ value: '', label: 'No connected inbox' }]
                }
              />
            </div>
            <div>
              <Label>Send to</Label>
              <Select
                value={to}
                onValueChange={edit(setTo)}
                disabled={!recipients.length}
                placeholder="Your address"
                options={recipients.map((r) => ({ value: r, label: r === me ? `${r} (you)` : r }))}
              />
              <p className="mt-1 text-[11px] text-fg-3">Only you and people in this workspace.</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className={variants.length > 1 ? '' : 'col-span-2'}>
                <Label>Email</Label>
                <Select
                  value={String(stepIndex)}
                  onValueChange={(v) => {
                    setStepIndex(Number(v));
                    setVariantIndex(0);
                    setResult(null);
                  }}
                  options={steps.map((s, i) => ({ value: String(i), label: `Step ${s.step_order ?? i + 1}` }))}
                />
              </div>
              {variants.length > 1 && (
                <div>
                  <Label>Version</Label>
                  <Select
                    value={String(variantIndex)}
                    onValueChange={(v) => {
                      setVariantIndex(Number(v));
                      setResult(null);
                    }}
                    options={variants.map((_, i) => ({ value: String(i), label: `Version ${String.fromCharCode(65 + i)}` }))}
                  />
                </div>
              )}
            </div>

            <div className="border-t border-tint/[0.08] pt-4 space-y-2">
              <div>
                <Label>Fill it in as</Label>
                <Select
                  value={leadId}
                  onValueChange={chooseLead}
                  options={[
                    { value: 'sample', label: 'A sample person' },
                    ...leads.slice(0, 50).map((l) => ({ value: l.id, label: l.first_name ? `${l.first_name} (${l.email})` : l.email })),
                  ]}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                {[...fields, ...customKeys.map((k) => ({ key: k, label: k.replace(/_/g, ' ') }))].map((f) => (
                  <label key={f.key} className="min-w-0">
                    <span className="block text-[11px] text-fg-3 mb-0.5 truncate">{f.label}</span>
                    <input
                      className={inputClass}
                      value={values[f.key] ?? ''}
                      maxLength={500}
                      placeholder="Empty"
                      onChange={(e) => edit(setValues)({ ...values, [f.key]: e.target.value })}
                    />
                  </label>
                ))}
              </div>
              {hasSpintax && (
                <button
                  type="button"
                  onClick={() => edit(setSeed)(newSeed())}
                  className="inline-flex items-center gap-1.5 text-xs text-brand hover:underline"
                >
                  <Dices className="w-3.5 h-3.5" /> Try another wording mix
                </button>
              )}
            </div>

            <div className="border-t border-tint/[0.08] pt-4">
              <Label>Format</Label>
              <div className="grid grid-cols-3 gap-1 rounded-lg bg-surface-2 p-1" role="radiogroup" aria-label="Format">
                {(
                  [
                    ['campaign', 'As set'],
                    ['html', 'Formatted'],
                    ['text', 'Plain text'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={format === value}
                    onClick={() => edit(setFormat)(value)}
                    className={`rounded-md py-1 text-xs transition-colors ${format === value ? 'bg-surface text-fg font-medium shadow-sm' : 'text-fg-3 hover:text-fg'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="mt-2 divide-y divide-tint/[0.06]">
                <Option title="One-click unsubscribe header" hint="Shows an Unsubscribe link beside the sender in Gmail and Outlook." checked={header} onChange={edit(setHeader)} />
                <Option title="Unsubscribe line at the bottom" hint="Added only if the email has no unsubscribe link of its own." checked={footer} onChange={edit(setFooter)} />
                <Option
                  title="Postal address"
                  hint={preview && !preview.hasPhysicalAddress ? 'No address saved in settings yet.' : undefined}
                  checked={address}
                  disabled={Boolean(preview && !preview.hasPhysicalAddress)}
                  onChange={edit(setAddress)}
                />
                <Option title="Add [Test] to the subject" checked={markAsTest} onChange={edit(setMarkAsTest)} />
              </div>
              <p className="mt-2 text-[11px] text-fg-3">These switches change the test only, not the campaign. Tests don&apos;t count opens or clicks.</p>
            </div>
          </div>

          {/* ── Preview ────────────────────────────────────────────── */}
          <div className="flex flex-col min-h-[460px] lg:min-h-0 bg-canvas border-t lg:border-t-0 border-tint/[0.08]">
            <div className="flex-1 min-h-0 flex flex-col p-4 gap-3">
              {previewError ? (
                <div className="flex items-start gap-2 rounded-lg border border-line bg-surface p-3 text-xs text-fg-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-danger" /> {previewError}
                </div>
              ) : !account ? (
                <p className="m-auto max-w-xs text-center text-xs text-fg-3">Connect a sending inbox in Email accounts to see and test this email.</p>
              ) : !preview ? (
                <p className="m-auto text-xs text-fg-3">Preparing the preview…</p>
              ) : (
                <div className={`flex-1 min-h-0 flex flex-col rounded-xl border border-line overflow-hidden bg-surface transition-opacity ${rendering ? 'opacity-60' : ''}`}>
                  <dl className="grid grid-cols-[62px_minmax(0,1fr)] gap-x-2 gap-y-1 px-4 py-3 border-b border-line text-xs">
                    <dt className="text-fg-3">From</dt>
                    <dd className="text-fg truncate">{preview.fromName} &lt;{preview.from}&gt;</dd>
                    <dt className="text-fg-3">To</dt>
                    <dd className="text-fg-2 truncate">{preview.to}</dd>
                    {preview.replyTo && (
                      <>
                        <dt className="text-fg-3">Reply to</dt>
                        <dd className="text-fg-2 truncate">{preview.replyTo}</dd>
                      </>
                    )}
                    <dt className="text-fg-3">Subject</dt>
                    <dd className="text-fg font-semibold break-words">{preview.subject}</dd>
                  </dl>
                  {preview.isHtml ? (
                    <iframe title="Email preview" sandbox="" srcDoc={frame(preview.body)} className="flex-1 min-h-[260px] w-full bg-white" />
                  ) : (
                    <pre className="flex-1 min-h-[260px] overflow-auto whitespace-pre-wrap break-words bg-white p-4 text-[13px] leading-relaxed text-zinc-900 font-mono">{preview.body}</pre>
                  )}
                  <p className="border-t border-line px-4 py-2 text-[11px] text-fg-3">
                    {preview.plain ? 'Plain email, no styling or tracking' : 'Formatted email'} · unsubscribe header {preview.listUnsubscribe ? 'on' : 'off'}
                    {(step?.step_order ?? 1) > 1 ? ' · real leads get this in the same thread as the first email' : ''}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="shrink-0 border-t border-tint/[0.08] px-5 py-3 flex flex-col sm:flex-row sm:items-center gap-2">
          <p role="status" className={`flex-1 min-w-0 text-xs ${result ? (result.ok ? 'text-success' : 'text-danger') : 'text-fg-3'}`}>
            {result ? (
              <span className="inline-flex items-start gap-1.5">
                {result.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
                {result.text}
              </span>
            ) : canSend ? (
              'Up to 15 tests a minute and 50 a day.'
            ) : (
              'You can preview, but sending a test needs permission to edit campaigns.'
            )}
          </p>
          <button
            type="button"
            onClick={send}
            disabled={!canSend || sending || justSent || rendering || !preview || Boolean(previewError) || !account || !to}
            className="h-9 px-4 rounded-lg bg-brand-solid hover:bg-brand-solid-hover disabled:opacity-50 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 shrink-0"
          >
            {sending ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : justSent ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Send className="w-3.5 h-3.5" />}
            {sending ? 'Sending…' : justSent ? 'Sent' : result?.ok ? 'Send again' : 'Send test email'}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
