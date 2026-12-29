import { NextRequest, NextResponse } from 'next/server';
import { publicMessage } from '@/lib/email/public-message';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, requireWorkspaceRole } from '@/lib/email/workspace';
import { checkAndVerifyTrackingDomain } from '@/lib/email/tracking-domains';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);

    const roleGuard = await requireWorkspaceRole(supabase, workspace, user.id, ['owner', 'admin'], 'Verifying a tracking domain');

    if (!roleGuard.authorized) return roleGuard.response;
    const result = await checkAndVerifyTrackingDomain(workspace.id, params.id);

    return NextResponse.json({
      success: true,
      domain: result.domain,
      verified: result.verification.verified,
      error: result.verification.error,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: publicMessage(err, 'Failed to verify tracking domain') },
      { status: 400 }
    );
  }
}
