/**
 * Deliverability agent: per-mailbox bounce table and health score trend.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_deliverability_mailboxes.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
const { mailboxDeliverabilityRows, healthScoreTrend } = require(path.join(root, 'lib/email/deliverability-mailboxes.ts'));

const leads = (acc, sent, bounced) =>
  Array.from({ length: sent }, (_, i) => ({ assigned_account_id: acc, status: i < bounced ? 'bounced' : 'contacted', bounced_at: null }));
const accounts = [
  { id: 'a', email: 'ok@x.com', is_active: true },
  { id: 'b', email: 'bad@x.com', is_active: true },
  { id: 'c', email: 'meh@x.com', is_active: true },
  { id: 'd', email: 'new@x.com', is_active: true },
  { id: 'e', email: 'quiet@x.com', is_active: true },
  { id: 'f', email: 'off@x.com', is_active: false },
];
let ok = 0;
const t = async (name, fn) => { await fn(); ok++; console.log('ok', name); };

(async () => {
  await t('statuses and order: worst first, plain notes', async () => {
    const rows = mailboxDeliverabilityRows(
      [...leads('a', 100, 1), ...leads('b', 40, 4), ...leads('c', 50, 2), ...leads('d', 4, 1), ...leads('zz', 9, 9)],
      accounts
    );
    assert.deepStrictEqual(rows.map((r) => [r.email, r.status]), [
      ['bad@x.com', 'critical'],
      ['meh@x.com', 'warning'],
      ['off@x.com', 'paused'],
      ['ok@x.com', 'healthy'],
      ['new@x.com', 'not_enough_data'],
      ['quiet@x.com', 'idle'],
    ]);
    const bad = rows[0];
    assert.strictEqual(bad.sent, 40);
    assert.strictEqual(bad.bounced, 4);
    assert.match(bad.note, /10\.0% of emails bounced.*pause this inbox/);
    assert.match(rows.find((r) => r.email === 'new@x.com').note, /Only 4 sent/);
  });
  await t('matches the agent rule: one bounce in a small sample is not a warning', async () => {
    const [row] = mailboxDeliverabilityRows(leads('a', 20, 1), [accounts[0]]);
    assert.strictEqual(row.status, 'healthy');
  });
  await t('bounced_at alone counts as a bounce', async () => {
    const [row] = mailboxDeliverabilityRows(
      [...leads('a', 48, 0), { assigned_account_id: 'a', status: 'contacted', bounced_at: '2026-12-01' }, { assigned_account_id: 'a', status: 'contacted', bounced_at: '2026-12-02' }],
      [accounts[0]]
    );
    assert.strictEqual(row.bounced, 2);
    assert.strictEqual(row.status, 'warning');
  });
  await t('trend: up, down, steady, too few checks', async () => {
    const c = (...scores) => scores.map((s, i) => ({ health_score: s, created_at: `2026-12-${10 + i}` }));
    assert.strictEqual(healthScoreTrend(c(90, 80, 70)).text, 'Up from 70 to 90 over the last 3 checks.');
    assert.strictEqual(healthScoreTrend(c(60, 82)).direction, 'down');
    assert.strictEqual(healthScoreTrend(c(81, 80)).direction, 'flat');
    assert.strictEqual(healthScoreTrend(c(81)), null);
  });

  // Route: the agent page gets the table, scoped to the workspace.
  let db;
  const mock = (rel, exports) => {
    const file = require.resolve(path.join(root, rel));
    const real = require.cache[file] ? require.cache[file].exports : {};
    require.cache[file] = { id: file, filename: file, loaded: true, exports: { ...real, ...exports } };
  };
  mock('lib/email/supabase/server.ts', { getSessionUser: async () => ({ supabase: db, user: { id: 'u1' } }) });
  mock('lib/email/workspace.ts', { getActiveWorkspace: async () => ({ id: 'w1' }), handleWorkspaceError: () => null });
  const { GET } = require(path.join(root, 'app/api/email/agents/[id]/route.ts'));
  const { NextRequest } = require('next/server');
  const recent = new Date().toISOString();
  await t('agent page returns mailboxes and trend for its own workspace only', async () => {
    db = createFakeSupabase({
      workspace_agents: [{ id: 'ag', workspace_id: 'w1', agent_type: 'deliverability_agent' }],
      agent_knowledge_files: [], ai_agent_runs: [], deliverability_recommendations: [], leads: [],
      deliverability_cycles: [
        { id: 'c2', agent_id: 'ag', workspace_id: 'w1', health_score: 85, created_at: '2026-12-15T00:00:00Z' },
        { id: 'c1', agent_id: 'ag', workspace_id: 'w1', health_score: 60, created_at: '2026-12-10T00:00:00Z' },
      ],
      email_accounts: [{ id: 'a', workspace_id: 'w1', email: 'ok@x.com', is_active: true }, { id: 'o', workspace_id: 'w2', email: 'other@y.com', is_active: true }],
      campaign_leads: [
        ...Array.from({ length: 12 }, (_, i) => ({ id: `l${i}`, workspace_id: 'w1', assigned_account_id: 'a', status: 'contacted', sent_at: recent, bounced_at: null })),
        { id: 'old', workspace_id: 'w1', assigned_account_id: 'a', status: 'bounced', sent_at: '2025-01-01T00:00:00Z', bounced_at: '2025-01-02T00:00:00Z' },
        { id: 'x', workspace_id: 'w2', assigned_account_id: 'a', status: 'bounced', sent_at: recent, bounced_at: recent },
      ],
    });
    const res = await GET(new NextRequest('http://l/api/email/agents/ag'), { params: Promise.resolve({ id: 'ag' }) });
    const j = await res.json();
    assert.strictEqual(res.status, 200, JSON.stringify(j));
    assert.strictEqual(j.deliverability_mailboxes.length, 1);
    assert.deepStrictEqual([j.deliverability_mailboxes[0].sent, j.deliverability_mailboxes[0].bounced, j.deliverability_mailboxes[0].status], [12, 0, 'healthy']);
    assert.strictEqual(j.deliverability_trend.direction, 'up');
  });
  console.log(`${ok}/5 mailbox checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
