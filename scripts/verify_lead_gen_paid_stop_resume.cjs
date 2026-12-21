// Paid Lead Discovery searches can be stopped and resumed without losing paid-for leads
// or charging for the same reveal twice (lib/lead-gen/paid-search.ts, migration 069).
require('tsx/cjs');
const assert = require('assert');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
const { runLeadGenWaterfall, createMemoryLeadGenStore } = require('../lib/lead-gen/waterfall.ts');
const { createProgressStore, isResumable, STALE_RUNNING_MS } = require('../lib/lead-gen/job-progress.ts');
const { runPaidSearch } = require('../lib/lead-gen/paid-search.ts');
const { leadRevealCredits } = require('../lib/lead-gen/credit-charge.ts');

let pass = 0;
const ok = (name) => { pass++; console.log('ok', name); };
const WS = 'ws-1';
const USER = 'user-1';

const person = (prov, n) => ({
  first_name: 'P', last_name: String(n), full_name: `P ${prov}${n}`, email: '', title: 'CEO',
  company: `Co${prov}${n}`, domain: `co${prov}${n}.com`, linkedin_url: `https://linkedin.com/in/${prov}${n}`,
  location: '', industry: '', source_provider: prov,
});
function provider(id, count, onCall) {
  const calls = { n: 0 };
  return {
    calls,
    p: { id, async searchLeads() { calls.n++; if (onCall) await onCall(); return { leads: Array.from({ length: count }, (_, i) => person(id, i)) }; } },
  };
}

function setup() {
  const db = createFakeSupabase({ lead_gen_job_progress: [] });
  const progress = createProgressStore(db, WS);
  const store = createMemoryLeadGenStore();
  const charges = [];
  const revealed = new Map(); // lead id -> reveal count charged
  const charge = async ({ afters, befores, jobKey }) => {
    assert.ok(!charges.some((c) => c.jobKey === jobKey), 'job keys are never reused');
    let credits = 0;
    afters.forEach((a, i) => {
      credits += leadRevealCredits(a, befores[i]);
      revealed.set(a.id, (revealed.get(a.id) || 0) + 1);
    });
    charges.push({ jobKey, credits, leads: afters.length });
    return { charged: credits };
  };
  const enrichLog = [];
  const makeEnrich = (hook) => async (leads) => {
    enrichLog.push(leads.map((l) => l.id));
    const out = leads.map((l) => ({ ...l, email: `${l.last_name}@${l.domain}`, enriched_by: l.source_provider }));
    if (hook) await hook();
    return { leads: out, errors: [] };
  };
  return { db, progress, store, charges, revealed, charge, enrichLog, makeEnrich };
}

const baseParams = (over = {}) => ({
  workspaceId: WS, userId: USER, clientRef: 'ref-1', resume: null,
  filters: { titles: ['ceo'] }, targetCount: 6, providerOrder: ['apollo', 'hunter'], page: 1,
  revealMode: 'email_only', ...over,
});

