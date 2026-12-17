/**
 * Webhooks that keep failing for over a day are switched off once, with one alert.
 * Run: SUPABASE_URL=https://fake.supabase.co npx tsx scripts/verify_webhook_auto_pause.ts
 */
import assert from 'node:assert/strict';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
import {
  WEBHOOK_PAUSE_MIN_FAILURES,
  maybeAutoPauseWebhook,
  shouldAutoPauseWebhook,
  webhookHost,
} from '../lib/email/webhook-auto-pause';

const W = 'aaaaaaaa-1111-4111-8111-111111111111';
const OTHER = 'bbbbbbbb-2222-4222-8222-222222222222';
const NOW = Date.parse('2026-12-17T07:00:00Z');
const H = 60 * 60 * 1000;
const at = (ms: number) => new Date(NOW + ms).toISOString();

/** `count` deliveries for webhook `id`, newest first, evenly spread from `newestAgo` back to `oldestAgo`. */
function deliveries(id: string, count: number, newestAgo: number, oldestAgo: number, status: number | null = 429, ws = W) {
  const step = count > 1 ? (oldestAgo - newestAgo) / (count - 1) : 0;
  return Array.from({ length: count }, (_, i) => ({
    workspace_id: ws,
    webhook_id: id,
    status_code: status,
    delivered_at: at(-(newestAgo + step * i)),
  }));
}

async function main() {
  // 1. Pure rule
  const N = WEBHOOK_PAUSE_MIN_FAILURES;
  assert.equal(shouldAutoPauseWebhook(deliveries('h', N, 0, 30 * H), NOW), true, '20 failures over 30h pause');
  assert.equal(shouldAutoPauseWebhook(deliveries('h', N - 1, 0, 30 * H), NOW), false, '19 failures do not pause');
  assert.equal(shouldAutoPauseWebhook(deliveries('h', N, 0, 2 * H), NOW), false, 'a 2 hour outage does not pause');
  const withOneOk = deliveries('h', N, 0, 30 * H);
  withOneOk[7].status_code = 200;
  assert.equal(shouldAutoPauseWebhook(withOneOk, NOW), false, 'one success in the window resets the streak');
  assert.equal(shouldAutoPauseWebhook(deliveries('h', N, 0, 30 * H, null), NOW), true, 'timeouts (no status) count as failures');
  const redirects = deliveries('h', N, 0, 30 * H, 302);
  assert.equal(shouldAutoPauseWebhook(redirects, NOW), true, 'blocked redirects count as failures');
  const badDate = deliveries('h', N, 0, 30 * H);
  badDate[3].delivered_at = 'not a date';
  assert.equal(shouldAutoPauseWebhook(badDate, NOW), false, 'unreadable dates never pause');
  assert.equal(shouldAutoPauseWebhook([], NOW), false);
  console.log('✓ pause rule: 20 failures in a row spanning a day, any success resets');

  assert.equal(webhookHost('https://webhook.site/abc?x=1'), 'webhook.site');
  assert.equal(webhookHost('not a url'), 'unknown host');
  assert.equal(webhookHost(null), 'unknown host');

  // 2. Pauses a dead webhook once, alerts once, leaves the rest alone
  const db = createFakeSupabase({
    webhooks: [
      { id: 'dead', workspace_id: W, name: 'Old bin', url: 'https://webhook.site/abc', is_active: true },
      { id: 'flaky', workspace_id: W, name: 'CRM', url: 'https://crm.example.com/hook', is_active: true },
      { id: 'otherws', workspace_id: OTHER, name: 'Theirs', url: 'https://x.example.com', is_active: true },
    ],
    webhook_deliveries: [
      ...deliveries('dead', 25, 0, 40 * H),
      ...deliveries('flaky', 19, 0, 40 * H),
      { workspace_id: W, webhook_id: 'flaky', status_code: 200, delivered_at: at(-41 * H) },
      ...deliveries('flaky', 5, 42 * H, 50 * H),
      ...deliveries('otherws', 25, 0, 40 * H, 500, OTHER),
    ],
  });
  const alerts: any[] = [];
  const notify = async (p: any) => {
    alerts.push(p);
  };

  const r1 = await maybeAutoPauseWebhook(db, { id: 'dead', workspace_id: W, name: 'Old bin', url: 'https://webhook.site/abc' }, notify, NOW);
  assert.deepEqual(r1, { paused: true, notified: true });
  assert.equal(db.tables.webhooks.find((w: any) => w.id === 'dead').is_active, false);
  assert.equal(alerts.length, 1);
  assert.deepEqual(alerts[0], { workspaceId: W, webhookId: 'dead', webhookName: 'Old bin', webhookHost: 'webhook.site', failures: N, lastStatus: 429 });

  // A second failure racing in after the pause does not alert again.
  const r2 = await maybeAutoPauseWebhook(db, { id: 'dead', workspace_id: W, name: 'Old bin', url: 'https://webhook.site/abc' }, notify, NOW);
  assert.deepEqual(r2, { paused: false, notified: false });
  assert.equal(alerts.length, 1, 'alert sent only once');

  // 19 failures since its last success: stays on.
  const r3 = await maybeAutoPauseWebhook(db, { id: 'flaky', workspace_id: W, name: 'CRM', url: 'https://crm.example.com/hook' }, notify, NOW);
  assert.deepEqual(r3, { paused: false, notified: false });
  assert.equal(db.tables.webhooks.find((w: any) => w.id === 'flaky').is_active, true);

  // Workspace scoping: the wrong workspace id can't pause another workspace's webhook.
  const r4 = await maybeAutoPauseWebhook(db, { id: 'otherws', workspace_id: W, name: 'Theirs' }, notify, NOW);
  assert.deepEqual(r4, { paused: false, notified: false });
  assert.equal(db.tables.webhooks.find((w: any) => w.id === 'otherws').is_active, true);
  console.log('✓ dead webhook paused once with one alert; flaky and other-workspace webhooks untouched');

  // 3. A failing alert never breaks delivery, and the webhook still pauses
  const db2 = createFakeSupabase({
    webhooks: [{ id: 'dead', workspace_id: W, name: '', url: 'https://webhook.site/abc', is_active: true }],
    webhook_deliveries: deliveries('dead', 20, 0, 25 * H),
  });
  const r5 = await maybeAutoPauseWebhook(db2, { id: 'dead', workspace_id: W, name: '', url: 'https://webhook.site/abc' }, async () => {
    throw new Error('mail down');
  }, NOW);
  assert.deepEqual(r5, { paused: true, notified: false });
  assert.equal(db2.tables.webhooks[0].is_active, false);

  // 4. A database error never throws
  const broken = {
    from() {
      throw new Error('db down');
    },
  };
  const r6 = await maybeAutoPauseWebhook(broken, { id: 'x', workspace_id: W }, notify, NOW);
  assert.deepEqual(r6, { paused: false, notified: false });
  console.log('✓ alert or database failures never throw');

  console.log('ALL_WEBHOOK_AUTO_PAUSE_TESTS_PASS');
}

main().catch((err) => {
  console.error('FAILED:', err);
  process.exit(1);
});
