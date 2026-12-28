/**
 * Support diagnosis for one customer workspace (developer portal).
 *
 * Reads only. Each finding says what is wrong in plain words, gives a message the support person can
 * send to the customer, and, where a safe fix exists, names the fix (see ./fixes.ts).
 * Every query is scoped to the workspace id, and no secret column is ever selected.
 */

export type FindingSeverity = 'critical' | 'warning' | 'info';

export interface FindingFix {
  action: AdminFixAction;
  label: string;
  targetId?: string;
}

export interface DiagnosisFinding {
  id: string;
  area: 'engine' | 'inboxes' | 'numbers' | 'templates' | 'campaigns' | 'queue' | 'webhooks' | 'jobs' | 'replies' | 'credits';
  severity: FindingSeverity;
  title: string;
  detail: string;
  customerMessage: string;
  fixes: FindingFix[];
}

export interface WorkspaceDiagnosis {
  workspaceId: string;
  checkedAt: string;
  summary: { critical: number; warning: number; info: number };
  findings: DiagnosisFinding[];
  checksRun: string[];
  checksFailed: string[];
}

export type AdminFixAction =
  | 'inbox.pause'
  | 'inbox.resume'
  | 'inbox.clear_error'
  | 'webhook.pause'
  | 'verification.retry'
  | 'campaign.pause'
  | 'lead.requeue'
  | 'number.clear_error';

type Db = { from: (table: string) => any };

const HOUR = 60 * 60 * 1000;
const FINAL_VERIFICATION_STATUSES = ['completed', 'resolved', 'failed', 'cancelled'];
const DUE_LEAD_STATUS = 'pending';
const LOW_CREDIT_PAISE = 10_000; // Rs 100
const ENGINE_STALE_MS = 15 * 60 * 1000;
const WEBHOOK_FAIL_STREAK = 5;

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * Runs every check; a check whose query fails is listed in checksFailed instead of hiding the others.
 * `opsDb` is the `ops` schema client (engine heartbeat); pass null to skip that check.
 */
