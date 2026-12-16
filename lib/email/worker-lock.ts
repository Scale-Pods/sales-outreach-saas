/**
 * Worker locks that remember who holds them (#17).
 * With migration 058, acquire returns a token and release only removes the lock while that
 * token still holds it, so a run that overran its lock time can't free a newer run's lock.
 * Before 058 is applied, both fall back to the old functions and behave as before.
 */
type RpcClient = { rpc: (fn: string, args: Record<string, unknown>) => any };

export type WorkerLock = { acquired: boolean; token: string | null; error?: { code?: string; message?: string } | null };

function isMissingFunction(err: { code?: string; message?: string } | null | undefined, fn: string): boolean {
  if (!err) return false;
  return err.code === 'PGRST202' || err.code === '42883' || new RegExp(fn, 'i').test(err.message || '');
}

export async function acquireWorkerLock(admin: RpcClient, key: string, ttlSeconds: number): Promise<WorkerLock> {
  const owned = await admin.rpc('try_acquire_worker_lock_owned', { p_lock_key: key, p_ttl_seconds: ttlSeconds });
  if (!owned?.error) {
    const token = typeof owned?.data === 'string' && owned.data ? owned.data : null;
    return { acquired: Boolean(token), token };
  }
  if (!isMissingFunction(owned.error, 'try_acquire_worker_lock_owned')) {
    return { acquired: false, token: null, error: owned.error };
  }
  const legacy = await admin.rpc('try_acquire_worker_lock', { p_lock_key: key, p_ttl_seconds: ttlSeconds });
  if (legacy?.error) return { acquired: false, token: null, error: legacy.error };
  return { acquired: Boolean(legacy?.data), token: null };
}

export async function releaseWorkerLock(admin: RpcClient, key: string, lock: WorkerLock): Promise<void> {
  if (!lock.acquired) return;
  if (lock.token) {
    await admin.rpc('release_worker_lock_owned', { p_lock_key: key, p_owner_token: lock.token });
    return;
  }
  await admin.rpc('release_worker_lock', { p_lock_key: key });
}
