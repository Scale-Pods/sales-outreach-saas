import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { isAuthorizedCronRequest } from '@/lib/email/cron-auth';
import { runStoragePruning } from '@/lib/email/data-pruning';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const summary = await runStoragePruning();
    return NextResponse.json(summary);
  } catch (err: any) {
    console.error('[cron/prune-storage] error:', err);
    return safeApiError(err, { service: 'cron:prune-storage', action: 'handler_error', fallbackMessage: 'Storage pruning failed', request });
  }
}
