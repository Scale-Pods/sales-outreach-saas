/**
 * Campaigns with more than 1,000 pending leads: launch scrubs every suppressed lead, and a
 * schedule change re-times every pending lead (the API caps a plain select at 1,000 rows).
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_campaign_large_lists.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
let db;
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  const real = require(file);
  require.cache[file] = { id: file, filename: file, loaded: true, exports: { ...real, ...exports } };
};
mock('lib/email/supabase/server.ts', { getSessionUser: async () => ({ supabase: db, user: { id: 'u1', email: 'u@x.com' } }) });
mock('lib/email/workspace.ts', { getActiveWorkspace: async () => ({ id: 'w1' }), handleWorkspaceError: () => null });
mock('lib/email/audit-log.ts', { recordAuditLog: async () => {} });
mock('lib/email/workspace-audit.ts', { recordWorkspaceAuditLog: async () => {} });
mock('lib/email/decision-engine.ts', { auditCampaignStepCopy: async () => ({ readiness_score: 90, warnings: [] }) });
const { NextRequest } = require('next/server');

const CID = '11111111-1111-4111-8111-111111111111';
const N = 1500;
const seed = (campaignExtra = {}) => {
  const leads = [], cls = [];
  for (let i = 0; i < N; i++) {
    const id = `L${String(i).padStart(5, '0')}`;
    leads.push({ id, workspace_id: 'w1', email: `p${i}@acme.com` });
    cls.push({ id: `C${String(i).padStart(5, '0')}`, workspace_id: 'w1', campaign_id: CID, lead_id: id, status: 'pending', current_step_order: 1, next_send_at: '2026-01-01T00:00:00.000Z', sent_at: null });
  }
  return createFakeSupabase(
    {
      campaigns: [{ id: CID, workspace_id: 'w1', name: 'Big', status: 'draft', timezone: 'UTC', send_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], send_window_start: '00:00', send_window_end: '23:59', ...campaignExtra }],
      campaign_steps: [{ id: 's1', campaign_id: CID, workspace_id: 'w1', step_order: 1, subject: 'Hi', body_html: '<p>Hi {{first_name}}</p>', body_text: 'Hi', variants: [], schedule_mode: 'delay', delay_days: 1 }],
      campaign_accounts: [{ id: 'ca1', campaign_id: CID, email_account_id: 'a1', workspace_id: 'w1' }],
      email_accounts: [{ id: 'a1', workspace_id: 'w1', email: 's@x.com', is_active: true }],
      leads,
      campaign_leads: cls,
      // Unsubscribed people who sit past row 1,000 of the campaign.
      global_blocklist: [1200, 1300, 1499].map((i) => ({ id: `b${i}`, workspace_id: 'w1', value: `p${i}@acme.com`, resubscribed_at: null })),
    },
    {},
    { maxRows: 1000 }
  );
};
let ok = 0;
(async () => {
  db = seed();
  const { POST: start } = require(path.join(root, 'app/api/email/campaigns/[id]/start/route.ts'));
  const res = await start(new NextRequest('http://l/api/email/campaigns/'+CID+'/start', { method: 'POST' }), { params: Promise.resolve({ id: CID }) });
  const body = await res.json();
  assert.strictEqual(res.status, 200, JSON.stringify(body));
  const unsub = db.tables.campaign_leads.filter((r) => r.status === 'unsubscribed').map((r) => r.lead_id).sort();
  assert.deepStrictEqual(unsub, ['L01200', 'L01300', 'L01499']);
  ok++; console.log('ok launch scrubs unsubscribed leads past row 1,000');

  db = seed({ status: 'active' });
  const { PATCH } = require(path.join(root, 'app/api/email/campaigns/[id]/route.ts'));
  const res2 = await PATCH(
    new NextRequest('http://l/api/email/campaigns/'+CID+'', { method: 'PATCH', body: JSON.stringify({ send_window_start: '10:00', send_window_end: '11:00', timezone: 'UTC' }), headers: { 'content-type': 'application/json' } }),
    { params: Promise.resolve({ id: CID }) }
  );
  const b2 = await res2.json();
  assert.strictEqual(res2.status, 200, JSON.stringify(b2));
  const stale = db.tables.campaign_leads.filter((r) => r.next_send_at === '2026-01-01T00:00:00.000Z').length;
  assert.strictEqual(stale, 0, `${stale} pending leads kept the old send time`);
  ok++; console.log('ok schedule change re-times all 1,500 pending leads');
  console.log(`${ok}/2 large campaign checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
