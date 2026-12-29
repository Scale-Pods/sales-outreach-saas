/**
 * "Why did (or didn't) this lead get its email?" for the developer portal.
 *
 * Reads only. Given one workspace and one lead email that the customer gave support, it lists every
 * campaign the lead is in, says in plain words where its email stands, and shows what was sent and
 * received. The checks mirror the dispatch engine (lib/email/supabase-dispatch.ts) in the order it
 * applies them, so the answer matches what the next run would do. Every query is scoped to the
 * workspace id and selects no secret column.
 */

import {
  getLocalParts,
  isWithinCampaignWindow,
  nextValidGlobalWindowStart,
  normalizeWeekdayList,
} from '../schedule-engine';

type Db = { from: (table: string) => any };

export type TraceState = 'sent' | 'sending' | 'waiting' | 'blocked' | 'stopped' | 'done';

export interface TraceEvent {
  at: string;
  kind: 'sent' | 'received' | 'attempt' | 'unsubscribed' | 'bounced' | 'replied' | 'enrolled';
  text: string;
}

export interface LeadEnrollmentTrace {
  campaignLeadId: string;
  campaignId: string;
  campaignName: string;
  campaignStatus: string;
  leadStatus: string;
  stepOrder: number | null;
  totalSteps: number;
  nextSendAt: string | null;
  inboxEmail: string | null;
  state: TraceState;
  headline: string;
  detail: string;
  customerMessage: string;
  timeline: TraceEvent[];
}

export interface LeadTrace {
  workspaceId: string;
  email: string;
  checkedAt: string;
  leadFound: boolean;
  verificationStatus: string | null;
  suppressed: { value: string; type: string | null; source: string | null; at: string | null } | null;
  engine: { lastTickAt: string | null; stale: boolean };
  enrollments: LeadEnrollmentTrace[];
  checksFailed: string[];
}

const ENGINE_STALE_MS = 15 * 60 * 1000;
const INVALID_VERIFICATION = ['invalid', 'disposable', 'spamtrap', 'disabled'];
const MAX_ENROLLMENTS = 25;
const MAX_MESSAGES = 50;

