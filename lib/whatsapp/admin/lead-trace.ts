/**
 * "Why did (or didn't) this lead get its WhatsApp message?" for the developer portal.
 *
 * Reads only, scoped to one workspace. It takes the phone number the customer gave support, lists
 * every WhatsApp campaign that lead is in and says where it stands. Message text is not returned:
 * only when something was sent or received and what happened to it.
 */
import type { LeadEnrollmentTrace, LeadTrace, TraceEvent, TraceState } from '@/lib/email/admin/lead-trace';
import type { MayContact } from '@/lib/outreach/contact';
import { enrolmentReason } from '@/lib/whatsapp/failures';
import { toE164 } from '@/lib/whatsapp/meta';
import { inHours, hoursFor, CAMPAIGN_TIME } from '@/lib/whatsapp/country-hours';

type Db = { from: (table: string) => any };

const ENGINE_STALE_MS = 15 * 60 * 1000;
const MAX_ENROLLMENTS = 25;
const MAX_MESSAGES = 50;

export type MayMessage = (input: { leadId: string; phone: string; campaign: any; enrolledAt: string }) => Promise<MayContact>;

export const normalizeTracePhone = (input: unknown): string | null => {
  const raw = String(input ?? '').trim();
  return raw.length > 40 ? null : toE164(raw);
};

