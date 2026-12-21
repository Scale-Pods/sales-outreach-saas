/**
 * Lead generation credit charges (lib/lead-gen/credit-charge.ts).
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_leadgen_credits.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
const charges = [];
let available = 100;
mock('lib/credits/charge.ts', {
  chargeWorkspaceCredits: async (p) => { const c = Math.min(p.credits, available); available -= c; charges.push({ ...p, charged: c }); return { ok: true, insufficient: false, charged: c, available }; },
  isOutOfCredits: async () => available < 0.01,
});
delete process.env.NEXT_PUBLIC_CREDIT_MARKUP;
const L = require(path.join(root, 'lib/lead-gen/credit-charge.ts'));
const P = require(path.join(root, 'lib/credits/pricing.ts'));
const WS = '11111111-1111-4111-8111-111111111111';
let passed = 0;
(async () => {
  const apollo = P.creditsPerLead('apollo');
  // A. masked preview costs nothing; real email costs the provider rate; mock provider is free
  assert.strictEqual(L.leadRevealCredits({ source_provider: 'apollo', email: 'j***@acme.com' }), 0);
  assert.strictEqual(L.leadRevealCredits({ source_provider: 'apollo', email: 'jo@acme.com', is_obfuscated_contact: true }), 0);
  assert.strictEqual(L.leadRevealCredits({ source_provider: 'apollo', email: 'jo@acme.com' }), Math.round(apollo * 100) / 100);
  assert.strictEqual(L.leadRevealCredits({ source_provider: 'mock', email: 'jo@acme.com' }), 0);
  passed++;
  // B. already had the email -> no charge; new phone charged at the phone multiplier
  const before = { source_provider: 'apollo', email: 'jo@acme.com' };
  assert.strictEqual(L.leadRevealCredits({ ...before }, before), 0);
  const ph = L.leadRevealCredits({ ...before, phone: '+1 415 555 0100' }, before);
  assert.strictEqual(ph, Math.round(apollo * L.phoneMultiplier('apollo') * 100) / 100);
  assert.ok(L.phoneMultiplier('apollo') >= 1);
  passed++;
  // C. enriched_by wins over source_provider
  assert.strictEqual(L.leadRevealCredits({ source_provider: 'hunter', enriched_by: 'pdl', email: 'a@b.co' }), Math.round(P.creditsPerLead('pdl') * 100) / 100);
  passed++;
  // D. batch charge: one RPC call with the sum, idempotent key from the job
  const s = await L.chargeLeadGenCredits({ workspaceId: WS, feature: 'leads.search', jobKey: 'job1:1', afters: [
    { source_provider: 'apollo', email: 'a@acme.com' },
    { source_provider: 'apollo', email: 'b***@acme.com' },
    { source_provider: 'hunter', email: 'c@acme.com' },
  ] });
  assert.strictEqual(charges.length, 1);
  assert.strictEqual(charges[0].idempotencyKey, 'leads.search:job1:1');
  assert.strictEqual(charges[0].allowPartial, true);
  assert.strictEqual(s.leads, 2);
  assert.ok(Math.abs(s.credits - (Math.round(apollo * 100) / 100 + Math.round(P.creditsPerLead('hunter') * 100) / 100)) < 0.011);
  passed++;
  // E. nothing revealed -> no charge call
  const z = await L.chargeLeadGenCredits({ workspaceId: WS, feature: 'leads.enrich', afters: [{ source_provider: 'apollo', email: '' }] });
  assert.strictEqual(z.credits, 0);
  assert.strictEqual(charges.length, 1);
  passed++;
  // F. out of credits pre-check
  available = 0;
  assert.strictEqual(await L.leadGenOutOfCredits(WS), true);
  passed++;
  console.log(`${passed}/6 passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
