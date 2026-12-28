/**
 * The stop rules shared by email and WhatsApp, on made-up data in an in-memory database.
 * Nothing is sent: the dispatcher check uses a dry-run transport.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/test_outreach_stop_rules.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
process.env.APP_PUBLIC_URL = 'https://sales.example.com';
process.env.UNSUBSCRIBE_TOKEN_SECRET = 'x'.repeat(40);

const root = path.resolve(__dirname, '..');
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
let db;
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
mock('lib/email/worker-heartbeats.ts', { recordWorkerStart: async () => {}, recordWorkerFinish: async () => {} });
mock('lib/email/billing/quotas.ts', {
  getWorkspaceEntitlements: async () => ({}),
  canDispatchForWorkspace: async () => ({ allowed: true }),
  getDispatchInboxPolicyForWorkspace: async () => ({ allowedAccountIds: null }),
});
mock('lib/email/quotas.ts', { checkCanSendEmails: async () => ({ allowed: true, remaining: 1000, limit: 1000, used: 0 }), incrementMonthlySends: async () => {} });
mock('lib/email/bounce-guard.ts', { evaluateAndEnforceCampaignBounceGuard: async () => ({ campaignPaused: false }) });
const noop = async () => {};
mock('lib/email/ops-telemetry.ts', {
  getOpsDb: () => db, extractProviderCode: () => null, recordSendAttempt: noop, recordJobEvent: noop,
  recordConnectionEvent: noop, recordOpsWorkerHeartbeat: noop, recordBillingWebhookEvent: noop, recordOpsErrorEvent: noop,
});
mock('lib/email/crypto.ts', { decryptCredential: () => JSON.stringify({ password: 'pw' }), encryptCredential: (x) => x });

const { mayContact, recordContactEvent } = require(path.join(root, 'lib/outreach/contact.ts'));
const { clientStore } = require(path.join(root, 'lib/outreach/store.ts'));
const { isAutomaticMessage, isNotAReply } = require(path.join(root, 'lib/outreach/auto-reply.ts'));
const { screenLeads } = require(path.join(root, 'lib/outreach/screen.ts'));
const { runDispatchPass } = require(path.join(root, 'lib/email/supabase-dispatch.ts'));

const WS = 'ws1';
const NOW = new Date('2026-12-16T10:00:00.000Z'); // a Wednesday
const ago = (m) => new Date(NOW.getTime() - m * 60_000).toISOString();
const ahead = (m) => new Date(NOW.getTime() + m * 60_000).toISOString();

const person = (id, email, phone, extra = {}) => ({ id, workspace_id: WS, email, phone_e164: phone, ...extra });
const campaign = (id, extra = {}) => ({ id, workspace_id: WS, name: id, channel: 'email', status: 'active', stop_on_reply: true, voice_enabled: false, ...extra });
const enrolment = (id, campaign_id, lead_id, extra = {}) => ({ id, workspace_id: WS, campaign_id, lead_id, status: 'pending', current_step_order: 1, next_send_at: ago(1), created_at: ago(1000), subsequence_id: null, ...extra });

/** Asha has two records: one with email and phone, one with only the phone. Ben and Cara share an office line. */
function world(extra = {}) {
  return createFakeSupabase({
    leads: [
      person('asha', 'asha@acme.test', '+919000000001'),
      person('asha2', null, '+919000000001'),
      person('ben', 'ben@office.test', '+919000000009'),
      person('cara', 'cara@office.test', '+919000000009'),
      person('dev', 'dev@dev.test', '+919000000004'),
    ],
    campaigns: [campaign('mail'), campaign('wa', { channel: 'whatsapp' }), campaign('keeps', { stop_on_reply: false }), campaign('voice', { voice_enabled: true })],
    campaign_leads: [
      enrolment('mail-asha', 'mail', 'asha'),
      enrolment('wa-asha2', 'wa', 'asha2', { status: 'sent', next_send_at: ahead(60) }),
      enrolment('keeps-asha', 'keeps', 'asha'),
      enrolment('voice-asha', 'voice', 'asha'),
      enrolment('mail-ben', 'mail', 'ben'),
      enrolment('mail-cara', 'mail', 'cara'),
      enrolment('mail-dev', 'mail', 'dev'),
    ],
    global_blocklist: [],
    contact_events: [],
    contact_holds: [],
    ...extra,
  });
}
const status = (id) => db.tables.campaign_leads.find((r) => r.id === id).status;
const ask = (channel, extra) => mayContact(clientStore(db), { workspaceId: WS, channel, enrolledAt: ago(1000), now: NOW, ...extra });
const askAsha = (channel, extra = {}) => ask(channel, { leadId: 'asha', email: 'asha@acme.test', phone: '+919000000001', ...extra });
const block = (value, type, reason = 'unsubscribed') => ({ workspace_id: WS, value, type, reason, resubscribed_at: null });