export async function diagnoseWorkspace(
  db: Db,
  opsDb: Db | null,
  workspaceId: string,
  now: Date = new Date()
): Promise<WorkspaceDiagnosis> {
  const findings: DiagnosisFinding[] = [];
  const checksRun: string[] = [];
  const checksFailed: string[] = [];
  const nowMs = now.getTime();
  const nowIso = now.toISOString();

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

  // 1. Email engine (platform wide, shown here because it explains "nothing is sending").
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
          title: 'The email engine is not running on schedule',
          detail: `The background tick last ran ${ago}. Sending, reply sync, autopilot replies and verification all wait for it. This affects every workspace.`,
          customerMessage:
            'We found a delay on our side in sending and syncing emails. Our team is fixing it now, and your scheduled emails will go out as soon as it is resolved. You do not need to do anything.',
          fixes: [],
        });
      }
    });
  }

  // 2. Inboxes.
  let inboxes: Array<any> = [];
  await run('inboxes', async () => {
    inboxes = must<Array<any>>(
      await db
        .from('email_accounts')
        .select('id, email, is_active, status, connection_status, last_error, last_sync_error, pause_reason, daily_send_limit, emails_sent_today, consecutive_hard_bounces')
        .eq('workspace_id', workspaceId)
    );
    for (const a of inboxes) {
      const email = String(a.email || 'an inbox');
      if (a.connection_status === 'needs_reconnect' || a.status === 'needs_reconnect') {
        findings.push({
          id: `inbox.reconnect.${a.id}`,
          area: 'inboxes',
          severity: 'critical',
          title: `${email} needs to be reconnected`,
          detail: 'Its sign-in with the mail provider has expired or was revoked, so it cannot send or sync replies.',
          customerMessage: `Your inbox ${email} has lost its connection, so it can't send or receive campaign emails. Please open Email, then Inboxes, and press Reconnect on ${email}. It takes about a minute.`,
          fixes: [],
        });
        continue;
      }
      if (a.last_error || a.last_sync_error) {
        findings.push({
          id: `inbox.error.${a.id}`,
          area: 'inboxes',
          severity: 'warning',
          title: `${email} reported an error`,
          detail: String(a.last_error || a.last_sync_error).slice(0, 240),
          customerMessage: `We noticed an error on your inbox ${email} and are looking into it. We'll let you know if you need to do anything.`,
          fixes: [
            { action: 'inbox.clear_error', label: 'Clear the error', targetId: a.id },
            ...(a.is_active ? [{ action: 'inbox.pause' as const, label: 'Pause this inbox', targetId: a.id }] : []),
          ],
        });
      }
      if (a.is_active && Number(a.daily_send_limit) > 0 && Number(a.emails_sent_today) >= Number(a.daily_send_limit)) {
        findings.push({
          id: `inbox.limit.${a.id}`,
          area: 'inboxes',
          severity: 'info',
          title: `${email} reached today's sending limit`,
          detail: `${a.emails_sent_today} of ${a.daily_send_limit} sent today. It sends again after the daily reset.`,
          customerMessage: `Your inbox ${email} has sent its daily limit of ${a.daily_send_limit} emails, so the rest go out tomorrow. You can raise the limit in the inbox settings, but going slowly protects your sender reputation.`,
          fixes: [],
        });
      }
      if (Number(a.consecutive_hard_bounces) >= 3) {
        findings.push({
          id: `inbox.bounces.${a.id}`,
          area: 'inboxes',
          severity: 'warning',
          title: `${email} has ${a.consecutive_hard_bounces} hard bounces in a row`,
          detail: 'Several addresses in a row did not exist. The lead list probably needs verifying.',
          customerMessage: `Several emails from ${email} bounced because the addresses don't exist. We suggest verifying your lead list before sending more, to protect this inbox.`,
          fixes: a.is_active ? [{ action: 'inbox.pause', label: 'Pause this inbox', targetId: a.id }] : [],
        });
      }
    }
  });

  // 3. Campaigns: active with no inbox, and leads overdue.
  await run('campaigns', async () => {
    const campaigns = must<Array<any>>(
      await db.from('campaigns').select('id, name, status, timezone, send_window_start, send_window_end').eq('workspace_id', workspaceId).eq('status', 'active').neq('channel', 'whatsapp')
    );
    if (campaigns.length === 0) return;
    const ids = campaigns.map((c) => c.id);
    const links = must<Array<any>>(await db.from('campaign_accounts').select('campaign_id, email_account_id').in('campaign_id', ids));
    const activeInboxIds = new Set(inboxes.filter((a) => a.is_active && a.connection_status !== 'needs_reconnect').map((a) => a.id));
    for (const c of campaigns) {
      const mine = links.filter((l) => l.campaign_id === c.id);
      const usable = mine.filter((l) => activeInboxIds.has(l.email_account_id));
      if (mine.length === 0 || usable.length === 0) {
        findings.push({
          id: `campaign.no_inbox.${c.id}`,
          area: 'campaigns',
          severity: 'critical',
          title: `"${c.name}" is active but has no working inbox`,
          detail: mine.length === 0 ? 'No inbox is assigned to it.' : `${plural(mine.length, 'inbox', 'inboxes')} assigned, none active and connected.`,
          customerMessage: `Your campaign "${c.name}" is running but has no working inbox to send from. Please open the campaign, go to Settings, and add a connected inbox.`,
          fixes: [{ action: 'campaign.pause', label: 'Pause this campaign', targetId: c.id }],
        });
      }
    }
    const overdue = must<Array<any>>(
      await db
        .from('campaign_leads')
        .select('id, campaign_id, next_send_at')
        .eq('workspace_id', workspaceId)
        .in('campaign_id', ids)
        .eq('status', DUE_LEAD_STATUS)
        .lt('next_send_at', new Date(nowMs - HOUR).toISOString())
        .limit(1000)
    );
    for (const c of campaigns) {
      const rows = overdue.filter((r) => r.campaign_id === c.id);
      if (rows.length === 0) continue;
      const oldest = rows.reduce((m, r) => (r.next_send_at < m ? r.next_send_at : m), rows[0].next_send_at);
      findings.push({
        id: `campaign.overdue.${c.id}`,
        area: 'queue',
        severity: 'warning',
        title: `${plural(rows.length, 'lead')} in "${c.name}" are more than an hour overdue`,
        detail: `Oldest was due ${oldest}. Common causes: the engine is behind, no working inbox, inbox limits reached, or the time is outside the campaign's sending hours (${c.send_window_start || '?'} to ${c.send_window_end || '?'} ${c.timezone || ''}).`,
        customerMessage: `Some emails in "${c.name}" are later than planned. We're checking why and will update you shortly.`,
        fixes: [],
      });
    }
  });

  // 4. Send locks that expired long ago. The engine clears an expired lock itself on its next run for
  // that campaign, so one that is over an hour old means the campaign is not being worked at all.
  await run('queue_locks', async () => {
    const stuck = must<Array<any>>(
      await db
        .from('campaign_leads')
        .select('id')
        .eq('workspace_id', workspaceId)
        .eq('status', 'queued')
        .lt('dispatch_lock_until', new Date(nowMs - HOUR).toISOString())
        .limit(500)
    );
    if (stuck.length > 0) {
      findings.push({
        id: 'queue.stuck_locks',
        area: 'queue',
        severity: 'warning',
        title: `${plural(stuck.length, 'lead')} held by a send lock that expired over an hour ago`,
        detail:
          'The engine releases these on its next run for the campaign, so this usually means the campaign is paused or the engine is down. If neither, use Requeue on the Dispatch tab.',
        customerMessage: 'A few emails got held up while sending. We are releasing them so they go out on the next run.',
        fixes: [],
      });
    }
  });

  // 5. Webhooks failing every time.
  await run('webhooks', async () => {
    const hooks = must<Array<any>>(await db.from('webhooks').select('id, name, url, is_active').eq('workspace_id', workspaceId).eq('is_active', true));
    for (const h of hooks) {
      const recent = must<Array<any>>(
        await db.from('webhook_deliveries').select('status_code, delivered_at').eq('webhook_id', h.id).order('delivered_at', { ascending: false }).limit(WEBHOOK_FAIL_STREAK)
      );
      const failing = recent.length >= WEBHOOK_FAIL_STREAK && recent.every((d) => !(Number(d.status_code) >= 200 && Number(d.status_code) < 300));
      if (failing) {
        let host = 'its address';
        try {
          host = new URL(String(h.url)).host;
        } catch {
          /* keep default */
        }
        findings.push({
          id: `webhook.failing.${h.id}`,
          area: 'webhooks',
          severity: 'warning',
          title: `Webhook "${h.name || host}" failed its last ${WEBHOOK_FAIL_STREAK} deliveries`,
          detail: `Receiver ${host} answered ${recent.map((d) => d.status_code ?? 'no answer').join(', ')}.`,
          customerMessage: `Your webhook to ${host} has not accepted our last ${WEBHOOK_FAIL_STREAK} notifications. Please check that the receiving address is still working, or turn the webhook off in Settings, then Webhooks & API. We also turn it off for you if it keeps failing for more than a day.`,
          fixes: [{ action: 'webhook.pause', label: 'Pause this webhook', targetId: h.id }],
        });
      }
    }
  });

  // 6. Background jobs.
  await run('jobs', async () => {
    const vjobs = must<Array<any>>(
      await db.from('verification_jobs').select('id, status, total_emails, created_at').eq('workspace_id', workspaceId).lt('created_at', new Date(nowMs - 6 * HOUR).toISOString()).limit(200)
    );
    for (const j of vjobs.filter((j) => !FINAL_VERIFICATION_STATUSES.includes(String(j.status)))) {
      findings.push({
        id: `jobs.verification.${j.id}`,
        area: 'jobs',
        severity: 'warning',
        title: `Email verification of ${plural(Number(j.total_emails) || 0, 'address', 'addresses')} has been running over 6 hours`,
        detail: `Status "${j.status}", started ${j.created_at}.`,
        customerMessage: 'Your email verification is taking longer than usual. We are moving it along now, and you will not be charged twice.',
        fixes: [{ action: 'verification.retry', label: 'Move it along now', targetId: j.id }],
      });
    }
    const ljobs = must<Array<any>>(
      await db.from('lead_gen_jobs').select('id, status, created_at').eq('workspace_id', workspaceId).eq('status', 'running').lt('created_at', new Date(nowMs - HOUR).toISOString()).limit(50)
    );
    if (ljobs.length > 0) {
      findings.push({
        id: 'jobs.lead_gen',
        area: 'jobs',
        severity: 'warning',
        title: `${plural(ljobs.length, 'Lead Discovery search', 'Lead Discovery searches')} still running after an hour`,
        detail: `Oldest started ${ljobs.map((j) => j.created_at).sort()[0]}.`,
        customerMessage: 'One of your Lead Discovery searches is taking longer than expected. We are looking at it.',
        fixes: [],
      });
    }
  });

  // 7. Reply drafts waiting for review.
  await run('replies', async () => {
    const pending = must<Array<any>>(
      await db.from('ai_reply_drafts').select('id, created_at').eq('workspace_id', workspaceId).eq('status', 'pending').lt('created_at', new Date(nowMs - 24 * HOUR).toISOString()).limit(500)
    );
    if (pending.length > 0) {
      findings.push({
        id: 'replies.backlog',
        area: 'replies',
        severity: 'info',
        title: `${plural(pending.length, 'AI reply draft')} waiting over a day for review`,
        detail: 'These replies to interested leads have not been approved or discarded.',
        customerMessage: `You have ${plural(pending.length, 'AI-drafted reply', 'AI-drafted replies')} waiting for your review in the Unibox. Replying quickly helps turn interested leads into meetings.`,
        fixes: [],
      });
    }
  });

  // 8. Credits.
  await run('credits', async () => {
    const rows = must<Array<any>>(await db.from('workspace_billing_profiles').select('credit_balance_paise').eq('workspace_id', workspaceId).limit(1));
    const bal = rows[0] ? Number(rows[0].credit_balance_paise) : null;
    if (bal !== null && Number.isFinite(bal) && bal < LOW_CREDIT_PAISE) {
      findings.push({
        id: 'credits.low',
        area: 'credits',
        severity: bal <= 0 ? 'warning' : 'info',
        title: bal <= 0 ? 'No credits left' : 'Credits are running low',
        detail: `Balance is Rs ${(bal / 100).toFixed(2)}. Verification and Lead Discovery stop when it runs out.`,
        customerMessage: 'Your credit balance is low, so email verification and Lead Discovery will pause when it runs out. You can top up in Billing.',
        fixes: [],
      });
    }
  });

  const order: Record<FindingSeverity, number> = { critical: 0, warning: 1, info: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity]);
  return {
    workspaceId,
    checkedAt: nowIso,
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
