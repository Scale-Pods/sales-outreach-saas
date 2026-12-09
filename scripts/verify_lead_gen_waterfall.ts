import assert from 'node:assert/strict';
import {
  buildApolloPreviewUrl,
  CANONICAL_EXPORT_HEADERS,
  createMemoryLeadGenStore,
  createMockLeadGenProvider,
  enrichPreviewLeads,
  estimateCredits,
  formatDiscoveredLeadsCsv,
  formatDiscoveredLeadsJson,
  LeadGenCircuitBreaker,
  runLeadGenWaterfall,
  sanitizeIcpFilters,
  toApolloSearchPayload,
  toHunterDiscoverPayload,
  toHunterMultiDomainPayload,
  toPdlSqlQuery,
} from '@/lib/lead-gen';
import { buildApolloMatchPayload, mapApolloPersonToLead } from '@/lib/lead-gen/adapters/apollo';
import { executeHunterDiscoverWithHealing } from '@/lib/lead-gen/adapters/hunter';
import { mapPdlRecordToLead } from '@/lib/lead-gen/adapters/pdl';
import { resolveHunterIndustriesSync } from '@/lib/lead-gen/hunter-taxonomy';
import {
  escapeCsvCell,
  formatAuditLogsCsv,
  sanitizeAuditDetails,
  type WorkspaceAuditLogRow,
} from '@/lib/email/workspace-audit';

const WORKSPACE_ID = '00000000-0000-4000-8000-000000000001';

async function testTier1PartialFillCascadesExactNeededToTier2() {
  const requestedCounts: number[] = [];

  const tier1 = createMockLeadGenProvider({
    id: 'apollo',
    handler: (filters) => {
      requestedCounts.push(filters.limit);
      // Return only 3 when 5 were requested
      return createMockLeadGenProvider({ id: 'apollo', maxReturn: 3, seedOffset: 0 }).searchLeads(
        filters,
        'mock'
      );
    },
  });

  const tier2 = createMockLeadGenProvider({
    id: 'hunter',
    handler: (filters) => {
      requestedCounts.push(filters.limit);
      return createMockLeadGenProvider({ id: 'hunter', seedOffset: 4 }).searchLeads(filters, 'mock');
    },
  });

  const res = await runLeadGenWaterfall({
    workspaceId: WORKSPACE_ID,
    icpFilters: { industry: 'B2B SaaS', location: 'US', titles: ['VP of Sales'] },
    targetCount: 5,
    providers: [tier1, tier2],
    store: createMemoryLeadGenStore(),
    circuitBreaker: new LeadGenCircuitBreaker(1, 60_000),
  });

  assert.deepEqual(requestedCounts, [5, 2], 'Tier 2 must request exact remaining needed=2');
  assert.equal(res.status, 'completed');
  assert.equal(res.leads_found, 5);
  assert.equal(res.provider_runs[0].accepted_count, 3);
  assert.equal(res.provider_runs[1].accepted_count, 2);
  console.log('✓ Test (a) passed: Tier 1 partial fill cascades exact remaining needed count to Tier 2');
}

