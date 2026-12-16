require('tsx/cjs');
const assert = require('assert');
const { heuristicParseNl } = require('../lib/lead-gen/heuristic-nl.ts');
const { sanitizeIcpFilters } = require('../lib/lead-gen/filter-resolver.ts');
let pass = 0;
let r = heuristicParseNl('Find 25 co-founders and CTOs of SaaS startups in Toronto with 50-200 employees, verified emails');
assert.deepStrictEqual(r.titles.sort(), ['co-founder', 'cto']); pass++;
assert.deepStrictEqual(r.personLocations, ['Toronto']); pass++;
assert.equal(r.companySize, '51-200'); pass++;
assert.equal(r.limit, 25); pass++;
assert.deepStrictEqual(r.emailStatus, ['verified']); pass++;
assert.ok(r.industries.includes('software') && r.keywords.includes('SaaS')); pass++;
r = heuristicParseNl('founders and co-founders of real estate agencies in Dubai under 10 employees');
assert.ok(r.titles.includes('founder') && r.titles.includes('co-founder')); pass++;
assert.equal(r.companySize, '1-10'); pass++;
assert.ok(r.industries.includes('real estate')); pass++;
r = heuristicParseNl('marketing directors at nonprofits in the UK');
assert.deepStrictEqual(r.titles, ['marketing director']); pass++;
assert.equal(r.companyType, 'non_profit'); pass++;
assert.ok(r.seniorities.includes('director')); pass++;
// No made-up default title any more
r = heuristicParseNl('companies in Berlin');
assert.deepStrictEqual(r.titles, []); assert.equal(r.limit, 5); pass++;
// Output survives sanitizing
const s = sanitizeIcpFilters(heuristicParseNl('VPs of sales at enterprise fintech firms in New York'));
assert.ok(s.seniorities.includes('vp')); assert.equal(s.companySize, '1001-5000'); pass++;
console.log(`${pass}/14 passed`);
