import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getLeadCleanupBanner } from '@/lib/email/lead-retention';
import { workspaceLeadStorage } from '@/lib/email/lead-retention-runner';

export const dynamic = 'force-dynamic';

/**
 * GET /api/email/leads/cleanup-notice
 * For the leads page: how many leads not in a campaign the last notice named that are
 * still due for removal, and when. `notice` is null when nothing is due.
 */
export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const workspace = await getActiveWorkspace(supabase, user, request);
    const notice = await getLeadCleanupBanner(createAdminClient(), workspace.id, {
      getStorage: (id, now) => workspaceLeadStorage(id, now),
    }).catch(() => null);
    return NextResponse.json({ success: true, notice });
  } catch (err) {
    const wsRes = handleWorkspaceError(err);
    if (wsRes) return wsRes;
    return safeApiError(err, {
      service: 'leads',
      action: 'cleanup_notice',
      fallbackMessage: 'Failed to load lead cleanup notice',
      request,
    });
  }
}
