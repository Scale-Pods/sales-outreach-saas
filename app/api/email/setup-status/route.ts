import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { getEmailSetupStatus } from '@/lib/email/guide/setup-status';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);
    const fresh = request.nextUrl.searchParams.get('fresh') === '1';
    const status = await getEmailSetupStatus(workspace.id, { fresh });

    return NextResponse.json({ success: true, status });
  } catch (error) {
    return safeApiError(error, {
      service: 'email-setup-status',
      action: 'get_setup_status',
      fallbackMessage: 'Failed to inspect email setup status.',
      request,
    });
  }
}
