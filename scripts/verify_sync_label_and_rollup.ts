import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isRollupStale, loadFreshRollup } from '../lib/email/admin/metrics-rollup';

// 1. The inbox list sends the sync time, so the page stops saying "Never synced".
const route = readFileSync('app/api/email/email-accounts/route.ts', 'utf8');
assert.match(route, /\blast_synced_at,/, 'email-accounts GET must select last_synced_at');
assert.match(route, /last_sync_error/, 'email-accounts GET must select last_sync_error');
assert.doesNotMatch(route, /credentials_encrypted\s*,/, 'never select credentials');

// 2. Rollup freshness.
const now = new Date('2026-12-17T10:30:00.000Z');
assert.equal(isRollupStale(null, now), true);
assert.equal(isRollupStale({ metric_date: '2026-12-04', updated_at: '2026-12-04T12:31:10Z' }, now), true);
assert.equal(isRollupStale({ metric_date: '2026-12-17', updated_at: '2026-12-17T10:25:00Z' }, now), false);
assert.equal(isRollupStale({ metric_date: '2026-12-17', updated_at: '2026-12-17T10:00:00Z' }, now), true);
assert.equal(isRollupStale({ metric_date: '2026-12-16', updated_at: '2026-12-16T23:59:00Z' }, now), true);
assert.equal(isRollupStale({ metric_date: '2026-12-17', updated_at: 'not a date' }, now), true);

function fakeDb(latest: any, rpc: { data?: any; error?: any }) {
  let rpcCalls = 0;
  const q: any = {
    select: () => q, order: () => q, limit: () => q,
    maybeSingle: async () => ({ data: latest, error: null }),
  };
  return {
    from: () => q,
    rpc: async () => { rpcCalls++; return { data: rpc.data ?? null, error: rpc.error ?? null }; },
    get rpcCalls() { return rpcCalls; },
  };
}

(async () => {
  const old = { metric_date: '2026-12-04', updated_at: '2026-12-04T12:31:10Z', total_users: 14 };
  const fresh = { metric_date: '2026-12-17', updated_at: '2026-12-17T10:30:00Z', total_users: 16 };

  const a = fakeDb(old, { data: fresh });
  assert.deepEqual(await loadFreshRollup(a, now), fresh);
  assert.equal(a.rpcCalls, 1);

  const b = fakeDb(fresh, { data: null });
  assert.deepEqual(await loadFreshRollup(b, now), fresh);
  assert.equal(b.rpcCalls, 0, 'a fresh row is not recomputed');

  const c = fakeDb(old, { error: { message: 'boom' } });
  assert.deepEqual(await loadFreshRollup(c, now), old, 'falls back to the old row on error');

  const d = fakeDb(null, { data: [fresh] });
  assert.deepEqual(await loadFreshRollup(d, now), fresh, 'array result is unwrapped');

  const overview = readFileSync('app/api/email/admin/overview/route.ts', 'utf8');
  assert.match(overview, /loadFreshRollup\(opsDb\)/, 'overview uses the fresh rollup');

  console.log('ALL_SYNC_LABEL_AND_ROLLUP_TESTS_PASS');
})().catch((e) => { console.error(e); process.exit(1); });
