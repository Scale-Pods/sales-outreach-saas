/**
 * Credits around a paid Lead Discovery run: the check before it starts, the hold that stops two
 * runs spending the same credits, no charge for repeats or for contacts already saved, and the
 * search and reveal routes end to end with mocked providers. Nothing leaves this machine.
 * Run: node scripts/verify_lead_run_credits.cjs
 */
require('tsx/cjs');
const assert = require('assert');
const crypto = require('node:crypto');
const path = require('path');
const root = path.resolve(__dirname, '..');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');

process.env.NEXT_PUBLIC_ENABLE_LEAD_WATERFALL = 'true';
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://fake.supabase.co';
process.env.APOLLO_API_KEY = 'test-apollo';
for (const k of ['HUNTER_API_KEY', 'PEOPLE_DATALAB_API_KEY', 'PDL_API_KEY', 'PROSPEO_API_KEY', 'FORAGER_API_KEY', 'NEXT_PUBLIC_CREDIT_MARKUP', 'OPENAI_API_KEY']) delete process.env[k];

const WS = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';

// The database functions from migration 046, in memory.
const creditRpcs = {
  reserve_ai_credits(a, t) {
    const row = t.workspace_ai_credits[0];
    const found = t.ai_credit_ledger.find((l) => l.idempotency_key === a.p_idempotency_key);
    if (found) return { data: { ok: true, idempotent: true }, error: null };
    const available = row.balance - row.reserved;
    if (available + 1e-9 < a.p_estimated_max) return { data: { ok: false, code: 'INSUFFICIENT_CREDITS', available }, error: null };
    row.reserved += a.p_estimated_max;
    t.ai_credit_ledger.push({ workspace_id: a.p_workspace_id, idempotency_key: a.p_idempotency_key, status: 'reserved', reserved_amount: a.p_estimated_max, credits_delta: 0, created_at: new Date().toISOString() });
    return { data: { ok: true, idempotent: false }, error: null };
  },
  settle_ai_credits(a, t) {
    const row = t.workspace_ai_credits[0];
    const l = t.ai_credit_ledger.find((x) => x.idempotency_key === a.p_idempotency_key);
    if (!l) return { data: { ok: false }, error: null };
    if (l.status !== 'reserved') return { data: { ok: true, idempotent: true, charged: 0 }, error: null };
    const charged = Math.min(a.p_actual_credits, row.balance);
    row.reserved = Math.max(0, row.reserved - l.reserved_amount);
    row.balance -= charged;
    l.status = 'settled';
    l.credits_delta = -charged;
    return { data: { ok: true, charged }, error: null };
  },
  release_ai_credit_reservation(a, t) {
    const row = t.workspace_ai_credits[0];
    const l = t.ai_credit_ledger.find((x) => x.idempotency_key === a.p_idempotency_key);
    if (l && l.status === 'reserved') {
      row.reserved = Math.max(0, row.reserved - l.reserved_amount);
      l.status = 'released';
    }
    return { data: { ok: true }, error: null };
  },
  find_active_suppressions() { return { data: [], error: null }; },
};

let db;
function freshDb(balance, leads = []) {
  db = createFakeSupabase(
    {
      workspace_ai_credits: [{ workspace_id: WS, balance, reserved: 0 }],
      ai_credit_ledger: [],
      lead_gen_jobs: [],
      lead_gen_provider_runs: [],
      lead_gen_job_progress: [],
      leads,
      blocklist: [],
      suppressions: [],
      email_blocklist: [],
    },
    creditRpcs
  );
  return db;
}
const balanceRow = () => db.tables.workspace_ai_credits[0];
const spent = (start) => Math.round((start - balanceRow().balance) * 100) / 100;

const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
mock('lib/email/supabase/server.ts', { getSessionUser: async () => ({ supabase: db, user: { id: USER, email: 'u@example.com' } }) });
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
mock('lib/email/workspace.ts', { getActiveWorkspace: async () => ({ id: WS }), handleWorkspaceError: () => null });
mock('lib/email/workspace-audit.ts', { recordWorkspaceAuditLog: async () => {} });
mock('lib/email/rate-limit.ts', { enforceRateLimit: () => null, enforcePersistentRateLimit: async () => null });
mock('lib/email/suppression.ts', { findActiveSuppressions: async () => [] });
mock('lib/credits/charge.ts', {
  chargeWorkspaceCredits: async (p) => {
    const charged = Math.min(p.credits, balanceRow().balance);
    balanceRow().balance -= charged;
    return { ok: true, insufficient: false, charged, available: balanceRow().balance };
  },
  isOutOfCredits: async () => balanceRow().balance < 0.01,
});

