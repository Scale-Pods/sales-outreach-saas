/**
 * One lead import at a time per workspace (#28).
 * Two imports started together could each see the same free lead slots and both insert,
 * going over the plan's lead limit. Holding this lock from the quota check until the leads
 * are written makes the second import wait for the first, then check the quota again.
 * Uses the existing worker_locks table (migration 033); no new migration is needed.
 */
import { createAdminClient } from '@/lib/email/supabase/admin';
import { acquireWorkerLock, releaseWorkerLock, type WorkerLock } from '@/lib/email/worker-lock';

const LOCK_TTL_SECONDS = 180;
const WAIT_MS = 15_000;
const POLL_MS = 400;

export type LeadImportLock = WorkerLock & { key: string };

type RpcClient = { rpc: (fn: string, args: Record<string, unknown>) => any };

export async function acquireLeadImportLock(
  workspaceId: string,
  opts: { admin?: RpcClient; waitMs?: number; pollMs?: number } = {}
): Promise<LeadImportLock> {
  const key = `lead_import:${workspaceId}`;
  let admin: RpcClient;
  try {
    admin = opts.admin || (createAdminClient() as unknown as RpcClient);
  } catch (err: any) {
    return { acquired: false, token: null, error: { message: err?.message || 'no database client' }, key };
  }
  const deadline = Date.now() + (opts.waitMs ?? WAIT_MS);
  for (;;) {
    let lock: WorkerLock;
    try {
      lock = await acquireWorkerLock(admin, key, LOCK_TTL_SECONDS);
    } catch (err: any) {
      lock = { acquired: false, token: null, error: { message: err?.message || 'lock call failed' } };
    }
    // A lock read failure must not block imports: carry on as before this change.
    if (lock.acquired || lock.error) return { ...lock, acquired: lock.acquired, key };
    if (Date.now() >= deadline) return { ...lock, key };
    await new Promise((r) => setTimeout(r, opts.pollMs ?? POLL_MS));
  }
}

export async function releaseLeadImportLock(lock: LeadImportLock, admin?: RpcClient): Promise<void> {
  if (!lock.acquired) return;
  try {
    await releaseWorkerLock(admin || (createAdminClient() as unknown as RpcClient), lock.key, lock);
  } catch {
    // the lock expires by itself
  }
}

/** True when the caller may go ahead: it holds the lock, or the lock could not be read. */
export function leadImportMayProceed(lock: LeadImportLock): boolean {
  return lock.acquired || Boolean(lock.error);
}

export const LEAD_IMPORT_BUSY_MESSAGE =
  'Another lead import is still running in this workspace. Try again in a moment.';