function fmt(iso: string | null | undefined): string {
  if (!iso) return 'an unknown time';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

export async function traceWhatsAppLead(
  db: Db,
  opsDb: Db | null,
  workspaceId: string,
  rawPhone: string,
  opts: { now?: Date; mayMessage?: MayMessage } = {}
): Promise<LeadTrace> {
  const phone = normalizeTracePhone(rawPhone);
  if (!phone) throw new Error('INVALID_PHONE');
  const now = opts.now ?? new Date();
  const nowMs = now.getTime();
  const checksFailed: string[] = [];
  const must = <T>(res: { data: T | null; error: any }): T => {
    if (res.error) throw new Error(res.error.message || 'query failed');
    return (res.data ?? []) as T;
  };
  const attempt = async <T>(name: string, fn: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      checksFailed.push(`${name}: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200));
      return fallback;
    }
  };

  const trace: LeadTrace = {
    workspaceId,
    email: phone, // the shared trace screen shows this field as the address searched for
    checkedAt: now.toISOString(),
    leadFound: false,
    verificationStatus: null,
    suppressed: null,
    engine: { lastTickAt: null, stale: false },
    enrollments: [],
    checksFailed,
  };

  if (opsDb) {
    await attempt('engine', async () => {
      const rows = must<Array<any>>(await opsDb.from('worker_heartbeats').select('worker_name, last_seen_at').eq('worker_name', 'cron_tick').limit(1));
      const last = rows[0]?.last_seen_at || null;
      trace.engine = { lastTickAt: last, stale: !last || nowMs - new Date(last).getTime() > ENGINE_STALE_MS };
    }, undefined);
  }

  // the lead's first number, plus any lead this number has already been messaged as (second numbers)
  const digits = phone.slice(1);
  const byPhone = await attempt(
    'lead',
    async () => must<Array<any>>(await db.from('leads').select('id, phone_e164, whatsapp_status, whatsapp_status_at').eq('workspace_id', workspaceId).eq('phone_e164', phone).limit(5)),
    [] as Array<any>
  );
  const messaged = await attempt(
    'messages',
    async () =>
      must<Array<any>>(
        await db
          .from('channel_messages')
          .select('lead_id, campaign_lead_id, direction, status, error, message_type, sent_at, created_at')
          .eq('workspace_id', workspaceId)
          .eq('channel', 'whatsapp')
          .in('contact', [phone, digits])
          .order('created_at', { ascending: false })
          .limit(MAX_MESSAGES)
      ),
    [] as Array<any>
  );
  const leadIds = Array.from(new Set([...byPhone.map((l) => l.id), ...messaged.map((m) => m.lead_id)].filter(Boolean)));
  trace.leadFound = leadIds.length > 0;

  await attempt('handoff', async () => {
    const holds = must<Array<any>>(
      await db.from('contact_holds').select('contact, until, reason, created_at').eq('workspace_id', workspaceId).in('contact', [phone, digits]).is('released_at', null)
    );
    const hit = holds.find((h) => h.until === null || Date.parse(h.until) > nowMs);
    if (hit) trace.suppressed = { value: phone, type: 'hold', source: hit.reason ?? null, at: hit.created_at ?? null };
  }, undefined);

  if (!leadIds.length) return trace;

  const enrollments = await attempt(
    'enrollments',
    async () =>
      must<Array<any>>(
        await db
          .from('campaign_leads')
          .select('id, campaign_id, lead_id, status, current_step_order, next_send_at, failure_code, failure_category, last_error, retry_count, sent_at, replied_at, unsubscribed_at, created_at, updated_at')
          .eq('workspace_id', workspaceId)
          .in('lead_id', leadIds)
          .order('created_at', { ascending: false })
          .limit(MAX_ENROLLMENTS)
      ),
    [] as Array<any>
  );
  if (!enrollments.length) return trace;

  const campaignIds = Array.from(new Set(enrollments.map((e) => e.campaign_id)));
  const campaigns = await attempt(
    'campaigns',
    async () =>
      must<Array<any>>(
        await db
          .from('campaigns')
          .select('id, name, status, timezone, send_days, send_window_start, send_window_end, whatsapp_connection_id, stop_on_reply, outreach_id')
          .eq('workspace_id', workspaceId)
          .eq('channel', 'whatsapp')
          .in('id', campaignIds)
      ),
    [] as Array<any>
  );
  if (!campaigns.length) return trace;
  const steps = await attempt(
    'steps',
    async () => must<Array<any>>(await db.from('campaign_steps').select('campaign_id, step_order').in('campaign_id', campaigns.map((c) => c.id))),
    [] as Array<any>
  );
  const numbers = await attempt(
    'numbers',
    async () => must<Array<any>>(await db.from('whatsapp_connections').select('id, status, display_phone_number, is_default').eq('workspace_id', workspaceId)),
    [] as Array<any>
  );
  const live = numbers.filter((n) => n.status === 'active');
  const numberFor = (c: any) => (c.whatsapp_connection_id ? live.find((n) => n.id === c.whatsapp_connection_id) : live.find((n) => n.is_default) ?? live[0]) ?? null;

  for (const e of enrollments) {
    const c = campaigns.find((x) => x.id === e.campaign_id);
    if (!c) continue; // an email or voice enrolment
    const number = numberFor(c);
    const totalSteps = steps.filter((s) => s.campaign_id === c.id).length;

    const timeline: TraceEvent[] = [{ at: e.created_at, kind: 'enrolled', text: `Added to "${c.name}"` }];
    for (const m of messaged.filter((m) => m.campaign_lead_id === e.id)) {
      const at = m.sent_at || m.created_at;
      if (m.direction === 'outbound') {
        timeline.push({ at, kind: 'sent', text: `Sent a ${m.message_type || 'message'}: ${m.status}${m.error ? ` (${String(m.error).slice(0, 120)})` : ''}` });
      } else {
        timeline.push({ at, kind: 'received', text: 'Received a message' });
      }
    }
    if (e.replied_at) timeline.push({ at: e.replied_at, kind: 'replied', text: 'Marked as replied' });
    if (e.unsubscribed_at) timeline.push({ at: e.unsubscribed_at, kind: 'unsubscribed', text: 'Opted out' });
    timeline.sort((x, y) => String(x.at).localeCompare(String(y.at)));

    let may: MayContact | null = null;
    if (opts.mayMessage && c.status === 'active' && e.next_send_at && (e.status === 'pending' || e.status === 'sent')) {
      may = await attempt('may message', () => opts.mayMessage!({ leadId: e.lead_id, phone, campaign: c, enrolledAt: e.created_at }), null);
    }

    trace.enrollments.push({
      campaignLeadId: e.id,
      campaignId: c.id,
      campaignName: c.name,
      campaignStatus: c.status,
      leadStatus: e.status,
      stepOrder: e.current_step_order ?? null,
      totalSteps,
      nextSendAt: e.next_send_at ?? null,
      inboxEmail: number?.display_phone_number ?? null,
      ...verdict({ e, c, number, totalSteps, trace, nowMs, now, may }),
      timeline,
    } satisfies LeadEnrollmentTrace);
  }
  return trace;
}

function verdict(p: {
  e: any;
  c: any;
  number: any;
  totalSteps: number;
  trace: LeadTrace;
  nowMs: number;
  now: Date;
  may: MayContact | null;
}): { state: TraceState; headline: string; detail: string; customerMessage: string } {
  const { e, c, number, trace, nowMs, now, may } = p;
  const name = `"${c.name}"`;
  const out = (state: TraceState, headline: string, detail: string, customerMessage: string) => ({ state, headline, detail, customerMessage });

  if (e.status === 'replied') {
    return out('stopped', 'Stopped because the lead replied', `Replied at ${fmt(e.replied_at)}. Follow-ups stop on a reply.`, `This lead replied to ${name}, so the remaining follow-ups were stopped on purpose. You'll find the reply in WhatsApp conversations.`);
  }
  if (e.status === 'unsubscribed') {
    return out('stopped', 'Stopped because the lead opted out', `Opted out${e.unsubscribed_at ? ` at ${fmt(e.unsubscribed_at)}` : ''}.`, `This lead asked not to get more messages, so ${name} won't message them.`);
  }
  if (e.status === 'failed') {
    const info = enrolmentReason(e);
    return out('blocked', 'Failed and waiting for a person', `${info.reason} ${info.guidance}`, `We couldn't deliver ${name} to this lead. ${info.guidance}`);
  }
  if (e.status === 'queued') {
    return out('sending', 'Being sent right now', 'A run has picked this lead up.', `The message to this lead in ${name} is going out right now.`);
  }
  if (!e.next_send_at) {
    return out('done', 'Nothing left to send', `No further step is scheduled${e.sent_at ? `; the last message went at ${fmt(e.sent_at)}` : ''}.`, `All the messages in ${name} that apply to this lead have been sent.`);
  }
  // waiting for a step: the order follows the sender (lib/whatsapp/campaigns.ts)
  if (c.status !== 'active') {
    return out('blocked', `The campaign is ${c.status}`, 'Only active campaigns send.', `${name} is ${c.status}, so nothing goes out until it's started again.`);
  }
  if (trace.engine.stale) {
    return out('blocked', "The sending engine hasn't run recently", `It last ran at ${fmt(trace.engine.lastTickAt)}.`, 'Sending is delayed on our side, not yours. Your messages will go out once it is fixed.');
  }
  if (!number) {
    return out('blocked', 'No connected number can send this campaign', 'The chosen or default number is not connected.', `The WhatsApp number for ${name} is not connected, so nothing can go out. Please reconnect it in WhatsApp, then Settings.`);
  }
  if (may && !may.ok) {
    return out('blocked', 'This person may not be messaged now', may.message, `We are holding the next message to this lead: ${may.message}`);
  }
  if (trace.suppressed) {
    return out('blocked', 'A teammate took over this chat', 'Campaign messages pause until the takeover is lifted.', `Someone on your team took over the chat with this lead, so ${name} is paused for them.`);
  }
  if (!p.totalSteps) {
    return out('blocked', 'The campaign has no steps', 'There is no message to send.', `${name} has no messages yet. Add a step and it will start sending.`);
  }
  if (new Date(e.next_send_at).getTime() > nowMs) {
    return out('waiting', 'Waiting for its next scheduled time', `Step ${e.current_step_order ?? '?'} is due at ${fmt(e.next_send_at)}${e.last_error ? `. Last note: ${String(e.last_error).slice(0, 160)}` : ''}.`, `The next message to this lead in ${name} is scheduled for ${fmt(e.next_send_at)}.`);
  }
  if (!inHours(hoursFor(CAMPAIGN_TIME, c, null), [c.timezone || 'UTC'], now)) {
    return out('waiting', 'Due, but outside the sending hours', `The campaign sends ${c.send_window_start || '?'} to ${c.send_window_end || '?'} ${c.timezone || 'UTC'} on its chosen days.`, `This lead's message in ${name} is ready and will go out when your sending hours start.`);
  }
  return out('waiting', 'Due now, should go on a coming run', `Step ${e.current_step_order ?? '?'} was due at ${fmt(e.next_send_at)}. The campaign's pace or limit, or Meta's daily limit, can still delay it.`, `This lead's message in ${name} is due and should go out shortly.`);
}
