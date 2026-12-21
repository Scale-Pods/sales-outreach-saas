/**
 * Lead Discovery skips saved leads and blocklisted people even when the workspace
 * has more than 1,000 of either (the database caps a plain select at 1,000 rows).
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_lead_gen_dedupe_large.cjs
 */
require('tsx/cjs');
const assert = require('assert');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
const { runLeadGenWaterfall, createSupabaseLeadGenStore } = require('../lib/lead-gen/waterfall.ts');
const { createMockLeadGenProvider } = require('../lib/lead-gen/adapters/mock.ts');
const pad = (i) => String(i).padStart(5, '0');
(async () => {
  const leads = [], blocklist = [];
  for (let i = 0; i < 1500; i++) {
    leads.push({ id: `L${pad(i)}`, workspace_id: 'w1', email: `saved${pad(i)}@acme.com` });
    blocklist.push({ id: `B${pad(i)}`, workspace_id: 'w1', value: `nobody${pad(i)}@else.com`, resubscribed_at: null });
  }
  blocklist.push({ id: 'BX1', workspace_id: 'w1', value: 'blocked@acme.com', resubscribed_at: null });
  blocklist.push({ id: 'BX2', workspace_id: 'w1', value: 'banned.io', resubscribed_at: null });
  blocklist.push({ id: 'BX3', workspace_id: 'w1', value: 'back@acme.com', resubscribed_at: '2026-12-01T00:00:00Z' });
  const db = createFakeSupabase({ leads, global_blocklist: blocklist }, {}, { maxRows: 1000 });
  const candidates = [
    { email: 'saved01400@acme.com', first_name: 'Old', last_name: 'Lead', company: 'Acme', domain: 'acme.com' },
    { email: 'blocked@acme.com', first_name: 'Blocked', last_name: 'Person', company: 'Acme', domain: 'acme.com' },
    { email: 'ceo@banned.io', first_name: 'Ban', last_name: 'Ned', company: 'Banned', domain: 'banned.io' },
    { email: 'back@acme.com', first_name: 'Back', last_name: 'Again', company: 'Acme', domain: 'acme.com' },
    { email: 'new@fresh.com', first_name: 'New', last_name: 'Lead', company: 'Fresh', domain: 'fresh.com' },
  ];
  const provider = createMockLeadGenProvider({ id: 'apollo', handler: async () => ({ leads: candidates, rawStatus: 200 }) });
  const result = await runLeadGenWaterfall({
    workspaceId: 'w1',
    icpFilters: { industry: 'SaaS' },
    targetCount: 10,
    providers: [provider],
    store: createSupabaseLeadGenStore(db, 'w1', false),
  });
  const got = result.leads.map((l) => l.email).sort();
  assert.ok(!got.includes('saved01400@acme.com'), 'saved lead past row 1,000 was not skipped');
  console.log('ok saved lead past row 1,000 skipped');
  assert.ok(!got.includes('blocked@acme.com'), 'blocklisted email past row 1,000 was not skipped');
  assert.ok(!got.includes('ceo@banned.io'), 'blocklisted domain was not skipped');
  console.log('ok blocklisted email and domain skipped');
  assert.deepStrictEqual(got, ['back@acme.com', 'new@fresh.com']);
  console.log('ok resubscribed person and new lead kept');
  console.log('3/3 lead discovery dedupe checks passed');
})().catch((e) => { console.error('FAIL', e.message || e); process.exit(1); });
