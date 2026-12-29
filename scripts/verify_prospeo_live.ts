// Guarded live Prospeo verification script (Stage 1: no DB writes).
// Refuses to run unless PROSPEO_LIVE_TEST=1 is explicitly set.
if (process.env.PROSPEO_LIVE_TEST !== '1') {
  console.error('Refusing to spend Prospeo credits: set PROSPEO_LIVE_TEST=1 to run this live test.');
  process.exit(1);
}

// Rule (a): Prevent any other provider from ever being called.
delete process.env.APOLLO_API_KEY;
delete process.env.HUNTER_API_KEY;
delete process.env.PEOPLE_DATALAB_API_KEY;
delete process.env.PDL_API_KEY;

import { createProspeoLeadGenProvider } from '../lib/lead-gen/adapters/prospeo';
import { enrichPreviewLeads } from '../lib/lead-gen/waterfall';
import { leadRevealCredits, hasRealEmail } from '../lib/lead-gen/credit-charge';
import { creditsPerLead } from '../lib/credits/pricing';

const STAGE1_CAP = 4;

function maskEmail(email: string): string {
  const s = String(email || '').trim();
  const at = s.indexOf('@');
  if (at <= 0) return '***';
  return `${s[0]}***@${s.slice(at + 1)}`;
}

async function getRemainingCredits(apiKey: string): Promise<number> {
  const res = await fetch('https://api.prospeo.io/account-information', {
    method: 'GET',
    headers: { 'X-KEY': apiKey },
  });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`account-information failed: HTTP ${res.status}`);
  }
  const rem = json?.response?.remaining_credits ?? json?.remaining_credits;
  if (typeof rem !== 'number') {
    throw new Error(`Unexpected account-information shape: ${JSON.stringify(json)}`);
  }
  return rem;
}

async function main() {
  const apiKey = (process.env.PROSPEO_API_KEY || '').trim();
  if (!apiKey) throw new Error('PROSPEO_API_KEY is not set');

  let paidCalls = 0;
  let searchPaid = 0;
  let enrichPaid = 0;

  const guardedFetch: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
    if (url.hostname !== 'api.prospeo.io') {
      throw new Error(`Blocked non-Prospeo host: ${url.hostname}`);
    }

    const isPaidEndpoint = url.pathname === '/search-person' || url.pathname === '/enrich-person';
    if (init?.body && typeof init.body === 'string') {
      const parsedBody = JSON.parse(init.body);
      if (parsedBody?.enrich_mobile === true) {
        throw new Error('Blocked request with enrich_mobile: true');
      }
    }

    if (isPaidEndpoint && paidCalls + 1 > STAGE1_CAP) {
      throw new Error(`Stage 1 cap (${STAGE1_CAP}) would be exceeded before ${url.pathname}`);
    }

    const res = await fetch(input, init);
    if (isPaidEndpoint) {
      const cloned = res.clone();
      const json: any = await cloned.json().catch(() => ({}));
      if (url.pathname === '/search-person') {
        const hasResults = Array.isArray(json?.results) && json.results.length > 0;
        if (res.ok && hasResults && !json?.free) {
          paidCalls += 1;
          searchPaid += 1;
        }
      } else if (url.pathname === '/enrich-person') {
        if (res.ok && !json?.error && !json?.free_enrichment && !json?.free) {
          paidCalls += 1;
          enrichPaid += 1;
        }
      }
    }
    return res;
  };

  const checks: Array<{ name: string; pass: boolean; detail: string }> = [];
  const startCredits = await getRemainingCredits(apiKey);
  console.log(`Prospeo start remaining_credits: ${startCredits}`);
  if (startCredits < 10) {
    throw new Error(`STOPPING: remaining_credits (${startCredits}) < 10`);
  }

  const provider = createProspeoLeadGenProvider(guardedFetch);
  const searchRes = await provider.searchLeads(
    {
      titles: ['Founder'],
      personLocations: ['Bangalore'],
      limit: 5,
    },
    apiKey
  );

  if (searchRes.error && searchRes.leads.length === 0) {
    console.error('Search failed:', searchRes.error, searchRes.adaptationNote || '');
    process.exit(1);
  }
  if (searchRes.adaptationNote) {
    console.log('Adaptation note:', searchRes.adaptationNote);
  }

  const leadsOk =
    searchRes.leads.length > 0 &&
    searchRes.leads.every(
      (l) =>
        Boolean(l.full_name) &&
        Boolean(l.title) &&
        Boolean(l.company) &&
        l.source_provider === 'prospeo' &&
        Boolean(l.reveal_handle) &&
        (!l.email || l.email.includes('*') || !l.preview_only)
    );
  checks.push({
    name: 'Search returns valid masked preview leads',
    pass: leadsOk,
    detail: `count=${searchRes.leads.length}`,
  });

  console.log('\nPreview Leads:');
  console.table(
    searchRes.leads.map((l) => ({
      name: l.full_name,
      title: l.title,
      company: l.company,
      has_email_available: Boolean(l.has_email_available),
    }))
  );

  const candidates = searchRes.leads.filter((l) => l.has_email_available).slice(0, 3);
  const enrichRes = await enrichPreviewLeads({
    leads: candidates,
    preference: 'email_only',
    fetchFn: guardedFetch,
  });

  const expectedCharge = creditsPerLead('prospeo');
  let allRevealedOk = enrichRes.leads.length === candidates.length && enrichRes.leads.length > 0;
  for (let i = 0; i < enrichRes.leads.length; i++) {
    const after = enrichRes.leads[i];
    const before = candidates[i];
    const real = hasRealEmail(after);
    const wasAlreadyReal = hasRealEmail(before);
    const charge = leadRevealCredits(after, before);
    const expectedForRow = wasAlreadyReal ? 0 : real ? expectedCharge : 0;
    const chargeOk = charge === expectedForRow;
    if (!real || (!wasAlreadyReal && after.enriched_by !== 'prospeo') || !chargeOk) {
      allRevealedOk = false;
    }
    console.log(
      `Revealed[${i}]: ${after.full_name} | email=${real ? maskEmail(after.email) : 'NONE'} | enriched_by=${after.enriched_by ?? (wasAlreadyReal ? 'cached' : 'none')} | appCredits=${charge} (expected=${expectedForRow})`
    );
  }

  checks.push({
    name: 'Email reveal (email_only, Prospeo only, app charge matches creditsPerLead)',
    pass: allRevealedOk,
    detail: `enriched=${enrichRes.enrichedCount}/${candidates.length}, creditsUsed=${enrichRes.creditsUsed}`,
  });

  const endCredits = await getRemainingCredits(apiKey);
  const actualSpent = startCredits - endCredits;
  console.log(`\nProspeo end remaining_credits: ${endCredits}`);
  console.log(`Actual spent: ${actualSpent} | Guard counted: ${paidCalls} (search=${searchPaid}, enrich=${enrichPaid})`);

  checks.push({
    name: 'Prospeo balance delta matches guard counted total',
    pass: actualSpent === paidCalls,
    detail: `delta=${actualSpent}, guard=${paidCalls}`,
  });

  console.log('\n=== STAGE 1 CHECKS ===');
  let failed = 0;
  for (const c of checks) {
    console.log(`[${c.pass ? 'PASS' : 'FAIL'}] ${c.name} (${c.detail})`);
    if (!c.pass) failed++;
  }
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Stage 1 failed:', err?.message || err);
  process.exit(1);
});
