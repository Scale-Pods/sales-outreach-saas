/**
 * The facts the email sequence editor shows: what has to be fixed before a campaign can send,
 * which day each email goes out, and simple checks on the writing. No React here, so
 * scripts/test_email_sequence_model.ts can check it.
 */
import { htmlToEditableText } from '@/lib/email/body-composer';
import {
  detectStepWindowConflict,
  validateCampaignSettings,
  type ScheduleMode,
} from '@/lib/email/schedule-engine';
import { renderTemplatePreview } from '@/lib/email/spintax';

export interface ModelVariant {
  subject: string;
  body: string;
  weight: number;
}

export interface ModelStep {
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
  variants: ModelVariant[];
}

export interface ModelCampaign {
  status: string;
  timezone: string;
  send_days: string[];
  send_window_start: string;
  send_window_end: string;
  min_delay_seconds?: number;
  max_delay_seconds?: number;
  max_delay_jitter_seconds?: number;
  assigned_account_ids?: string[];
  steps?: ModelStep[];
}

export interface ModelInbox {
  id: string;
  is_active?: boolean;
  status?: string | null;
  connection_status?: string | null;
}

export type IssueTarget = { kind: 'inboxes' } | { kind: 'leads' } | { kind: 'schedule' } | { kind: 'step'; index: number; variant: number };

export interface Issue {
  /** "fix": it can't start or nothing would go out. "check": it would send, but probably not as meant. */
  level: 'fix' | 'check';
  text: string;
  target: IssueTarget;
}

/** The same test the sender uses before it picks an inbox. */
export function inboxCanSend(a: ModelInbox): boolean {
  return a.is_active !== false && a.status !== 'needs_reconnect' && (!a.connection_status || a.connection_status === 'connected');
}

export function hasText(body: string | null | undefined): boolean {
  const raw = String(body || '');
  return /<img\b/i.test(raw) || htmlToEditableText(raw).trim().length > 0;
}

export function sequenceIssues(
  campaign: ModelCampaign,
  /** null while they are still loading, so nothing is claimed about them */
  inboxes: ModelInbox[] | null,
  leadCount: number | null,
  now: number = Date.now()
): Issue[] {
  const out: Issue[] = [];
  const steps = campaign.steps || [];
  const chosen = campaign.assigned_account_ids || [];

  if (chosen.length === 0) {
    out.push({ level: 'fix', text: 'No inbox chosen to send from', target: { kind: 'inboxes' } });
  } else if (inboxes) {
    const usable = inboxes.filter((a) => chosen.includes(a.id) && inboxCanSend(a));
    if (usable.length === 0) {
      out.push({ level: 'fix', text: 'None of the chosen inboxes is on and connected', target: { kind: 'inboxes' } });
    }
  }

  if (leadCount === 0) out.push({ level: 'fix', text: 'No leads yet', target: { kind: 'leads' } });

  const settings = validateCampaignSettings({
    timezone: campaign.timezone,
    send_days: campaign.send_days,
    send_window_start: campaign.send_window_start,
    send_window_end: campaign.send_window_end,
    min_delay_seconds: campaign.min_delay_seconds ?? 60,
    max_delay_seconds: campaign.max_delay_seconds ?? 180,
    max_delay_jitter_seconds: campaign.max_delay_jitter_seconds ?? 180,
  });
  if (!settings.valid) out.push({ level: 'fix', text: settings.error || 'Check the schedule', target: { kind: 'schedule' } });

  steps.forEach((step, index) => {
    const name = `Step ${index + 1}`;
    if (step.schedule_mode === 'window') {
      const conflict = detectStepWindowConflict(step, campaign);
      if (conflict.hasConflict) {
        out.push({ level: 'fix', text: `${name}: its days or hours don't fit the campaign's`, target: { kind: 'step', index, variant: 0 } });
      }
    }
    if (step.schedule_mode === 'exact') {
      if (!step.exact_send_at) {
        out.push({ level: 'check', text: `${name}: no date picked`, target: { kind: 'step', index, variant: 0 } });
      } else if (new Date(step.exact_send_at).getTime() <= now) {
        out.push({ level: 'fix', text: `${name}: its send date has passed`, target: { kind: 'step', index, variant: 0 } });
      }
    }
    const variants = step.variants || [];
    variants.forEach((v, vi) => {
      // a version with a 0% share is switched off
      if (variants.length > 1 && Number(v.weight) === 0 && variants.some((x) => Number(x.weight) > 0)) return;
      const who = variants.length > 1 ? `${name}, version ${String.fromCharCode(65 + vi)}` : name;
      if (index === 0 && !String(v.subject || '').trim()) {
        out.push({ level: 'check', text: `${who}: no subject line`, target: { kind: 'step', index, variant: vi } });
      }
      if (!hasText(v.body)) {
        out.push({ level: 'check', text: `${who}: the email is empty`, target: { kind: 'step', index, variant: vi } });
      }
    });
  });

  // the ones that stop it first
  return out.sort((a, b) => Number(b.level === 'fix') - Number(a.level === 'fix'));
}

/** "Day 1", "Day 3": null once a step before it has a fixed date, when days can't be counted. */
export function stepDays(steps: ModelStep[]): (number | null)[] {
  let hours = 0;
  let known = true;
  return steps.map((s) => {
    if (s.schedule_mode === 'exact') known = false;
    if (!known) return null;
    hours += (s.delay_days || 0) * 24 + (s.delay_hours || 0) + (s.delay_minutes || 0) / 60;
    return 1 + Math.floor(hours / 24);
  });
}

/** Spintax with the first option every time, so a preview doesn't change while someone types. */
export function firstChoice(text: string): string {
  let out = String(text || '');
  for (let i = 0; i < 20; i++) {
    const next = out
      .replace(/\{\{\s*RANDOM\s*\|([^{}]+?)\}\}/gi, (_, o: string) => o.split('|')[0].trim())
      .replace(/(^|[^{])\{([^{}|]+\|[^{}]+)\}(?!\})/g, (_, pre: string, o: string) => pre + o.split('|')[0].trim());
    if (next === out) break;
    out = next;
  }
  return out;
}

export const SAMPLE_LEAD = { first_name: 'Alex', last_name: 'Rider', company: 'Acme Global', email: 'alex@acmeglobal.com' };

/** The subject and first words of the body as a sample lead would get them. */
export function inboxLine(subject: string, body: string, sender?: Parameters<typeof renderTemplatePreview>[2]) {
  const fill = (t: string) => renderTemplatePreview(firstChoice(t), SAMPLE_LEAD, sender);
  return {
    subject: fill(subject || '').trim(),
    snippet: htmlToEditableText(fill(body || ''))
      // [text](url) reads as its text in an inbox
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 160),
  };
}

export const SUBJECT_CUT_OFF = 60;
export const LONG_BODY_WORDS = 150;

/** Words, links and pictures: the things worth a second look before a cold email goes out. */
export function bodyStats(body: string) {
  const text = htmlToEditableText(body || '');
  const images = (String(body || '').match(/<img\b/gi) || []).length || (text.match(/!\[[^\]]*\]\([^)]*\)/g) || []).length;
  const withoutImages = text.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
  const markdownLinks = withoutImages.match(/\[[^\]]*\]\([^)]*\)/g) || [];
  const rest = withoutImages.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  const bare = rest.match(/\bhttps?:\/\/[^\s<>()]+/gi) || [];
  const links = [...markdownLinks, ...bare].filter((l) => !/unsubscribe/i.test(l)).length;
  const words = rest.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return { words, links, images };
}
