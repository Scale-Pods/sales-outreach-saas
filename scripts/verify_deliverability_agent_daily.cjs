/**
 * Deliverability agent: SPF, DKIM, DMARC and blocklist checks, daily runs, Slack alerts.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_deliverability_agent_daily.cjs
 */
require('tsx/cjs');
delete process.env.OPENAI_API_KEY; // deterministic summary, no AI call
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'test-encryption-key-not-real';
process.env.APP_PUBLIC_URL = process.env.APP_PUBLIC_URL || 'https://app.example.test';
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');

let db;
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
const emails = [];
mock('lib/email/reply-notifications.ts', {
  sendViaWorkspaceInbox: async (p) => { emails.push(p); return { delivered: true }; },
});
mock('lib/email/ai-budget.ts', { emailLlmFetch: () => async () => { throw new Error('no AI in tests'); } });

const C = require(path.join(root, 'lib/email/deliverability-checks.ts'));
const S = require(path.join(root, 'lib/email/slack-alerts.ts'));
const A = require(path.join(root, 'lib/email/deliverability-agent.ts'));
const D = require(path.join(root, 'lib/email/deliverability-schedule.ts'));

let ok = 0;
const t = async (name, fn) => { await fn(); ok++; console.log('ok', name); };

// ---- fake DNS
const notFound = () => Object.assign(new Error('nf'), { code: 'ENOTFOUND' });
function fakeDns(zone) {
  return {
    resolveTxt: async (host) => {
      const v = zone.txt[host];
      if (v === 'timeout') throw Object.assign(new Error('t'), { code: 'ETIMEOUT' });
      if (!v) throw notFound();
      return v.map((s) => [s]);
    },
    resolve4: async (host) => {
      const v = (zone.a || {})[host];
      if (v === 'timeout') throw Object.assign(new Error('t'), { code: 'ETIMEOUT' });
      if (!v) throw notFound();
      return v;
    },
  };
}
const KEY = 'v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAx';
const healthyZone = (d) => ({
  [d]: ['v=spf1 include:_spf.google.com ~all', 'google-site-verification=abc'],
  [`_dmarc.${d}`]: ['v=DMARC1; p=none; rua=mailto:dmarc@' + d],
  [`google._domainkey.${d}`]: [KEY],
});

