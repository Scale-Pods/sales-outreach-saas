// Prospeo leads reveal through Prospeo's enrich-person by person_id, with Apollo as the
// fallback, and Prospeo stops being called once it says credits are gone.
require('tsx/cjs');
const assert = require('assert');
const { enrichPreviewLeads } = require('../lib/lead-gen/waterfall.ts');

let pass = 0;
const ok = (cond, name) => {
  assert.ok(cond, name);
  pass++;
};

const lead = (n, extra = {}) => ({
  id: `lead-${n}`,
  first_name: 'Ann',
  last_name: `L${n}`,
  full_name: `Ann L${n}`,
  email: '',
  title: 'CEO',
  company: 'Acme',
  domain: 'acme.io',
  location: 'US',
  industry: 'SaaS',
  source_provider: 'prospeo',
  record_kind: 'person',
  reveal_handle: `pp_${n}`,
  provider_person_id: `pp_${n}`,
  access_tier: 'prospeo_preview',
  preview_only: true,
  ...extra,
});

const reply = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const prospeoHit = (opts = {}) => ({
  error: false,
  free_enrichment: Boolean(opts.free),
  person: {
    person_id: opts.id || 'pp_1',
    first_name: 'Ann',
    last_name: 'Lee',
    full_name: 'Ann Lee',
    current_job_title: 'CEO',
    email: opts.email === false ? { status: 'UNAVAILABLE', revealed: false } : { status: 'VERIFIED', revealed: true, email: 'ann@acme.io' },
    mobile: opts.mobile ? { status: 'VERIFIED', revealed: true, mobile: '+1 415 555 0100' } : { status: 'UNAVAILABLE', revealed: false },
  },
  company: { name: 'Acme', domain: 'acme.io', website: 'https://acme.io' },
});

function recorder(handler) {
  const calls = [];
  const fn = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : null;
    calls.push({ url: String(url), body, headers: init?.headers || {} });
    return handler(String(url), body, calls.length);
  };
  return { fn, calls };
}

