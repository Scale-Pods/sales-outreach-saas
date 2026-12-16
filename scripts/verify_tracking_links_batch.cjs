/**
 * Click tracking: all links in an email are registered in one insert, and if that
 * insert fails the email keeps its original links instead of dead tracking links.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_tracking_links_batch.cjs
 */
require('tsx/cjs');
const assert = require('assert');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
const { rewriteHtmlLinksForTracking } = require('../lib/email/supabase-dispatch.ts');
const html = '<p><a href="https://a.com/x">A</a> <a href="https://b.com">B</a> <a href="mailto:z@z.com">mail</a> <a href="{{unsubscribe_url}}">unsub</a></p>';
const opts = (admin) => ({ baseUrl: 'https://t.example', workspaceId: 'w1', campaignId: 'c1', campaignLeadId: 'cl1', admin });
(async () => {
  const db = createFakeSupabase({ tracking_links: [] });
  let inserts = 0;
  const from = db.from.bind(db);
  db.from = (t) => { const b = from(t); const ins = b.insert.bind(b); b.insert = (r) => { inserts++; return ins(r); }; return b; };
  const out = await rewriteHtmlLinksForTracking(html, opts(db));
  assert.strictEqual(inserts, 1);
  assert.strictEqual(db.tables.tracking_links.length, 2);
  for (const row of db.tables.tracking_links) assert.ok(out.includes(`https://t.example/api/email/t/c/${row.token}`));
  assert.ok(out.includes('mailto:z@z.com') && out.includes('{{unsubscribe_url}}'));
  assert.deepStrictEqual(db.tables.tracking_links.map((r) => r.destination_url).sort(), ['https://a.com/x', 'https://b.com']);
  console.log('ok two links registered in one insert, mailto and unsubscribe left alone');

  const failing = { from: () => ({ insert: async () => ({ error: { message: 'insert denied' } }) }) };
  const out2 = await rewriteHtmlLinksForTracking(html, opts(failing));
  assert.strictEqual(out2, html);
  console.log('ok failed insert keeps the original links');
  console.log('2/2 tracking link checks passed');
})().catch((e) => { console.error('FAIL', e.message || e); process.exit(1); });