let passed = 0;
const t = async (name, fn) => {
  db = world();
  const log = console.log, warn = console.warn, err = console.error, info = console.info;
  console.log = console.warn = console.error = console.info = () => {};
  try { await fn(); } finally { Object.assign(console, { log, warn, error: err, info }); }
  passed++;
  console.log('ok', name);
};

(async () => {
  await t('nothing known against them: every channel may contact', async () => {
    for (const c of ['email', 'whatsapp', 'voice']) assert.deepStrictEqual(await askAsha(c), { ok: true }, c);
  });

  await t('an email unsubscribe blocks WhatsApp and voice too, on their other record as well', async () => {
    db.tables.global_blocklist.push(block('asha@acme.test', 'email'));
    for (const c of ['email', 'whatsapp', 'voice']) assert.strictEqual((await askAsha(c)).reason, 'opted_out', c);
    assert.strictEqual((await ask('whatsapp', { leadId: 'asha2', phone: '+919000000001' })).reason, 'opted_out');
  });

  await t('a WhatsApp STOP blocks their email, and unblocking the number lifts it', async () => {
    db.tables.global_blocklist.push(block('+919000000001', 'phone'));
    await recordContactEvent(clientStore(db), { workspaceId: WS, channel: 'whatsapp', kind: 'opt_out', phone: '+919000000001', leadId: 'asha', at: ago(5), key: 'stop1' });
    assert.strictEqual((await askAsha('email')).reason, 'opted_out');
    assert.strictEqual(status('mail-asha'), 'unsubscribed');
    assert.strictEqual(status('wa-asha2'), 'unsubscribed');
    assert.strictEqual(status('voice-asha'), 'pending', 'voice enrolments are left to the voice engine');
    db.tables.global_blocklist[0].resubscribed_at = ago(1);
    assert.strictEqual((await askAsha('email', { enrolledAt: ago(1) })).ok, true);
  });

  await t('an opt-out still counts for a new record that only has the other address', async () => {
    db.tables.global_blocklist.push(block('asha@acme.test', 'email'));
    await recordContactEvent(clientStore(db), { workspaceId: WS, channel: 'email', kind: 'opt_out', email: 'asha@acme.test', at: ago(5), key: 'unsub1' });
    db.tables.leads = db.tables.leads.filter((l) => !l.id.startsWith('asha'));
    db.tables.leads.push(person('again', null, '+919000000001'));
    assert.strictEqual((await ask('whatsapp', { leadId: 'again', phone: '+919000000001' })).reason, 'opted_out');
  });

  await t('a bounce stops that email address only', async () => {
    db.tables.global_blocklist.push(block('asha@acme.test', 'email', 'hard_bounce'));
    assert.strictEqual((await askAsha('email')).reason, 'bad_address');
    assert.strictEqual((await askAsha('whatsapp')).ok, true);
  });

  await t('a blocked domain blocks every channel for people on it', async () => {
    db.tables.global_blocklist.push(block('acme.test', 'domain', 'manual'));
    assert.strictEqual((await askAsha('whatsapp')).reason, 'opted_out');
  });

  await t('a WhatsApp reply stops their other campaigns, not voice or ones with stop-on-reply off', async () => {
    const out = await recordContactEvent(clientStore(db), { workspaceId: WS, channel: 'whatsapp', kind: 'reply', phone: '+919000000001', leadId: 'asha2', campaignLeadId: 'wa-asha2', at: ago(5), key: 'r1' });
    assert.strictEqual(out.stopped, 1);
    assert.strictEqual(status('mail-asha'), 'replied');
    assert.strictEqual(status('wa-asha2'), 'sent', 'the one they answered is handled by the engine that got the reply');
    assert.strictEqual(status('keeps-asha'), 'pending');
    assert.strictEqual(status('voice-asha'), 'pending');
    assert.strictEqual(status('mail-dev'), 'pending');
    for (const c of ['email', 'whatsapp', 'voice']) assert.strictEqual((await askAsha(c)).reason, 'replied', c);
    assert.strictEqual((await askAsha('email', { stopOnReply: false })).ok, true);
    assert.strictEqual((await askAsha('email', { enrolledAt: ago(2) })).ok, true, 'added again after the reply');
  });

  await t('the same message recorded twice adds nothing', async () => {
    const e = { workspaceId: WS, channel: 'email', kind: 'reply', email: 'asha@acme.test', leadId: 'asha', at: ago(5), key: 'm1' };
    await recordContactEvent(clientStore(db), e);
    const n = db.tables.contact_events.length;
    await recordContactEvent(clientStore(db), e);
    assert.strictEqual(db.tables.contact_events.length, n);
  });

  await t('an old reply synced late does not stop a campaign they joined after it', async () => {
    await recordContactEvent(clientStore(db), { workspaceId: WS, channel: 'email', kind: 'reply', email: 'dev@dev.test', leadId: 'dev', at: ago(5000), key: 'old' });
    assert.strictEqual(status('mail-dev'), 'pending');
    assert.strictEqual((await ask('email', { leadId: 'dev', email: 'dev@dev.test' })).ok, true);
  });

  await t('an office number: a reply stops everyone on it, an opt-out does not take their email', async () => {
    await recordContactEvent(clientStore(db), { workspaceId: WS, channel: 'email', kind: 'reply', email: 'ben@office.test', leadId: 'ben', at: ago(5), key: 'r2' });
    assert.strictEqual(status('mail-cara'), 'replied');
    db = world();
    db.tables.global_blocklist.push(block('+919000000009', 'phone'));
    await recordContactEvent(clientStore(db), { workspaceId: WS, channel: 'whatsapp', kind: 'opt_out', phone: '+919000000009', leadId: 'ben', at: ago(5), key: 'stop2' });
    const cara = { leadId: 'cara', email: 'cara@office.test', phone: '+919000000009' };
    assert.strictEqual((await ask('whatsapp', cara)).reason, 'opted_out', 'nothing more to that number');
    assert.strictEqual((await ask('email', cara)).ok, true);
    assert.strictEqual(status('mail-cara'), 'pending');
  });

  await t("one person's email unsubscribe leaves a colleague on the same number alone", async () => {
    db.tables.global_blocklist.push(block('ben@office.test', 'email'));
    await recordContactEvent(clientStore(db), { workspaceId: WS, channel: 'email', kind: 'opt_out', email: 'ben@office.test', leadId: 'ben', at: ago(5), key: 'u2' });
    assert.strictEqual((await ask('email', { leadId: 'cara', email: 'cara@office.test' })).ok, true);
    assert.strictEqual(status('mail-ben'), 'unsubscribed');
    assert.strictEqual(status('mail-cara'), 'pending');
  });

  await t('a teammate taking over a WhatsApp chat pauses email too, until released or expired', async () => {
    db.tables.contact_holds.push({ workspace_id: WS, channel: 'whatsapp', contact: '+919000000001', until: ahead(600), released_at: null });
    const held = await askAsha('email');
    assert.strictEqual(held.reason, 'hold');
    assert.strictEqual(held.until, ahead(600));
    db.tables.contact_holds[0].until = ago(1);
    assert.strictEqual((await askAsha('email')).ok, true);
    Object.assign(db.tables.contact_holds[0], { until: null, released_at: ago(1) });
    assert.strictEqual((await askAsha('email')).ok, true);
  });

  await t('outreach: a paused lead, one message a day, WhatsApp only while the email is unopened', async () => {
    db.tables.outreaches = [{ id: 'o1', workspace_id: WS, status: 'active', rules: { daily_limit: 1, whatsapp_if_email_unopened: true } }];
    db.tables.outreach_leads = [{ workspace_id: WS, outreach_id: 'o1', lead_id: 'asha', paused: false }];
    db.tables.campaigns.push(campaign('o-mail', { outreach_id: 'o1' }));
    db.tables.campaign_leads.push(enrolment('o-asha', 'o-mail', 'asha'));
    db.tables.messages = [];
    db.tables.email_tracking_events = [];
    const o = { outreachId: 'o1', timezone: 'UTC' };
    assert.strictEqual((await askAsha('whatsapp', o)).ok, true);
    db.tables.messages.push({ id: 'm1', workspace_id: WS, lead_id: 'asha', direction: 'outbound', received_at: ago(60), sent_by_user_id: null });
    const limited = await askAsha('whatsapp', o);
    assert.strictEqual(limited.reason, 'daily_limit');
    assert.strictEqual(limited.until, '2026-12-17T00:01:00.000Z');
    db.tables.messages[0].received_at = ago(24 * 60);
    assert.strictEqual((await askAsha('whatsapp', o)).ok, true, "yesterday's doesn't count");
    db.tables.email_tracking_events.push({ id: 'e1', campaign_lead_id: 'o-asha', event_type: 'open', is_bot: false });
    assert.strictEqual((await askAsha('whatsapp', o)).reason, 'not_needed');
    assert.strictEqual((await askAsha('email', o)).ok, true);
    db.tables.outreach_leads[0].paused = true;
    assert.strictEqual((await askAsha('email', o)).reason, 'paused');
  });

  await t('before the database scripts run, the blocklist and holds still work', async () => {
    const real = clientStore(db);
    const missing = ['contact_events', 'outreaches', 'outreach_leads'];
    const guard = (table) => { if (missing.includes(table)) throw Object.assign(new Error(`Could not find the table 'public.${table}' in the schema cache`), { code: 'PGRST205' }); };
    const store = { select: async (tb, ...a) => (guard(tb), real.select(tb, ...a)), insert: async (tb, ...a) => (guard(tb), real.insert(tb, ...a)), update: real.update };
    db.tables.global_blocklist.push(block('asha@acme.test', 'email'));
    assert.strictEqual((await mayContact(store, { workspaceId: WS, channel: 'whatsapp', leadId: 'asha', enrolledAt: ago(10), outreachId: 'o1', now: NOW })).reason, 'opted_out');
    assert.strictEqual((await mayContact(store, { workspaceId: WS, channel: 'whatsapp', leadId: 'dev', enrolledAt: ago(10), outreachId: 'o1', now: NOW })).ok, true);
    await recordContactEvent(store, { workspaceId: WS, channel: 'email', kind: 'reply', email: 'dev@dev.test', leadId: 'dev', at: ago(5) });
    assert.strictEqual(status('mail-dev'), 'replied', 'campaigns still stop');
  });

  await t('if the database cannot be read, the answer is an error, never yes', async () => {
    const store = { select: async () => { throw new Error('connection reset'); }, insert: noop, update: noop };
    await assert.rejects(() => mayContact(store, { workspaceId: WS, channel: 'email', leadId: 'dev', now: NOW }), /connection reset/);
  });

  await t('the list preview counts blocked, replied and shared numbers', async () => {
    db.tables.global_blocklist.push(block('dev@dev.test', 'email'));
    db.tables.campaign_leads.find((r) => r.id === 'mail-asha').status = 'replied';
    const out = await screenLeads(clientStore(db), WS, db.tables.leads);
    assert.deepStrictEqual([...out.blocked], ['dev']);
    assert.deepStrictEqual([...out.replied], ['asha']);
    assert.deepStrictEqual([...out.sharedPhones], ['+919000000009']);
  });

  await t('away and greeting messages are not a reply; a person saying similar words later is', async () => {
    assert.strictEqual(isAutomaticMessage('Thank you for contacting Acme! We will get back to you soon.', 3), true);
    assert.strictEqual(isAutomaticMessage('This is an automated reply.', 4000), true);
    assert.strictEqual(isAutomaticMessage("Thanks for your message, we'll get back to you next week", 3600), false);
    assert.strictEqual(isAutomaticMessage('Yes, send me the price', 5), false);
    assert.strictEqual(isAutomaticMessage('Thank you for contacting us', null), false);
    assert.strictEqual(isNotAReply('reaction'), true);
    assert.strictEqual(isNotAReply('text'), false);
  });

  // the real email dispatcher, with a transport that only notes what it would have sent
  const dispatcherWorld = (events = [], holds = []) => createFakeSupabase({
    campaigns: [{
      id: 'c1', workspace_id: WS, name: 'Test', status: 'active', channel: 'email', stop_on_reply: true, timezone: 'UTC',
      send_days: ['mon', 'tue', 'wed', 'thu', 'fri'], send_window_start: '08:00', send_window_end: '18:00',
      enable_esp_matching: false, min_delay_seconds: 60, max_delay_seconds: 120, track_opens: false, track_clicks: false, text_only: true,
    }],
    campaign_steps: [{ id: 's1', campaign_id: 'c1', step_order: 1, schedule_mode: 'relative', delay_days: 0, variants: [{ id: 'v1', subject: 'Hello', body: 'Hi there', weight: 100 }] }],
    campaign_accounts: [{ campaign_id: 'c1', email_account_id: 'i1' }],
    email_accounts: [{ id: 'i1', workspace_id: WS, email: 'me@sender.test', provider: 'smtp', auth_type: 'smtp', smtp_host: 'smtp.sender.test', smtp_port: 465, imap_host: 'imap.sender.test', imap_port: 993, credentials_encrypted: 'enc', is_active: true, status: 'active', connection_status: 'connected', daily_send_limit: 50, emails_sent_today: 0, min_wait_minutes: 1, last_sent_at: ago(60), slow_ramp_enabled: false }],
    campaign_subsequences: [],
    leads: [person('asha', 'asha@acme.test', '+919000000001', { first_name: 'Asha', verification_status: 'valid' })],
    campaign_leads: [enrolment('cl1', 'c1', 'asha', { next_send_at: ago(5), created_at: ago(100) })],
    workspaces: [{ id: WS, physical_address: '1 Main St' }],
    messages: [], global_blocklist: [], contact_events: events, contact_holds: holds,
  });
  const pass = async () => {
    const sends = [];
    const res = await runDispatchPass(WS, { nowOverride: NOW, dryRunTransport: async (ctx) => { sends.push(ctx.to); return { messageId: '<m1@x>', threadId: 't1' }; } });
    return { res, sends };
  };
  const event = (kind) => ({ workspace_id: WS, event_key: 'k', address: '+919000000001', channel: 'whatsapp', kind, occurred_at: ago(20) });

  await t('dispatcher: sends when nothing stops it', async () => {
    db = dispatcherWorld();
    const { sends, res } = await pass();
    assert.deepStrictEqual(sends, ['asha@acme.test'], JSON.stringify(res.details));
  });
  await t('dispatcher: a WhatsApp reply stops the email follow-up', async () => {
    db = dispatcherWorld([event('reply')]);
    const { sends } = await pass();
    assert.strictEqual(sends.length, 0);
    assert.strictEqual(status('cl1'), 'replied');
  });
  await t('dispatcher: a WhatsApp takeover delays the email, it does not drop it', async () => {
    db = dispatcherWorld([], [{ workspace_id: WS, channel: 'whatsapp', contact: '+919000000001', until: ahead(600), released_at: null }]);
    const { sends } = await pass();
    assert.strictEqual(sends.length, 0);
    const row = db.tables.campaign_leads[0];
    assert.deepStrictEqual([row.status, row.next_send_at], ['pending', ahead(600)]);
  });
  await t('dispatcher: when the check fails, nothing is sent', async () => {
    db = dispatcherWorld();
    const from = db.from;
    db.from = (table) => { if (table === 'contact_holds') throw new Error('connection reset'); return from(table); };
    const { sends } = await pass();
    assert.strictEqual(sends.length, 0);
    assert.strictEqual(status('cl1'), 'pending');
  });

  console.log(`\n${passed} stop rule checks passed`);
})().catch((e) => { console.error(e); process.exit(1); });
