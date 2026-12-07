import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { recordAuditLog } from '@/lib/email/audit-log';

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
    const { data: updated, error: updErr } = await supabase
      .from('campaigns')
      .update({ status: 'paused', updated_at: new Date().toISOString() })
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .select('*')
      .single();

    if (updErr || !updated) {
      return NextResponse.json(
        { success: false, error: 'Campaign not found' },
        { status: 404 }
      );
    }

    await recordAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'campaign.paused',
      resourceType: 'campaign',
      resourceId: params.id,
      request,
      metadata: { name: updated.name },
    });

    return NextResponse.json({
      success: true,
      campaign: updated,
      message: 'Campaign paused successfully',
    });
  } catch (err: any) {
    return safeApiError(err, { service: 'campaigns:[id]:pause', action: 'handler_error', fallbackMessage: 'Failed to pause campaign', request });
  }
}