// Apollo, mocked: search returns masked people, people/match reveals an email.
const calls = { search: 0, match: 0 };
let population = 500;
global.fetch = async (url, init = {}) => {
  const body = init.body ? JSON.parse(init.body) : {};
  const reply = (json, status = 200) => ({ ok: status < 300, status, json: async () => json, headers: { get: () => null } });
  if (String(url).includes('mixed_people/api_search')) {
    calls.search++;
    const start = ((body.page || 1) - 1) * body.per_page;
    const n = Math.max(0, Math.min(body.per_page, population - start));
    return reply({
      total_entries: population,
      people: Array.from({ length: n }, (_, i) => ({ id: (start + i).toString(16).padStart(24, '0'), first_name: 'P', last_name: `N${start + i}`, organization: { name: `Co${start + i}`, primary_domain: `co${start + i}.com` } })),
    });
  }
  if (String(url).includes('people/match')) {
    calls.match++;
    return reply({ person: { id: body.id, first_name: body.first_name, last_name: body.last_name, email: `p@${body.domain}`, organization: { name: body.organization_name, primary_domain: body.domain } } });
  }
  return reply({}, 404);
};

const { NextRequest } = require('next/server');
const searchRoute = require('../app/api/lead-gen/search/route.ts');
const enrichRoute = require('../app/api/lead-gen/enrich/route.ts');
const { openCreditHold } = require('../lib/lead-gen/credit-hold.ts');
const { maxRunCredits } = require('../lib/lead-gen/pricing.ts');
const { ledgerCharge } = require('../lib/lead-gen/job-progress.ts');
const { globalLeadGenCircuitBreaker } = require('../lib/lead-gen/waterfall.ts');

