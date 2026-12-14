import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { isAuthorizedCronRequest } from '@/lib/email/cron-auth';
import { runSupabaseReplySync } from '@/lib/email/supabase-reply-sync';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

async function handleCronReplySync(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await runSupabaseReplySync();
    return NextResponse.json(result);
  } catch (err: any) {
    console.error('[cron/reply-sync] error:', err);
    return safeApiError(err, { service: 'cron:reply-sync', action: 'handler_error', fallbackMessage: 'Cron reply sync failed', request });
  }
}

export async function POST(request: NextRequest) {
  return handleCronReplySync(request);
}

export async function GET(request: NextRequest) {
  return handleCronReplySync(request);
}
