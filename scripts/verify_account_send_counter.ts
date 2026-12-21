// recordAccountSend: atomic RPC first; old update only when the function is missing.
import assert from 'node:assert';
import { recordAccountSend } from '../lib/email/supabase-dispatch';

type Call = { kind: string; args?: any };
function fakeAdmin(rpcResult: { data: any; error: any }) {
  const calls: Call[] = [];
  return {
    calls,
    rpc: async (fn: string, args: any) => { calls.push({ kind: `rpc:${fn}`, args }); return rpcResult; },
    from: (t: string) => ({
      update: (payload: any) => ({
        eq: async (_c: string, id: string) => { calls.push({ kind: `update:${t}`, args: { payload, id } }); return { error: null }; },
      }),
    }),
  };
}

(async () => {
  let pass = 0;
  // 1. RPC present: uses the database count, no read-modify-write
  const a = fakeAdmin({ data: 7, error: null });
  assert.strictEqual(await recordAccountSend(a, 'acc1', 3, '2026-12-16T00:00:00Z'), 7);
  assert.deepStrictEqual(a.calls.map((c) => c.kind), ['rpc:increment_email_account_sent']);
  assert.deepStrictEqual(a.calls[0].args, { p_account_id: 'acc1', p_sent_at: '2026-12-16T00:00:00Z' });
  console.log('ok uses the atomic database increment'); pass++;

  // 2. Two runs that both saw 3: the database returns 4 and 5, not 4 and 4
  let n = 3;
  const shared = { rpc: async () => ({ data: ++n, error: null }), from: () => { throw new Error('no fallback'); } };
  const [x, y] = await Promise.all([recordAccountSend(shared, 'acc1', 3, 't'), recordAccountSend(shared, 'acc1', 3, 't')]);
  assert.deepStrictEqual([x, y].sort(), [4, 5]);
  console.log('ok two sends at once count as two'); pass++;

  // 3. Function not installed yet (before migration 057): falls back to the old update
  const b = fakeAdmin({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.increment_email_account_sent' } });
  assert.strictEqual(await recordAccountSend(b, 'acc2', 9, 't2'), 10);
  assert.deepStrictEqual(b.calls.map((c) => c.kind), ['rpc:increment_email_account_sent', 'update:email_accounts']);
  assert.strictEqual(b.calls[1].args.payload.emails_sent_today, 10);
  assert.strictEqual(b.calls[1].args.payload.consecutive_hard_bounces, 0);
  console.log('ok falls back when the function is missing'); pass++;

  // 4. RPC returns an array row shape
  const c = fakeAdmin({ data: [12], error: null });
  assert.strictEqual(await recordAccountSend(c, 'acc3', 1, 't3'), 12);
  console.log('ok reads an array result'); pass++;
  console.log(`${pass}/4 passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
