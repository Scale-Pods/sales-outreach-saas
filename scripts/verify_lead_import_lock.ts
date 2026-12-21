/**
 * #28: two lead imports started together run one after the other, so the second one checks
 * the quota after the first has written its leads. Run: npx tsx scripts/verify_lead_import_lock.ts
 */
import assert from 'node:assert';
import { acquireLeadImportLock, releaseLeadImportLock, leadImportMayProceed } from '../lib/email/lead-import-lock';

function fakeLocks() {
  const locks = new Map<string, string>();
  let n = 0;
  return {
    rpc: async (fn: string, a: any) => {
      if (fn === 'try_acquire_worker_lock_owned') {
        if (locks.has(a.p_lock_key)) return { data: null, error: null };
        const tok = `t${++n}`; locks.set(a.p_lock_key, tok); return { data: tok, error: null };
      }
      if (fn === 'release_worker_lock_owned') {
        if (locks.get(a.p_lock_key) === a.p_owner_token) locks.delete(a.p_lock_key);
        return { data: true, error: null };
      }
      throw new Error('unexpected ' + fn);
    },
  };
}

(async () => {
  let ok = 0;
  // A. quota of 10 slots; two imports of 6 new leads each start together
  {
    const admin = fakeLocks();
    let used = 0;
    const max = 10;
    const results: string[] = [];
    const runImport = async (n: number) => {
      const lock = await acquireLeadImportLock('ws1', { admin, waitMs: 2000, pollMs: 10 });
      if (!leadImportMayProceed(lock)) { results.push('busy'); return; }
      try {
        if (used + n > max) { results.push('over_quota'); return; }
        await new Promise((r) => setTimeout(r, 50)); // writing leads
        used += n;
        results.push('imported');
      } finally {
        await releaseLeadImportLock(lock, admin);
      }
    };
    await Promise.all([runImport(6), runImport(6)]);
    assert.deepStrictEqual(results.sort(), ['imported', 'over_quota']);
    assert.strictEqual(used, 6, 'never goes over the limit');
    ok++; console.log('ok A: second import waits, then sees the first one\'s leads');
  }
  // B. a lock that stays taken gives a clear busy answer after the wait
  {
    const admin = fakeLocks();
    const first = await acquireLeadImportLock('ws1', { admin });
    const second = await acquireLeadImportLock('ws1', { admin, waitMs: 50, pollMs: 10 });
    assert.ok(first.acquired);
    assert.strictEqual(leadImportMayProceed(second), false);
    ok++; console.log('ok B: busy after waiting');
  }
  // C. if the lock can't be read at all, imports still work (as before this change)
  {
    const admin = { rpc: async () => ({ data: null, error: { code: '57014', message: 'timeout' } }) };
    const lock = await acquireLeadImportLock('ws1', { admin, waitMs: 50 });
    assert.strictEqual(leadImportMayProceed(lock), true);
    ok++; console.log('ok C: lock read failure does not block imports');
  }
  // D. different workspaces don't wait for each other
  {
    const admin = fakeLocks();
    const a = await acquireLeadImportLock('ws1', { admin });
    const b = await acquireLeadImportLock('ws2', { admin, waitMs: 0 });
    assert.ok(a.acquired && b.acquired);
    ok++; console.log('ok D: separate workspaces run in parallel');
  }
  console.log(`${ok}/4 lead import lock checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
