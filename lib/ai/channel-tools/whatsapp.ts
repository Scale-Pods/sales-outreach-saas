/** What the sidebar assistant can read on WhatsApp, and the campaign draft it can propose. */
import { z } from 'zod';
import { db, eq } from '@/lib/supabase/admin';
import { computeAnalytics, type StoppedRow } from '@/lib/whatsapp/analytics';
import { loadWhatsAppMessages, readRows } from '@/lib/whatsapp/analytics-data';
import { CampaignInput, enrolmentCounts } from '@/lib/whatsapp/campaign-admin';
import { rangeFilter } from '@/lib/date-range';
import { AudienceSpec, pickByName, resolveAudience } from './audience';
import { blanksOf, fitSteps, salesTemplates } from './templates';
import { proposal, refuse, staged } from './card';

type CampaignRow = { id: string; name: string; status: string; created_at: string };
const campaignsOf = (workspaceId: string) =>
  db.get<CampaignRow[]>(`campaigns?workspace_id=${eq(workspaceId)}&channel=eq.whatsapp&select=id,name,status,created_at&order=created_at.desc&limit=200`);

const page = (title: string, url: string) => ({ type: 'workspace_data' as const, title, url });

export async function listWhatsAppCampaigns(workspaceId: string) {
  const campaigns = (await campaignsOf(workspaceId)).slice(0, 50);
  const counts = await enrolmentCounts(campaigns.map((c) => c.id));
  return {
    ok: true,
    data: { count: campaigns.length, campaigns: campaigns.map((c) => ({ id: c.id, name: c.name, status: c.status, created: c.created_at.slice(0, 10), people: counts[c.id] })) },
    sources: [page('WhatsApp campaigns', '/dashboard/whatsapp/campaigns')],
  };
}

export async function whatsAppResults(workspaceId: string, args: { campaign?: unknown; days?: unknown }) {
  const all = await campaignsOf(workspaceId);
  let campaign: CampaignRow | null = null;
  if (typeof args.campaign === 'string' && args.campaign.trim()) {
    const found = pickByName(all, args.campaign, 'WhatsApp campaign');
    if ('error' in found) return refuse(found.error);
    campaign = found.row;
  }
  if (!all.length) return { ok: true, data: { campaigns: 0, note: 'No WhatsApp campaign has been created yet.' } };
  const days = Number(args.days) > 0 ? Math.min(365, Math.round(Number(args.days))) : null;
  // one campaign: its whole life unless a period was asked for; all of them: the last 30 days
  const span = days ?? (campaign ? null : 30);
  const range = { from: span ? new Date(Date.now() - span * 86_400_000).toISOString() : null, to: null };
  const ids = campaign ? [campaign.id] : all.map((c) => c.id);
  const [messages, stopped] = await Promise.all([
    loadWhatsAppMessages(workspaceId, campaign?.id ?? null, range),
    readRows<StoppedRow>(
      `campaign_leads?campaign_id=in.(${ids.map(encodeURIComponent).join(',')})&status=eq.failed${rangeFilter('updated_at', range)}&select=failure_category,last_error,failure_code&order=updated_at.desc,id.desc`,
      10_000,
    ),
  ]);
  const r = computeAnalytics({ ...messages, stopped: stopped.rows, tz: 'Asia/Kolkata', countryOf: () => null, truncated: messages.truncated || stopped.truncated });
  const names = new Map(all.map((c) => [c.id, c.name]));
  return {
    ok: true,
    data: {
      campaign: campaign ? { name: campaign.name, status: campaign.status } : 'all WhatsApp campaigns',
      period: span ? `last ${span} days` : 'since it was created',
      counting_note: 'Sent, delivered, read and failed count messages. Replied, positive, booking and opted_out count people.',
      totals: r.totals,
      why_messages_failed: r.failures.slice(0, 5).map((f) => ({ reason: f.reason, count: f.count })),
      stopped_before_sending: r.stopped.slice(0, 5),
      what_replies_said: r.groups,
      by_campaign: campaign ? undefined : r.campaigns.slice(0, 15).map(({ key, ...t }) => ({ name: names.get(key) ?? 'A deleted campaign', ...t })),
      only_newest_counted: r.truncated || undefined,
    },
    sources: [page('WhatsApp analytics', '/dashboard/whatsapp/analytics')],
  };
}

