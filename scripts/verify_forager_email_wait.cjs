/**
 * Forager work emails answer later, sometimes after a minute. Forager is mocked here.
 * Run: node scripts/verify_forager_email_wait.cjs
 */
require('tsx/cjs');
const assert = require('assert');
for (const k of ['APOLLO_API_KEY', 'HUNTER_API_KEY', 'PEOPLE_DATALAB_API_KEY', 'PDL_API_KEY', 'PROSPEO_API_KEY']) delete process.env[k];
process.env.FORAGER_API_KEY = 'test-forager';
process.env.FORAGER_ACCOUNT_ID = '42';

const { revealForagerContact, FORAGER_EMAIL_WAIT_MS } = require('../lib/lead-gen/adapters/forager.ts');
const { enrichPreviewLeads } = require('../lib/lead-gen/waterfall.ts');

let pass = 0;
const ok = (name) => { pass++; console.log('ok', name); };
const reply = (json, status = 200, headers = {}) => ({ ok: status < 300, status, json: async () => json, headers: { get: (k) => headers[k] ?? null } });
const person = (n) => ({ source_provider: 'forager', reveal_handle: String(n), first_name: 'Ada', last_name: String(n), full_name: `Ada ${n}`, domain: `co${n}.com`, email: '', linkedin_url: `https://www.linkedin.com/in/ada-${n}` });
const found = { status: 'completed', result: 'found', emails: [{ email: 'ada@co.com' }] };

/** A job that answers on the given status check; `busy` checks are refused first. */
function job({ answersOn, busy = 0, busyStatus = 429, headers = {} }) {
  const state = { polls: 0, submits: 0 };
  state.fetchFn = async (url, init) => {
    if (init.method === 'POST') { state.submits++; return reply({ job_id: 'j', status: 'queued' }, 202, headers); }
    state.polls++;
    if (state.polls <= busy) return reply({}, busyStatus);
    return state.polls >= answersOn ? reply(found) : reply({ status: 'awaiting_provider' }, 200, headers);
  };
  return state;
}

const reveal = (fetchFn, extra = {}) =>
  revealForagerContact({ lead: person(1), wantEmail: true, wantPhone: false, apiKey: 'k', accountId: '42', fetchFn, pollDelayMs: 0, ...extra });

(async () => {
  let j = job({ answersOn: 30 });
  let r = await reveal(j.fetchFn);
  assert.strictEqual(r.email, 'ada@co.com');
  assert.strictEqual(r.credits, 5);
  assert.strictEqual(j.submits, 1);
  ok('an email that takes a minute is still collected, from one lookup');

  j = job({ answersOn: 100000 });
  r = await reveal(j.fetchFn);
  assert.strictEqual(r.email, '');
  assert.strictEqual(r.credits, 0);
  assert.ok(/still looking/.test(r.error));
  assert.strictEqual(j.polls, FORAGER_EMAIL_WAIT_MS / 2000);
  ok('gives up after two minutes and charges nothing');

  j = job({ answersOn: 100000, headers: { 'retry-after': '10' } });
  await reveal(j.fetchFn);
  assert.strictEqual(j.polls, FORAGER_EMAIL_WAIT_MS / 10000);
  ok("waits as long as Forager's Retry-After asks");

  for (const busyStatus of [429, 503]) {
    j = job({ answersOn: 4, busy: 3, busyStatus });
    r = await reveal(j.fetchFn);
    assert.strictEqual(r.email, 'ada@co.com');
    assert.ok(!r.stop);
  }
  ok('a busy status check does not abandon the lookup');

  j = job({ answersOn: 3 });
  r = await reveal(j.fetchFn, { deadline: Date.now() - 1 });
  assert.strictEqual(r.email, 'ada@co.com');
  ok('past the shared deadline a cached answer is still picked up');

  let running = 0;
  let most = 0;
  const together = async (url, init) => {
    if (init.method === 'POST') { running++; most = Math.max(most, running); await new Promise((res) => setTimeout(res, 20)); return reply({ job_id: 'j', status: 'queued' }, 202); }
    running--;
    return reply(found);
  };
  const people = Array.from({ length: 12 }, (_, i) => person(i + 1));
  let out = await enrichPreviewLeads({ leads: people, preference: 'email_only', fetchFn: together, pollDelayMs: 0 });
  assert.strictEqual(out.enrichedCount, 12);
  assert.strictEqual(out.leads.map((l) => l.full_name).join(), people.map((l) => l.full_name).join());
  assert.strictEqual(most, 5);
  ok('a batch is looked up five at a time and keeps its order');

  let calls = 0;
  out = await enrichPreviewLeads({ leads: people, preference: 'email_only', fetchFn: async () => { calls++; return reply({}, 402); }, pollDelayMs: 0 });
  assert.ok(calls <= 5, `calls ${calls}`);
  assert.strictEqual(out.errors.length, 12);
  assert.strictEqual(out.creditsUsed, 0);
  ok('out of Forager credits stops the rest of the batch');

  console.log(`${pass} Forager email wait checks passed`);
})().catch((e) => { console.error(e); process.exit(1); });
