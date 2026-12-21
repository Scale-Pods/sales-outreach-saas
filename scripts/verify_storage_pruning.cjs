/**
 * Runs the real storage cleanup (runStoragePruning) against an in-memory database.
 * Checks old reply threads are kept (HTML trimmed, text kept), only stray old inbox mail
 * is deleted after a year, and the newly covered logs are pruned on schedule.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_storage_pruning.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
const root = path.resolve(__dirname, '..');
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
let db;
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
mock('lib/email/ai-retention.ts', {
  cleanupExpiredAiRetention: async () => ({ deletedSessions: 0, deletedUploads: 0, deletedStorageObjects: 0 }),
});
const { runStoragePruning } = require(path.join(root, 'lib/email/data-pruning.ts'));

const now = new Date('2026-12-16T00:00:00Z');
const daysAgo = (d) => new Date(now.getTime() - d * 86400_000).toISOString();
const msg = (id, age, extra = {}) => ({
  id, received_at: daysAgo(age), body_html: '<p>hi</p>', body_text: 'hi',
  campaign_lead_id: null, lead_id: null, campaign_id: null, ...extra,
});

let passed = 0;
(async () => {
  db = createFakeSupabase({
    messages: [
      msg('m-recent', 10),
      msg('m-old-thread', 120, { campaign_lead_id: 'cl1', lead_id: 'l1', campaign_id: 'c1' }),
      msg('m-old-htmlonly', 120, { body_text: null }),
      msg('m-ancient-stray', 400),
      msg('m-ancient-lead', 400, { lead_id: 'l2' }),
      msg('m-empty-text', 120, { lead_id: 'l3', body_text: '' }),
      msg('m-space-text', 120, { lead_id: 'l3', body_text: '   ' }),
      msg('m-html-as-text', 120, { lead_id: 'l3', body_text: '<!DOCTYPE html><html><body>x</body></html>' }),
      msg('m-cut-text', 120, { lead_id: 'l3', body_text: 'long...\n\n[Truncated — message exceeded 150 KB]' }),
    ],
    reply_notification_logs: [{ id: 'r1', created_at: daysAgo(100) }, { id: 'r2', created_at: daysAgo(10) }],
    system_mailer_events: [{ id: 's1', created_at: daysAgo(40) }, { id: 's2', created_at: daysAgo(5) }],
    lead_gen_provider_runs: [{ id: 'p1', created_at: daysAgo(200) }, { id: 'p2', created_at: daysAgo(100) }],
  });
  const summary = await runStoragePruning({ now });
  const ids = (t) => db.tables[t].map((r) => r.id).sort();
  const byId = (id) => db.tables.messages.find((r) => r.id === id);

  // A. lead/campaign conversations are never deleted; old ones lose only their HTML body
  assert.ok(byId('m-old-thread'), 'old campaign thread kept');
  assert.strictEqual(byId('m-old-thread').body_html, null);
  assert.strictEqual(byId('m-old-thread').body_text, 'hi');
  assert.ok(byId('m-ancient-lead'), 'year-old lead mail kept');
  passed++;
  // B. recent mail and HTML-only mail untouched (no readable text to fall back to)
  assert.strictEqual(byId('m-recent').body_html, '<p>hi</p>');
  assert.strictEqual(byId('m-old-htmlonly').body_html, '<p>hi</p>');
  // B2. HTML kept when the text copy is empty, blank, HTML itself, or cut short
  for (const id of ['m-empty-text', 'm-space-text', 'm-html-as-text', 'm-cut-text']) {
    assert.strictEqual(byId(id).body_html, '<p>hi</p>', id);
  }
  passed++;
  // C. only stray inbox mail older than a year is deleted
  assert.ok(!byId('m-ancient-stray'));
  assert.strictEqual(summary.deleted.messages, 1);
  passed++;
  // D. new log coverage
  assert.deepStrictEqual(ids('reply_notification_logs'), ['r2']);
  assert.deepStrictEqual(ids('system_mailer_events'), ['s2']);
  assert.deepStrictEqual(ids('lead_gen_provider_runs'), ['p2']);
  assert.strictEqual(summary.deleted.messages_compacted, 3);
  passed++;
  console.log(`${passed}/4 passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
