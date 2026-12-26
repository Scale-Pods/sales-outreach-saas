require('tsx/cjs');
const assert = require('assert');
const fr = require('../lib/lead-gen/filter-resolver.ts');
const cov = require('../lib/lead-gen/provider-coverage.ts');
const samples = {
  titles:['ceo'], excludeTitles:['intern'], seniorities:['vp'], departments:['sales'], personLocations:['Canada'],
  companyLocations:['United States'], industries:['software'], keywords:['saas'], excludeKeywords:['agency'],
  companyNames:['Acme'], companyDomains:['acme.com'], companySize:'11-50', companyType:'private', technologies:['salesforce'],
  revenueRange:'1M-10M', fundingStage:'series_a', yearFoundedMin:2010, yearFoundedMax:2020, emailStatus:['verified'], hasPhone:true,
};
const fns = {
  apollo: (f)=>JSON.stringify(fr.toApolloSearchPayload(f)),
  hunter: (f)=>JSON.stringify([fr.toHunterDiscoverPayload(f), fr.toHunterMultiDomainPayload(f,['x.com'])]),
  pdl: (f)=>fr.toPdlSqlQuery(f),
  prospeo: (f)=>JSON.stringify(fr.toProspeoSearchFilters(f, { personLocations: f.personLocations, companyLocations: f.companyLocations })),
  // Forager takes ids looked up from the names, so a set filter stands in as a non-empty list.
  forager: (f)=>JSON.stringify(fr.toForagerSearchBody(f, Object.fromEntries(
    [['personLocations','personLocations'],['companyLocations','companyLocations'],['industries','industries'],['keywords','keywords'],['technologies','technologies'],['organizations','companyNames']]
      .map(([id, key]) => [id, (f[key] || []).map((_, i) => i + 1)])))),
};
let pass = 0;
const base = fr.sanitizeIcpFilters({ titles: [] });
for (const [p, fn] of Object.entries(fns)) {
  const b = fn(base);
  const ignored = Object.entries(samples)
    .filter(([k, v]) => fn(fr.sanitizeIcpFilters({ titles: [], [k]: v })) === b)
    .map(([k]) => k).filter((k) => !cov.POST_FILTERED_KEYS.includes(k)).sort();
  assert.deepStrictEqual(ignored, [...cov.PROVIDER_IGNORED_FILTERS[p]].sort(), `${p} table out of date`);
  pass++;
}
const f = fr.sanitizeIcpFilters({ titles: ['ceo'], departments: ['sales'], revenueRange: '1M-10M', technologies: ['hubspot'] });
const notes = cov.describeProviderCoverage(f, ['apollo', 'hunter']);
assert.deepStrictEqual(notes.map((n) => n.provider), ['apollo', 'hunter']); pass++;
assert.deepStrictEqual(notes[0].ignored, ['departments', 'technologies']); pass++;
assert.deepStrictEqual(notes[1].ignored, ['revenue range']); pass++;
assert.deepStrictEqual(cov.filtersIgnoredByAll(f, ['apollo', 'hunter', 'pdl']), []); pass++;
const g = fr.sanitizeIcpFilters({ titles: ['ceo'], revenueRange: 'lots of money' });
assert.deepStrictEqual(cov.filtersIgnoredByAll(g, ['apollo', 'prospeo']), ['revenue range']); pass++;
assert.strictEqual(cov.unreadableFilterText(g).length, 1); pass++;
assert.deepStrictEqual(cov.describeProviderCoverage(fr.sanitizeIcpFilters({ titles: ['ceo'] }), ['apollo', 'pdl']), []); pass++;
assert.deepStrictEqual(cov.filtersIgnoredByAll(f, ['mock']), []); pass++;
console.log(`${pass}/13 passed`);