(async () => {
  // 1. A search that is never stopped finds, reveals and charges each lead once.
  {
    const s = setup();
    const a = provider('apollo', 3), h = provider('hunter', 3);
    const out = await runPaidSearch(baseParams(), {
      store: s.store, progress: s.progress, runWaterfall: runLeadGenWaterfall,
      enrich: s.makeEnrich(), charge: s.charge, providers: [a.p, h.p],
    });
    assert.strictEqual(out.stopped, false);
    assert.strictEqual(out.resumable, false);
    assert.strictEqual(out.result.status, 'completed');
    assert.strictEqual(out.result.leads.length, 6);
    assert.ok(out.result.leads.every((l) => l.email));
    assert.strictEqual(s.revealed.size, 6);
    assert.ok([...s.revealed.values()].every((n) => n === 1));
    const row = s.db.tables.lead_gen_job_progress[0];
    assert.strictEqual(row.state, 'done');
    assert.strictEqual(row.results.length, 6);
    ok('an uninterrupted paid search reveals and charges each lead once');
  }

  // 2. Stop during the reveals keeps what was paid for; Resume reveals only the rest.
  {
    const s = setup();
    const a = provider('apollo', 3), h = provider('hunter', 3);
    let first = true;
    const out = await runPaidSearch(baseParams(), {
      store: s.store, progress: s.progress, runWaterfall: runLeadGenWaterfall,
      enrich: s.makeEnrich(async () => { if (first) { first = false; await s.progress.requestStop('ref-1', USER); } }),
      charge: s.charge, providers: [a.p, h.p],
    });
    assert.strictEqual(out.stopped, true);
    assert.strictEqual(out.resumable, true);
    assert.strictEqual(out.result.status, 'stopped');
    assert.strictEqual(out.result.leads.length, 6, 'all leads found are returned');
    assert.strictEqual(out.result.leads.filter((l) => l.email).length, 5, 'the first batch of 5 was revealed');
    assert.strictEqual(s.revealed.size, 5);
    const jobId = out.result.job_id;
    assert.strictEqual(s.store.jobs.get(jobId).status, 'stopped');
    let row = await s.progress.load(jobId);
    assert.strictEqual(row.state, 'stopped');
    ok('Stop during reveals keeps the 5 paid-for leads and charges only for them');

    // Only one request can take the stopped search.
    assert.strictEqual(await s.progress.claimForResume(row), true);
    assert.strictEqual(await s.progress.claimForResume(row), false, 'a second claim with the same read fails');
    const fresh = await s.progress.load(jobId);
    assert.strictEqual(await s.progress.claimForResume(fresh), false, 'a running search is not taken');
    ok('only one Resume can take a stopped search');

    const before = { a: a.calls.n, h: h.calls.n };
    const out2 = await runPaidSearch(baseParams({ resume: fresh, clientRef: null }), {
      store: s.store, progress: s.progress, runWaterfall: runLeadGenWaterfall,
      enrich: s.makeEnrich(), charge: s.charge, providers: [a.p, h.p],
    });
    assert.deepStrictEqual({ a: a.calls.n, h: h.calls.n }, before, 'providers are not asked again');
    assert.strictEqual(out2.stopped, false);
    assert.strictEqual(out2.result.job_id, jobId);
    assert.strictEqual(out2.result.leads.length, 6);
    assert.ok(out2.result.leads.every((l) => l.email));
    assert.strictEqual(s.enrichLog[s.enrichLog.length - 1].length, 1, 'only the one unrevealed lead is revealed');
    assert.strictEqual(s.revealed.size, 6);
    assert.ok([...s.revealed.values()].every((n) => n === 1), 'no lead is charged twice');
    assert.strictEqual((await s.progress.load(jobId)).state, 'done');
    ok('Resume reveals only the remaining lead and never charges twice');
  }

  // 3. Stop between providers: the next provider isn't asked until Resume.
  {
    const s = setup();
    const a = provider('apollo', 3, async () => { await s.progress.requestStop('ref-1', USER); });
    const h = provider('hunter', 3);
    const out = await runPaidSearch(baseParams(), {
      store: s.store, progress: s.progress, runWaterfall: runLeadGenWaterfall,
      enrich: s.makeEnrich(), charge: s.charge, providers: [a.p, h.p],
    });
    assert.strictEqual(h.calls.n, 0, 'Hunter not asked after Stop');
    assert.strictEqual(out.stopped, true);
    assert.strictEqual(out.resumable, true);
    assert.strictEqual(out.result.leads.length, 3);
    assert.strictEqual(s.enrichLog.length, 0, 'nothing revealed after Stop');
    assert.strictEqual(s.revealed.size, 0);
    ok('Stop between providers asks no more providers and reveals nothing more');

    const row = await s.progress.load(out.result.job_id);
    assert.deepStrictEqual(row.providers_done, ['apollo']);
    assert.ok(await s.progress.claimForResume(row));
    const out2 = await runPaidSearch(baseParams({ resume: await s.progress.load(row.job_id) }), {
      store: s.store, progress: s.progress, runWaterfall: runLeadGenWaterfall,
      enrich: s.makeEnrich(), charge: s.charge, providers: [a.p, h.p],
    });
    assert.strictEqual(a.calls.n, 1, 'Apollo not asked again');
    assert.strictEqual(h.calls.n, 1, 'Hunter asked on Resume');
    assert.strictEqual(out2.result.leads.length, 6);
    assert.ok(out2.result.leads.every((l) => l.email));
    assert.ok([...s.revealed.values()].every((n) => n === 1));
    assert.strictEqual(s.revealed.size, 6);
    ok('Resume asks only the remaining providers and reveals all leads once');
  }

  // 4. A failed charge never leads to a double charge on Resume.
  {
    const s = setup();
    const a = provider('apollo', 3), h = provider('hunter', 3);
    let fail = true;
    const flaky = async (p) => { if (fail) { fail = false; throw new Error('credits service down'); } return s.charge(p); };
    await assert.rejects(runPaidSearch(baseParams(), {
      store: s.store, progress: s.progress, runWaterfall: runLeadGenWaterfall,
      enrich: s.makeEnrich(), charge: flaky, providers: [a.p, h.p],
    }), /credits service down/);
    const row = s.db.tables.lead_gen_job_progress[0];
    assert.strictEqual(row.state, 'stopped', 'a failed search can be resumed');
    const ledgerIds = Object.keys(row.charged);
    assert.strictEqual(ledgerIds.length, 5, 'the first batch is recorded as charged before the charge call');
    assert.ok(await s.progress.claimForResume(await s.progress.load(row.job_id)));
    await runPaidSearch(baseParams({ resume: await s.progress.load(row.job_id) }), {
      store: s.store, progress: s.progress, runWaterfall: runLeadGenWaterfall,
      enrich: s.makeEnrich(), charge: s.charge, providers: [a.p, h.p],
    });
    assert.strictEqual(s.revealed.size, 1, 'Resume charges only the lead never recorded');
    assert.ok(!ledgerIds.includes([...s.revealed.keys()][0]));
    ok('a failed charge is recorded first, so Resume never charges twice');
  }

  // 5. An interrupted search (no progress saved for a while) can be resumed; a fresh one can't.
  {
    const s = setup();
    const now = Date.now();
    s.db.tables.lead_gen_job_progress.push(
      { job_id: 'old', workspace_id: WS, created_by: USER, state: 'running', updated_at: new Date(now - STALE_RUNNING_MS - 1000).toISOString(), results: [], search: {} },
      { job_id: 'live', workspace_id: WS, created_by: USER, state: 'running', updated_at: new Date(now - 1000).toISOString(), results: [], search: {} },
      { job_id: 'other-user', workspace_id: WS, created_by: 'user-2', state: 'stopped', updated_at: new Date(now).toISOString(), results: [], search: {} },
      { job_id: 'other-ws', workspace_id: 'ws-2', created_by: USER, state: 'stopped', updated_at: new Date(now).toISOString(), results: [], search: {} }
    );
    assert.strictEqual(isResumable({ state: 'done', updated_at: new Date(0).toISOString() }), false);
    const latest = await s.progress.latestResumable(USER, now);
    assert.strictEqual(latest && latest.job_id, 'old');
    assert.strictEqual(await s.progress.claimForResume(s.db.tables.lead_gen_job_progress[1], now), false);
    assert.strictEqual(await s.progress.load('other-ws'), null, 'another workspace\'s search is not visible');
    ok('an interrupted search is offered; a running one and other people\'s are not');

    // Stop only reaches the user's own running search.
    s.db.tables.lead_gen_job_progress.push({ job_id: 'mine', workspace_id: WS, created_by: USER, client_ref: 'ref-9', state: 'running', updated_at: new Date(now).toISOString(), results: [], search: {} });
    assert.strictEqual(await s.progress.requestStop('ref-9', 'user-2'), false);
    assert.strictEqual(await s.progress.requestStop('ref-9', USER), true);
    assert.strictEqual(await s.progress.requestStop('nope', USER), false);
    ok('Stop reaches only the user\'s own running search');

    // Dismiss stops offering it.
    assert.strictEqual(await s.progress.dismiss('old', 'user-2', now), false);
    assert.strictEqual(await s.progress.dismiss('old', USER, now), true);
    assert.strictEqual(await s.progress.latestResumable(USER, now), null);
    ok('Dismiss stops offering a stopped search');
  }

  // 6. Without the progress table the search still runs and charges as before.
  {
    const s = setup();
    const broken = {
      from() {
        const q = {
          select() { return q; }, insert() { return q; }, update() { return q; }, eq() { return q; }, in() { return q; },
          order() { return q; }, limit() { return q; }, maybeSingle() { return q; },
          then(res) { return res({ data: null, error: { code: '42P01', message: 'relation does not exist' } }); },
        };
        return q;
      },
    };
    const progress = createProgressStore(broken, WS);
    assert.strictEqual(await progress.available(), false);
    const a = provider('apollo', 3), h = provider('hunter', 3);
    const out = await runPaidSearch(baseParams(), {
      store: s.store, progress, runWaterfall: runLeadGenWaterfall,
      enrich: s.makeEnrich(), charge: s.charge, providers: [a.p, h.p],
    });
    assert.strictEqual(out.result.leads.length, 6);
    assert.strictEqual(s.revealed.size, 6);
    assert.strictEqual(out.stopped, false);
    ok('without the progress table a paid search still finds, reveals and charges once');
  }

  console.log(`\n${pass}/11 paid stop and resume checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
