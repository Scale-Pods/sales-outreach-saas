/**
 * Stale deal rule, task activity resetting it, and due date validation.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_crm_staleness.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');

let db;
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  const real = require.cache[file] ? require.cache[file].exports : {};
  require.cache[file] = { id: file, filename: file, loaded: true, exports: { ...real, ...exports } };
};
mock('lib/email/supabase/server.ts', { getSessionUser: async () => ({ supabase: db, user: { id: 'u1' } }) });
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
mock('lib/email/workspace.ts', { getActiveWorkspace: async () => ({ id: 'w1' }), handleWorkspaceError: () => null });
mock('lib/email/billing/quotas.ts', { requirePlanFeature: async () => null });

const rules = require(path.join(root, 'lib/email/crm-staleness.ts'));
const createTask = require(path.join(root, 'app/api/email/crm/deals/[id]/tasks/route.ts')).POST;
const updateTask = require(path.join(root, 'app/api/email/crm/tasks/[taskId]/route.ts')).PATCH;
const { NextRequest } = require('next/server');

const OLD = '2026-11-01T00:00:00.000Z';
const seed = () => createFakeSupabase({
  crm_deals: [
    { id: 'd1', workspace_id: 'w1', stage: 'interested', lead_id: null, updated_at: OLD, created_at: OLD },
    { id: 'd2', workspace_id: 'other', stage: 'interested', lead_id: null, updated_at: OLD, created_at: OLD },
  ],
  crm_tasks: [{ id: 't1', workspace_id: 'w1', deal_id: 'd1', title: 'Call back', completed: false, due_at: null }],
  crm_activities: [],
});
const req = (url, body, method = 'POST') => new NextRequest(url, { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const deal = (id) => db.tables.crm_deals.find((d) => d.id === id);
let ok = 0;
const t = async (name, fn) => { db = seed(); await fn(); ok++; console.log('ok', name); };

(async () => {
  const now = Date.parse('2026-12-16T00:00:00Z');
  await t('rule: open deal idle 7+ days is stale, won/lost never are', async () => {
    assert.strictEqual(rules.isDealStale({ stage: 'interested', updated_at: '2026-12-09T00:00:00Z' }, now), true);
    assert.strictEqual(rules.isDealStale({ stage: 'interested', updated_at: '2026-12-10T00:00:00Z' }, now), false);
    assert.strictEqual(rules.isDealStale({ stage: 'won', updated_at: OLD }, now), false);
    assert.strictEqual(rules.dealIdleDays({ updated_at: 'garbage' }, now), 0);
    assert.match(rules.staleExplanation(9), /9 days.*after 7 days/);
  });
  await t('due date parsing', async () => {
    assert.strictEqual(rules.parseDueAt(undefined), undefined);
    assert.strictEqual(rules.parseDueAt(''), null);
    assert.strictEqual(rules.parseDueAt('2026-12-20'), '2026-12-20T00:00:00.000Z');
    for (const bad of ['tomorrow', 42, '1800-01-01', '9999-01-01', 'x'.repeat(50)]) assert.strictEqual(rules.parseDueAt(bad), 'invalid', String(bad));
  });
  await t('adding a task resets the deal clock', async () => {
    const res = await createTask(req('http://l/api/email/crm/deals/d1/tasks', { title: 'Send deck', due_at: '2026-12-20' }), { params: Promise.resolve({ id: 'd1' }) });
    assert.strictEqual(res.status, 201);
    assert.notStrictEqual(deal('d1').updated_at, OLD);
    assert.strictEqual(db.tables.crm_tasks.at(-1).due_at, '2026-12-20T00:00:00.000Z');
  });
  await t('a bad due date on a new task is refused and nothing is written', async () => {
    const res = await createTask(req('http://l/x', { title: 'Send deck', due_at: 'next week' }), { params: Promise.resolve({ id: 'd1' }) });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(db.tables.crm_tasks.length, 1);
    assert.strictEqual(deal('d1').updated_at, OLD);
  });
  await t('another workspace deal is not found and not touched', async () => {
    const res = await createTask(req('http://l/x', { title: 'Hi' }), { params: Promise.resolve({ id: 'd2' }) });
    assert.strictEqual(res.status, 404);
    assert.strictEqual(deal('d2').updated_at, OLD);
  });
  await t('finishing a task resets the deal clock', async () => {
    const res = await updateTask(req('http://l/x', { completed: true }, 'PATCH'), { params: Promise.resolve({ taskId: 't1' }) });
    assert.strictEqual(res.status, 200);
    assert.notStrictEqual(deal('d1').updated_at, OLD);
  });
  await t('renaming a task alone does not count; bad due date refused', async () => {
    let res = await updateTask(req('http://l/x', { title: 'Call later' }, 'PATCH'), { params: Promise.resolve({ taskId: 't1' }) });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(deal('d1').updated_at, OLD);
    res = await updateTask(req('http://l/x', { due_at: 'soon' }, 'PATCH'), { params: Promise.resolve({ taskId: 't1' }) });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(db.tables.crm_tasks[0].due_at, null);
  });
  console.log(`${ok}/7 stale-deal checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
