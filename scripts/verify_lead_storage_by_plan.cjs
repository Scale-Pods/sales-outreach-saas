/**
 * Lead storage by plan: nothing is removed while a workspace pays. On Free, or after a paid plan
 * ends, leads outside every campaign are kept for the period, the owner is emailed first, only
 * leads that email named are removed, and Lead Discovery saves stop at the plan's lead limit.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_lead_storage_by_plan.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
const R = require(path.join(root, 'lib/email/lead-retention.ts'));
const { saveDiscoveredLeads } = require(path.join(root, 'lib/lead-gen/waterfall.ts'));

const DAY = 86_400_000;
const T0 = Date.parse('2026-12-01T06:00:00Z');
const iso = (ms) => new Date(ms).toISOString();

// Mirrors the SQL in migration 068 (tested separately on Postgres).
function removable(tables, args) {
  const before = Date.parse(args.p_stale_before);
  const has = (t, id) => (tables[t] || []).some((r) => r.lead_id === id);
  return (tables.leads || [])
    .filter((l) => l.workspace_id === args.p_workspace_id)
    .filter((l) => Date.parse(l.left_campaign_at || l.created_at) < before)
    .filter((l) => !['campaign_leads', 'crm_deals', 'crm_tasks', 'messages', 'voice_calls', 'voice_call_attempts'].some((t) => has(t, l.id)))
    .sort((a, b) => Date.parse(a.left_campaign_at || a.created_at) - Date.parse(b.left_campaign_at || b.created_at));
}
function makeDb(seed, clock) {
  const locks = new Map();
  const calls = [];
  const db = createFakeSupabase(seed, {
    lead_cleanup_summary: (args, tables) => {
      calls.push(['summary', args]);
      const rows = removable(tables, args);
      const oldest = rows.length ? rows[0].left_campaign_at || rows[0].created_at : null;
      return { data: [{ due: rows.length, oldest }], error: null };
    },
    lead_cleanup_delete: (args, tables) => {
      calls.push(['delete', args]);
      const rows = removable(tables, args).slice(0, args.p_limit);
      const ids = new Set(rows.map((r) => r.id));
      tables.leads = tables.leads.filter((l) => !ids.has(l.id));
      return { data: rows.length, error: null };
    },
    try_acquire_worker_lock: (args) => {
      const until = locks.get(args.p_lock_key);
      if (until && until > clock.now) return { data: false, error: null };
      locks.set(args.p_lock_key, clock.now + args.p_ttl_seconds * 1000);
      return { data: true, error: null };
    },
  });
  db.calls = calls;
  return db;
}
// Ages are counted past the first week, so "10" is a lead 17 days old.
const lead = (id, ws, ageDays, extra = {}) => ({ id, workspace_id: ws, email: `${id}@acme.com`, created_at: iso(T0 - (ageDays + 7) * DAY), left_campaign_at: null, ...extra });
const storage = (planSlug, more = {}) => async () => ({ paying: false, planSlug, endedAt: null, ...more });
const seedWs = () => ({
  leads: [
    lead('old1', 'w1', 10), lead('old2', 'w1', 12), lead('old3', 'w1', 20),
    lead('soon', 'w1', 5), // due in 2 days on Free: named in the first notice
    lead('fresh', 'w1', 1),
    lead('incamp', 'w1', 30), lead('deal', 'w1', 30), lead('task', 'w1', 30), lead('talk', 'w1', 30), lead('call', 'w1', 30),
    lead('otherws', 'w2', 30),
  ],
  campaign_leads: [{ id: 'cl1', lead_id: 'incamp' }],
  crm_deals: [{ id: 'd1', lead_id: 'deal' }],
  crm_tasks: [{ id: 't1', lead_id: 'task' }],
  messages: [{ id: 'm1', lead_id: 'talk' }],
  voice_calls: [{ id: 'v1', lead_id: 'call' }],
  reply_notification_logs: [],
});
const deps = (clock, mail, extra = {}) => ({
  enabled: true,
  getStorage: storage(extra.plan || 'free', extra.storage),
  getOwnerEmail: async () => (extra.noOwner ? null : 'owner@ws.test'),
  sendMail: async (m) => { mail.push(m); return extra.mailFails ? false : true; },
  leadsUrl: 'https://app.example.test/dashboard/email?tab=leads',
  get now() { return clock.now; },
});
const ids = (db) => db.tables.leads.map((l) => l.id).sort();

let ok = 0;
const t = async (name, fn) => { await fn(); ok++; console.log('ok', name); };

(async () => {
  await t('storage period by plan, 14 days when unknown', async () => {
    assert.strictEqual(R.leadRetentionDays('free'), 14);
    assert.strictEqual(R.leadRetentionDays('basic_monthly'), 14);
    assert.strictEqual(R.leadRetentionDays('pro_monthly'), 21);
    assert.strictEqual(R.leadRetentionDays('enterprise_monthly'), 30);
    assert.strictEqual(R.leadRetentionDays('mystery'), 14);
    assert.strictEqual(R.leadRetentionDays(null), 14);
  });

  await t('who is paying, and when a paid plan ended', async () => {
    const at = (sub, more = {}) => R.leadStorage({ subscription: sub, ...more }, T0);
    const invoice = { plan_slug: 'pro_monthly', issued_at: iso(T0 - 40 * DAY) };
    for (const status of ['active', 'authenticated', 'pending', 'paused']) {
      assert.strictEqual(at({ plan_slug: 'basic_monthly', subscription_status: status }).paying, true, status);
    }
    // Cancelled but the paid month isn't over: still paying.
    assert.strictEqual(at({ plan_slug: 'pro_monthly', subscription_status: 'cancelled', current_period_end: iso(T0 + DAY) }).paying, true);
    // Cancelled and over, with the plan already turned to free: the invoice says which plan.
    assert.deepStrictEqual(
      at({ plan_slug: 'free', subscription_status: 'cancelled', current_period_end: iso(T0 - 2 * DAY) }, { lastInvoice: invoice }),
      { paying: false, planSlug: 'pro_monthly', endedAt: T0 - 2 * DAY }
    );
    assert.deepStrictEqual(at({ plan_slug: 'basic_monthly', subscription_status: 'halted', current_period_end: iso(T0 - DAY) }),
      { paying: false, planSlug: 'basic_monthly', endedAt: T0 - DAY });
    // Never paid: no row, or a checkout that was started and left.
    assert.deepStrictEqual(at(null), { paying: false, planSlug: 'free', endedAt: null });
    assert.deepStrictEqual(at({ plan_slug: 'basic_monthly', subscription_status: 'created' }), { paying: false, planSlug: 'free', endedAt: null });
    // Paid before but no date to count from: keep everything.
    assert.strictEqual(at({ plan_slug: 'basic_monthly', subscription_status: 'cancelled' }).paying, true);
    // A plan granted by an admin counts while it lasts, and ends like any other.
    assert.strictEqual(at(null, { override: { plan_tier: 'enterprise_monthly', expires_at: iso(T0 + DAY) } }).paying, true);
    assert.deepStrictEqual(at(null, { override: { plan_tier: 'enterprise_monthly', expires_at: iso(T0 - DAY) } }),
      { paying: false, planSlug: 'enterprise_monthly', endedAt: T0 - DAY });
  });

  await t('while paying nothing is removed, even after an earlier notice', async () => {
    const clock = { now: T0 };
    const db = makeDb(seedWs(), clock);
    const mail = [];
    await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail));
    clock.now = T0 + 60 * DAY;
    const r = await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail, { plan: 'basic_monthly', storage: { paying: true } }));
    assert.strictEqual(r.skipped, 'paying');
    assert.strictEqual(db.tables.leads.length, 11);
    assert.strictEqual(mail.length, 1);
    assert.strictEqual(db.calls.filter((c) => c[0] === 'delete').length, 0);
  });

  await t('after a paid plan ends the period counts from that day', async () => {
    const endedAt = T0;
    const clock = { now: T0 + 10 * DAY };
    const seed = seedWs();
    // A notice from before the plan ended must not count.
    seed.reply_notification_logs = [{ workspace_id: 'w1', status: 'sent', message_key: R.noticeKey(T0 - 30 * DAY, T0 - 30 * DAY), created_at: iso(T0 - 30 * DAY) }];
    const db = makeDb(seed, clock);
    const mail = [];
    const opts = { plan: 'pro_monthly', storage: { endedAt } };
    await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail, opts));
    assert.strictEqual(mail.length, 0, 'day 10 of 21: too early for a notice');
    clock.now = T0 + 18 * DAY;
    const r = await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail, opts));
    assert.strictEqual(mail.length, 1);
    assert.match(mail[0].text, /Growth plan has ended/);
    assert.strictEqual(r.noticeSent.removeOn, T0 + 21 * DAY);
    assert.strictEqual(db.tables.leads.length, 11);
    clock.now = T0 + 20 * DAY;
    await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail, opts));
    assert.strictEqual(db.tables.leads.length, 11, 'still inside the 21 days');
    clock.now = T0 + 21 * DAY;
    const done = await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail, opts));
    assert.ok(done.removed > 0);
  });

  await t('saved search results follow the same period', async () => {
    const rows = () => [
      { job_id: 'j-old', workspace_id: 'w1', state: 'done', updated_at: iso(T0 - 20 * DAY) },
      { job_id: 'j-new', workspace_id: 'w1', state: 'done', updated_at: iso(T0 - 5 * DAY) },
      { job_id: 'j-run', workspace_id: 'w1', state: 'running', updated_at: iso(T0 - 20 * DAY) },
      { job_id: 'j-other', workspace_id: 'w2', state: 'done', updated_at: iso(T0 - 20 * DAY) },
    ];
    const kept = async (opts) => {
      const clock = { now: T0 };
      const db = makeDb({ ...seedWs(), lead_gen_job_progress: rows() }, clock);
      await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, [], opts));
      return db.tables.lead_gen_job_progress.map((r) => r.job_id).sort();
    };
    assert.deepStrictEqual(await kept({}), ['j-new', 'j-other', 'j-run']);
    assert.strictEqual((await kept({ storage: { paying: true } })).length, 4);
    assert.strictEqual((await kept({ plan: 'basic_monthly', storage: { endedAt: T0 - 3 * DAY } })).length, 4, 'plan ended 3 days ago');
  });

  await t('off unless LEAD_CLEANUP_ENABLED=true', async () => {
    assert.strictEqual(R.isLeadCleanupEnabled({}), false);
    assert.strictEqual(R.isLeadCleanupEnabled({ LEAD_CLEANUP_ENABLED: '1' }), false);
    assert.strictEqual(R.isLeadCleanupEnabled({ LEAD_CLEANUP_ENABLED: 'TRUE' }), true);
    const clock = { now: T0 + 30 * DAY };
    const db = makeDb(seedWs(), clock);
    const mail = [];
    const r = await R.runLeadCleanupForWorkspace(db, 'w1', { ...deps(clock, mail), enabled: false });
    assert.strictEqual(r.skipped, 'disabled');
    assert.strictEqual(db.calls.length, 0);
    assert.strictEqual(mail.length, 0);
    assert.strictEqual(db.tables.leads.length, 11);
    const run = await R.runLeadCleanup(db, { enabled: false });
    assert.strictEqual(run.scanned, false);
  });

  await t('notice key round trip and removal cutoff', async () => {
    const covers = T0 - 4 * DAY;
    const n = R.parseNotice({ message_key: R.noticeKey(T0, covers), created_at: iso(T0) });
    assert.deepStrictEqual(n, { sentAt: T0, coversBefore: covers });
    assert.strictEqual(R.parseNotice({ message_key: 'deliv-alert:x', created_at: iso(T0) }), null);
    assert.strictEqual(R.deletionCutoff(null, T0, 7), null);
    assert.strictEqual(R.deletionCutoff(n, T0 + 2 * DAY, 7), null, 'not before 3 days');
    assert.strictEqual(R.deletionCutoff(n, T0 + 3 * DAY, 7), covers);
    assert.strictEqual(R.deletionCutoff(n, T0 + 3 * DAY, 30), T0 + 3 * DAY - 30 * DAY, 'a longer plan keeps leads longer');
  });

  await t('day 0 emails the owner and removes nothing', async () => {
    const clock = { now: T0 };
    const db = makeDb(seedWs(), clock);
    const mail = [];
    const r = await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail));
    assert.strictEqual(r.removed, 0);
    assert.strictEqual(db.tables.leads.length, 11);
    assert.strictEqual(mail.length, 1);
    assert.strictEqual(mail[0].to, 'owner@ws.test');
    assert.match(mail[0].subject, /^4 leads not in a campaign or list will be removed on December 4, 2026$/);
    assert.match(mail[0].text, /Free plan keeps leads that aren't in a campaign or list for 14 days/);
    assert.match(mail[0].html, /href="https:\/\/app\.example\.test\/dashboard\/email\?tab=leads"/);
    const log = db.tables.reply_notification_logs;
    assert.strictEqual(log.length, 1);
    assert.strictEqual(log[0].status, 'sent');
    assert.strictEqual(log[0].workspace_id, 'w1');
    assert.ok(log[0].message_key.startsWith('lead-cleanup-notice:2026-12-01:'));
    assert.deepStrictEqual(r.noticeSent, { due: 4, removeOn: T0 + 3 * DAY });
  });

  await t('only leads the notice named go, 3 days later; kept leads stay', async () => {
    const clock = { now: T0 };
    const db = makeDb(seedWs(), clock);
    const mail = [];
    await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail));
    clock.now = T0 + 1 * DAY;
    let r = await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail));
    assert.strictEqual(r.removed, 0, 'nothing before 3 days');
    assert.strictEqual(mail.length, 1, 'no second notice within a week');
    // "soon" is added to a campaign before the day: it must stay.
    db.tables.campaign_leads.push({ id: 'cl2', lead_id: 'soon' });
    clock.now = T0 + 3 * DAY;
    r = await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail));
    assert.strictEqual(r.removed, 3);
    assert.deepStrictEqual(ids(db), ['call', 'deal', 'fresh', 'incamp', 'otherws', 'soon', 'talk', 'task']);
    // "fresh" was not yet due: not named, not removed, even once it passes 14 days.
    clock.now = T0 + 6.5 * DAY;
    r = await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail));
    assert.ok(ids(db).includes('fresh'), 'a lead no notice named is never removed');
    assert.strictEqual(mail.length, 1);
  });

  await t('the next notice a week later names the rest, then they go', async () => {
    const clock = { now: T0 };
    const db = makeDb(seedWs(), clock);
    const mail = [];
    await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail));
    clock.now = T0 + 3 * DAY;
    await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail));
    clock.now = T0 + 7 * DAY;
    const r = await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail));
    assert.strictEqual(mail.length, 2);
    assert.strictEqual(r.noticeSent.due, 1, 'fresh is now 15 days old');
    clock.now = T0 + 10 * DAY;
    await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail));
    assert.ok(!ids(db).includes('fresh'));
    assert.ok(ids(db).includes('otherws'), 'other workspaces untouched');
  });

  await t('a lead that leaves a campaign gets a fresh period', async () => {
    const clock = { now: T0 };
    const seed = seedWs();
    seed.leads.push(lead('leftnow', 'w1', 60, { left_campaign_at: iso(T0 - 1 * DAY) }));
    const db = makeDb(seed, clock);
    const mail = [];
    await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail));
    clock.now = T0 + 3 * DAY;
    await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail));
    assert.ok(ids(db).includes('leftnow'));
  });

  await t('a failed notice email removes nothing', async () => {
    const clock = { now: T0 };
    const db = makeDb(seedWs(), clock);
    const mail = [];
    const r = await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail, { mailFails: true }));
    assert.ok(r.noticeError);
    assert.strictEqual(db.tables.reply_notification_logs[0].status, 'failed');
    clock.now = T0 + 5 * DAY;
    const r2 = await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail, { mailFails: true }));
    assert.strictEqual(r2.removed, 0);
    assert.strictEqual(db.tables.leads.length, 11);
  });

  await t('no owner email: no notice, nothing removed', async () => {
    const clock = { now: T0 };
    const db = makeDb(seedWs(), clock);
    const mail = [];
    const r = await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail, { noOwner: true }));
    assert.strictEqual(r.skipped, 'no_owner_email');
    clock.now = T0 + 5 * DAY;
    await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail, { noOwner: true }));
    assert.strictEqual(db.tables.leads.length, 11);
    assert.strictEqual(mail.length, 0);
  });

  await t('upgrading after a notice keeps leads the longer period covers', async () => {
    const clock = { now: T0 };
    const db = makeDb(seedWs(), clock);
    const mail = [];
    await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail));
    clock.now = T0 + 3 * DAY;
    const r = await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail, { plan: 'enterprise_monthly' }));
    assert.strictEqual(r.removed, 0, 'oldest is 30 days, not over');
  });

  await t('Enterprise names nothing under 30 days', async () => {
    const clock = { now: T0 };
    const db = makeDb(seedWs(), clock);
    const mail = [];
    const r = await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, mail, { plan: 'enterprise_monthly' }));
    assert.strictEqual(mail.length, 0);
    assert.strictEqual(r.noticeSent, undefined);
  });

  await t('leads page banner: off, no notice, then the named count', async () => {
    const clock = { now: T0 };
    const db = makeDb(seedWs(), clock);
    assert.strictEqual(await R.getLeadCleanupBanner(db, 'w1', { enabled: false, now: T0 }), null);
    const free = { getStorage: storage('free') };
    assert.strictEqual(await R.getLeadCleanupBanner(db, 'w1', { enabled: true, now: T0, ...free }), null);
    await R.runLeadCleanupForWorkspace(db, 'w1', deps(clock, []));
    const b = await R.getLeadCleanupBanner(db, 'w1', { enabled: true, now: T0 + DAY, ...free });
    assert.deepStrictEqual(b, { due: 4, removeOn: iso(T0 + 3 * DAY), retentionDays: 14, planEnded: false });
    const paying = { getStorage: storage('basic_monthly', { paying: true }) };
    assert.strictEqual(await R.getLeadCleanupBanner(db, 'w1', { enabled: true, now: T0 + DAY, ...paying }), null, 'no banner while paying');
    db.tables.campaign_leads.push({ id: 'cl3', lead_id: 'old1' });
    const b2 = await R.getLeadCleanupBanner(db, 'w1', { enabled: true, now: T0 + DAY, ...free });
    assert.strictEqual(b2.due, 3, 'a lead put in a campaign drops off the banner');
  });

  await t('scheduled run: hourly scan lock, each workspace once a day, capped', async () => {
    const clock = { now: T0 };
    const seed = seedWs();
    const db = makeDb({ ...seed, workspaces: [{ id: 'w1', created_at: iso(T0 - 90 * DAY) }, { id: 'w2', created_at: iso(T0 - 80 * DAY) }, { id: 'w3', created_at: iso(T0 - 70 * DAY) }] }, clock);
    const mail = [];
    const run1 = await R.runLeadCleanup(db, { ...deps(clock, mail), maxWorkspaces: 2, deadlineMs: Date.now() + 60_000 });
    assert.strictEqual(run1.scanned, true);
    assert.deepStrictEqual(run1.workspaces.map((w) => w.workspaceId), ['w1', 'w2']);
    const run2 = await R.runLeadCleanup(db, { ...deps(clock, mail), deadlineMs: Date.now() + 60_000 });
    assert.strictEqual(run2.scanned, false, 'scan lock holds for an hour');
    clock.now = T0 + 61 * 60_000;
    const run3 = await R.runLeadCleanup(db, { ...deps(clock, mail), deadlineMs: Date.now() + 60_000 });
    assert.deepStrictEqual(run3.workspaces.map((w) => w.workspaceId), ['w3'], 'w1 and w2 already done today');
    assert.strictEqual(mail.length, 2, 'w1 and w2 each got one notice');
  });

  const dl = (email) => ({ id: email, first_name: 'A', last_name: 'B', full_name: 'A B', email, company: 'Co', domain: 'acme.com', source_provider: 'apollo' });
  const saveDb = () => createFakeSupabase({ leads: [{ id: 'L1', workspace_id: 'w1', email: 'have@acme.com' }], campaigns: [{ id: 'c1', workspace_id: 'w1', skip_if_in_other_campaign: false }], campaign_leads: [], global_blocklist: [] });

  await t('Lead Discovery saves stop at the plan limit', async () => {
    const db = saveDb();
    const r = await saveDiscoveredLeads({ supabase: db, workspaceId: 'w1', campaignId: 'c1', maxNewLeads: 1, leads: [dl('have@acme.com'), dl('a@acme.com'), dl('b@acme.com'), dl('c@acme.com')] });
    assert.strictEqual(r.savedCount, 1);
    assert.strictEqual(r.skippedLimitCount, 2);
    assert.strictEqual(db.tables.leads.length, 2);
    assert.strictEqual(r.enrolledCount, 2, 'the lead already saved still joins the campaign');
  });

  await t('no room saves no new lead; no limit saves all; repeats count once', async () => {
    let db = saveDb();
    let r = await saveDiscoveredLeads({ supabase: db, workspaceId: 'w1', maxNewLeads: 0, leads: [dl('a@acme.com')] });
    assert.strictEqual(r.savedCount, 0);
    assert.strictEqual(r.skippedLimitCount, 1);
    db = saveDb();
    r = await saveDiscoveredLeads({ supabase: db, workspaceId: 'w1', maxNewLeads: null, leads: [dl('a@acme.com'), dl('A@acme.com'), dl('b@acme.com')] });
    assert.strictEqual(r.savedCount, 2);
    assert.strictEqual(r.skippedLimitCount, 0);
  });

  console.log(`\n${ok}/${ok} lead storage checks passed`);
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
