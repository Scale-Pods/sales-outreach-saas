/**
 * Checks lib/email/worker-lock.ts (#17) with and without migration 058.
 * Run: npx tsx scripts/verify_worker_lock.ts
 */
import assert from 'node:assert';
import { acquireWorkerLock, releaseWorkerLock } from '../lib/email/worker-lock';

// In-memory copy of the SQL behaviour: owned functions exist only when `with058` is true.
function fakeDb(with058: boolean) {
  const locks = new Map<string, { until: number; token: string | null }>();
  let now = 1_000;
  let n = 0;
  const calls: string[] = [];
  const rpc = async (fn: string, a: any) => {
    calls.push(fn);
    const free = (k: string) => !locks.has(k) || locks.get(k)!.until <= now;
    if (fn === 'try_acquire_worker_lock_owned') {
      if (!with058) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.try_acquire_worker_lock_owned' } };
      if (!free(a.p_lock_key)) return { data: null, error: null };
      const token = `tok-${++n}`;
      locks.set(a.p_lock_key, { until: now + a.p_ttl_seconds, token });
      return { data: token, error: null };
    }
    if (fn === 'release_worker_lock_owned') {
      const l = locks.get(a.p_lock_key);
      if (l && l.token === a.p_owner_token) { locks.delete(a.p_lock_key); return { data: true, error: null }; }
      return { data: false, error: null };
    }
    if (fn === 'try_acquire_worker_lock') {
      if (!free(a.p_lock_key)) return { data: false, error: null };
      locks.set(a.p_lock_key, { until: now + a.p_ttl_seconds, token: null });
      return { data: true, error: null };
    }
    if (fn === 'release_worker_lock') { locks.delete(a.p_lock_key); return { data: null, error: null }; }
    throw new Error('unknown rpc ' + fn);
  };
  return { admin: { rpc }, locks, calls, advance: (s: number) => { now += s; } };
}

let ok = 0;
const t = async (name: string, fn: () => Promise<void>) => { await fn(); ok++; console.log('ok', name); };

(async () => {
  await t('with 058: a run that overran cannot free the newer run\'s lock', async () => {
    const db = fakeDb(true);
    const a = await acquireWorkerLock(db.admin, 'tick', 60);
    assert.ok(a.acquired && a.token);
    const blocked = await acquireWorkerLock(db.admin, 'tick', 60);
    assert.strictEqual(blocked.acquired, false);
    db.advance(61);
    const b = await acquireWorkerLock(db.admin, 'tick', 60);
    assert.ok(b.acquired && b.token && b.token !== a.token);
    await releaseWorkerLock(db.admin, 'tick', a); // late release by the old run
    assert.strictEqual(db.locks.get('tick')?.token, b.token, 'newer run still holds the lock');
    await releaseWorkerLock(db.admin, 'tick', b);
    assert.ok(!db.locks.has('tick'));
  });

  await t('before 058: falls back to the old functions and still locks', async () => {
    const db = fakeDb(false);
    const a = await acquireWorkerLock(db.admin, 'tick', 60);
    assert.strictEqual(a.acquired, true);
    assert.strictEqual(a.token, null);
    assert.strictEqual((await acquireWorkerLock(db.admin, 'tick', 60)).acquired, false);
    await releaseWorkerLock(db.admin, 'tick', a);
    assert.ok(!db.locks.has('tick'));
    assert.ok(db.calls.includes('release_worker_lock'));
  });

  await t('a real lock error is reported, not treated as missing', async () => {
    const admin = { rpc: async () => ({ data: null, error: { code: '57014', message: 'statement timeout' } }) };
    const r = await acquireWorkerLock(admin, 'tick', 60);
    assert.strictEqual(r.acquired, false);
    assert.strictEqual(r.error?.code, '57014');
  });

  await t('releasing a lock that was not acquired does nothing', async () => {
    const db = fakeDb(true);
    await releaseWorkerLock(db.admin, 'tick', { acquired: false, token: null });
    assert.deepStrictEqual(db.calls, []);
  });

  console.log(`${ok}/4 worker lock checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
