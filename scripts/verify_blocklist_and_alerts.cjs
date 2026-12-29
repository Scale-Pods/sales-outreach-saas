/**
 * Blocklist and alert checks:
 *  - blocking an address again after a re-subscribe really blocks it
 *  - an unreadable blocklist stops a send instead of counting as "not blocked"
 *  - an unsubscribe that couldn't be saved is an error, not a success page
 *  - alerts recover on a database without notification_deliveries.updated_at, and old ones never go out
 *  - the copy check and the assistant's lead search read the columns that exist
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_blocklist_and_alerts.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
const root = path.resolve(__dirname, '..');
let db;
const adminFile = require.resolve(path.join(root, 'lib/email/supabase/admin.ts'));
require.cache[adminFile] = { id: adminFile, filename: adminFile, loaded: true, exports: { createAdminClient: () => db } };

const { isEmailSuppressed, recordWorkspaceUnsubscribe } = require(path.join(root, 'lib/email/suppression.ts'));
const { enforceCampaignAutoSuppression } = require(path.join(root, 'lib/email/reply-suppression.ts'));
const { recoverStuckNotificationDeliveries, classifyStaleDeliveryRecovery, resolveAlertTimezone } = require(path.join(root, 'lib/email/reply-notifications.ts'));
const { isMissingColumn } = require(path.join(root, 'lib/email/missing-column.ts'));
const { stepCopyText } = require(path.join(root, 'lib/email/deliverability-agent.ts'));
const { withLatestCrmStatus } = require(path.join(root, 'lib/email/ai-cross-channel-tools.ts'));

const WS = 'ws1';
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const HOUR = 3_600_000;
/** Makes every call on one table answer with an error. */
const broken = (client, table, error) => {
  const from = client.from;
  client.from = (name) => {
    if (name !== table) return from(name);
    const b = from(name);
    b.then = (resolve) => resolve({ data: null, error });
    return b;
  };
  return client;
};
/** A database whose table has no such column, answering the way Supabase's API does. */
const withoutColumn = (client, table, column) => {
  const from = client.from;
  client.from = (name) => {
    const b = from(name);
    if (name !== table) return b;
    let error = null;
    const wrap = (method, bad, code) => {
      const orig = b[method];
      b[method] = (...a) => { if (bad(...a)) error = { code, message: `${column} does not exist` }; return orig(...a); };
    };
    wrap('lte', (c) => c === column, '42703');
    wrap('update', (p) => column in p, 'PGRST204');
    const then = b.then;
    b.then = (resolve, reject) => (error ? resolve({ data: null, error }) : then(resolve, reject));
    return b;
  };
  return client;
};

let ok = 0;
const real = { log: console.log, warn: console.warn, error: console.error, info: console.info };
const t = async (name, fn) => {
  console.warn = console.error = console.log = console.info = () => {};
  try { await fn(); } finally { Object.assign(console, real); }
  ok++; console.log('ok', name);
};

