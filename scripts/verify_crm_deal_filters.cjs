/**
 * CRM deal filters by owner and campaign.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_crm_deal_filters.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');

let db;
const ME = '11111111-1111-4111-8111-111111111111';
const MATE = '22222222-2222-4222-8222-222222222222';
const CAMP_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CAMP_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  const real = require.cache[file] ? require.cache[file].exports : {};
  require.cache[file] = { id: file, filename: file, loaded: true, exports: { ...real, ...exports } };
};
mock('lib/email/supabase/server.ts', { getSessionUser: async () => ({ supabase: db, user: { id: ME } }) });
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
mock('lib/email/workspace.ts', { getActiveWorkspace: async () => ({ id: 'w1' }), handleWorkspaceError: () => null });
mock('lib/email/billing/quotas.ts', { requirePlanFeature: async () => null });

const { GET } = require(path.join(root, 'app/api/email/crm/deals/route.ts'));
const { NextRequest } = require('next/server');

const seed = () => createFakeSupabase({
  crm_deals: [
    { id: 'd1', workspace_id: 'w1', title: 'Mine A', stage: 'interested', value_cents: 100, owner_user_id: ME, campaign_lead_id: 'cl1', updated_at: '2026-12-10T00:00:00Z' },
    { id: 'd2', workspace_id: 'w1', title: 'Mate B', stage: 'won', value_cents: 200, owner_user_id: MATE, campaign_lead_id: 'cl2', updated_at: '2026-12-11T00:00:00Z' },
    { id: 'd3', workspace_id: 'w1', title: 'Nobody, manual', stage: 'interested', value_cents: 300, owner_user_id: null, campaign_lead_id: null, updated_at: '2026-12-12T00:00:00Z' },
    { id: 'd4', workspace_id: 'other', title: 'Other ws', stage: 'interested', owner_user_id: ME, campaign_lead_id: 'cl1', updated_at: '2026-12-12T00:00:00Z' },
  ],
  campaign_leads: [{ id: 'cl1', campaign_id: CAMP_A }, { id: 'cl2', campaign_id: CAMP_B }],
  campaigns: [{ id: CAMP_A, workspace_id: 'w1', name: 'Spring push', created_at: '2026-12-01T00:00:00Z' }, { id: CAMP_B, workspace_id: 'w1', name: null, created_at: '2026-12-02T00:00:00Z' }],
  crm_tasks: [], leads: [],
});
const get = async (qs) => {
  const res = await GET(new NextRequest(`http://localhost/api/email/crm/deals?${qs}`));
  const json = await res.json();
  assert.strictEqual(res.status, 200, JSON.stringify(json));
  return json;
};
const ids = (j) => j.deals.map((d) => d.id).sort();
let ok = 0;
const t = async (name, fn) => { db = seed(); await fn(); ok++; console.log('ok', name); };

(async () => {
  await t('no filter: all deals in the workspace', async () => assert.deepStrictEqual(ids(await get('')), ['d1', 'd2', 'd3']));
  await t('my deals', async () => assert.deepStrictEqual(ids(await get('owner=me')), ['d1']));
  await t('no owner', async () => assert.deepStrictEqual(ids(await get('owner=unassigned')), ['d3']));
  await t('a teammate', async () => assert.deepStrictEqual(ids(await get(`owner=${MATE}`)), ['d2']));
  await t('one campaign, with the join removed from the output', async () => {
    const j = await get(`campaign=${CAMP_A}`);
    assert.deepStrictEqual(ids(j), ['d1']);
    assert.strictEqual('campaign_leads' in j.deals[0], false);
  });
  await t('owner and campaign together; totals follow the filter', async () => {
    const j = await get(`owner=${MATE}&campaign=${CAMP_B}`);
    assert.deepStrictEqual(ids(j), ['d2']);
    assert.deepStrictEqual(ids(await get(`owner=me&campaign=${CAMP_B}`)), []);
  });
  await t('bad values are ignored, not passed to the database', async () => {
    assert.deepStrictEqual(ids(await get('owner=x%27%3Bdrop&campaign=not-a-uuid')), ['d1', 'd2', 'd3']);
  });
  await t('campaign choices come back with names', async () => {
    const j = await get('include=all');
    assert.deepStrictEqual(j.campaign_options, [{ id: CAMP_B, name: 'Untitled campaign' }, { id: CAMP_A, name: 'Spring push' }]);
  });
  console.log(`${ok}/8 CRM filter checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