export async function listWhatsAppTemplates(workspaceId: string) {
  const templates = await salesTemplates(workspaceId);
  return {
    ok: true,
    data: {
      count: templates.length,
      templates: templates.slice(0, 60).map((t) => ({ name: t.name, language: t.language, status: t.status, category: t.category, text: String(t.body_text ?? '').slice(0, 600), blanks: blanksOf(t.body_text) })),
    },
    sources: [page('WhatsApp templates', '/dashboard/whatsapp/settings#templates')],
  };
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const CampaignArgs = z.object({
  name: z.string().trim().min(1).max(120),
  audience: AudienceSpec,
  steps: z.array(z.object({ template: z.string().min(1), language: z.string().optional(), params: z.array(z.string().max(2000)).max(60).optional(), delay_days: z.number().int().min(0).max(60).optional() })).min(1).max(10),
  timezone: z.string().max(64).optional(),
  send_days: z.array(z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])).min(1).optional(),
  send_window_start: z.string().regex(HHMM).optional(),
  send_window_end: z.string().regex(HHMM).optional(),
});

export async function proposeWhatsAppCampaign(workspaceId: string, rawArgs: unknown) {
  const args = CampaignArgs.safeParse(rawArgs);
  if (!args.success) return refuse(`The campaign isn't complete: ${args.error.issues[0]?.path.join('.')}: ${args.error.issues[0]?.message}`);
  const a = args.data;
  const fitted = fitSteps(await salesTemplates(workspaceId), a.steps);
  if ('error' in fitted) return refuse(fitted.error);
  const input = CampaignInput.safeParse({
    name: a.name,
    timezone: a.timezone,
    send_days: a.send_days,
    send_window_start: a.send_window_start,
    send_window_end: a.send_window_end,
    stop_on_reply: true,
    steps: fitted.steps.map((s, i) => ({ template: s.template, language: s.language, params: s.params, delay_days: i === 0 ? 0 : (a.steps[i].delay_days ?? 2) })),
  });
  if (!input.success) return refuse(input.error.issues[0]?.message || 'Check the campaign details.');
  const audience = await resolveAudience(workspaceId, a.audience);
  if ('error' in audience) return refuse(audience.error);
  if (!audience.withPhone) return refuse(`${audience.label} has ${audience.ids.length} lead(s) and none has a WhatsApp number.`);

  const c = input.data;
  const warnings = [...fitted.warnings];
  if (audience.more) warnings.push('Only the first 5,000 leads are added.');
  return staged(
    proposal({
      channel: 'whatsapp',
      action_name: 'create_campaign_draft',
      title: `New WhatsApp campaign: ${c.name}`,
      payload: {
        input: c,
        audience: a.audience,
        card: {
          facts: [
            { label: 'Goes to', value: `${audience.label}: ${audience.withPhone} of ${audience.ids.length} have a WhatsApp number` },
            { label: 'Sends on', value: `${c.send_days.join(', ')}, ${c.send_window_start} to ${c.send_window_end} (${c.timezone})` },
            { label: 'Saved as', value: 'Draft' },
          ],
          messages: fitted.steps.map((s, i) => ({ heading: `${i === 0 ? 'First message' : `Follow-up after ${c.steps[i].delay_days} day(s)`} · ${s.template}`, body: s.preview })),
          warnings,
          note: 'Saves a draft. Nothing is sent until you press Start on the campaign.',
          result_route: '/dashboard/whatsapp/campaigns',
          result_label: 'Open campaigns',
        },
      },
    }),
  );
}
