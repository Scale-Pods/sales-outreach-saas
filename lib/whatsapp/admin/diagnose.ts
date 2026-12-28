/**
 * WhatsApp health check of one customer workspace (developer portal). Same shape as the email one
 * (lib/email/admin/diagnose.ts): what is wrong, a message for the customer, and safe fixes (./fixes.ts).
 * Reads only, every query is scoped to the workspace, and no token or PIN column is selected.
 */
import type { DiagnosisFinding, FindingSeverity, WorkspaceDiagnosis } from '@/lib/email/admin/diagnose';
import { enrolmentReason } from '@/lib/whatsapp/failures';
import { ratingOf } from '@/lib/whatsapp/protection';

type Db = { from: (table: string) => any };

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const ENGINE_STALE_MS = 15 * 60 * 1000;
const LOW_CREDIT_PAISE = 10_000;
export const CONNECTION_COLS =
  'id, workspace_id, status, display_phone_number, verified_name, quality_rating, messaging_limit_tier, payment, last_error, checked_at, is_default';
/** Numbers in these states cannot send until someone acts. */
export const BROKEN_NUMBER_STATUSES = ['expired', 'revoked', 'error'];

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

export async function diagnoseWhatsApp(db: Db, opsDb: Db | null, workspaceId: string, now: Date = new Date()): Promise<WorkspaceDiagnosis> {
  const findings: DiagnosisFinding[] = [];
  const checksRun: string[] = [];
  const checksFailed: string[] = [];
  const nowMs = now.getTime();
  const iso = (msAgo: number) => new Date(nowMs - msAgo).toISOString();

  const run = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      checksRun.push(name);
    } catch (err) {
      checksFailed.push(`${name}: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200));
    }
  };
  const must = <T>(res: { data: T | null; error: any }): T => {
    if (res.error) throw new Error(res.error.message || 'query failed');
    return (res.data ?? ([] as unknown)) as T;
  };

  // 1. The scheduled sender. WhatsApp runs inside the same tick as email.
  if (opsDb) {
    await run('engine', async () => {
      const rows = must<Array<{ last_seen_at: string | null }>>(
        await opsDb.from('worker_heartbeats').select('worker_name, last_seen_at').eq('worker_name', 'cron_tick').limit(1)
      );
      const last = rows[0]?.last_seen_at ? Date.parse(rows[0].last_seen_at) : NaN;
      if (!Number.isFinite(last) || nowMs - last > ENGINE_STALE_MS) {
        const ago = Number.isFinite(last) ? `${Math.round((nowMs - last) / 60000)} minutes ago` : 'never';
        findings.push({
          id: 'engine.stale',
          area: 'engine',
          severity: 'critical',
          title: 'The sending engine is not running on schedule',
          detail: `The background tick last ran ${ago}. WhatsApp campaigns and delayed AI replies wait for it. This affects every workspace.`,
          customerMessage:
            'We found a delay on our side in sending WhatsApp messages. Our team is fixing it now, and your scheduled messages will go out as soon as it is resolved. You do not need to do anything.',
          fixes: [],
        });
      }
    });
  }

  // 2. Connected numbers.
  let numbers: Array<any> = [];
  await run('numbers', async () => {
    numbers = must<Array<any>>(await db.from('whatsapp_connections').select(CONNECTION_COLS).eq('workspace_id', workspaceId));
    for (const n of numbers) {
      const label = String(n.display_phone_number || n.verified_name || 'A number');
      if (BROKEN_NUMBER_STATUSES.includes(String(n.status))) {
        findings.push({
          id: `number.reconnect.${n.id}`,
          area: 'numbers',
          severity: 'critical',
          title: `${label} needs to be reconnected`,
          detail: String(n.last_error || `Its connection is ${n.status}.`).slice(0, 240),
          customerMessage: `Your WhatsApp number ${label} needs attention and can't send or receive right now. Please open WhatsApp, then Settings, and repair or reconnect it.`,
          fixes: [],
        });
        continue;
      }
      if (n.status === 'pending') {
        findings.push({
          id: `number.pending.${n.id}`,
          area: 'numbers',
          severity: 'warning',
          title: `${label} has not finished connecting`,
          detail: String(n.last_error || 'The connection is still pending.').slice(0, 240),
          customerMessage: `Your WhatsApp number ${label} is not fully connected yet. Please open WhatsApp, then Settings, and finish the connection.`,
          fixes: [],
        });
        continue;
      }
      if (n.status !== 'active') continue;
      if (n.last_error) {
        findings.push({
          id: `number.error.${n.id}`,
          area: 'numbers',
          severity: 'warning',
          title: `${label} reported an error`,
          detail: String(n.last_error).slice(0, 240),
          customerMessage: `We noticed an error on your WhatsApp number ${label} and are looking into it. We'll let you know if you need to do anything.`,
          fixes: [{ action: 'number.clear_error', label: 'Clear the error', targetId: n.id }],
        });
      }
      const rating = ratingOf(n.quality_rating);
      if (rating === 'low' || rating === 'medium') {
        findings.push({
          id: `number.quality.${n.id}`,
          area: 'numbers',
          severity: rating === 'low' ? 'warning' : 'info',
          title: `Meta rates ${label} as ${rating} quality`,
          detail: 'Ratings drop when people block or report the messages. A low rating slows or stops campaigns and can reduce the daily limit.',
          customerMessage: `WhatsApp has rated your number ${label} as ${rating} quality. We suggest sending fewer, more relevant messages to people who expect them until the rating recovers.`,
          fixes: [],
        });
      }
      if (n.payment && n.payment.has_payment_method === false) {
        findings.push({
          id: `number.payment.${n.id}`,
          area: 'numbers',
          severity: 'warning',
          title: `${label} has no payment method with Meta`,
          detail: 'Meta does not deliver paid template messages from an account without a payment method.',
          customerMessage: `Your WhatsApp account for ${label} has no payment method with Meta, so template messages may not be delivered. Please add one in WhatsApp Manager.`,
          fixes: [],
        });
      }
    }
  });

  // 3. Active campaigns: number, templates, overdue and stuck leads.
  let campaigns: Array<any> = [];
  await run('campaigns', async () => {
    campaigns = must<Array<any>>(
      await db.from('campaigns').select('id, name, status, whatsapp_connection_id').eq('workspace_id', workspaceId).eq('channel', 'whatsapp')
    );
    const active = campaigns.filter((c) => c.status === 'active');
    if (active.length === 0) return;
    const live = numbers.filter((n) => n.status === 'active');
    for (const c of active) {
      const ok = c.whatsapp_connection_id ? live.some((n) => n.id === c.whatsapp_connection_id) : live.length > 0;
      if (!ok) {
        findings.push({
          id: `campaign.no_number.${c.id}`,
          area: 'campaigns',
          severity: 'critical',
          title: `"${c.name}" is active but has no connected number`,
          detail: c.whatsapp_connection_id ? 'The number chosen for it is not connected.' : 'The workspace has no connected number.',
          customerMessage: `Your WhatsApp campaign "${c.name}" is running but has no connected number to send from. Please reconnect the number in WhatsApp, then Settings.`,
          fixes: [{ action: 'campaign.pause', label: 'Pause this campaign', targetId: c.id }],
        });
      }
    }
    const ids = active.map((c) => c.id);
    const overdue = must<Array<any>>(
      await db
        .from('campaign_leads')
        .select('id, campaign_id, next_send_at')
        .eq('workspace_id', workspaceId)
        .in('campaign_id', ids)
        .in('status', ['pending', 'sent'])
        .lt('next_send_at', iso(HOUR))
        .limit(1000)
    );
    for (const c of active) {
      const rows = overdue.filter((r) => r.campaign_id === c.id);
      if (rows.length === 0) continue;
      const oldest = rows.reduce((m, r) => (r.next_send_at < m ? r.next_send_at : m), rows[0].next_send_at);
      findings.push({
        id: `campaign.overdue.${c.id}`,
        area: 'queue',
        severity: 'warning',
        title: `${plural(rows.length, 'lead')} in "${c.name}" are more than an hour overdue`,
        detail: `Oldest was due ${oldest}. Common causes: outside the campaign's days or hours, its own pace or limit, Meta's daily limit, or a number problem. Trace one lead to see which.`,
        customerMessage: `Some messages in "${c.name}" are later than planned. We're checking why and will update you shortly.`,
        fixes: [],
      });
    }
  });

  await run('templates', async () => {
    const active = campaigns.filter((c) => c.status === 'active');
    if (active.length === 0) return;
    const [stepRes, tplRes] = await Promise.all([
      db.from('campaign_steps').select('campaign_id, step_order, whatsapp_template, whatsapp_language').in('campaign_id', active.map((c) => c.id)),
      db.from('whatsapp_templates').select('name, language, status, rejected_reason').eq('workspace_id', workspaceId),
    ]);
    const steps = must<Array<any>>(stepRes);
    const templates = must<Array<any>>(tplRes);
    for (const s of steps) {
      if (!s.whatsapp_template) continue;
      const same = templates.filter((t) => t.name === s.whatsapp_template && (!s.whatsapp_language || t.language === s.whatsapp_language));
      if (same.some((t) => String(t.status).toUpperCase() === 'APPROVED')) continue;
      const c = active.find((x) => x.id === s.campaign_id)!;
      const state = same[0] ? String(same[0].status).toLowerCase() : 'missing';
      findings.push({
        id: `template.blocked.${s.campaign_id}.${s.step_order}`,
        area: 'templates',
        severity: 'critical',
        title: `"${c.name}" step ${s.step_order} uses a template that is ${state}`,
        detail: `Template "${s.whatsapp_template}"${same[0]?.rejected_reason ? `: ${String(same[0].rejected_reason).slice(0, 160)}` : ''}. Only approved templates can be sent.`,
        customerMessage: `Your campaign "${c.name}" uses the template "${s.whatsapp_template}", which WhatsApp has not approved, so that step can't be sent. Please choose an approved template for it.`,
        fixes: [{ action: 'campaign.pause', label: 'Pause this campaign', targetId: c.id }],
      });
    }
  });

  await run('failed_leads', async () => {
    if (campaigns.length === 0) return;
    const failed = must<Array<any>>(
      await db
        .from('campaign_leads')
        .select('id, campaign_id, failure_code, failure_category, last_error, updated_at')
        .eq('workspace_id', workspaceId)
        .in('campaign_id', campaigns.map((c) => c.id))
        .eq('status', 'failed')
        .gte('updated_at', iso(7 * DAY))
        .limit(1000)
    );
    const groups = new Map<string, { n: number; info: ReturnType<typeof enrolmentReason> }>();
    for (const r of failed) {
      const info = enrolmentReason(r);
      const g = groups.get(info.category);
      if (g) g.n++;
      else groups.set(info.category, { n: 1, info });
    }
    for (const [category, g] of groups) {
      findings.push({
        id: `leads.failed.${category}`,
        area: 'queue',
        severity: ['account', 'billing', 'template'].includes(category) ? 'warning' : 'info',
        title: `${plural(g.n, 'lead')} failed in the last 7 days: ${category.replace(/_/g, ' ')}`,
        detail: `${g.info.reason} ${g.info.guidance}`.slice(0, 300),
        customerMessage: `${plural(g.n, 'WhatsApp message')} could not be delivered. ${g.info.guidance}`,
        fixes: [],
      });
    }
  });

  await run('replies', async () => {
    const pending = must<Array<any>>(
      await db.from('whatsapp_ai_drafts').select('id, created_at').eq('workspace_id', workspaceId).eq('status', 'pending').lt('created_at', iso(DAY)).limit(500)
    );
    if (pending.length > 0) {
      findings.push({
        id: 'replies.backlog',
        area: 'replies',
        severity: 'info',
        title: `${plural(pending.length, 'AI reply draft')} waiting over a day for approval`,
        detail: 'These replies have not been sent or dismissed. WhatsApp only allows a free-form reply within 24 hours of the person writing.',
        customerMessage: `You have ${plural(pending.length, 'AI-drafted reply', 'AI-drafted replies')} waiting for your approval in WhatsApp conversations. Replying within 24 hours keeps the chat open.`,
        fixes: [],
      });
    }
  });

  await run('credits', async () => {
    const rows = must<Array<any>>(await db.from('workspace_billing_profiles').select('credit_balance_paise').eq('workspace_id', workspaceId).limit(1));
    const bal = rows[0] ? Number(rows[0].credit_balance_paise) : null;
    if (bal !== null && Number.isFinite(bal) && bal < LOW_CREDIT_PAISE) {
      findings.push({
        id: 'credits.low',
        area: 'credits',
        severity: bal <= 0 ? 'warning' : 'info',
        title: bal <= 0 ? 'No credits left' : 'Credits are running low',
        detail: `Balance is Rs ${(bal / 100).toFixed(2)}. AI-written replies and lines stop when AI credits run out.`,
        customerMessage: 'Your credit balance is low. You can top up in Billing.',
        fixes: [],
      });
    }
  });

  const order: Record<FindingSeverity, number> = { critical: 0, warning: 1, info: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity]);
  return {
    workspaceId,
    checkedAt: now.toISOString(),
    summary: {
      critical: findings.filter((f) => f.severity === 'critical').length,
      warning: findings.filter((f) => f.severity === 'warning').length,
      info: findings.filter((f) => f.severity === 'info').length,
    },
    findings,
    checksRun,
    checksFailed,
  };
}
