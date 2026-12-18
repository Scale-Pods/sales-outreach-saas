/**
 * Plan change credit sync (076): the subscription's period start goes to the database as the
 * billing-cycle key, and a database without 076 still gets the 3-argument call.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_credit_rollover_sync.cjs
 * The SQL side is tested in scripts/sql/test_076_rollover.sql.
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const { syncWorkspaceAiCreditAllowance, creditCycleKey } = require(path.join(root, 'lib/credits/charge.ts'));

const WS = '6fca95dd-0000-4000-8000-000000000001';
function fakeClient({ periodStart, missing076 = false, subThrows = false }) {
  const calls = [];
  return {
    calls,
    from(table) {
      assert.strictEqual(table, 'workspace_subscriptions');
      const q = {
        select() { return q; },
        eq() { return q; },
        async maybeSingle() {
          if (subThrows) throw new Error('db down');
          return { data: periodStart === undefined ? null : { current_period_start: periodStart }, error: null };
        },
      };
      return q;
    },
    async rpc(name, args) {
      calls.push({ name, args });
      if (missing076 && 'p_cycle_key' in args) {
        return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.set_workspace_ai_allowance' } };
      }
      return { data: { ok: true }, error: null };
    },
  };
}

(async () => {
  let passed = 0;
  const ok = (m) => { passed++; console.log('ok', m); };

  assert.strictEqual(creditCycleKey('2026-12-14T10:20:30.456+00:00'), '2026-12-14T10:20:30Z');
  assert.strictEqual(creditCycleKey(null), null);
  assert.strictEqual(creditCycleKey('not a date'), null);
  ok('cycle key is the period start in UTC, to the second');

  let c = fakeClient({ periodStart: '2026-12-14T10:20:30+05:30' });
  await syncWorkspaceAiCreditAllowance(WS, 'pro_monthly', c);
  assert.strictEqual(c.calls.length, 1);
  assert.deepStrictEqual(c.calls[0].args, { p_workspace_id: WS, p_allowance: 2500, p_plan_key: 'pro_monthly', p_cycle_key: '2026-12-14T04:50:30Z' });
  ok('upgrade sends the plan credits and the billing cycle');

  c = fakeClient({ periodStart: undefined });
  await syncWorkspaceAiCreditAllowance(WS, 'basic_monthly', c);
  assert.strictEqual(c.calls[0].args.p_cycle_key, null);
  assert.strictEqual(c.calls[0].args.p_allowance, 500);
  ok('no subscription row: cycle key left to the database (today)');

  c = fakeClient({ periodStart: '2026-12-14T00:00:00Z', subThrows: true });
  await syncWorkspaceAiCreditAllowance(WS, 'enterprise_monthly', c);
  assert.strictEqual(c.calls.length, 1);
  assert.strictEqual(c.calls[0].args.p_cycle_key, null);
  ok('a failed subscription read still syncs the plan');

  c = fakeClient({ periodStart: '2026-12-14T00:00:00Z', missing076: true });
  await syncWorkspaceAiCreditAllowance(WS, 'pro_monthly', c);
  assert.strictEqual(c.calls.length, 2);
  assert.ok(!('p_cycle_key' in c.calls[1].args));
  ok('database without 076: falls back to the 3-argument function');

  c = fakeClient({ periodStart: '2026-12-14T00:00:00Z' });
  await syncWorkspaceAiCreditAllowance('not-a-uuid', 'pro_monthly', c);
  assert.strictEqual(c.calls.length, 0);
  ok('bad workspace id does nothing');

  console.log(`PASS ${passed}`);
})().catch((e) => { console.error(e); process.exit(1); });
