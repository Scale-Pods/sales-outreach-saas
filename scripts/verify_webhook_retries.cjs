/**
 * Webhook retries that survive failures (lib/email/supabase-webhooks.ts, migration 072).
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_webhook_retries.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');

let db;
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports: { ...(require.cache[file]?.exports || {}), ...exports } };
};
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
mock('lib/email/ssrf.ts', { validateWebhookUrl: async (url) => (url.includes('blocked') ? { safe: false, error: 'private address' } : { safe: true }) });
mock('lib/email/reply-notifications.ts', { notifyWebhookAutoPaused: async () => {} });

const W = require(path.join(root, 'lib/email/supabase-webhooks.ts'));

// Scripted receiver: each call takes the next answer.
let answers = [];
const sent = [];
global.fetch = async (url, init) => {
  sent.push({ url, headers: init.headers, body: init.body });
  const a = answers.shift() ?? 200;
  if (a === 'timeout') { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
  if (a === 'down') throw new Error('connect ECONNREFUSED');
  return new Response('ok', { status: a });
};

const WS = 'ws1';
const hook = { id: 'h1', workspace_id: WS, name: 'CRM', url: 'https://crm.example.com/hook', secret: 's3cret', events: ['*'], is_active: true, created_at: '2026-12-01T00:00:00Z' };
let clock = new Date('2026-12-18T08:00:00Z');
const now = () => clock;
const advance = (ms) => { clock = new Date(clock.getTime() + ms); };
const fresh = () => {
  db = createFakeSupabase({ webhooks: [{ ...hook }], webhook_deliveries: [] });
  answers = [];
  sent.length = 0;
  clock = new Date('2026-12-18T08:00:00Z');
};
const rows = () => db.tables.webhook_deliveries;

let ok = 0;
const t = async (name, fn) => { await fn(); ok++; console.log('ok', name); };

(async () => {
  await t('which failures are tried again', () => {
    assert.strictEqual(W.isRetryableWebhookFailure(0, 'timed out'), true);
    for (const s of [500, 502, 503, 408, 425, 429]) assert.strictEqual(W.isRetryableWebhookFailure(s, ''), true, String(s));
    for (const s of [400, 401, 403, 404, 410, 422, 301]) assert.strictEqual(W.isRetryableWebhookFailure(s, ''), false, String(s));
    assert.strictEqual(W.isRetryableWebhookFailure(400, 'SSRF_BLOCKED: x'), false);
  });

  await t('backoff: 1 min, 5 min, 30 min, 2 h, 6 h, then stop', () => {
    const base = new Date('2026-12-18T00:00:00Z');
    const mins = [1, 2, 3, 4, 5].map((a) => (Date.parse(W.nextWebhookRetryAt(a, base)) - base.getTime()) / 60000);
    assert.deepStrictEqual(mins, [1, 5, 30, 120, 360]);
    assert.strictEqual(W.nextWebhookRetryAt(6, base), null);
    assert.strictEqual(W.MAX_WEBHOOK_ATTEMPTS, 6);
  });

  await t('a delivery that works schedules nothing and carries an event id', async () => {
    fresh();
    const r = await W.deliverWebhook(hook, 'email.replied', { lead: 'a' }, { now });
    assert.strictEqual(r.success, true);
    assert.strictEqual(rows().length, 1);
    assert.strictEqual(rows()[0].next_retry_at, null);
    assert.strictEqual(rows()[0].attempt, 1);
    assert.ok(rows()[0].event_id);
    assert.strictEqual(sent[0].headers['X-Scalepods-Event-Id'], rows()[0].event_id);
    assert.strictEqual(JSON.parse(sent[0].body).id, rows()[0].event_id);
  });

  await t('a 503 is tried again until it works, with the same body and event id', async () => {
    fresh();
    answers = [503, 'timeout', 200];
    const first = await W.deliverWebhook(hook, 'email.replied', { lead: 'a' }, { now });
    assert.strictEqual(first.success, false);
    assert.strictEqual(rows()[0].retry_state, 'scheduled');
    assert.strictEqual(rows()[0].next_retry_at, new Date(clock.getTime() + 60_000).toISOString());

    // Not due yet: nothing is sent.
    let pass = await W.retryDueWebhookDeliveries({ now });
    assert.strictEqual(pass.retried, 0);
    assert.strictEqual(sent.length, 1);

    advance(61_000);
    pass = await W.retryDueWebhookDeliveries({ now });
    assert.deepStrictEqual([pass.retried, pass.delivered, pass.failed], [1, 0, 1]);
    assert.strictEqual(rows()[0].retry_state, 'retried');
    assert.strictEqual(rows()[0].next_retry_at, null);
    assert.strictEqual(rows()[1].attempt, 2);
    assert.strictEqual(rows()[1].retry_state, 'scheduled', 'the timeout is tried again too');

    advance(5 * 60_000 + 1000);
    pass = await W.retryDueWebhookDeliveries({ now });
    assert.strictEqual(pass.delivered, 1);
    assert.strictEqual(rows()[2].attempt, 3);
    assert.strictEqual(rows()[2].next_retry_at, null);
    assert.strictEqual(sent.length, 3);
    assert.ok(sent.every((s) => s.body === sent[0].body), 'every attempt sends the same body');
    assert.ok(sent.every((s) => s.headers['X-Scalepods-Event-Id'] === rows()[0].event_id), 'same event id');
    assert.deepStrictEqual(sent.map((s) => s.headers['X-Scalepods-Attempt']), ['1', '2', '3']);
    assert.ok(new Set(rows().map((r) => r.event_id)).size === 1);
  });

  await t('after 6 attempts it stops and says so', async () => {
    fresh();
    answers = [500, 500, 500, 500, 500, 500, 500];
    await W.deliverWebhook(hook, 'email.bounced', {}, { now });
    for (let i = 0; i < 8; i++) {
      advance(7 * 60 * 60_000);
      await W.retryDueWebhookDeliveries({ now });
    }
    assert.strictEqual(sent.length, 6);
    const last = rows()[rows().length - 1];
    assert.strictEqual(last.attempt, 6);
    assert.strictEqual(last.retry_state, 'gave_up');
    assert.strictEqual(last.next_retry_at, null);
    assert.ok(rows().every((r) => r.next_retry_at === null), 'nothing left scheduled');
  });

  await t('a 404 or a blocked address is not tried again; a test ping never is', async () => {
    fresh();
    answers = [404];
    await W.deliverWebhook(hook, 'email.replied', {}, { now });
    assert.strictEqual(rows()[0].next_retry_at, null);
    await W.deliverWebhook({ ...hook, url: 'https://blocked.internal/x' }, 'email.replied', {}, { now });
    assert.strictEqual(rows()[1].next_retry_at, null);
    assert.match(rows()[1].response_body, /^SSRF_BLOCKED/);
    answers = [500];
    await W.deliverWebhook(hook, 'ping', { test: true }, { now, retry: false });
    assert.strictEqual(rows()[2].next_retry_at, null);
    assert.strictEqual(rows()[2].retry_state, null);
  });

  await t('a webhook switched off or deleted gets no more tries', async () => {
    fresh();
    answers = [500];
    await W.deliverWebhook(hook, 'email.replied', {}, { now });
    db.tables.webhooks[0].is_active = false;
    advance(2 * 60_000);
    const pass = await W.retryDueWebhookDeliveries({ now });
    assert.strictEqual(pass.gaveUp, 1);
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(rows()[0].retry_state, 'gave_up');
    assert.strictEqual(rows()[0].next_retry_at, null);
  });

  await t('two workers can\'t send the same retry', async () => {
    fresh();
    answers = [500, 200, 200];
    await W.deliverWebhook(hook, 'email.replied', {}, { now });
    advance(2 * 60_000);
    const [a, b] = await Promise.all([W.retryDueWebhookDeliveries({ now }), W.retryDueWebhookDeliveries({ now })]);
    assert.strictEqual(a.retried + b.retried, 1);
    assert.strictEqual(sent.length, 2);
  });

  await t('a retry whose worker stopped midway is due again after the lease', async () => {
    fresh();
    answers = [500, 200];
    await W.deliverWebhook(hook, 'email.replied', {}, { now });
    // Simulate a worker that claimed the row and died before sending.
    rows()[0].retry_state = 'retrying';
    rows()[0].next_retry_at = new Date(clock.getTime() + W.WEBHOOK_RETRY_LEASE_MS).toISOString();
    advance(2 * 60_000);
    assert.strictEqual((await W.retryDueWebhookDeliveries({ now })).retried, 0, 'still leased');
    advance(W.WEBHOOK_RETRY_LEASE_MS);
    const pass = await W.retryDueWebhookDeliveries({ now });
    assert.strictEqual(pass.delivered, 1);
    assert.strictEqual(sent.length, 2);
  });

  await t('dispatching an event to a failing receiver schedules its retry', async () => {
    fresh();
    answers = ['down'];
    const results = await W.dispatchWebhookEvent(WS, 'lead.status_changed', { status: 'interested' });
    assert.strictEqual(results[0].success, false);
    assert.ok(results[0].nextRetryAt);
    assert.strictEqual(rows()[0].retry_state, 'scheduled');
  });

  await t('before migration 072 deliveries are still logged and no retry is promised', async () => {
    fresh();
    const realFrom = db.from.bind(db);
    db.from = (name) => {
      const b = realFrom(name);
      if (name !== 'webhook_deliveries') return b;
      const insert = b.insert.bind(b);
      b.insert = (p) => (p && 'event_id' in p ? { select: () => ({ maybeSingle: async () => ({ data: null, error: { code: 'PGRST204', message: "Could not find the 'event_id' column" } }) }) } : insert(p));
      const select = b.select.bind(b);
      b.select = (cols, o) => (String(cols).includes('next_retry_at') ? { not: () => ({ lte: () => ({ order: () => ({ limit: async () => ({ data: null, error: { code: '42703', message: 'column webhook_deliveries.next_retry_at does not exist' } }) }) }) }) } : select(cols, o));
      return b;
    };
    answers = [500];
    const r = await W.deliverWebhook(hook, 'email.replied', {}, { now });
    assert.strictEqual(r.nextRetryAt, null);
    assert.strictEqual(rows().length, 1);
    assert.strictEqual(rows()[0].status_code, 500);
    assert.strictEqual(rows()[0].event_id, undefined);
    const pass = await W.retryDueWebhookDeliveries({ now });
    assert.strictEqual(pass.available, false);
  });

  console.log(`${ok}/11 webhook retry checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