(async () => {
  await t('asking to stop after an earlier re-subscribe blocks the address again', async () => {
    db = createFakeSupabase({
      global_blocklist: [{ id: 'b1', workspace_id: WS, value: 'sam@prospect.com', type: 'email', reason: 'unsubscribed', resubscribed_at: ago(48 * HOUR) }],
      campaigns: [{ id: 'c1', workspace_id: WS }],
      campaign_leads: [{ id: 'cl1', workspace_id: WS, campaign_id: 'c1', lead_id: 'l1', status: 'replied' }],
    });
    assert.strictEqual(await isEmailSuppressed(db, WS, 'sam@prospect.com'), null, 're-subscribed');
    await enforceCampaignAutoSuppression({ workspaceId: WS, campaignId: 'c1', campaignLeadId: 'cl1', prospectEmail: 'sam@prospect.com', crmIntent: 'unsubscribe', isUnsubscribeIntent: true, confidence: 0.99, inboundBody: 'Please unsubscribe me', isAutoReplyProb: 0, isHeaderAutoReply: false, nowIso: new Date().toISOString() });
    assert.ok(await isEmailSuppressed(db, WS, 'sam@prospect.com'));
  });

  await t('an unreadable blocklist is an error right before a send', async () => {
    const down = broken(createFakeSupabase({}), 'global_blocklist', { code: '57014', message: 'timeout' });
    await assert.rejects(isEmailSuppressed(down, WS, 'sam@prospect.com', { strict: true }), /blocklist/);
  });

  await t('an unsubscribe that was not saved is an error', async () => {
    const down = broken(createFakeSupabase({}), 'global_blocklist', { code: '57014', message: 'timeout' });
    await assert.rejects(recordWorkspaceUnsubscribe(down, { workspaceId: WS, email: 'sam@prospect.com' }));
  });

  await t('both ways of saying "no such column" are recognised', () => {
    assert.ok(isMissingColumn({ code: '42703' }) && isMissingColumn({ code: 'PGRST204' }));
    assert.ok(!isMissingColumn({ code: '23505' }) && !isMissingColumn(null));
  });

  await t('stuck alerts recover without updated_at; days-old ones are never sent', async () => {
    db = withoutColumn(createFakeSupabase({
      notification_deliveries: [
        { id: 'old', status: 'queued', attempts: 0, created_at: ago(200 * HOUR) },
        { id: 'fresh', status: 'queued', attempts: 0, created_at: ago(HOUR) },
        { id: 'maybe-sent', status: 'queued', attempts: 1, created_at: ago(HOUR) },
        { id: 'new', status: 'queued', attempts: 0, created_at: ago(1000) },
      ],
    }), 'notification_deliveries', 'updated_at');
    const res = await recoverStuckNotificationDeliveries(db);
    assert.deepStrictEqual(res, { recoveredRetryable: 1, recoveredAmbiguous: 2 });
    assert.deepStrictEqual(db.tables.notification_deliveries.map((r) => r.status), ['ambiguous', 'failed', 'ambiguous', 'queued']);
    assert.strictEqual(classifyStaleDeliveryRecovery({ status: 'sending', attempts: 0 }).nextStatus, 'failed');
  });

  await t('alert times use the campaign, then the owner, then the newest campaign', async () => {
    db = createFakeSupabase({
      workspaces: [{ id: WS, owner_id: 'u1' }],
      user_profiles: [{ id: 'p1', user_id: 'u1', default_timezone: 'Asia/Kolkata' }],
      campaigns: [{ id: 'c1', workspace_id: WS, timezone: 'Asia/Dubai', created_at: ago(HOUR) }],
    });
    assert.strictEqual(await resolveAlertTimezone(db, WS, 'Europe/London'), 'Europe/London');
    assert.strictEqual(await resolveAlertTimezone(db, WS), 'Asia/Kolkata');
    db.tables.user_profiles = [];
    assert.strictEqual(await resolveAlertTimezone(db, WS), 'Asia/Dubai');
  });

  await t('the copy check reads every variant, and a lead shows its latest CRM stage', () => {
    assert.match(stepCopyText({ variants: [{ subject: 'Hi', body: '<p>one</p>' }, { subject: 'Act now', body: 'two' }] }), /one[\s\S]*Act now two/);
    assert.strictEqual(stepCopyText({}), '');
    assert.strictEqual(withLatestCrmStatus({ id: 'l1', campaign_leads: [{ crm_status: 'lead', updated_at: '2026-12-01' }, { crm_status: 'won', updated_at: '2026-12-10' }] }).crm_status, 'won');
    assert.strictEqual(withLatestCrmStatus({ id: 'l1' }).crm_status, 'lead');
  });

  console.log(`\n${ok}/7 blocklist and alert checks passed`);
  process.exit(0);
})().catch((e) => { Object.assign(console, real); console.error('FAIL', e); process.exit(1); });
