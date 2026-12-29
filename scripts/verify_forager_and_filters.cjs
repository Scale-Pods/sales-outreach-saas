/**
 * Forager (from its public API docs, mocked here) and the filter fixes: what each provider is
 * sent for locations, company names and sizes. Nothing leaves this machine.
 * Run: node scripts/verify_forager_and_filters.cjs
 */
require('tsx/cjs');
const assert = require('assert');
for (const k of ['APOLLO_API_KEY', 'HUNTER_API_KEY', 'PEOPLE_DATALAB_API_KEY', 'PDL_API_KEY', 'PROSPEO_API_KEY']) delete process.env[k];
process.env.FORAGER_API_KEY = 'test-forager';
process.env.FORAGER_ACCOUNT_ID = '42';
delete process.env.NEXT_PUBLIC_CREDIT_MARKUP;

const { createForagerLeadGenProvider } = require('../lib/lead-gen/adapters/forager.ts');
const { createProspeoLeadGenProvider } = require('../lib/lead-gen/adapters/prospeo.ts');
const { enrichPreviewLeads } = require('../lib/lead-gen/waterfall.ts');
const fr = require('../lib/lead-gen/filter-resolver.ts');
const cov = require('../lib/lead-gen/provider-coverage.ts');
const { leadRevealCredits } = require('../lib/lead-gen/credit-charge.ts');
const { maxRunCredits } = require('../lib/lead-gen/pricing.ts');
const { friendlyProviderError } = require('../lib/lead-gen/messages.ts');

let pass = 0;
const ok = (name) => { pass++; console.log('ok', name); };
const reply = (json, status = 200) => ({ ok: status < 300, status, json: async () => json, headers: { get: () => null } });

function forager({ unknown = [], searchStatus = 200, people = 25 } = {}) {
  const log = [];
  const fetchFn = async (url, init) => {
    const u = new URL(String(url));
    const body = init.body ? JSON.parse(init.body) : null;
    log.push({ path: u.pathname, q: u.searchParams.get('q'), body, key: init.headers['X-API-KEY'] });
    if (u.pathname.includes('/autocomplete/')) {
      const q = u.searchParams.get('q');
      return reply({ results: unknown.includes(q) ? [] : [{ id: q.length, text: q }] });
    }
    if (u.pathname.endsWith('/totals/')) return reply({ total_search_results: people, total_persons: people });
    if (u.pathname.endsWith('/person_role_search/')) {
      if (searchStatus !== 200) return reply({}, searchStatus);
      const n = Math.max(0, Math.min(10, people - body.page * 10));
      return reply({
        search_results: Array.from({ length: n }, (_, i) => {
          const id = body.page * 10 + i + 1;
          return {
            id, role_title: 'CEO',
            person: { id, full_name: `Ada ${id}`, first_name: 'Ada', last_name: String(id), linkedin_info: { public_identifier: `ada-${id}` }, location: { name: 'Austin, Texas' } },
            organization: { name: `Co ${id}`, domain: `co${id}.com`, employees_amount: 80 },
          };
        }),
      });
    }
    return reply({}, 404);
  };
  return { log, fetchFn };
}

const filters = { titles: 'founder, ceo', personLocations: 'US', companySize: '51-200', keywords: 'real estate', limit: 15, revealMode: 'preview' };

