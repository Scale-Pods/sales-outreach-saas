/**
 * Lead Discovery: searches at providers with no free preview cost workspace credits, a contact
 * already paid for is not bought again, and saved results can be listed and downloaded.
 * Run: node scripts/verify_lead_search_fees_and_reuse.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const load = (p) => require(path.join(root, p));
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://fake.supabase.co';
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
const P = load('lib/lead-gen/pricing.ts');
const S = load('lib/lead-gen/stored-contacts.ts');
const L = load('lib/lead-gen/preview-links.ts');
const { createForagerLeadGenProvider } = load('lib/lead-gen/adapters/forager.ts');
const { runPaidSearch } = load('lib/lead-gen/paid-search.ts');
const { createProgressStore } = load('lib/lead-gen/job-progress.ts');

let ok = 0;
const t = async (name, fn) => { await fn(); ok++; console.log('ok', name); };
const json = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });

(async () => {
  await t('search fee: per page, only where there is no free preview, preview included', async () => {
    assert.strictEqual(P.searchFeeCredits('forager'), 4);
    assert.strictEqual(P.searchFeeCredits('prospeo'), 4.68);
    assert.strictEqual(P.searchFeeCredits('apollo'), 0);
    assert.strictEqual(P.maxSearchFeeCredits(['forager'], 'preview', 5), 4);
    assert.strictEqual(P.maxSearchFeeCredits(['forager'], 'preview', 25), 12);
    assert.strictEqual(P.maxSearchFeeCredits(['apollo', 'hunter', 'pdl'], 'preview', 50), 0);
    assert.strictEqual(P.searchFeeForRuns([{ provider_id: 'forager', billable_searches: 2 }, { provider_id: 'apollo' }]), 8);
  });

  await t('Forager reports the pages it bills: empty pages are free', async () => {
    const person = (i) => ({ person: { id: i, first_name: 'A', last_name: `B${i}`, full_name: `A B${i}` }, organization: {}, role_title: 'CEO' });
    const make = (perPage) => createForagerLeadGenProvider(async (url, init) => {
      if (url.includes('/totals/')) return json({ total_persons: 40 });
      const { page } = JSON.parse(init.body);
      return json({ search_results: Array.from({ length: perPage[page] || 0 }, (_, i) => person(page * 10 + i)) });
    }, () => '1');
    const two = await make([10, 3]).searchLeads({ titles: ['ceo'], limit: 20 }, 'k');
    assert.strictEqual(two.billableSearches, 2);
    const none = await make([0]).searchLeads({ titles: ['ceo'], limit: 20 }, 'k');
    assert.strictEqual(none.billableSearches, 0);
  });

  const paidLead = {
    id: 'old', full_name: 'Manoj M', source_provider: 'prospeo', enriched_by: 'apollo', enriched: true,
    linkedin_url: 'https://www.linkedin.com/in/manoj', email: 'manoj@acme.com', phone: null,
  };
  const again = { id: 'new', full_name: 'Manoj M', source_provider: 'forager', linkedin_url: 'http://linkedin.com/in/Manoj/', email: '', phone: null, is_obfuscated_contact: true };

  await t('a contact paid for before is filled in from saved results', async () => {
    const db = createFakeSupabase({ lead_gen_job_progress: [
      { job_id: 'j1', workspace_id: 'w1', results: [paidLead], updated_at: '2026-12-01T00:00:00Z' },
      { job_id: 'j2', workspace_id: 'w2', results: [{ ...paidLead, linkedin_url: 'https://linkedin.com/in/other', email: 'o@acme.com' }], updated_at: '2026-12-01T00:00:00Z' },
    ] });
    const stored = await S.loadStoredContacts(db, 'w1');
    const filled = S.withStoredContact(again, stored, 'email_only');
    assert.strictEqual(filled.email, 'manoj@acme.com');
    assert.strictEqual(filled.is_obfuscated_contact, false);
    assert.strictEqual(S.withStoredContact(again, stored, 'phone_only'), again, 'no phone was bought, so it is still looked up');
    const other = { ...again, linkedin_url: 'https://linkedin.com/in/other' };
    assert.strictEqual(S.withStoredContact(other, stored, 'email_only'), other, 'another workspace\'s contact is not used');
  });

  await t('a paid search charges the search once and not the contact it already had', async () => {
    const db = createFakeSupabase({ lead_gen_job_progress: [] });
    const progress = createProgressStore(db, 'w1');
    const charges = [];
    const asked = [];
    const run = { provider_id: 'forager', billable_searches: 1 };
    const out = await runPaidSearch(
      { workspaceId: 'w1', userId: 'u1', clientRef: null, filters: {}, targetCount: 1, providerOrder: ['forager'], page: 1, revealMode: 'email_only' },
      {
        store: { persisted: true, createJob: async () => 'job1', completeJob: async () => {} },
        progress,
        runWaterfall: async () => ({ job_id: 'job1', status: 'completed', leads: [again], leads_found: 1, duplicates_skipped: 0, provider_runs: [run] }),
        enrich: async (leads) => { asked.push(...leads); return { leads, errors: [] }; },
        reuse: (lead, mode) => S.withStoredContact(lead, S.indexStoredContacts([{ results: [paidLead] }]), mode),
        chargeSearch: async ({ runs }) => { const c = P.searchFeeForRuns(runs); charges.push(['search', c]); return { charged: c }; },
        charge: async ({ afters }) => { charges.push(['reveal', afters.length]); return { charged: 7.5 }; },
      }
    );
    assert.deepStrictEqual(charges, [['search', 4]]);
    assert.strictEqual(asked.length, 0, 'no provider is asked for it');
    assert.strictEqual(out.result.leads[0].email, 'manoj@acme.com');
    assert.strictEqual(out.creditsCharged, 4);
  });

  await t('finished searches and reveals are saved for download', async () => {
    const db = createFakeSupabase({ lead_gen_job_progress: [] });
    const store = { createJob: async () => 'job9', completeJob: async () => {} };
    const saved = await S.saveSearchResults({ store, admin: db, workspaceId: 'w1', userId: 'u1', leads: [{ ...paidLead, raw_payload: { big: 'x' } }], search: { filters: {}, provider_order: ['apollo'], reveal_mode: 'email_only', target_count: 1 } });
    assert.strictEqual(saved, true);
    const row = db.tables.lead_gen_job_progress[0];
    assert.strictEqual(row.state, 'done');
    assert.strictEqual(row.job_id, 'job9');
    assert.strictEqual(row.results[0].raw_payload, null);
    assert.strictEqual(await S.saveSearchResults({ store, admin: db, workspaceId: 'w1', userId: 'u1', leads: [], search: {} }), false);
  });

  await t('Prospeo and Forager get their search page and a filter list', async () => {
    const links = L.buildPreviewLinks({ titles: ['founder', 'ceo'], seniorities: ['c_suite'], personLocations: ['United States'], keywords: ['real estate'], companySize: '51-200' });
    assert.strictEqual(links.prospeo.url, 'https://app.prospeo.io/search/people');
    assert.match(links.prospeo.filterList, /Job Title: founder, ceo\nSeniority: c suite\nLocation: United States/);
    assert.strictEqual(links.forager.url, 'https://app.forager.ai/people-search');
    assert.ok(!/Seniority/.test(links.forager.filterList), 'Forager has no seniority filter');
    assert.match(links.forager.filterList, /Employees: 51-200/);
  });

  console.log(`\n${ok}/${ok} search fee and reuse checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
