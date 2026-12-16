import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { auditCampaignStepCopy } from '@/lib/email/decision-engine';

export const dynamic = 'force-dynamic';

/**
 * POST /api/campaigns/[id]/copy-check
 * Audits all campaign sequence steps via Gemini Decision 1 (zero output tokens)
 * and persists copy readiness score + warnings on `campaigns`.
 */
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
    // Each check is an AI call: same limit as the other AI buttons.
    const limited = await enforcePersistentRateLimit({
      namespace: 'campaign_copy_check',
      limit: 20,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (limited) return limited;

    const { data: campaign, error: campErr } = await supabase
      .from('campaigns')
      .select('id, name, workspace_id')
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .single();

    if (campErr || !campaign) {
      return NextResponse.json({ success: false, error: 'Campaign not found' }, { status: 404 });
    }

    const { data: steps, error: stepErr } = await supabase
      .from('campaign_steps')
      .select('step_order, variants')
      .eq('campaign_id', campaign.id)
      .order('step_order', { ascending: true });

    if (stepErr) {
      return safeApiError(stepErr, { service: 'campaigns:[id]:copy-check', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    const audit = await auditCampaignStepCopy({
      workspaceId: workspace.id,
      campaignName: campaign.name,
      steps: steps || [],
    });

    const checkedAt = new Date().toISOString();
    await supabase
      .from('campaigns')
      .update({
        copy_readiness_score: audit.readiness_score,
        copy_warnings: audit.warnings,
        copy_checked_at: checkedAt,
        updated_at: checkedAt,
      })
      .eq('id', campaign.id)
      .eq('workspace_id', workspace.id);

    return NextResponse.json({
      success: true,
      audit: {
        ...audit,
        checked_at: checkedAt,
      },
    });
  } catch (err: any) {
    console.error('POST /api/campaigns/[id]/copy-check error:', err);
    return safeApiError(err, { service: 'campaigns:[id]:copy-check', action: 'handler_error', fallbackMessage: 'Copy readiness check failed', request });
  }
}
