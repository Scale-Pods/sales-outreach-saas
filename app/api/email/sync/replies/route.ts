import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { runSupabaseReplySync } from '@/lib/email/supabase-reply-sync';
import { isAuthorizedCronRequest } from '@/lib/email/cron-auth';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  try {
    const isCronAuthorized = isAuthorizedCronRequest(request);

    let workspaceId: string | undefined = undefined;

    if (!isCronAuthorized) {
      const { supabase, user } = await getSessionUser(request);
      if (!user) {
        return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
      }
      const workspace = await getActiveWorkspace(supabase, user);
      workspaceId = workspace.id;
    }

    const result = await runSupabaseReplySync({ workspaceId });
    return NextResponse.json(result);
  } catch (err: any) {
    console.error('POST /api/sync/replies error:', err);
    return safeApiError(err, { service: 'sync:replies', action: 'handler_error', fallbackMessage: 'Failed to sync replies', request });
  }
}
