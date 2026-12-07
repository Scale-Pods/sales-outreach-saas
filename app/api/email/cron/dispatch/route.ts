import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { isAuthorizedCronRequest } from '@/lib/email/cron-auth';
import { runDispatchPass } from '@/lib/email/supabase-dispatch';

export const dynamic = 'force-dynamic';

async function handleCronDispatch(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await runDispatchPass();
    return NextResponse.json(result);
  } catch (err: any) {
    console.error('[cron/dispatch] error:', err);
    return safeApiError(err, { service: 'cron:dispatch', action: 'handler_error', fallbackMessage: 'Cron dispatch failed', request });
  }
}

export async function POST(request: NextRequest) {
  return handleCronDispatch(request);
}

export async function GET(request: NextRequest) {
  return handleCronDispatch(request);
}
