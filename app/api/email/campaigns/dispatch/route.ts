import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { runDispatchPass } from '@/lib/email/supabase-dispatch';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { isAuthorizedCronRequest } from '@/lib/email/cron-auth';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const isCronAuthorized = isAuthorizedCronRequest(request);
    let targetWorkspaceId: string | undefined = undefined;

    if (!isCronAuthorized) {
      const { supabase, user } = await getSessionUser(request);
      if (!user) {
        return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
      }
      const workspace = await getActiveWorkspace(supabase, user);
      targetWorkspaceId = workspace.id;
    }

    const result = await runDispatchPass(targetWorkspaceId);
    return NextResponse.json(result);
  } catch (err: any) {
    console.error('Campaign dispatch error:', err);
    return safeApiError(err, { service: 'campaigns:dispatch', action: 'handler_error', fallbackMessage: 'Dispatch cycle execution failed', request });
  }
}