(async () => {
  // Search: ids looked up first, 10 per page, the account id in the path.
  let f = forager();
  let res = await createForagerLeadGenProvider(f.fetchFn).searchLeads(filters, 'test-forager');
  assert.strictEqual(res.leads.length, 15);
  assert.strictEqual(res.totalAvailable, 25);
  const pages = f.log.filter((c) => c.path.endsWith('/person_role_search/'));
  assert.deepStrictEqual(pages.map((c) => c.body.page), [0, 1]);
  assert.ok(pages[0].path.startsWith('/api/42/datastorage/') && pages[0].key === 'test-forager');
  assert.strictEqual(pages[0].body.role_title, '"founder" OR "ceo"');
  assert.deepStrictEqual(pages[0].body.person_locations, ['United States'.length]);
  assert.strictEqual(pages[0].body.organization_employees_start, 51);
  assert.strictEqual(pages[0].body.organization_employees_end, 200);
  assert.strictEqual(res.leads[0].linkedin_url, 'https://www.linkedin.com/in/ada-1');
  assert.strictEqual(leadRevealCredits(res.leads[0]), 0);
  ok('Forager search sends looked-up ids and pages by 10');

  // A later batch starts where the last one ended.
  f = forager();
  await createForagerLeadGenProvider(f.fetchFn).searchLeads({ ...filters, limit: 10, page: 2 }, 'k');
  assert.deepStrictEqual(f.log.filter((c) => c.path.endsWith('/person_role_search/')).map((c) => c.body.page), [1]);
  ok('a later batch asks for the next page');

  // A location Forager doesn't know: no paid search at all.
  f = forager({ unknown: ['Atlantis'] });
  res = await createForagerLeadGenProvider(f.fetchFn).searchLeads({ ...filters, personLocations: 'Atlantis' }, 'k');
  assert.strictEqual(res.leads.length, 0);
  assert.ok(/did not recognise/.test(res.error));
  assert.ok(!f.log.some((c) => c.path.endsWith('/person_role_search/')));
  ok('an unknown location stops the search instead of widening it');

  f = forager({ searchStatus: 402 });
  res = await createForagerLeadGenProvider(f.fetchFn).searchLeads(filters, 'k');
  assert.ok(res.quotaExceeded && res.rawStatus === 402);
  assert.ok(friendlyProviderError('forager', res.error).startsWith('Forager has no search allowance left'));
  ok('out of Forager credits is reported');

  // Reveal: email is submitted then polled, phone is direct, and only Forager is asked.
  const reveal = [];
  let polls = 0;
  const revealFetch = async (url, init) => {
    const u = new URL(String(url));
    reveal.push({ path: u.pathname, method: init.method, body: init.body ? JSON.parse(init.body) : null });
    assert.strictEqual(u.host, 'api-v2.forager.ai');
    if (u.pathname.endsWith('/work_emails/')) return reply({ job_id: 'j1', status: 'queued', status_check_url: 'https://elsewhere.example/' }, 202);
    if (u.pathname.endsWith('/work_emails/j1/')) return ++polls < 2 ? reply({ status: 'running' }) : reply({ status: 'completed', result: 'found', emails: [{ email: 'Ada@co1.com' }] });
    if (u.pathname.endsWith('/phone_numbers/')) return reply([{ phone_number: '+1 512 555 0100' }]);
    return reply({}, 404);
  };
  const lead = { source_provider: 'forager', reveal_handle: '7', first_name: 'Ada', last_name: '1', full_name: 'Ada 1', domain: 'co1.com', email: '', linkedin_url: 'https://www.linkedin.com/in/ada-1' };
  let out = await enrichPreviewLeads({ leads: [lead], preference: 'email_and_phone', fetchFn: revealFetch, pollDelayMs: 0 });
  assert.strictEqual(out.leads[0].email, 'ada@co1.com');
  assert.strictEqual(out.leads[0].phone, '+1 512 555 0100');
  assert.strictEqual(out.leads[0].enriched_by, 'forager');
  assert.strictEqual(out.creditsUsed, 20);
  assert.deepStrictEqual(reveal[0].body, { linkedin_public_identifier: 'ada-1' });
  assert.deepStrictEqual(reveal[reveal.length - 1].body, { person_id: 7 });
  assert.strictEqual(leadRevealCredits(out.leads[0]), maxRunCredits(['forager'], 'email_and_phone', 1));
  ok('Forager reveals email and phone, charged at what was held');

  // Nothing found: nothing charged, said so.
  out = await enrichPreviewLeads({ leads: [lead], preference: 'phone_only', fetchFn: async () => reply([]), pollDelayMs: 0 });
  assert.strictEqual(leadRevealCredits(out.leads[0], lead), 0);
  assert.strictEqual(out.errors[0].provider, 'forager');
  ok('a lead with no contact costs nothing');

  // Filters.
  const clean = fr.sanitizeIcpFilters({ companyNames: 'Johnson & Johnson', industries: 'Oil & Gas, Real Estate', personLocations: 'US, UK', titles: 'founders and CEOs' });
  assert.deepStrictEqual(clean.companyNames, ['Johnson & Johnson']);
  assert.deepStrictEqual(clean.industries, ['Oil & Gas', 'Real Estate']);
  assert.deepStrictEqual(clean.personLocations, ['United States', 'United Kingdom']);
  assert.deepStrictEqual(clean.titles, ['founders', 'CEOs']);
  ok('names with "&" stay whole and short country names are written out');

  assert.ok(fr.toPdlSqlQuery(fr.sanitizeIcpFilters({ titles: 'ceo', companySize: '5001+' })).includes("IN ('5001-10000', '10001+')"));
  ok('PDL "5001+" includes 5001-10000');

  const notes = cov.describeProviderCoverage(fr.sanitizeIcpFilters({ titles: 'ceo', companyType: 'government', emailStatus: ['unverified'] }), ['prospeo', 'hunter']);
  assert.deepStrictEqual(notes.map((n) => [n.provider, n.ignored]), [['prospeo', ['company type', 'email status']], ['hunter', ['email status']]]);
  assert.deepStrictEqual(cov.unmappedHunterLocations(fr.sanitizeIcpFilters({ personLocations: 'Lisbon, Canada' }), ['hunter']), ['Lisbon']);
  ok('the page is told what a provider will not filter by');

  const prospeoCalls = [];
  const prospeo = createProspeoLeadGenProvider(async (url) => { prospeoCalls.push(String(url)); return reply({ location_suggestions: [] }); });
  res = await prospeo.searchLeads({ titles: 'ceo', personLocations: 'Atlantis', limit: 5 }, 'k');
  assert.ok(/did not recognise/.test(res.error));
  assert.ok(!prospeoCalls.some((u) => u.endsWith('/search-person')));
  ok('Prospeo is not billed for a search without the location asked for');

  console.log(`${pass} Forager and filter checks passed`);
})().catch((e) => { console.error(e); process.exit(1); });
