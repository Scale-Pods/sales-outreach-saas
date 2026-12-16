require('tsx/cjs');
const assert = require('assert');
const { postFilterRejection } = require('../lib/lead-gen/post-filters.ts');
const { runLeadGenWaterfall, createMemoryLeadGenStore, LeadGenCircuitBreaker } = require('../lib/lead-gen/waterfall.ts');
let pass = 0;
const L = (o) => ({ first_name: 'A', last_name: 'B', full_name: 'A B', email: '', title: '', company: '', domain: '', location: '', industry: '', source_provider: 'apollo', ...o });

assert.equal(postFilterRejection(L({ company: 'Acme Recruiting Agency' }), { excludeKeywords: ['agency'] }), 'excluded_keyword'); pass++;
assert.equal(postFilterRejection(L({ company: 'Agencyless Inc' }), { excludeKeywords: ['agency'] }), null); pass++; // whole word only
assert.equal(postFilterRejection(L({ title: 'Head of Staffing' }), { excludeKeywords: ['STAFFING'] }), 'excluded_keyword'); pass++;
assert.equal(postFilterRejection(L({ keywords: ['c++ consulting'] }), { excludeKeywords: ['c++'] }), 'excluded_keyword'); pass++;
assert.equal(postFilterRejection(L({ has_phone_available: false }), { hasPhone: true }), 'no_phone'); pass++;
assert.equal(postFilterRejection(L({}), { hasPhone: true }), null); pass++; // unknown is kept
assert.equal(postFilterRejection(L({ has_phone_available: false, phone: '+1 555' }), { hasPhone: true }), null); pass++;

(async () => {
  let calls = 0;
  const p1 = {
    id: 'apollo',
    async searchLeads(filters) {
      calls++;
      return {
        leads: [
          L({ email: 'a@x.com', full_name: 'A One', company: 'X Marketing Agency', domain: 'x.com' }),
          L({ email: 'b@y.com', full_name: 'B Two', company: 'Y Software', domain: 'y.com' }),
          L({ email: 'c@z.com', full_name: 'C Three', company: 'Z Corp', domain: 'z.com', has_phone_available: false }),
        ],
      };
    },
  };
  const res = await runLeadGenWaterfall({
    workspaceId: '00000000-0000-4000-8000-000000000001',
    icpFilters: { titles: ['ceo'], excludeKeywords: ['agency'], hasPhone: true },
    targetCount: 5,
    providers: [p1],
    store: createMemoryLeadGenStore(),
    circuitBreaker: new LeadGenCircuitBreaker(1, 60_000),
  });
  const emails = (res.leads || []).map((l) => l.email);
  assert.deepStrictEqual(emails, ['b@y.com']); pass++;
  assert.equal(res.provider_runs[0].accepted_count, 1); pass++;
  assert.match(res.provider_runs[0].adaptation_note || '', /2 left out/); pass++;
  console.log(`${pass}/10 passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