async function testCrossProviderDupesAndExistingDncExcluded() {
  const store = createMemoryLeadGenStore({
    existingEmails: ['existing@northstarcloud.io'],
    blocklistedEmails: ['blocked@vanguardops.io'],
    blocklistedDomains: ['blockeddomain.io'],
  });

  const tier1 = createMockLeadGenProvider({
    id: 'apollo',
    handler: async () => ({
      rawStatus: 200,
      leads: [
        {
          first_name: 'Existing',
          last_name: 'Lead',
          full_name: 'Existing Lead',
          email: 'EXISTING@northstarcloud.io',
          title: 'VP',
          company: 'Northstar',
          domain: 'northstarcloud.io',
          location: 'US',
          industry: 'SaaS',
          source_provider: 'apollo',
        },
        {
          first_name: 'Blocked',
          last_name: 'User',
          full_name: 'Blocked User',
          email: 'blocked@vanguardops.io',
          title: 'CEO',
          company: 'Vanguard',
          domain: 'vanguardops.io',
          location: 'US',
          industry: 'SaaS',
          source_provider: 'apollo',
        },
        {
          first_name: 'Domain',
          last_name: 'Blocked',
          full_name: 'Domain Blocked',
          email: 'founder@blockeddomain.io',
          title: 'Founder',
          company: 'BlockedCo',
          domain: 'blockeddomain.io',
          location: 'US',
          industry: 'SaaS',
          source_provider: 'apollo',
        },
        {
          first_name: 'Valid',
          last_name: 'One',
          full_name: 'Valid One',
          email: 'valid.one@acme.io',
          title: 'VP Sales',
          company: 'Acme',
          domain: 'acme.io',
          location: 'US',
          industry: 'SaaS',
          source_provider: 'apollo',
        },
      ],
    }),
  });

  const tier2 = createMockLeadGenProvider({
    id: 'hunter',
    handler: async () => ({
      rawStatus: 200,
      leads: [
        // Cross-provider duplicate of Valid One
        {
          first_name: 'Valid',
          last_name: 'One',
          full_name: 'Valid One',
          email: 'valid.one@acme.io',
          title: 'VP Sales',
          company: 'Acme',
          domain: 'acme.io',
          location: 'US',
          industry: 'SaaS',
          source_provider: 'hunter',
        },
        {
          first_name: 'Valid',
          last_name: 'Two',
          full_name: 'Valid Two',
          email: 'valid.two@beta.io',
          title: 'Head of Growth',
          company: 'Beta',
          domain: 'beta.io',
          location: 'US',
          industry: 'SaaS',
          source_provider: 'hunter',
        },
      ],
    }),
  });

  const res = await runLeadGenWaterfall({
    workspaceId: WORKSPACE_ID,
    icpFilters: { industry: 'SaaS' },
    targetCount: 2,
    providers: [tier1, tier2],
    store,
    circuitBreaker: new LeadGenCircuitBreaker(1, 60_000),
  });

  assert.equal(res.leads_found, 2);
  assert.equal(res.duplicates_skipped, 4, '3 existing/DNC + 1 cross-provider duplicate must be skipped');
  assert.deepEqual(
    res.leads.map((l) => l.email),
    ['valid.one@acme.io', 'valid.two@beta.io']
  );
  console.log('✓ Test (b) passed: Cross-provider duplicates and existing/DNC leads stripped cleanly');
}

async function test429TripsCircuitBreakerAndFailsOver() {
  let tier1Calls = 0;
  let tier2Calls = 0;

  const tier1 = createMockLeadGenProvider({
    id: 'apollo',
    handler: async () => {
      tier1Calls += 1;
      return { leads: [], rawStatus: 429, rateLimited: true, error: 'Rate limit exceeded' };
    },
  });

  const tier2 = createMockLeadGenProvider({
    id: 'hunter',
    handler: async (filters) => {
      tier2Calls += 1;
      return createMockLeadGenProvider({ id: 'hunter', seedOffset: 2 }).searchLeads(filters, 'mock');
    },
  });

  const breaker = new LeadGenCircuitBreaker(1, 60_000);

  const run1 = await runLeadGenWaterfall({
    workspaceId: WORKSPACE_ID,
    icpFilters: { industry: 'Fintech' },
    targetCount: 2,
    providers: [tier1, tier2],
    store: createMemoryLeadGenStore(),
    circuitBreaker: breaker,
  });

  assert.equal(run1.leads_found, 2);
  assert.equal(run1.provider_runs[0].status, 'rate_limited');
  assert.equal(run1.provider_runs[1].status, 'success');
  assert.equal(breaker.isOpen('apollo'), true);

  // Second run must skip Tier 1 immediately via circuit_open without calling Tier 1
  const run2 = await runLeadGenWaterfall({
    workspaceId: WORKSPACE_ID,
    icpFilters: { industry: 'Fintech' },
    targetCount: 2,
    providers: [tier1, tier2],
    store: createMemoryLeadGenStore(),
    circuitBreaker: breaker,
  });

  assert.equal(tier1Calls, 1, 'Tier 1 must not be called while circuit breaker is open');
  assert.equal(tier2Calls, 2);
  assert.equal(run2.provider_runs[0].status, 'circuit_open');
  assert.equal(run2.leads_found, 2);
  console.log('✓ Test (c) passed: 429 trips circuit breaker and fails over cleanly to Tier 2');
}

