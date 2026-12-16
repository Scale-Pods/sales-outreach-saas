// A search whose request was closed (Stop pressed) asks no further providers.
require('tsx/cjs');
const assert = require('assert');
const { runLeadGenWaterfall, createMemoryLeadGenStore, LeadGenCircuitBreaker } = require('../lib/lead-gen/waterfall.ts');
let pass = 0;
const L = (e) => ({ first_name: 'A', last_name: 'B', full_name: 'A ' + e, email: e, title: '', company: '', domain: e.split('@')[1], location: '', industry: '', source_provider: 'apollo' });
(async () => {
  const asked = [];
  const ctrl = new AbortController();
  const p1 = { id: 'apollo', async searchLeads() { asked.push('apollo'); ctrl.abort(); return { leads: [L('a@x.com')] }; } };
  const p2 = { id: 'hunter', async searchLeads() { asked.push('hunter'); return { leads: [L('b@y.com')] }; } };
  const run = (signal) => runLeadGenWaterfall({
    workspaceId: 'w', icpFilters: { titles: ['ceo'] }, targetCount: 5, providers: [p1, p2],
    store: createMemoryLeadGenStore(), circuitBreaker: new LeadGenCircuitBreaker(1, 60_000), signal,
  });
  const r = await run(ctrl.signal);
  assert.deepStrictEqual(asked, ['apollo']); pass++;
  assert.strictEqual(r.leads_found, 1); pass++;
  asked.length = 0;
  const r2 = await run(undefined);
  assert.deepStrictEqual(asked, ['apollo', 'hunter']); pass++;
  assert.strictEqual(r2.leads_found, 2); pass++;
  console.log(`${pass}/4 passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