export function normalizeTraceEmail(input: unknown): string | null {
  const email = String(input ?? '').trim().toLowerCase();
  if (email.length < 3 || email.length > 320) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

function localDate(now: Date, tz: string | null | undefined): string {
  const p = getLocalParts(now, tz || 'Asia/Kolkata');
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

function windowText(c: any): string {
  const days = normalizeWeekdayList(c.send_days && c.send_days.length ? c.send_days : ['mon', 'tue', 'wed', 'thu', 'fri']);
  const dayText = days.map((d) => d.charAt(0).toUpperCase() + d.slice(1)).join(', ');
  return `${c.send_window_start || '09:00'} to ${c.send_window_end || '17:00'} ${c.timezone || 'Asia/Kolkata'}, ${dayText}`;
}

function fmt(iso: string | null | undefined): string {
  if (!iso) return 'an unknown time';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

export async function traceLead(
  db: Db,
  opsDb: Db | null,
  workspaceId: string,
  rawEmail: string,
  now: Date = new Date()
): Promise<LeadTrace> {
  const email = normalizeTraceEmail(rawEmail);
  if (!email) throw new Error('INVALID_EMAIL');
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
    email,
    checkedAt: now.toISOString(),
    leadFound: false,
    verificationStatus: null,
    suppressed: null,
    engine: { lastTickAt: null, stale: false },
    enrollments: [],
    checksFailed,
  };

  // Engine heartbeat: if the scheduler isn't ticking, nothing is due to go out.
  if (opsDb) {
    await attempt('engine', async () => {
      const rows = must<Array<any>>(
        await opsDb.from('worker_heartbeats').select('worker_name, last_seen_at').eq('worker_name', 'cron_tick').limit(1)
      );
      const last = rows[0]?.last_seen_at || null;
      trace.engine = { lastTickAt: last, stale: !last || nowMs - new Date(last).getTime() > ENGINE_STALE_MS };
    }, undefined);
  }

  const leads = await attempt(
    'lead',
    async () =>
      must<Array<any>>(
        await db.from('leads').select('id, email, verification_status, created_at').eq('workspace_id', workspaceId).eq('email', email).limit(5)
      ),
    [] as Array<any>
  );
  trace.leadFound = leads.length > 0;
  trace.verificationStatus = leads[0]?.verification_status ?? null;

  const domain = email.split('@')[1];
  await attempt('suppression', async () => {
    const rows = must<Array<any>>(
      await db
        .from('global_blocklist')
        .select('value, type, source, unsubscribed_at, created_at, resubscribed_at')
        .eq('workspace_id', workspaceId)
        .is('resubscribed_at', null)
        .in('value', [email, domain])
    );
    const hit = rows.find((r) => r.value === email) || rows[0];
    if (hit) {
      trace.suppressed = { value: hit.value, type: hit.type ?? null, source: hit.source ?? null, at: hit.unsubscribed_at || hit.created_at || null };
    }
  }, undefined);

  if (!leads.length) return trace;
  const leadIds = leads.map((l) => l.id);

  const enrollments = await attempt(
    'enrollments',
    async () =>
      must<Array<any>>(
        await db
          .from('campaign_leads')
          .select('id, campaign_id, lead_id, status, current_step_order, next_send_at, assigned_account_id, sent_at, replied_at, bounced_at, unsubscribed_at, bounce_type, bounce_reason, last_error, last_dispatch_error, retry_count, dispatch_lock_until, created_at')
          .eq('workspace_id', workspaceId)
          .in('lead_id', leadIds)
          .order('created_at', { ascending: false })
          .limit(MAX_ENROLLMENTS)
      ),
    [] as Array<any>
  );
  if (!enrollments.length) return trace;
  // WhatsApp campaigns have their own trace (lib/whatsapp/admin/lead-trace.ts)
  const otherChannel = await attempt(
    'campaign channels',
    async () =>
      must<Array<any>>(await db.from('campaigns').select('id').eq('workspace_id', workspaceId).eq('channel', 'whatsapp')),
    [] as Array<any>
  );
  const whatsappIds = new Set(otherChannel.map((c) => c.id));
  for (let i = enrollments.length - 1; i >= 0; i--) if (whatsappIds.has(enrollments[i].campaign_id)) enrollments.splice(i, 1);
  if (!enrollments.length) return trace;

  const campaignIds = Array.from(new Set(enrollments.map((e) => e.campaign_id)));
  const campaigns = await attempt(
    'campaigns',
    async () =>
      must<Array<any>>(
        await db
          .from('campaigns')
          .select('id, name, status, pause_reason, timezone, send_days, send_window_start, send_window_end, skip_invalid_leads, start_date, end_date')
          .eq('workspace_id', workspaceId)
          .in('id', campaignIds)
      ),
    [] as Array<any>
  );
  const steps = await attempt(
    'steps',
    async () => must<Array<any>>(await db.from('campaign_steps').select('campaign_id, step_order').eq('workspace_id', workspaceId).in('campaign_id', campaignIds)),
    [] as Array<any>
  );
  const links = await attempt(
    'campaign inboxes',
    async () => must<Array<any>>(await db.from('campaign_accounts').select('campaign_id, email_account_id').in('campaign_id', campaignIds)),
    [] as Array<any>
  );
  const accountIds = Array.from(
    new Set([...links.map((l) => l.email_account_id), ...enrollments.map((e) => e.assigned_account_id)].filter(Boolean))
  );
  const accounts = accountIds.length
    ? await attempt(
        'inboxes',
        async () =>
          must<Array<any>>(
            await db
              .from('email_accounts')
              .select('id, email, is_active, status, connection_status, daily_send_limit, emails_sent_today')
              .eq('workspace_id', workspaceId)
              .in('id', accountIds)
          ),
        [] as Array<any>
      )
    : [];
  const messages = await attempt(
    'messages',
    async () =>
      must<Array<any>>(
        await db
          .from('messages')
          .select('campaign_lead_id, direction, subject, message_id, step_order, created_at, received_at')
          .eq('workspace_id', workspaceId)
          .in('campaign_lead_id', enrollments.map((e) => e.id))
          .order('created_at', { ascending: true })
          .limit(MAX_MESSAGES)
      ),
    [] as Array<any>
  );
  const sentIds = messages.filter((m) => m.direction === 'outbound' && m.message_id).map((m) => m.message_id);
  const attempts =
    opsDb && sentIds.length
      ? await attempt(
          'send attempts',
          async () =>
            must<Array<any>>(
              await opsDb
                .from('send_attempts')
                .select('message_id, status, provider_code, latency_ms, sent_at, created_at')
                .eq('workspace_id', workspaceId)
                .in('message_id', sentIds)
                .limit(MAX_MESSAGES)
            ),
          [] as Array<any>
        )
      : [];

  const campaignById = new Map(campaigns.map((c) => [c.id, c]));
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const usable = (a: any) => a && a.is_active && a.connection_status !== 'needs_reconnect' && a.status !== 'needs_reconnect';

  for (const e of enrollments) {
    const c = campaignById.get(e.campaign_id) || { id: e.campaign_id, name: 'Unknown campaign', status: 'unknown' };
    const totalSteps = steps.filter((s) => s.campaign_id === e.campaign_id).length;
    const campaignInboxes = links.filter((l) => l.campaign_id === e.campaign_id).map((l) => accountById.get(l.email_account_id)).filter(Boolean);
    const assigned = e.assigned_account_id ? accountById.get(e.assigned_account_id) : null;

    const timeline: TraceEvent[] = [{ at: e.created_at, kind: 'enrolled', text: `Added to "${c.name}"` }];
    for (const m of messages.filter((m) => m.campaign_lead_id === e.id)) {
      if (m.direction === 'outbound') {
        const a = attempts.find((x) => x.message_id === m.message_id);
        const extra = a ? ` (accepted by the mail server${a.provider_code ? `, ${a.provider_code}` : ''})` : '';
        timeline.push({ at: m.created_at, kind: 'sent', text: `Sent step ${m.step_order ?? '?'}: "${String(m.subject || '').slice(0, 120)}"${extra}` });
      } else {
        timeline.push({ at: m.received_at || m.created_at, kind: 'received', text: `Received: "${String(m.subject || '').slice(0, 120)}"` });
      }
    }
    if (e.replied_at) timeline.push({ at: e.replied_at, kind: 'replied', text: 'Marked as replied' });
    if (e.bounced_at) timeline.push({ at: e.bounced_at, kind: 'bounced', text: `Bounced${e.bounce_type ? ` (${e.bounce_type})` : ''}` });
    if (e.unsubscribed_at) timeline.push({ at: e.unsubscribed_at, kind: 'unsubscribed', text: 'Unsubscribed' });
    timeline.sort((x, y) => String(x.at).localeCompare(String(y.at)));

    const v = verdict({ e, c, totalSteps, campaignInboxes, assigned, trace, nowMs, now, usable });
    trace.enrollments.push({
      campaignLeadId: e.id,
      campaignId: e.campaign_id,
      campaignName: c.name,
      campaignStatus: c.status,
      leadStatus: e.status,
      stepOrder: e.current_step_order ?? null,
      totalSteps,
      nextSendAt: e.next_send_at ?? null,
      inboxEmail: assigned?.email ?? null,
      ...v,
      timeline,
    });
  }
  return trace;
}

function verdict(p: {
  e: any;
  c: any;
  totalSteps: number;
  campaignInboxes: any[];
  assigned: any;
  trace: LeadTrace;
  nowMs: number;
  now: Date;
  usable: (a: any) => boolean;
}): { state: TraceState; headline: string; detail: string; customerMessage: string } {
  const { e, c, trace, nowMs, now } = p;
  const name = `"${c.name}"`;
  const err = String(e.last_dispatch_error || e.last_error || '').slice(0, 240);

  if (e.status === 'replied') {
    return {
      state: 'stopped',
      headline: 'Stopped because the lead replied',
      detail: `Replied at ${fmt(e.replied_at)}. Follow-ups stop on a reply.`,
      customerMessage: `This lead replied to ${name}, so the remaining follow-ups were stopped on purpose. You'll find the reply in the Unibox.`,
    };
  }
  if (e.status === 'bounced') {
    return {
      state: 'stopped',
      headline: 'Stopped because the email bounced',
      detail: `${e.bounce_type ? `${e.bounce_type} bounce` : 'Bounce'} at ${fmt(e.bounced_at)}${e.bounce_reason ? `: ${String(e.bounce_reason).slice(0, 200)}` : ''}.`,
      customerMessage: `The email to this lead in ${name} bounced, which usually means the address doesn't exist or the mailbox is full. We stopped further emails to protect your inbox.`,
    };
  }
  if (e.status === 'unsubscribed') {
    return {
      state: 'stopped',
      headline: 'Stopped because the lead is unsubscribed',
      detail: `Unsubscribed or on the do-not-contact list${e.unsubscribed_at ? ` since ${fmt(e.unsubscribed_at)}` : ''}.`,
      customerMessage: `This lead is on your do-not-contact list, so ${name} won't email them. If they asked to hear from you again, let us know and we'll help.`,
    };
  }
  if (e.status === 'failed') {
    return {
      state: 'blocked',
      headline: 'Skipped and will not be retried',
      detail: err || 'The engine marked this lead as failed.',
      customerMessage: /invalid|disposable|spamtrap|disabled/i.test(err)
        ? `We skipped this lead in ${name} because email verification found the address isn't safe to send to. You can turn off "skip invalid leads" in the campaign, but we don't recommend it.`
        : `We couldn't send to this lead in ${name}. Our team is looking at why and will let you know.`,
    };
  }
  if (e.status === 'sent') {
    return {
      state: 'done',
      headline: 'Every step has been sent',
      detail: `The sequence finished${e.sent_at ? `; the last email went at ${fmt(e.sent_at)}` : ''}.`,
      customerMessage: `All the emails in ${name} have gone to this lead. If they reply, it shows up in the Unibox.`,
    };
  }
  if (e.status === 'queued') {
    const lock = e.dispatch_lock_until ? new Date(e.dispatch_lock_until).getTime() : 0;
    if (lock > nowMs) {
      return {
        state: 'sending',
        headline: 'Being sent right now',
        detail: `The engine picked this lead up and holds it until ${fmt(e.dispatch_lock_until)}.`,
        customerMessage: `The email to this lead in ${name} is going out right now.`,
      };
    }
    return {
      state: 'waiting',
      headline: 'A send was interrupted and will be retried',
      detail: `The engine's hold ran out at ${fmt(e.dispatch_lock_until)} without finishing. The next run puts the lead back in line on its own.`,
      customerMessage: `The email to this lead in ${name} was delayed and will go out on the next run. You don't need to do anything.`,
    };
  }

  // pending: the order below follows the dispatch engine.
  if (c.status !== 'active') {
    return {
      state: 'blocked',
      headline: `The campaign is ${c.status}`,
      detail: c.pause_reason ? `Pause reason: ${String(c.pause_reason).slice(0, 200)}.` : 'Only active campaigns send.',
      customerMessage: `${name} is ${c.status}, so nothing goes out until it's started again from the Campaigns page.`,
    };
  }
  if (trace.engine.stale) {
    return {
      state: 'blocked',
      headline: "The email engine hasn't run recently",
      detail: `The scheduler last ran at ${fmt(trace.engine.lastTickAt)}. Nothing sends until it runs again.`,
      customerMessage: `Sending is delayed on our side, not yours. We're on it, and your emails will go out once it's fixed.`,
    };
  }
  const today = localDate(now, c.timezone);
  if (c.start_date && String(c.start_date).slice(0, 10) > today) {
    return {
      state: 'waiting',
      headline: 'The campaign has not started yet',
      detail: `It starts on ${String(c.start_date).slice(0, 10)} (${c.timezone || 'Asia/Kolkata'}).`,
      customerMessage: `${name} is set to start on ${String(c.start_date).slice(0, 10)}, so this lead's first email goes out then.`,
    };
  }
  if (c.end_date && String(c.end_date).slice(0, 10) < today) {
    return {
      state: 'blocked',
      headline: 'The campaign end date has passed',
      detail: `It ended on ${String(c.end_date).slice(0, 10)}.`,
      customerMessage: `${name} had an end date of ${String(c.end_date).slice(0, 10)}, so it stopped sending. You can move the end date in the campaign settings.`,
    };
  }
  if (!p.totalSteps) {
    return {
      state: 'blocked',
      headline: 'The campaign has no steps',
      detail: 'There is no email to send.',
      customerMessage: `${name} has no emails in its sequence yet. Add a step and it will start sending.`,
    };
  }
  if (!p.campaignInboxes.some(p.usable)) {
    return {
      state: 'blocked',
      headline: 'No inbox can send for this campaign',
      detail: p.campaignInboxes.length
        ? `Its inboxes are paused or need reconnecting: ${p.campaignInboxes.map((a) => a.email).join(', ')}.`
        : 'No inbox is attached to the campaign.',
      customerMessage: p.campaignInboxes.length
        ? `The inboxes on ${name} are paused or need reconnecting, so nothing can go out. Reconnecting them in Email, then Inboxes, will restart sending.`
        : `${name} has no inbox attached, so nothing can go out. Add one in the campaign settings.`,
    };
  }
  if (trace.suppressed) {
    return {
      state: 'blocked',
      headline: 'On the do-not-contact list',
      detail: `Matched "${trace.suppressed.value}"${trace.suppressed.source ? ` (${trace.suppressed.source})` : ''}. The next run marks the lead as unsubscribed instead of sending.`,
      customerMessage: `This lead${trace.suppressed.value.includes('@') ? '' : "'s company domain"} is on your do-not-contact list, so we won't email them.`,
    };
  }
  if (c.skip_invalid_leads !== false && trace.verificationStatus && INVALID_VERIFICATION.includes(trace.verificationStatus)) {
    return {
      state: 'blocked',
      headline: `Will be skipped: the address is ${trace.verificationStatus}`,
      detail: 'The campaign skips leads that verification marked unsafe.',
      customerMessage: `Verification marked this address as ${trace.verificationStatus}, so ${name} will skip it to protect your inbox.`,
    };
  }
  if (e.next_send_at && new Date(e.next_send_at).getTime() > nowMs) {
    return {
      state: 'waiting',
      headline: 'Waiting for its next scheduled time',
      detail: `Step ${e.current_step_order ?? '?'} is due at ${fmt(e.next_send_at)}.`,
      customerMessage: `The next email to this lead in ${name} is scheduled for ${fmt(e.next_send_at)}.`,
    };
  }
  if (!isWithinCampaignWindow(c, now)) {
    const next = nextValidGlobalWindowStart(now, c);
    return {
      state: 'waiting',
      headline: 'Due, but outside the sending hours',
      detail: `The campaign sends ${windowText(c)}. Next window opens at ${fmt(next.toISOString())}.`,
      customerMessage: `This lead's email in ${name} is ready and will go out when your sending hours start (${windowText(c)}).`,
    };
  }
  const limited = p.assigned && Number(p.assigned.daily_send_limit) > 0 && Number(p.assigned.emails_sent_today) >= Number(p.assigned.daily_send_limit);
  if (limited) {
    return {
      state: 'waiting',
      headline: `${p.assigned.email} reached today's limit`,
      detail: `${p.assigned.emails_sent_today} of ${p.assigned.daily_send_limit} sent today. This lead stays with that inbox, so it goes after the daily reset.`,
      customerMessage: `The inbox sending to this lead has reached its daily limit, so the email goes out tomorrow.`,
    };
  }
  if (Number(e.retry_count) > 0 && err) {
    return {
      state: 'waiting',
      headline: `Last try failed, retrying (attempt ${e.retry_count})`,
      detail: err,
      customerMessage: `The last try to email this lead in ${name} hit a temporary problem with the mail server. We retry on our own.`,
    };
  }
  return {
    state: 'waiting',
    headline: 'Due now, should go on the next run',
    detail: `Step ${e.current_step_order ?? '?'} was due at ${fmt(e.next_send_at)}. Nothing is blocking it; a campaign daily limit or inbox spacing can still delay it a little.`,
    customerMessage: `This lead's email in ${name} is due and should go out shortly.`,
  };
}
