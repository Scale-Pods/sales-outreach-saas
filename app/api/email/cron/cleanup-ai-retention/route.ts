import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { isAuthorizedCronRequest } from '@/lib/email/cron-auth';
import { cleanupExpiredAiRetention } from '@/lib/email/ai-retention';

export const dynamic = 'force-dynamic';

async function handleCleanup(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await cleanupExpiredAiRetention();
    return NextResponse.json(result);
  } catch (err: any) {
    console.error('[cron/cleanup-ai-retention] error:', err);
    return safeApiError(err, { service: 'cron:cleanup-ai-retention', action: 'handler_error', fallbackMessage: 'Cleanup failed', request });
  }
}

export async function POST(request: NextRequest) {
  return handleCleanup(request);
}

export async function GET(request: NextRequest) {
  return handleCleanup(request);
}