(async () => {
  // ---------------- SPF
  await t('SPF: missing is a warning, critical when DKIM is missing too', async () => {
    const a = C.analyzeSpf('acme.com', ['some=thing'], [], true);
    assert.equal(a.status, 'missing');
    assert.equal(a.findings[0].severity, 'warning');
    const b = C.analyzeSpf('acme.com', [], [], false);
    assert.equal(b.findings[0].severity, 'critical');
    assert.match(b.findings[0].description, /no DKIM key/);
  });

  await t('SPF: two records, +all and too many lookups are critical; ?all and no all warn; ~all is fine', async () => {
    assert.equal(C.analyzeSpf('a.com', ['v=spf1 ~all', 'v=spf1 include:x.com ~all']).findings[0].severity, 'critical');
    const plusAll = C.analyzeSpf('a.com', ['v=spf1 include:_spf.google.com +all']);
    assert.equal(plusAll.findings[0].severity, 'critical');
    assert.match(plusAll.findings[0].title, /lets anyone send/);
    assert.equal(C.analyzeSpf('a.com', ['v=spf1 all']).findings[0].severity, 'critical');
    assert.equal(C.analyzeSpf('a.com', ['v=spf1 include:x.com ?all']).findings[0].severity, 'warning');
    assert.equal(C.analyzeSpf('a.com', ['v=spf1 include:x.com']).findings[0].severity, 'warning');
    assert.equal(C.analyzeSpf('a.com', ['v=spf1 redirect=_spf.a.com']).findings.length, 0);
    assert.deepEqual(C.analyzeSpf('a.com', ['v=spf1 include:x.com -all']).findings, []);
    const many = 'v=spf1 ' + Array.from({ length: 11 }, (_, i) => `include:s${i}.com`).join(' ') + ' ~all';
    const m = C.analyzeSpf('a.com', [many]);
    assert.ok(m.findings.some((f) => f.severity === 'critical' && /too many DNS lookups/.test(f.title)));
  });

  await t('SPF: flags a missing Google or Microsoft include for inboxes on that provider', async () => {
    const g = C.analyzeSpf('a.com', ['v=spf1 include:mailgun.org ~all'], [{ esp_type: 'google' }]);
    assert.equal(g.findings.length, 1);
    assert.match(g.findings[0].description, /_spf\.google\.com/);
    const ms = C.analyzeSpf('a.com', ['v=spf1 include:spf.protection.outlook.com -all'], [{ provider: 'microsoft' }]);
    assert.equal(ms.findings.length, 0);
    const other = C.analyzeSpf('a.com', ['v=spf1 include:mailgun.org ~all'], [{ esp_type: 'other' }]);
    assert.equal(other.findings.length, 0);
  });

  // ---------------- DMARC
  await t('DMARC: missing, duplicate and invalid policy warn; p=none is accepted', async () => {
    assert.equal(C.analyzeDmarc('a.com', []).status, 'missing');
    assert.match(C.analyzeDmarc('a.com', []).findings[0].description, /_dmarc\.a\.com/);
    assert.equal(C.analyzeDmarc('a.com', ['v=DMARC1; p=none', 'v=DMARC1; p=reject']).status, 'problem');
    assert.equal(C.analyzeDmarc('a.com', ['v=DMARC1; rua=mailto:x@a.com']).status, 'problem');
    assert.equal(C.analyzeDmarc('a.com', ['v=DMARC1; p=bogus']).status, 'problem');
    const okRes = C.analyzeDmarc('a.com', ['v=DMARC1; p=quarantine; pct=100']);
    assert.equal(okRes.status, 'ok');
    assert.equal(okRes.policy, 'quarantine');
    assert.equal(C.analyzeDmarc('a.com', ['v=DMARC1;p=none']).status, 'ok');
  });

  // ---------------- DKIM
  await t('DKIM: selectors try the inbox setting first, then the provider, and ignore unsafe names', async () => {
    const sel = C.dkimSelectorsFor([{ dkim_selector: 'Mailjet', esp_type: 'microsoft' }, { dkim_selector: 'bad selector!' }]);
    assert.deepEqual(sel.slice(0, 3), ['mailjet', 'selector1', 'selector2']);
    assert.ok(!sel.includes('bad selector!'));
    assert.equal(C.dkimSelectorsFor([{ esp_type: 'google' }])[0], 'google');
    assert.ok(C.isDkimKeyRecord(KEY));
    assert.ok(!C.isDkimKeyRecord('v=DKIM1; p='), 'a revoked key is not a key');
  });

  // ---------------- Blocklists
  await t('Blocklists: listing codes count, refusals and timeouts are "not checked", no answer is clean', async () => {
    const d = 'bad.com';
    const r = await C.checkDomainBlocklists(d, fakeDns({ txt: {}, a: {
      [`${d}.dbl.spamhaus.org`]: ['127.0.1.2'],
      [`${d}.multi.surbl.org`]: ['127.0.0.1'],
      [`${d}.multi.uribl.com`]: 'timeout',
    } }));
    assert.deepEqual(r.listedOn, ['Spamhaus DBL']);
    assert.deepEqual(r.unchecked, ['SURBL', 'URIBL']);
    const refused = await C.checkDomainBlocklists('x.com', fakeDns({ txt: {}, a: { 'x.com.dbl.spamhaus.org': ['127.255.255.254'] } }));
    assert.deepEqual(refused.listedOn, []);
    assert.deepEqual(refused.unchecked, ['Spamhaus DBL']);
    const surbl = await C.checkDomainBlocklists('y.com', fakeDns({ txt: {}, a: { 'y.com.multi.surbl.org': ['127.0.0.8'] } }));
    assert.deepEqual(surbl.listedOn, ['SURBL']);
    const clean = await C.checkDomainBlocklists('z.com', fakeDns({ txt: {}, a: {} }));
    assert.deepEqual(clean, { listedOn: [], unchecked: [] });
  });

  // ---------------- Whole domain
  await t('Domain check: a well set up domain has no findings', async () => {
    const r = await C.checkSendingDomain('good.com', [{ esp_type: 'google' }], fakeDns({ txt: healthyZone('good.com') }));
    assert.deepEqual(r.findings, []);
    assert.equal(r.spf, 'ok');
    assert.equal(r.dkim, 'ok');
    assert.equal(r.dkimSelector, 'google');
    assert.equal(r.dmarcPolicy, 'none');
    assert.ok(r.signalsChecked >= 6);
  });

  await t('Domain check: no SPF and no DKIM gives one critical finding, not two', async () => {
    const r = await C.checkSendingDomain('bare.com', [], fakeDns({ txt: { '_dmarc.bare.com': ['v=DMARC1; p=none'] } }));
    assert.equal(r.findings.length, 1);
    assert.equal(r.findings[0].severity, 'critical');
    assert.equal(r.dkim, 'missing');
  });

  await t('Domain check: DNS that times out reports nothing rather than a false alarm', async () => {
    const r = await C.checkSendingDomain('slow.com', [], fakeDns({ txt: { 'slow.com': 'timeout', '_dmarc.slow.com': 'timeout' } }));
    // DKIM selectors answer "not found", so DKIM reads missing; SPF unknown means no SPF/DKIM alarm.
    assert.equal(r.spf, 'unknown');
    assert.equal(r.dmarc, 'unknown');
    assert.ok(r.findings.every((f) => !/SPF|DMARC/.test(f.title)));
  });

  // ---------------- Slack
  await t('Slack URL: only https://hooks.slack.com webhook paths are accepted', async () => {
    assert.ok(S.validateSlackWebhookUrl('https://hooks.slack.com/services/T000/B000/XXXX').ok);
    assert.ok(S.validateSlackWebhookUrl(' https://hooks.slack.com/workflows/T0/A0/123/abc ').ok);
    for (const bad of [
      'http://hooks.slack.com/services/T/B/X',
      'https://hooks.slack.com.evil.com/services/T/B/X',
      'https://evil.com/hooks.slack.com/services/T/B/X',
      'https://user:pw@hooks.slack.com/services/T/B/X',
      'https://hooks.slack.com:8443/services/T/B/X',
      'https://hooks.slack.com/services/T/B/X?redirect=http://169.254.169.254',
      'https://hooks.slack.com/api/chat.postMessage',
      'https://hooks.slack.com/services/../../latest/meta-data',
      '',
      123,
    ]) {
      assert.equal(S.validateSlackWebhookUrl(bad).ok, false, `should refuse ${bad}`);
    }
  });

  await t('Slack URL: saved encrypted, never sent back, and removable', async () => {
    const p = S.parseSlackWebhookPatch({ slack_webhook_url: 'https://hooks.slack.com/services/T1/B1/abc' });
    assert.ok(p.ok);
    assert.match(p.value.slack_webhook_url, /^enc:gcm:/);
    assert.equal(S.decryptSlackWebhook(p.value.slack_webhook_url), 'https://hooks.slack.com/services/T1/B1/abc');
    assert.deepEqual(S.parseSlackWebhookPatch({}).value, {});
    assert.deepEqual(S.parseSlackWebhookPatch({ slack_webhook_url: '' }).value, { slack_webhook_url: null });
    assert.equal(S.parseSlackWebhookPatch({ slack_webhook_url: 'https://evil.com/x' }).ok, false);
    const row = S.publicAgentRow({ id: 'a', slack_webhook_url: p.value.slack_webhook_url });
    assert.equal(row.slack_webhook_url, undefined);
    assert.equal(row.slack_alerts_connected, true);
    assert.equal(S.publicAgentRow({ id: 'b', slack_webhook_url: null }).slack_alerts_connected, false);
    assert.equal(S.decryptSlackWebhook('enc:gcm:broken'), null);
  });

  await t('Slack post: no redirects followed, message text escaped', async () => {
    const calls = [];
    const res = await S.postSlackWebhook(
      'https://hooks.slack.com/services/T1/B1/abc',
      S.buildDeliverabilitySlackMessage({
        score: 40,
        critical: [{ title: '<b>x</b> & y', description: 'listed on <Spamhaus>' }],
        warningsCount: 2,
        reminder: false,
        reviewUrl: 'https://app.example.test/dashboard/email?tab=agents',
      }),
      async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200, text: async () => 'ok' }; }
    );
    assert.ok(res.ok);
    assert.equal(calls[0].url, 'https://hooks.slack.com/services/T1/B1/abc');
    assert.equal(calls[0].init.redirect, 'manual');
    const body = calls[0].init.body;
    assert.ok(body.includes('&lt;b&gt;x&lt;/b&gt; &amp; y'));
    assert.ok(!body.includes('<Spamhaus>'));
    const gone = await S.postSlackWebhook('https://hooks.slack.com/services/T1/B1/abc', {}, async () => ({ ok: false, status: 404, text: async () => 'no_service' }));
    assert.deepEqual(gone, { ok: false, status: 404, error: 'no_service' });
    const refused = await S.postSlackWebhook('https://evil.com/x', {}, async () => { throw new Error('must not call'); });
    assert.equal(refused.ok, false);
  });

  // ---------------- Full cycle with alerts
  const W = 'aaaaaaaa-1111-4111-8111-111111111111';
  const AG = 'bbbbbbbb-2222-4222-8222-222222222222';
  const slackEnc = S.parseSlackWebhookPatch({ slack_webhook_url: 'https://hooks.slack.com/services/T1/B1/abc' }).value.slack_webhook_url;
  const seed = () => ({
    workspace_agents: [{ id: AG, workspace_id: W, name: 'Deliverability Agent', agent_type: 'deliverability_agent', status: 'active', escalation_email: 'ops@acme.test', slack_webhook_url: slackEnc, created_at: '2026-01-01T00:00:00Z' }],
    email_accounts: [
      { id: 'acc1', workspace_id: W, email: 'sam@good.com', is_active: true, esp_type: 'google', connection_status: 'connected' },
      { id: 'acc2', workspace_id: W, email: 'ana@listed.com', is_active: true, esp_type: 'google', connection_status: 'connected' },
      { id: 'acc3', workspace_id: W, email: 'me@gmail.com', is_active: true, esp_type: 'other', connection_status: 'connected' },
    ],
    custom_tracking_domains: [{ id: 'td1', workspace_id: W, domain: 'track.listed.com', status: 'verified' }],
    campaigns: [], campaign_leads: [], campaign_steps: [],
    deliverability_cycles: [], deliverability_recommendations: [], reply_notification_logs: [],
  });
  const zone = {
    txt: { ...healthyZone('good.com'), ...healthyZone('listed.com') },
    a: { 'listed.com.dbl.spamhaus.org': ['127.0.1.2'], 'track.listed.com.multi.surbl.org': ['127.0.0.1'] },
  };
  const dnsAsked = [];
  const resolvers = fakeDns(zone);
  A.setDeliverabilityDnsResolvers({
    resolveTxt: (h) => { dnsAsked.push(h); return resolvers.resolveTxt(h); },
    resolve4: (h) => { dnsAsked.push(h); return resolvers.resolve4(h); },
  });
  const slackPosts = [];
  const realFetch = global.fetch;
  global.fetch = async (url, init) => { slackPosts.push({ url, body: JSON.parse(init.body), redirect: init.redirect }); return { ok: true, status: 200, text: async () => 'ok' }; };

  const RealDate = Date;
  const freeze = (iso) => {
    const fixed = RealDate.parse(iso);
    global.Date = class extends RealDate {
      constructor(...a) { super(...(a.length ? a : [fixed])); }
      static now() { return fixed; }
    };
  };

  await t('Cycle: checks each own domain once, skips gmail.com, finds the blocklisting and alerts by email and Slack', async () => {
    db = createFakeSupabase(seed(), {}, { unique: { reply_notification_logs: [['workspace_id', 'message_key']] } });
    freeze('2026-12-18T06:00:00Z');
    const res = await A.runDeliverabilityCycle(W, AG);
    assert.ok(!dnsAsked.some((h) => h.includes('gmail.com')), 'free-mail domains are not checked');
    assert.ok(dnsAsked.includes('_dmarc.good.com') && dnsAsked.includes('listed.com.dbl.spamhaus.org'));
    const recs = db.tables.deliverability_recommendations;
    assert.equal(recs.length, 1);
    assert.equal(recs[0].category, 'blacklist');
    assert.equal(recs[0].severity, 'critical');
    assert.match(recs[0].description, /Spamhaus DBL/);
    assert.match(res.cycle.summary_markdown, /Couldn't check SURBL/);
    assert.deepEqual(res.alerts.map((a) => `${a.channel}:${a.kind}:${a.status}`).sort(), ['email:new:sent', 'slack:new:sent']);
    assert.equal(emails.length, 1);
    assert.equal(emails[0].toEmail, 'ops@acme.test');
    assert.equal(slackPosts.length, 1);
    assert.equal(slackPosts[0].url, 'https://hooks.slack.com/services/T1/B1/abc');
    assert.equal(slackPosts[0].redirect, 'manual');
    assert.match(slackPosts[0].body.text, /Deliverability alert: 1 critical issue/);
    const logs = db.tables.reply_notification_logs;
    assert.ok(logs.every((l) => l.message_key && l.notify_email && l.workspace_id === W));
    assert.equal(logs.filter((l) => l.status === 'sent').length, 4); // new + today's slot, per channel
  });

  await t('Cycle: the same issue later that day sends nothing; next day sends one reminder', async () => {
    freeze('2026-12-18T15:00:00Z');
    const again = await A.runDeliverabilityCycle(W, AG);
    assert.deepEqual(again.alerts.map((a) => a.status), ['already_sent', 'already_sent']);
    assert.equal(emails.length, 1);
    assert.equal(slackPosts.length, 1);
    assert.equal(db.tables.deliverability_recommendations.filter((r) => r.status === 'open').length, 1, 'no duplicate card');

    freeze('2026-12-19T06:00:00Z');
    const next = await A.runDeliverabilityCycle(W, AG);
    assert.deepEqual(next.alerts.map((a) => `${a.kind}:${a.status}`), ['reminder:sent', 'reminder:sent']);
    assert.equal(slackPosts.length, 2);
    assert.match(slackPosts[1].body.text, /still open/);
    assert.match(emails[1].subject, /Reminder/);

    freeze('2026-12-19T09:00:00Z');
    const third = await A.runDeliverabilityCycle(W, AG);
    assert.deepEqual(third.alerts.map((a) => a.status), ['already_sent', 'already_sent']);
  });

  await t('Cycle: once delisted, the card closes and no alert goes out', async () => {
    delete zone.a['listed.com.dbl.spamhaus.org'];
    freeze('2026-12-20T06:00:00Z');
    const res = await A.runDeliverabilityCycle(W, AG);
    assert.deepEqual(res.alerts, []);
    assert.equal(db.tables.deliverability_recommendations.filter((r) => r.status === 'open').length, 0);
    assert.equal(res.cycle.health_score, 100);
  });

  await t('Cycle: a webhook Slack has removed is logged as failed and email still goes', async () => {
    zone.a['listed.com.dbl.spamhaus.org'] = ['127.0.1.2'];
    global.fetch = async () => ({ ok: false, status: 404, text: async () => 'no_service' });
    freeze('2026-12-21T06:00:00Z');
    const res = await A.runDeliverabilityCycle(W, AG);
    const byCh = Object.fromEntries(res.alerts.map((a) => [a.channel, a.status]));
    assert.deepEqual(byCh, { email: 'sent', slack: 'failed' });
    const failed = db.tables.reply_notification_logs.find((l) => l.notify_email === 'slack' && l.status === 'failed');
    assert.equal(failed.error_message, 'no_service');
  });

  global.fetch = realFetch;
  global.Date = RealDate;

  // ---------------- Daily schedule
  const lockCalls = [];
  const rpc = (locked = new Set()) => ({
    try_acquire_worker_lock: async ({ p_lock_key }) => {
      lockCalls.push(p_lock_key);
      if (locked.has(p_lock_key)) return { data: false, error: null };
      locked.add(p_lock_key);
      return { data: true, error: null };
    },
  });
  const NOW = RealDate.parse('2026-12-18T06:00:00Z');
  const ag = (id, ws) => ({ id, workspace_id: ws, agent_type: 'deliverability_agent', status: 'active', created_at: `2026-01-0${id.slice(-1)}T00:00:00Z` });

  await t('Daily: runs agents not checked in 22 hours, skips recent ones and workspaces with no inboxes, two per scan', async () => {
    db = createFakeSupabase({
      workspace_agents: [ag('ag1', 'w1'), ag('ag2', 'w2'), ag('ag3', 'w3'), ag('ag4', 'w4'), ag('ag5', 'w5'),
        { ...ag('ag6', 'w1'), status: 'paused' }, { ...ag('ag7', 'w1'), agent_type: 'reply_agent' }],
      deliverability_cycles: [
        { id: 'c1', agent_id: 'ag1', created_at: new RealDate(NOW - 5 * 3600_000).toISOString() },
        { id: 'c2', agent_id: 'ag2', created_at: new RealDate(NOW - 30 * 3600_000).toISOString() },
      ],
      email_accounts: [{ id: 'e2', workspace_id: 'w2' }, { id: 'e4', workspace_id: 'w4' }, { id: 'e5', workspace_id: 'w5' }],
    }, rpc());
    const ran = [];
    const res = await D.runDueDeliverabilityChecks(db, { now: NOW, run: async (ws, id) => { ran.push(id); return { cycle: { health_score: 90 } }; } });
    assert.deepEqual(ran, ['ag2', 'ag4']);
    assert.equal(res.skippedNoInboxes, 1); // ag3
    assert.ok(lockCalls.includes('deliverability-daily-scan'));
    assert.ok(lockCalls.includes('deliverability-daily:ag2'));
  });

  await t('Daily: another server holding the scan lock means no work; a failing run is reported, not thrown', async () => {
    db = createFakeSupabase({ workspace_agents: [ag('ag1', 'w1')], deliverability_cycles: [], email_accounts: [{ id: 'e', workspace_id: 'w1' }] },
      rpc(new Set(['deliverability-daily-scan'])));
    let called = false;
    const res = await D.runDueDeliverabilityChecks(db, { now: NOW, run: async () => { called = true; return { cycle: {} }; } });
    assert.equal(res.scanned, false);
    assert.equal(called, false);

    db = createFakeSupabase({ workspace_agents: [ag('ag1', 'w1')], deliverability_cycles: [], email_accounts: [{ id: 'e', workspace_id: 'w1' }] }, rpc());
    const res2 = await D.runDueDeliverabilityChecks(db, { now: NOW, run: async () => { throw new Error('dns down'); } });
    assert.deepEqual(res2.ran, [{ agentId: 'ag1', workspaceId: 'w1', error: 'dns down' }]);
  });

  await t('Daily: an agent already running on another server is skipped', async () => {
    db = createFakeSupabase({ workspace_agents: [ag('ag1', 'w1')], deliverability_cycles: [], email_accounts: [{ id: 'e', workspace_id: 'w1' }] },
      rpc(new Set(['deliverability-daily:ag1'])));
    let called = false;
    const res = await D.runDueDeliverabilityChecks(db, { now: NOW, run: async () => { called = true; return { cycle: {} }; } });
    assert.equal(called, false);
    assert.equal(res.due, 1);
  });

  // ---------------- Settings API
  let routeDb;
  mock('lib/email/supabase/server.ts', { getSessionUser: async () => ({ supabase: routeDb, user: { id: 'u1' } }) });
  mock('lib/email/workspace.ts', {
    getActiveWorkspace: async () => ({ id: W }),
    requireWorkspaceRole: async () => ({ authorized: true }),
    handleWorkspaceError: () => null,
  });
  const { PATCH, GET } = require(path.join(root, 'app/api/email/agents/[id]/route.ts'));
  const patch = async (body) => {
    const req = new Request('http://localhost/api/email/agents/' + AG, { method: 'PATCH', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
    const res = await PATCH(req, { params: Promise.resolve({ id: AG }) });
    return { status: res.status, json: await res.json() };
  };
  const delivAgent = { id: AG, workspace_id: W, name: 'Deliverability Agent', agent_type: 'deliverability_agent', status: 'active', mode: 'review', campaign_scope: 'all', campaign_ids: [], escalation_email: null, slack_webhook_url: null };

  await t('Settings: a Slack link is saved encrypted and never returned; a bad link is refused; it can be removed', async () => {
    routeDb = createFakeSupabase({ workspace_agents: [{ ...delivAgent }] });
    let r = await patch({ slack_webhook_url: 'https://hooks.slack.com/services/T9/B9/zzz', escalation_email: 'ops@acme.test' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const stored = routeDb.tables.workspace_agents[0].slack_webhook_url;
    assert.match(stored, /^enc:gcm:/);
    assert.ok(!JSON.stringify(r.json).includes('hooks.slack.com'));
    assert.ok(!JSON.stringify(r.json).includes('enc:gcm'));
    assert.equal(r.json.agent.slack_alerts_connected, true);

    r = await patch({ slack_webhook_url: 'https://evil.example/services/x' });
    assert.equal(r.status, 400);
    assert.equal(routeDb.tables.workspace_agents[0].slack_webhook_url, stored);

    r = await patch({ name: 'Renamed' });
    assert.equal(routeDb.tables.workspace_agents[0].slack_webhook_url, stored, 'leaving it out keeps it');

    r = await patch({ slack_webhook_url: null });
    assert.equal(routeDb.tables.workspace_agents[0].slack_webhook_url, null);
    assert.equal(r.json.agent.slack_alerts_connected, false);
  });

  await t('Settings: before the database update the rest saves and the page is told about Slack', async () => {
    const inner = createFakeSupabase({ workspace_agents: [{ ...delivAgent }] });
    routeDb = {
      ...inner,
      from(name) {
        const b = inner.from(name);
        const update = b.update.bind(b);
        b.update = (payload) => {
          if ('slack_webhook_url' in payload) {
            const fail = { data: null, error: { code: 'PGRST204', message: "Could not find the 'slack_webhook_url' column" } };
            const chain = new Proxy({}, { get: (_t, prop) => (prop === 'then' ? (res) => res(fail) : () => chain) });
            return chain;
          }
          return update(payload);
        };
        return b;
      },
    };
    const r = await patch({ escalation_email: 'ops@acme.test', slack_webhook_url: 'https://hooks.slack.com/services/T9/B9/zzz' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(inner.tables.workspace_agents[0].escalation_email, 'ops@acme.test');
    assert.equal(r.json.warning, 'Saved, except the Slack alert link: that needs a database update first.');
  });

  await t('Settings: the agent page never gets the stored link', async () => {
    routeDb = createFakeSupabase({ workspace_agents: [{ ...delivAgent, slack_webhook_url: slackEnc }], agent_knowledge_files: [], agent_runs: [], deliverability_cycles: [], deliverability_recommendations: [], email_accounts: [], campaign_leads: [], leads: [] });
    const res = await GET(new Request('http://localhost/api/email/agents/' + AG), { params: Promise.resolve({ id: AG }) });
    const json = await res.json();
    assert.equal(res.status, 200, JSON.stringify(json));
    assert.ok(!JSON.stringify(json).includes('enc:gcm'));
    assert.equal(json.agent.slack_alerts_connected, true);
  });

  console.log(`\n${ok} checks passed`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