function testAuditSanitizerAndCsvFormulaNeutralization() {
  const sanitized = sanitizeAuditDetails({
    mode: 'live',
    api_key: 'sk_live_secret_123',
    nested: {
      password: 'hunter2',
      token: 'tok_abc',
      safe_count: 5,
    },
  });

  assert.equal(sanitized.mode, 'live');
  assert.equal(sanitized.api_key, undefined);
  assert.equal(sanitized.nested.password, undefined);
  assert.equal(sanitized.nested.token, undefined);
  assert.equal(sanitized.nested.safe_count, 5);

  assert.equal(escapeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"`);
  assert.equal(escapeCsvCell('+1+1'), '\'+1+1');
  assert.equal(escapeCsvCell('-cmd'), '\'-cmd');
  assert.equal(escapeCsvCell('@SUM(A1:A2)'), '\'@SUM(A1:A2)');

  const csv = formatAuditLogsCsv([
    {
      id: '1',
      workspace_id: WORKSPACE_ID,
      activity_type: 'lead_gen.search',
      user_name: '=evil@user.com',
      ip_address: '127.0.0.1',
      details: { target: 10 },
      affected_count: 10,
      created_at: '2026-12-08T12:00:00Z',
    } as WorkspaceAuditLogRow,
  ]);
  assert.ok(csv.includes("'=evil@user.com"), 'CSV export must neutralize formula-injection cells');
  console.log('✓ Test (d) passed: Audit sanitizer strips secrets & CSV neutralizes formula injection');
}

async function testExpandedFilterResolverPreviewGuardAndCredits() {
  // 1. Input sanitizer: "founder and Ceo" + "realestate" + "Private"
  const sanitized = sanitizeIcpFilters({
    titles: 'founder and Ceo',
    keywords: 'realestate',
    personLocations: 'Toronto',
    companySize: '51-200',
    companyType: 'Private',
    emailStatus: 'verified',
    revealMode: 'preview',
    limit: 5,
  });

  assert.deepEqual(sanitized.titles, ['founder', 'Ceo']);
  assert.deepEqual(sanitized.keywords, ['real estate']);
  assert.equal(sanitized.companyType, 'private');

  // 2. Hunter resolver maps 'private' -> 'privately held' (never 'Private')
  const hunterPayload = toHunterDiscoverPayload(sanitized);
  assert.deepEqual(hunterPayload.company_type, { include: ['privately held'] });
  assert.deepEqual(hunterPayload.headcount, ['51-200']);

  // Unmapped companyType omitted
  const unmappedSanitized = sanitizeIcpFilters({ titles: 'founder', companyType: 'InvalidBogusType', limit: 5 });
  assert.equal(toHunterDiscoverPayload(unmappedSanitized).company_type, undefined);

  // 3. Apollo payload maps ranges with commas
  const apolloPayload = toApolloSearchPayload(sanitized);
  assert.deepEqual(apolloPayload.organization_num_employees_ranges, ['51,200']);
  assert.deepEqual(apolloPayload.person_titles, ['founder', 'Ceo']);

  // 4. PDL builds valid SQL with zero minimum_should_match
  const pdlSql = toPdlSqlQuery(sanitized);
  assert.ok(pdlSql.startsWith('SELECT * FROM person WHERE '), `Unexpected PDL SQL: ${pdlSql}`);
  assert.equal(pdlSql.includes('minimum_should_match'), false);
  assert.ok(pdlSql.includes("job_company_type = 'private'"));

  // 5. PDL automatically skips in 0-credit preview mode
  let pdlCalled = 0;
  const mockApollo = createMockLeadGenProvider({ id: 'apollo', maxReturn: 2 });
  const mockPdl = createMockLeadGenProvider({
    id: 'pdl',
    handler: async () => {
      pdlCalled += 1;
      return { leads: [], rawStatus: 200 };
    },
  });
  const previewRun = await runLeadGenWaterfall({
    workspaceId: WORKSPACE_ID,
    icpFilters: sanitized,
    targetCount: 5,
    providers: [mockApollo, mockPdl],
    store: createMemoryLeadGenStore(),
    circuitBreaker: new LeadGenCircuitBreaker(1, 60_000),
  });
  assert.equal(pdlCalled, 0, 'PDL must be skipped in 0-credit preview mode');
  assert.equal(previewRun.provider_runs[1].status, 'skipped');

  // 6. Apollo direct URL format
  const apolloUrl = buildApolloPreviewUrl(sanitized);
  assert.ok(apolloUrl.startsWith('https://app.apollo.io/#/people?page=1'));
  assert.ok(apolloUrl.includes('contactEmailStatusV2[]=verified'));
  assert.ok(apolloUrl.includes('personTitles[]=founder'));
  assert.ok(apolloUrl.includes('personTitles[]=Ceo'));
  assert.ok(apolloUrl.includes('personLocations[]=Toronto'));
  assert.ok(apolloUrl.includes('qOrganizationKeywordTags[]=real%20estate'));
  assert.ok(apolloUrl.includes('sortByField=recommendations_score'));

  // 7. Credit estimator
  assert.equal(estimateCredits('apollo', 'preview', 5), 0);
  assert.equal(estimateCredits('apollo', 'email_only', 1), 1);
  assert.equal(estimateCredits('apollo', 'phone_only', 1), 5);
  assert.equal(estimateCredits('apollo', 'email_and_phone', 1), 6);
  assert.equal(estimateCredits('hunter', 'email_only', 1), 1);
  assert.equal(estimateCredits('hunter', 'phone_only', 1), null);
  assert.equal(estimateCredits('pdl', 'email_only', 1), 1);

  console.log('✓ Test (e) passed: Filter resolver, Hunter enum, PDL SQL + preview skip, Apollo URL, credits');
}

async function testHunterEnrichNoPdlLeakApolloRichAndCsvJsonExport() {
  // 1. Hunter discover payload uses full limit >= 10 (never capped at 3) + multi-domain search maps limit
  const bigFilters = sanitizeIcpFilters({ titles: 'founder', seniorities: ['founder'], limit: 25 });
  assert.equal(toHunterDiscoverPayload(bigFilters).limit, 25);
  assert.equal(toHunterMultiDomainPayload(bigFilters).limit, 25);
  assert.equal(toHunterMultiDomainPayload(bigFilters).seniority, 'executive');

  // 2. Hunter enrich uses multi-domain-search/reveal or domain-search and NEVER leaks into PDL
  const calledUrls: string[] = [];
  const fakeFetch: typeof fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calledUrls.push(url);
    if (url.includes('multi-domain-search/reveal')) {
      return new Response(
        JSON.stringify({ data: { contacts: [{ email: 'jane@acme.io', phone_number: '+14155550101' }] } }),
        { status: 200 }
      );
    }
    if (url.includes('v2/domain-search')) {
      return new Response(
        JSON.stringify({
          data: {
            organization: 'The Agency RE',
            emails: [
              { value: 'ceo@theagencyre.com', first_name: 'Mauricio', last_name: 'Umansky', position: 'CEO' },
            ],
          },
        }),
        { status: 200 }
      );
    }
    throw new Error(`Unexpected external fetch to ${url}`);
  }) as typeof fetch;

  const enrichRes = await enrichPreviewLeads({
    preference: 'email_only',
    byokOverrides: { hunter: 'fake_hunter_key', pdl: 'fake_pdl_key' },
    fetchFn: fakeFetch,
    leads: [
      {
        first_name: 'Jane',
        last_name: 'Doe',
        full_name: 'Jane Doe',
        email: '',
        title: 'Founder',
        company: 'Acme',
        domain: 'acme.io',
        location: 'US',
        industry: 'SaaS',
        source_provider: 'hunter',
        record_kind: 'person',
        reveal_handle: 'hdl_123',
      },
      {
        first_name: '',
        last_name: '',
        full_name: 'The Agency RE',
        email: '',
        title: '',
        company: 'The Agency RE',
        domain: 'theagencyre.com',
        location: 'US',
        industry: 'Real Estate',
        source_provider: 'hunter',
        record_kind: 'company',
      },
    ],
  });

  assert.equal(calledUrls.some((u) => u.includes('peopledatalabs.com')), false, 'Hunter rows must never route to PDL');
  assert.equal(calledUrls[0].includes('multi-domain-search/reveal'), true);
  assert.equal(calledUrls[1].includes('v2/domain-search'), true);
  assert.equal(enrichRes.leads[0].email, 'jane@acme.io');
  assert.equal(enrichRes.leads[1].email, 'ceo@theagencyre.com');
  assert.equal(enrichRes.leads[1].full_name, 'Mauricio Umansky');

  // 3. Apollo preview availability + full enriched fields extraction
  const apolloPreview = mapApolloPersonToLead({
    id: 'ap_1',
    first_name: 'Joe',
    last_name_obfuscated: 'Wa***g',
    title: 'Founder',
    last_refreshed_at: '2026-11-15T00:00:00Z',
    has_email: true,
    has_city: true,
    has_direct_phone: 'Yes',
    organization: { name: 'ZW Consulting', has_industry: true, has_employee_count: true, has_revenue: true },
  });
  assert.ok(apolloPreview?.availability?.has_city);
  assert.ok(apolloPreview?.availability?.has_revenue);
  assert.equal(apolloPreview?.availability?.last_refreshed_at, '2026-11-15T00:00:00Z');

  const apolloEnriched = mapApolloPersonToLead(
    {
      id: 'ap_1',
      first_name: 'Joe',
      last_name: 'Wang',
      name: 'Joe Wang',
      email: 'joe@zwconsulting.com',
      email_status: 'verified',
      title: 'Founder',
      headline: 'Founder at ZW Consulting',
      city: 'Toronto',
      state: 'Ontario',
      country: 'Canada',
      phone_numbers: [{ sanitized_number: '+14165550199' }],
      organization: {
        name: 'ZW Consulting',
        primary_domain: 'zwconsulting.com',
        website_url: 'https://zwconsulting.com',
        industry: 'Real Estate',
        estimated_num_employees: 85,
        annual_revenue_printed: '$12M',
        keywords: ['real estate', 'advisory'],
        technology_names: ['HubSpot', 'Salesforce'],
        latest_funding_stage: 'Series A',
      },
    },
    '',
    true
  );
  assert.equal(apolloEnriched?.annual_revenue, '$12M');
  assert.equal(apolloEnriched?.company_size, '85');
  assert.equal(apolloEnriched?.funding_stage, 'Series A');
  assert.deepEqual(apolloEnriched?.technologies, ['HubSpot', 'Salesforce']);

  // 4. Re-importable CSV & JSON exporters with formula neutralization
  const csvOut = formatDiscoveredLeadsCsv(
    [
      {
        ...apolloEnriched!,
        full_name: '=CMD("evil")',
      },
    ],
    'US Founders'
  );
  assert.ok(csvOut.startsWith(CANONICAL_EXPORT_HEADERS.join(',')));
  assert.ok(csvOut.includes(`"'=CMD(""evil"")"`), 'CSV export must neutralize leading = formulas');

  const jsonParsed = JSON.parse(formatDiscoveredLeadsJson([apolloEnriched!], 'US Founders'));
  assert.equal(jsonParsed[0].email, 'joe@zwconsulting.com');
  assert.equal(jsonParsed[0].revenue, '$12M');
  assert.equal(jsonParsed[0].list_tag, 'US Founders');
  assert.equal(jsonParsed[0].enriched, true);

  console.log('✓ Test (f) passed: Hunter reveal/domain-search isolation, Apollo rich data, CSV/JSON exports');
}