const post = async (route, body) => {
  const res = await route.POST(new NextRequest('http://localhost/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  return { status: res.status, json: await res.json() };
};
const search = (over = {}) =>
  post(searchRoute, { mode: 'live', titles: ['ceo'], providerOrder: ['apollo'], revealMode: 'email_only', targetCount: 4, searchRef: crypto.randomUUID(), ...over });

let pass = 0;
const ok = (name) => { pass++; console.log('ok', name); };
const PER = maxRunCredits(['apollo'], 'email_only', 1);

(async () => {
  // 1. Hold: refuses what can't be afforded, two runs can't spend the same credits.
  freshDb(100);
  const a = await openCreditHold({ workspaceId: WS, feature: 'leads.search', runRef: 'a', amount: 70, admin: db });
  const b = await openCreditHold({ workspaceId: WS, feature: 'leads.search', runRef: 'b', amount: 70, admin: db });
  assert.ok(a.ok && !b.ok && b.reason === 'insufficient' && b.available === 30);
  const again = await openCreditHold({ workspaceId: WS, feature: 'leads.search', runRef: 'a', amount: 10, admin: db });
  assert.ok(!again.ok && again.reason === 'duplicate');
  ok('hold refuses overspend and a repeated request');

  assert.deepStrictEqual(await a.hold.charge(20), { charged: 20, insufficient: false });
  assert.strictEqual(balanceRow().balance, 80);
  assert.strictEqual(balanceRow().reserved, 50);
  await a.hold.close();
  await a.hold.close();
  assert.strictEqual(balanceRow().reserved, 0);
  assert.strictEqual(spent(100), 20);
  ok('only what was used is charged; the rest of the hold goes back');

  // 2. The same address on two rows is charged once.
  const rows = [
    { id: '1', source_provider: 'apollo', email: 'x@acme.com' },
    { id: '2', source_provider: 'apollo', email: 'X@acme.com' },
  ];
  assert.strictEqual(ledgerCharge(rows, {}).credits, PER);
  ok('one address found twice is charged once');

  // 3. Route: not enough credits for the whole request -> nothing is asked of a provider.
  freshDb(PER * 3);
  let res = await search({ targetCount: 4 });
  assert.strictEqual(res.status, 402);
  assert.strictEqual(res.json.code, 'not_enough_credits');
  assert.strictEqual(res.json.affordable, 3);
  assert.strictEqual(calls.search + calls.match, 0);
  assert.strictEqual(balanceRow().balance, PER * 3);
  ok('a run that costs more than the balance is refused before any provider call');

  // 4. A large run is checked for its whole size on the first batch.
  freshDb(PER * 150);
  res = await search({ targetCount: 100, batchSize: 100, remaining: 2000 });
  assert.strictEqual(res.status, 402);
  assert.strictEqual(res.json.affordable, 150);
  assert.strictEqual(calls.search, 0);
  ok('a large run is checked against its whole size');

  // 5. A run that fits reveals, charges exactly that and frees the rest.
  freshDb(1000);
  res = await search({ targetCount: 4 });
  assert.strictEqual(res.status, 200, JSON.stringify(res.json));
  assert.strictEqual(res.json.leads.filter((l) => l.email).length, 4);
  assert.strictEqual(res.json.creditsCharged, PER * 4);
  assert.strictEqual(spent(1000), PER * 4);
  assert.strictEqual(balanceRow().reserved, 0);
  assert.ok(db.tables.ai_credit_ledger.filter((l) => l.status === 'settled').every((l) => l.feature === 'leads.search'));
  ok('a paid run charges what it revealed and holds nothing after');

  // 6. Fewer people exist than were asked for: only those are charged.
  freshDb(1000);
  population = 3;
  res = await search({ targetCount: 20 });
  assert.strictEqual(res.json.leads_found, 3);
  assert.strictEqual(spent(1000), PER * 3);
  population = 500;
  ok('a short database charges only for what it has');

  // 7. A contact already saved in the workspace is revealed but not charged.
  freshDb(1000, [{ id: 'l1', workspace_id: WS, email: 'p@co0.com' }]);
  res = await search({ targetCount: 4 });
  assert.strictEqual(spent(1000), PER * 3);
  assert.strictEqual(res.json.leads.find((l) => l.email === 'p@co0.com').already_owned, true);
  ok('contacts already saved are not charged again');

  // 8. The same request sent twice runs once.
  freshDb(1000);
  const ref = crypto.randomUUID();
  await search({ searchRef: ref });
  const matched = calls.match;
  res = await search({ searchRef: ref });
  assert.strictEqual(res.status, 409);
  assert.strictEqual(calls.match, matched);
  assert.strictEqual(spent(1000), PER * 4);
  ok('a repeated request is refused and not charged');

  // 9. A later batch skips people earlier batches already brought back.
  freshDb(1000);
  res = await search({ targetCount: 4, exclude: { nameDomain: ['p n0|co0.com', 'p n1|co1.com'] } });
  assert.ok(!res.json.leads.some((l) => l.domain === 'co0.com' || l.domain === 'co1.com'));
  ok('people already on screen are skipped before any reveal');

  // 10. Reveal route: checked, charged once, refused when short.
  freshDb(1000);
  globalLeadGenCircuitBreaker.recordSuccess('apollo');
  const lead = (n) => ({ id: `r${n}`, source_provider: 'apollo', first_name: 'P', last_name: `N${n}`, full_name: `P N${n}`, domain: `co${n}.com`, company: `Co${n}`, provider_person_id: n.toString(16).padStart(24, '0') });
  const requestRef = crypto.randomUUID();
  res = await post(enrichRoute, { preference: 'email_only', requestRef, leads: [lead(1), lead(2)] });
  assert.strictEqual(res.status, 200, JSON.stringify(res.json));
  assert.strictEqual(res.json.creditsCharged, PER * 2);
  assert.strictEqual(balanceRow().reserved, 0);
  // Sent again, the saved contacts come back free: no provider is asked and nothing is charged.
  const askedBefore = calls.match;
  res = await post(enrichRoute, { preference: 'email_only', requestRef, leads: [lead(1), lead(2)] });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.json.creditsCharged, 0);
  assert.strictEqual(calls.match, askedBefore);
  assert.strictEqual(spent(1000), PER * 2);
  freshDb(PER);
  const before = calls.match;
  res = await post(enrichRoute, { preference: 'email_only', requestRef: crypto.randomUUID(), leads: [lead(3), lead(4)] });
  assert.strictEqual(res.status, 402);
  assert.strictEqual(res.json.affordable, 1);
  assert.strictEqual(calls.match, before);
  ok('reveals are checked first and a repeat costs nothing');

  // 11. A provider with no key is explained without naming the key.
  freshDb(1000);
  res = await search({ providerOrder: ['prospeo'], revealMode: 'preview' });
  assert.strictEqual(res.json.provider_runs[0].error_message, "Prospeo isn't set up yet, so it was skipped.");
  ok('a missing key is explained in plain words');

  // 12. A browser can't mark a contact as already owned to get it free.
  freshDb(1000);
  res = await post(enrichRoute, { preference: 'email_only', requestRef: crypto.randomUUID(), leads: [{ ...lead(9), already_owned: true }] });
  assert.strictEqual(res.json.creditsCharged, PER);
  ok('the reveal route ignores a "not charged" flag from the browser');

  // 13. The same search clicked again while it is still running is refused.
  freshDb(1000);
  res = await search({ targetCount: 2 });
  const stored = db.tables.lead_gen_job_progress[0];
  stored.state = 'running';
  stored.updated_at = new Date().toISOString();
  stored.search = JSON.parse(JSON.stringify(stored.search));
  const asked = calls.search;
  res = await search({ targetCount: 2 });
  assert.strictEqual(res.status, 409);
  assert.strictEqual(calls.search, asked);
  ok('the same search is not run twice at once');

  console.log(`${pass} lead run credit checks passed`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
