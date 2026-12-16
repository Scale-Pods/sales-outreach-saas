import { NextRequest, NextResponse } from 'next/server';
import { safeApiError, readBoundedJson } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { runSupabaseReplySync } from '@/lib/email/supabase-reply-sync';
import { isAuthorizedCronRequest } from '@/lib/email/cron-auth';
import { acquireWorkerLock, releaseWorkerLock, type WorkerLock } from '@/lib/email/worker-lock';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  let acquiredLockKey: string | null = null;
  let flightLock: WorkerLock = { acquired: false, token: null };
  const admin = createAdminClient();

  try {
    const isCronAuthorized = isAuthorizedCronRequest(request);
    let workspaceId: string | undefined = undefined;
    let accountId: string | undefined = undefined;

    const parsedBody = await readBoundedJson<Record<string, any>>(request, {
      allowEmpty: true,
    });
    if (parsedBody.ok && typeof parsedBody.data?.accountId === 'string' && parsedBody.data.accountId.trim()) {
      accountId = parsedBody.data.accountId.trim();
    }

    if (!isCronAuthorized) {
      const { supabase, user } = await getSessionUser(request);
      if (!user) {
        return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
      }
      const workspace = await getActiveWorkspace(supabase, user, request);
      workspaceId = workspace.id;

      // Rate-limit manual/opportunistic sync to 1 per 20s per workspace
      const rateLockKey = `manual_sync_rate:${workspaceId}`;
      const { data: allowed } = await admin.rpc('try_acquire_worker_lock', {
        p_lock_key: rateLockKey,
        p_ttl_seconds: 20,
      });
      if (!allowed) {
        return NextResponse.json(
          {
            success: false,
            error: 'Sync recently ran. Please wait 20 seconds before syncing again.',
            retry_after_seconds: 20,
          },
          { status: 429 }
        );
      }

      const wsLockKey = `manual_sync_flight:${workspaceId}`;
      const flight = await acquireWorkerLock(admin, wsLockKey, 60);
      if (!flight.acquired) {
        return NextResponse.json({
          success: true,
          status: 'already_running',
          syncedAccounts: 0,
          repliesFound: 0,
          bouncesFound: 0,
          newMessages: 0,
        });
      }
      acquiredLockKey = wsLockKey;
      flightLock = flight;
    }

    const result = await runSupabaseReplySync({
      workspaceId,
      accountId,
      maxAccounts: accountId ? 1 : 12,
      perAccountTimeoutMs: 12_000,
      ignoreBackoff: true,
    });

    return NextResponse.json({
      ...result,
      newMessages: (result.repliesFound || 0) + (result.bouncesFound || 0),
    });
  } catch (err: any) {
    console.error('POST /api/email/sync/replies error:', err);
    return safeApiError(err, {
      service: 'sync:replies',
      action: 'handler_error',
      fallbackMessage: 'Failed to sync replies',
      request,
    });
  } finally {
    if (acquiredLockKey) {
      await releaseWorkerLock(admin, acquiredLockKey, flightLock).then(() => {}, () => {});
    }
  }
}