async function testPdlScrubCrossUnlockApolloPollOnlyAndHunterHealing() {
  // 1. PDL boolean scrubbing + Unicode title-casing + fallback location + rich fields
  const pdlRaw = {
    id: 'pdl_frank_1',
    full_name: 'frank hübecker',
    first_name: 'frank',
    last_name: 'hübecker',
    job_title: 'regionalverkaufsleiter rhein-ruhr',
    work_email: true,
    mobile_phone: true,
    location_name: true,
    linkedin_url: 'linkedin.com/in/frank-hübecker-b1963810a',
    facebook_url: 'facebook.com/frank.hubecker',
    job_company_name: 'wilkhahn',
    job_company_website: 'wilkhahn.com',
    job_company_size: '201-500',
    job_company_founded: 1907,
    job_company_industry: 'furniture',
    job_company_industry_v2: 'furniture and home furnishings manufacturing',
    job_company_linkedin_url: 'linkedin.com/company/wilkhahn',
    job_company_twitter_url: 'twitter.com/wilkhahn',
    job_company_location_name: 'bad münder am deister, lower saxony, germany',
  };

  const pdlLead = mapPdlRecordToLead(pdlRaw, '', false)!;
  assert.ok(pdlLead);
  assert.equal(pdlLead.full_name, 'Frank Hübecker');
  assert.equal(pdlLead.location.includes('Bad Münder'), true, 'Must use company location fallback instead of true');
  assert.equal(pdlLead.location.toLowerCase(), 'bad münder am deister, lower saxony, germany');
  assert.equal(pdlLead.access_tier, 'pdl_starter_masked');
  assert.equal(pdlLead.is_obfuscated_contact, true);
  assert.equal(pdlLead.founded_year, 1907);
  assert.equal(pdlLead.linkedin_url, 'https://linkedin.com/in/frank-hübecker-b1963810a');
  assert.equal(pdlLead.company_linkedin_url, 'https://linkedin.com/company/wilkhahn');

  // 2. Masked PDL Starter cross-provider email unlock routes to Hunter/Apollo and NEVER re-calls PDL enrich
  const pdlUnlockUrls: string[] = [];
  const crossUnlockFetch: typeof fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    pdlUnlockUrls.push(url);
    if (url.includes('hunter.io/v2/email-finder')) {
      return new Response(
        JSON.stringify({ data: { email: 'frank.hubecker@wilkhahn.com', verification: { status: 'valid' } } }),
        { status: 200 }
      );
    }
    throw new Error(`Unexpected URL during PDL cross-unlock: ${url}`);
  }) as typeof fetch;

  const unlockedRes = await enrichPreviewLeads({
    preference: 'email_only',
    byokOverrides: { hunter: 'fake_hunter', apollo: 'fake_apollo', pdl: 'fake_pdl' },
    fetchFn: crossUnlockFetch,
    pollDelayMs: 0,
    leads: [pdlLead],
  });

  assert.equal(
    pdlUnlockUrls.some((u) => u.includes('peopledatalabs.com')),
    false,
    'Masked PDL Starter email unlock must never re-call PDL enrich'
  );
  assert.equal(unlockedRes.leads[0].email, 'frank.hubecker@wilkhahn.com');
  assert.equal(unlockedRes.leads[0].enriched_by, 'hunter');
  assert.equal(unlockedRes.leads[0].access_tier, 'enriched');
  assert.equal(unlockedRes.leads[0].source_provider, 'pdl');

  // 3. Duplicate credit burn protection: re-running email_only skips already enriched lead
  let dupBurnCalled = 0;
  const dupRes = await enrichPreviewLeads({
    preference: 'email_only',
    byokOverrides: { hunter: 'fake_hunter', apollo: 'fake_apollo', pdl: 'fake_pdl' },
    fetchFn: (async () => {
      dupBurnCalled += 1;
      return new Response('{}', { status: 200 });
    }) as typeof fetch,
    leads: unlockedRes.leads,
  });
  assert.equal(dupBurnCalled, 0, 'Already-enriched lead must not burn credits again');
  assert.equal(dupRes.skippedAlreadyEnriched, 1);

  // 4. Apollo phone reveal sets poll_only=true, omits webhook_url, and polls webhook_result
  const apolloPayloads: any[] = [];
  const apolloPhoneFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('apollo.io/api/v1/people/match')) {
      apolloPayloads.push(JSON.parse(String(init?.body || '{}')));
      return new Response(
        JSON.stringify({
          request_id_str: 'req_99887766',
          phone_enrichment: { status: 'pending' },
          person: {
            id: 'ap_phone_1',
            first_name: 'Franziska',
            last_name: 'Walz',
            name: 'Franziska Walz',
            email: 'franziska.walz@wbs-it.de',
            organization: { name: 'WBS IT', primary_domain: 'wbs-it.de', phone: '+49341000000' },
          },
        }),
        { status: 200 }
      );
    }
    if (url.includes('apollo.io/api/v1/webhook_result/req_99887766')) {
      return new Response(
        JSON.stringify({
          person: {
            phone_numbers: [{ sanitized_number: '+491701234567', type: 'mobile', status: 'verified' }],
          },
        }),
        { status: 200 }
      );
    }
    throw new Error(`Unexpected Apollo URL: ${url}`);
  }) as typeof fetch;

  const apolloPhoneRes = await enrichPreviewLeads({
    preference: 'phone_only',
    byokOverrides: { apollo: 'fake_apollo' },
    fetchFn: apolloPhoneFetch,
    pollDelayMs: 0,
    leads: [
      {
        id: 'lead_ap_1',
        first_name: 'Franziska',
        last_name: 'Walz',
        full_name: 'Franziska Walz',
        email: 'franziska.walz@wbs-it.de',
        title: 'HR-Manager',
        company: 'WBS IT',
        domain: 'wbs-it.de',
        location: 'Germany',
        industry: 'IT',
        source_provider: 'apollo',
      },
    ],
  });

  assert.equal(apolloPayloads[0].poll_only, true, 'Apollo phone reveal must pass poll_only=true');
  assert.equal(apolloPayloads[0].webhook_url, undefined, 'Apollo poll_only must omit webhook_url');
  assert.equal(apolloPhoneRes.leads[0].phone, '+491701234567');
  assert.equal(apolloPhoneRes.leads[0].company_phone, '+49341000000');
  assert.equal(apolloPhoneRes.leads[0].phone_status, 'revealed');
  assert.equal(apolloPhoneRes.enrichedCount, 1);

  // Also test pending fallback when poll remains pending
  const apolloPendingRes = await enrichPreviewLeads({
    preference: 'phone_only',
    byokOverrides: { apollo: 'fake_apollo' },
    pollDelayMs: 0,
    fetchFn: (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('people/match')) {
        return new Response(
          JSON.stringify({
            request_id_str: 'req_pending_1',
            phone_enrichment: { status: 'pending' },
            person: { id: 'ap_2', first_name: 'Max', last_name: 'Mustermann' },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ status: 'pending' }), { status: 202 });
    }) as typeof fetch,
    leads: [
      {
        id: 'lead_ap_pending',
        first_name: 'Max',
        last_name: 'Mustermann',
        full_name: 'Max Mustermann',
        email: 'max@example.de',
        title: 'HR',
        company: 'Example GmbH',
        domain: 'example.de',
        location: 'Germany',
        industry: 'IT',
        source_provider: 'apollo',
      },
    ],
  });
  assert.equal(apolloPendingRes.leads[0].phone_status, 'pending');
  assert.equal(apolloPendingRes.leads[0].phone_poll_request_id, 'req_pending_1');

  // 5. Hunter IT mapping & self-healing retry on 400 invalid industry
  const indMap = resolveHunterIndustriesSync(['IT', 'UnknownNicheVertical']);
  assert.deepEqual(indMap.mappedIndustries, ['IT Services and IT Consulting']);
  assert.deepEqual(indMap.fallbackKeywords, ['UnknownNicheVertical']);

  const hunterBodies: any[] = [];
  const healRes = await executeHunterDiscoverWithHealing({
    canonical: sanitizeIcpFilters({
      titles: 'HR',
      personLocations: 'Germany',
      industries: 'CustomBadIndustry',
      companySize: '201-500',
      limit: 5,
    }),
    apiKey: 'fake_hunter',
    taxonomyMap: new Map([['custombadindustry', 'CustomBadIndustry']]),
    fetchFn: (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}'));
      hunterBodies.push(body);
      if (hunterBodies.length === 1) {
        return new Response(
          JSON.stringify({ errors: [{ id: 'invalid_industry', details: 'The supplied industry is not valid.' }] }),
          { status: 400 }
        );
      }
      return new Response(JSON.stringify({ data: [{ domain: 'wbs-it.de', organization: 'WBS IT' }] }), {
        status: 200,
      });
    }) as typeof fetch,
  });
  assert.equal(healRes.ok, true);
  assert.equal(hunterBodies.length, 2, 'Must retry once after self-healing');
  assert.equal(hunterBodies[1].industry, undefined, 'Must strip rejected industry on retry');
  assert.deepEqual(hunterBodies[1].keywords.include, ['CustomBadIndustry']);
  assert.ok(healRes.adaptationNotes.some((n) => n.includes('Healed invalid Hunter industry')));

  // 6. Full 34-column CSV export sanity
  const fullCsv = formatDiscoveredLeadsCsv(
    [
      {
        ...unlockedRes.leads[0],
        phone: '+491701234567',
        company_phone: '+49341000000',
        city: 'Bad Münder',
        employee_count: 350,
        technologies: ['SAP', 'HubSpot'],
      },
    ],
    'Germany HR'
  );
  assert.ok(fullCsv.startsWith(CANONICAL_EXPORT_HEADERS.join(',')));
  assert.ok(fullCsv.includes('frank.hubecker@wilkhahn.com'));
  assert.ok(fullCsv.includes('+491701234567'));
  assert.ok(fullCsv.includes('1907'));
  assert.ok(fullCsv.includes('SAP; HubSpot'));
  assert.ok(!fullCsv.includes(',true,Bad'), 'Location must never contain literal true');

  console.log('✓ Test (g) passed: PDL scrub + cross-unlock, Apollo poll_only, Hunter healing, 34-col export');
}

