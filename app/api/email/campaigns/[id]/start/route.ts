import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { recordAuditLog } from '@/lib/email/audit-log';
import { launchCampaign } from '@/lib/email/campaign-launch';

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

    // Same checks and steps as the developer console's Start (lib/email/campaign-launch.ts).
    const result = await launchCampaign(supabase, workspace.id, params.id);
    if (!result.ok) {
      return NextResponse.json({ success: false, error: result.error }, { status: result.status });
    }

    await recordAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'campaign.started',
      resourceType: 'campaign',
      resourceId: params.id,
      request,
      metadata: {
        name: result.campaign.name,
        copy_readiness_score: result.copyAudit?.readiness_score ?? null,
      },
    });

    return NextResponse.json({
      success: true,
      campaign: result.campaign,
      copy_check: result.copyAudit,
      suppressed_skipped: result.suppressedSkipped,
      message: result.message,
    });
  } catch (err: any) {
    return safeApiError(err, { service: 'campaigns:[id]:start', action: 'handler_error', fallbackMessage: 'Failed to start campaign', request });
  }
}
