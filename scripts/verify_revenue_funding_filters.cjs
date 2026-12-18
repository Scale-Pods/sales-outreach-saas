// Revenue and funding filters reach each provider in its own format, and each
// provider's own total of matches comes back on its run.
require('tsx/cjs');
const assert = require('assert');
const rf = require('../lib/lead-gen/revenue-funding.ts');
const fr = require('../lib/lead-gen/filter-resolver.ts');
const types = require('../lib/lead-gen/types.ts');

let pass = 0;
const ok = (fn, name) => {
  fn();
  pass++;
  if (process.env.VERBOSE) console.log('ok', name);
};

(async () => {
  // ─── Reading revenue ─────────────────────────────────────────────────────
  ok(() => assert.deepStrictEqual(rf.parseRevenueRange('$1M-$10M'), { minUsd: 1e6, maxUsd: 1e7 }), 'dollar range');
  ok(() => assert.deepStrictEqual(rf.parseRevenueRange('1-10M'), { minUsd: 1e6, maxUsd: 1e7 }), 'shared unit');
  ok(() => assert.deepStrictEqual(rf.parseRevenueRange('10M to 50M'), { minUsd: 1e7, maxUsd: 5e7 }), 'to');
  ok(() => assert.deepStrictEqual(rf.parseRevenueRange('50M+'), { minUsd: 5e7 }), 'plus');
  ok(() => assert.deepStrictEqual(rf.parseRevenueRange('over $1B'), { minUsd: 1e9 }), 'over');
  ok(() => assert.deepStrictEqual(rf.parseRevenueRange('under 500K'), { maxUsd: 5e5 }), 'under');
  ok(() => assert.strictEqual(rf.parseRevenueRange('10M'), null), 'single amount is not a range');
  ok(() => assert.strictEqual(rf.parseRevenueRange('lots of money'), null), 'words');
  ok(() => assert.strictEqual(rf.parseRevenueRange(''), null), 'empty');

  // ─── Revenue per provider ────────────────────────────────────────────────
  const b = rf.parseRevenueRange('5M-50M');
  ok(() => assert.deepStrictEqual(rf.toApolloRevenueRange(b), { min: 5e6, max: 5e7 }), 'apollo');
  ok(() => assert.deepStrictEqual(rf.toProspeoRevenue(b), { min: '5M', max: '50M', include_unknown_revenue: false }), 'prospeo exact steps');
  ok(() => assert.deepStrictEqual(rf.toProspeoRevenue(rf.parseRevenueRange('7M-30M')), { min: '5M', max: '50M', include_unknown_revenue: false }), 'prospeo widens outward');
  ok(() => assert.strictEqual(rf.toProspeoRevenue({ minUsd: 0 }), undefined), 'prospeo whole range is no filter');
  ok(() => assert.deepStrictEqual(rf.toPdlRevenueRanges(rf.parseRevenueRange('10M-50M')), ['$10M-$25M', '$25M-$50M']), 'pdl buckets');
  ok(() => assert.deepStrictEqual(rf.toPdlRevenueRanges(rf.parseRevenueRange('1B+')), ['$1B-$10B', '$10B+']), 'pdl open top');

  // ─── Funding ─────────────────────────────────────────────────────────────
  ok(() => assert.deepStrictEqual(rf.parseFundingStages('Seed, Series A'), { stages: ['seed', 'series_a'], unknown: [] }), 'stages');
  ok(() => assert.deepStrictEqual(rf.parseFundingStages('series a/b').stages, ['series_a', 'series_b']), 'series a/b');
  ok(() => assert.deepStrictEqual(rf.parseFundingStages('pre-seed or bootstrapped'), { stages: ['pre_seed'], unknown: ['bootstrapped'] }), 'unknown words kept');
  ok(() => assert.deepStrictEqual(rf.toProspeoFundingStages(['seed', 'series_e_plus']), ['Seed', 'Series E-J']), 'prospeo stages');
  ok(() => assert.deepStrictEqual(rf.toHunterFundingSeries(['series_c', 'series_d', 'grant']), ['series_c+']), 'hunter series');

  // ─── Payloads ────────────────────────────────────────────────────────────
  const f = fr.sanitizeIcpFilters({ titles: ['ceo'], revenueRange: '5M-50M', fundingStage: 'seed, series a' });
  ok(() => assert.deepStrictEqual(fr.toApolloSearchPayload(f).revenue_range, { min: 5e6, max: 5e7 }), 'apollo payload');
  const pf = fr.toProspeoSearchFilters(f, {});
  ok(() => assert.deepStrictEqual(pf.company_funding, { stage: ['Seed', 'Series A'] }), 'prospeo funding payload');
  ok(() => assert.strictEqual(pf.company_revenue.min, '5M'), 'prospeo revenue payload');
  const basic = fr.toProspeoSearchFilters(f, { basicOnly: true });
  ok(() => assert.ok(!basic.company_funding && !basic.company_revenue), 'prospeo basic retry drops plan filters');
  ok(() => assert.deepStrictEqual(fr.toHunterDiscoverPayload(f).funding, { series: ['seed', 'series_a'] }), 'hunter payload');
  ok(() => assert.match(fr.toPdlSqlQuery(f), /job_company_inferred_revenue IN \('\$1M-\$10M', '\$10M-\$25M', '\$25M-\$50M'\)/), 'pdl sql');
  const none = fr.sanitizeIcpFilters({ titles: ['ceo'], revenueRange: 'lots', fundingStage: 'bootstrapped' });
  ok(() => assert.strictEqual(fr.toApolloSearchPayload(none).revenue_range, undefined), 'unreadable revenue sends nothing');
  ok(() => assert.strictEqual(fr.toHunterDiscoverPayload(none).funding, undefined), 'unreadable funding sends nothing');

  // ─── Provider totals ─────────────────────────────────────────────────────
  ok(() => assert.strictEqual(types.readProviderTotal(1234), 1234), 'number');
  ok(() => assert.strictEqual(types.readProviderTotal('56'), 56), 'string');
  ok(() => assert.strictEqual(types.readProviderTotal(-1), null), 'negative');
  ok(() => assert.strictEqual(types.readProviderTotal(undefined), null), 'missing');

  const realFetch = global.fetch;
  const json = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
  try {
    global.fetch = async () => json(200, { people: [], pagination: { total_entries: 4321 } });
    const apollo = require('../lib/lead-gen/adapters/apollo.ts').apolloLeadGenProvider;
    const ar = await apollo.searchLeads({ titles: ['ceo'] }, 'k');
    ok(() => assert.strictEqual(ar.totalAvailable, 4321), 'apollo total from pagination');
    global.fetch = async () => json(200, { people: [], total_entries: 99 });
    const ar2 = await apollo.searchLeads({ titles: ['ceo'] }, 'k');
    ok(() => assert.strictEqual(ar2.totalAvailable, 99), 'apollo top-level total');

    global.fetch = async () => json(200, { data: [], total: 777 });
    const pdl = require('../lib/lead-gen/adapters/pdl.ts').pdlLeadGenProvider;
    const pr2 = await pdl.searchLeads({ titles: ['ceo'] }, 'k');
    ok(() => assert.strictEqual(pr2.totalAvailable, 777), 'pdl total');
  } finally {
    global.fetch = realFetch;
  }

  const sent = [];
  const prospeo = require('../lib/lead-gen/adapters/prospeo.ts').createProspeoLeadGenProvider(async (url, init) => {
    sent.push(JSON.parse(init.body));
    return json(200, { error: false, results: [], pagination: { total_count: 2500, total_page: 1 } });
  });
  const pr = await prospeo.searchLeads({ titles: ['ceo'], revenueRange: '5M-50M', fundingStage: 'seed' }, 'k');
  ok(() => assert.strictEqual(pr.totalAvailable, 2500), 'prospeo total');
  ok(() => assert.deepStrictEqual(sent[0].filters.company_funding, { stage: ['Seed'] }), 'prospeo request carries funding');

  console.log(`${pass}/${pass} passed`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
