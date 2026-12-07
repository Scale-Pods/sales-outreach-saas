import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { getWorkspaceUsageSummary } from '@/lib/email/quotas';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);
    const summary = await getWorkspaceUsageSummary(workspace.id);

    return NextResponse.json({ success: true, usage: summary });
  } catch (err: any) {
    return safeApiError(err, { service: 'workspace:usage', action: 'handler_error', fallbackMessage: 'Failed to fetch workspace usage', request });
  }
}