async function testCrossProviderIdGuardPdlRichHunterDeptLimitAndRichExport() {
  // 1. Cross-provider Apollo match for a PDL lead omits PDL ID (PZdHcZRbKOPdO0f3scIw_0000)
  const pdlRow = {
    id: 'ui-1',
    provider_person_id: 'PZdHcZRbKOPdO0f3scIw_0000',
    source_provider: 'pdl',
    first_name: 'Eric',
    last_name: 'Brabaender',
    full_name: 'Eric Brabaender',
    email: 'eric.brabaender@empolis.com',
    domain: 'empolis.com',
    company: 'Empolis',
    linkedin_url: 'https://linkedin.com/in/eric-brabaender',
    raw_payload: { id: 'PZdHcZRbKOPdO0f3scIw_0000', mobile_phone: true },
  };
  const crossMatchPayload = buildApolloMatchPayload(pdlRow, { needEmail: false, needPhone: true });
  assert.equal(crossMatchPayload.id, undefined, 'Non-Apollo ID must NEVER be passed to Apollo');
  assert.equal(crossMatchPayload.linkedin_url, 'https://linkedin.com/in/eric-brabaender');
  assert.equal(crossMatchPayload.first_name, 'Eric');
  assert.equal(crossMatchPayload.last_name, 'Brabaender');
  assert.equal(crossMatchPayload.domain, 'empolis.com');
  assert.equal(crossMatchPayload.poll_only, true);

  // Apollo-origin lead with 24-hex ObjectId DOES pass id
  const apolloNativePayload = buildApolloMatchPayload(
    {
      source_provider: 'apollo',
      provider_person_id: '57d0bdb0a6da987e8507c25d',
      first_name: 'Jane',
      last_name: 'Doe',
      full_name: 'Jane Doe',
      email: '',
      domain: 'acme.io',
      company: 'Acme',
    },
    { needEmail: true, needPhone: false }
  );
  assert.equal(apolloNativePayload.id, '57d0bdb0a6da987e8507c25d');

  // 2. PDL preserves real mobile_phone, phone_numbers, experience, education, skills immediately
  const richPdl = mapPdlRecordToLead({
    id: 'pdl_rich_1',
    full_name: 'hannah meyer',
    first_name: 'hannah',
    last_name: 'meyer',
    job_title: 'vp of people',
    work_email: 'hannah.meyer@empolis.com',
    mobile_phone: '+491711112233',
    phone_numbers: ['+491711112233', '+49631000111'],
    location_name: true,
    job_company_location_name: 'kaiserslautern, rhineland-palatinate, germany',
    job_company_name: 'empolis',
    job_company_website: 'empolis.com',
    skills: ['talent acquisition', 'hr strategy'],
    languages: ['german', 'english'],
    inferred_years_experience: 11,
    experience: [
      { title: { name: 'vp of people' }, company: { name: 'empolis' }, start_date: '2021-03', is_primary: true },
    ],
    education: [{ school: { name: 'tu kaiserslautern' }, degrees: ['mba'], end_date: '2014' }],
  })!;
  assert.equal(richPdl.email, 'hannah.meyer@empolis.com');
  assert.equal(richPdl.phone, '+491711112233');
  assert.equal(richPdl.all_phones?.length, 2);
  assert.equal(richPdl.access_tier, 'pdl_unlocked');
  assert.equal(richPdl.experience?.[0]?.company, 'Empolis');
  assert.equal(richPdl.education?.[0]?.school, 'Tu Kaiserslautern');
  assert.deepEqual(richPdl.skills, ['talent acquisition', 'hr strategy']);
  assert.ok(!richPdl.location.toLowerCase().includes('true'));

  // 3. Hunter domain-search passes mapped department (HR -> hr), respects limit=3, reads X-Credits-Used
  const capturedUrls: string[] = [];
  const hunterRes = await enrichPreviewLeads({
    preference: 'email_only',
    domainContactLimit: 3,
    icpFilterContext: { titles: ['HR'] },
    byokOverrides: { hunter: 'fake_hunter' },
    fetchFn: (async (input: RequestInfo | URL) => {
      const url = String(input);
      capturedUrls.push(url);
      return new Response(
        JSON.stringify({
          data: {
            organization: 'Rku.it',
            emails: [
              { value: 'hr1@rku-it.de', first_name: 'Anna', last_name: 'Berg', position: 'HR Director', confidence: 95, decision_maker: true },
              { value: 'hr2@rku-it.de', first_name: 'Ben', last_name: 'Klein', position: 'HR Manager', confidence: 91 },
            ],
          },
        }),
        { status: 200, headers: { 'X-Credits-Used': '1' } }
      );
    }) as typeof fetch,
    leads: [
      {
        id: 'co_1',
        first_name: '',
        last_name: '',
        full_name: 'Rku.it',
        email: '',
        title: '',
        company: 'Rku.it',
        domain: 'rku-it.de',
        location: 'Germany',
        industry: 'IT Services and IT Consulting',
        source_provider: 'hunter',
        record_kind: 'company',
      },
    ],
  });
  assert.ok(capturedUrls[0].includes('department=hr'), `Must pass department=hr: ${capturedUrls[0]}`);
  assert.ok(capturedUrls[0].includes('limit=3'), `Must pass requested limit=3: ${capturedUrls[0]}`);
  assert.equal(hunterRes.creditsUsed, 1);
  assert.equal(hunterRes.leads.length, 2);
  assert.equal(hunterRes.leads[0].email_confidence, 95);
  assert.equal(hunterRes.leads[0].decision_maker, true);

  // 4. Rich CSV & JSON export verification
  const csvRich = formatDiscoveredLeadsCsv([richPdl], 'DE HR');
  assert.ok(csvRich.includes('email_confidence,'));
  assert.ok(csvRich.includes('experience_summary,'));
  assert.ok(csvRich.includes('+491711112233; +49631000111'));
  assert.ok(csvRich.includes('talent acquisition; hr strategy'));

  const jsonRich = JSON.parse(formatDiscoveredLeadsJson([hunterRes.leads[0]], 'DE HR'));
  assert.equal(jsonRich[0].email_confidence, 95);
  assert.equal(jsonRich[0].decision_maker, 'true');

  console.log('✓ Test (h) passed: Cross-provider ID guard, PDL rich extraction, Hunter dept/limit/credits, rich export');
}

async function main() {
  await testTier1PartialFillCascadesExactNeededToTier2();
  await testCrossProviderDupesAndExistingDncExcluded();
  await test429TripsCircuitBreakerAndFailsOver();
  testAuditSanitizerAndCsvFormulaNeutralization();
  await testExpandedFilterResolverPreviewGuardAndCredits();
  await testHunterEnrichNoPdlLeakApolloRichAndCsvJsonExport();
  await testPdlScrubCrossUnlockApolloPollOnlyAndHunterHealing();
  await testCrossProviderIdGuardPdlRichHunterDeptLimitAndRichExport();
  console.log('\nALL LEAD GEN WATERFALL & AUDIT TESTS PASSED (8/8)');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