(async () => {
  // 1. Email through Prospeo, by person_id, verified only, no Apollo.
  {
    const r = recorder((url) => (url.includes('prospeo.io/enrich-person') ? reply(200, prospeoHit()) : reply(500, {})));
    const res = await enrichPreviewLeads({
      leads: [lead(1)],
      preference: 'email_only',
      byokOverrides: { prospeo: 'pk', apollo: '' },
      fetchFn: r.fn,
    });
    ok(r.calls.length === 1 && r.calls[0].url === 'https://api.prospeo.io/enrich-person', 'one Prospeo call');
    ok(r.calls[0].headers['X-KEY'] === 'pk', 'sends the key');
    ok(r.calls[0].body.data.person_id === 'pp_1', 'by person_id');
    ok(r.calls[0].body.only_verified_email === true && r.calls[0].body.enrich_mobile === false, 'email-only flags');
    ok(res.leads[0].email === 'ann@acme.io', 'email revealed');
    ok(res.leads[0].enriched_by === 'prospeo' && res.leads[0].preview_only === false, 'marked enriched');
    ok(res.leads[0].source_provider === 'prospeo', 'source kept');
    ok(res.enrichedCount === 1 && res.creditsUsed === 1, '1 credit');
    ok(res.errors.length === 0, 'no errors');
  }

  // 2. Phone only: mobile asked, verified email not required.
  {
    const r = recorder(() => reply(200, prospeoHit({ mobile: true })));
    const res = await enrichPreviewLeads({
      leads: [lead(2)],
      preference: 'phone_only',
      byokOverrides: { prospeo: 'pk', apollo: '' },
      fetchFn: r.fn,
    });
    const b = r.calls[0].body;
    ok(b.enrich_mobile === true && b.only_verified_email === false && b.only_verified_mobile === true, 'phone-only flags');
    ok(res.leads[0].phone === '+1 415 555 0100', 'phone revealed');
    ok(res.creditsUsed === 10, '10 credits for a mobile');
  }

  // 3. A repeat within 90 days is free.
  {
    const r = recorder(() => reply(200, prospeoHit({ free: true })));
    const res = await enrichPreviewLeads({
      leads: [lead(3)],
      preference: 'email_only',
      byokOverrides: { prospeo: 'pk', apollo: '' },
      fetchFn: r.fn,
    });
    ok(res.enrichedCount === 1 && res.creditsUsed === 0, 'free repeat');
  }

  // 4. No match at Prospeo: Apollo is tried.
  {
    const r = recorder((url) => {
      if (url.includes('prospeo.io')) return reply(400, { error: true, error_code: 'NO_MATCH' });
      if (url.includes('apollo.io/api/v1/people/match')) {
        return reply(200, {
          person: {
            id: 'ap1',
            first_name: 'Ann',
            last_name: 'Lee',
            name: 'Ann Lee',
            email: 'ann.lee@acme.io',
            email_status: 'verified',
            title: 'CEO',
            organization: { name: 'Acme', primary_domain: 'acme.io' },
          },
        });
      }
      return reply(500, {});
    });
    const res = await enrichPreviewLeads({
      leads: [lead(4)],
      preference: 'email_only',
      byokOverrides: { prospeo: 'pk', apollo: 'ak' },
      fetchFn: r.fn,
    });
    ok(r.calls.map((c) => new URL(c.url).hostname).join(',') === 'api.prospeo.io,api.apollo.io', 'Prospeo then Apollo');
    ok(res.leads[0].email === 'ann.lee@acme.io' && res.enrichedCount === 1, 'Apollo filled the gap');
    ok(res.errors.length === 0, 'no match is not an error when Apollo finds it');
  }

  // 5. Credits gone: the rest of the batch skips Prospeo.
  {
    const r = recorder((url) =>
      url.includes('prospeo.io') ? reply(400, { error: true, error_code: 'INSUFFICIENT_CREDITS' }) : reply(500, {})
    );
    const res = await enrichPreviewLeads({
      leads: [lead(5), lead(6), lead(7)],
      preference: 'email_only',
      byokOverrides: { prospeo: 'pk', apollo: '' },
      fetchFn: r.fn,
    });
    ok(r.calls.length === 1, 'Prospeo called once');
    ok(res.errors.length === 3 && res.errors.every((e) => /credits used up/.test(e.error)), 'each lead says why');
    ok(res.enrichedCount === 0 && res.leads.every((l) => !l.email), 'nothing revealed');
  }

  // 6. Email found but phone also wanted and missing: Apollo is asked for the phone only.
  {
    const r = recorder((url, body) => {
      if (url.includes('prospeo.io')) return reply(200, prospeoHit());
      if (url.includes('people/match')) return reply(200, { person: null });
      return reply(500, {});
    });
    const res = await enrichPreviewLeads({
      leads: [lead(8)],
      preference: 'email_and_phone',
      byokOverrides: { prospeo: 'pk', apollo: 'ak' },
      fetchFn: r.fn,
      pollDelayMs: 0,
    });
    const apolloCall = r.calls.find((c) => c.url.includes('people/match'));
    ok(Boolean(apolloCall) && apolloCall.body.reveal_personal_emails !== true, 'Apollo asked for the phone, not the email');
    ok(res.leads[0].email === 'ann@acme.io' && res.enrichedCount === 1, 'counted once');
  }

  // 7. No Prospeo key and no Apollo key.
  {
    const r = recorder(() => reply(500, {}));
    const res = await enrichPreviewLeads({
      leads: [lead(9)],
      preference: 'email_only',
      byokOverrides: { prospeo: '', apollo: '' },
      fetchFn: r.fn,
    });
    ok(r.calls.length === 0, 'no calls');
    ok(res.errors[0]?.error === 'Missing PROSPEO_API_KEY', 'says the key is missing');
  }

  // 8. The reveal endpoint accepts Prospeo leads.
  {
    const src = require('fs').readFileSync(require('path').join(__dirname, '../app/api/lead-gen/enrich/route.ts'), 'utf8');
    ok(/'prospeo_preview'/.test(src), 'enrich route allows prospeo_preview');
  }

  console.log(`${pass}/${pass} passed`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
