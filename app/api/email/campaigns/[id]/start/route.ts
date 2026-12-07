import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import {
  computeStepOneInitialNextSendAt,
  detectStepWindowConflict,
  inspectExactStepGlobalWindow,
  validateCampaignSettings,
} from '@/lib/email/schedule-engine';
import { recordAuditLog } from '@/lib/email/audit-log';
import { auditCampaignStepCopy } from '@/lib/email/decision-engine';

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

    // Check assigned accounts in Supabase
    const { data: accounts } = await supabase
      .from('campaign_accounts')
      .select('email_account_id')
      .eq('campaign_id', params.id);

    if (!accounts || accounts.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Cannot start campaign without any assigned sending accounts' },
        { status: 400 }
      );
    }

    // Pre-launch schedule & conflict validation
    const [{ data: campBeforeStart }, { data: campStepsBeforeStart }] = await Promise.all([
      supabase
        .from('campaigns')
        .select('*')
        .eq('id', params.id)
        .eq('workspace_id', workspace.id)
        .single(),
      supabase
        .from('campaign_steps')
        .select('*')
        .eq('campaign_id', params.id)
        .order('step_order', { ascending: true }),
    ]);

    if (!campBeforeStart) {
      return NextResponse.json({ success: false, error: 'Campaign not found' }, { status: 404 });
    }

    const settingsValidation = validateCampaignSettings(campBeforeStart);
    if (!settingsValidation.valid) {
      return NextResponse.json(
        { success: false, error: settingsValidation.error },
        { status: 400 }
      );
    }

    for (const st of campStepsBeforeStart || []) {
      if (st.schedule_mode === 'window') {
        const conflict = detectStepWindowConflict(st, campBeforeStart);
        if (conflict.hasConflict) {
          return NextResponse.json(
            { success: false, error: `Step ${st.step_order}: ${conflict.message}` },
            { status: 400 }
          );
        }
      }
      if (st.schedule_mode === 'exact' && st.exact_send_at) {
        const exactInfo = inspectExactStepGlobalWindow(st.exact_send_at, campBeforeStart);
        if (exactInfo.isPast) {
          return NextResponse.json(
            {
              success: false,
              error: `Step ${st.step_order}: Exact Date & Time (${exactInfo.localFormatted || st.exact_send_at} ${campBeforeStart.timezone || 'UTC'}) is already in the past. Choose a future time before launching.`,
            },
            { status: 400 }
          );
        }
      }
    }

    const { data: updated, error: updErr } = await supabase
      .from('campaigns')
      .update({
        status: 'active',
        pause_reason: null,
        updated_at: new Date().toISOString(),
      })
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

    // Sync initial next_send_at for pending Step 1 leads if Step 1 has exact/window/delay scheduling
    const { data: step1 } = await supabase
      .from('campaign_steps')
      .select('*')
      .eq('campaign_id', params.id)
      .eq('step_order', 1)
      .maybeSingle();

    if (step1) {
      const nextAt = computeStepOneInitialNextSendAt(step1, {
        timezone: updated.timezone || 'Asia/Kolkata',
        send_days: updated.send_days || ['mon', 'tue', 'wed', 'thu', 'fri'],
        send_window_start: updated.send_window_start || '09:00',
        send_window_end: updated.send_window_end || '17:00',
      });
      await supabase
        .from('campaign_leads')
        .update({ next_send_at: nextAt, updated_at: new Date().toISOString() })
        .eq('campaign_id', params.id)
        .eq('workspace_id', workspace.id)
        .eq('status', 'pending')
        .eq('current_step_order', 1);
    }

    // Pre-launch Copy Readiness Audit via Gemini Decision 1 (non-blocking telemetry persistence)
    let copyAudit: any = null;
    try {
      const { data: allSteps } = await supabase
        .from('campaign_steps')
        .select('step_order, variants')
        .eq('campaign_id', params.id)
        .order('step_order', { ascending: true });
      if (allSteps && allSteps.length > 0) {
        copyAudit = await auditCampaignStepCopy({
          campaignName: updated.name,
          steps: allSteps,
        });
        await supabase
          .from('campaigns')
          .update({
            copy_readiness_score: copyAudit.readiness_score,
            copy_warnings: copyAudit.warnings,
            copy_checked_at: new Date().toISOString(),
          })
          .eq('id', params.id)
          .eq('workspace_id', workspace.id);
      }
    } catch {
      // Never block campaign launch if copy audit fails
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
        name: updated.name,
        copy_readiness_score: copyAudit?.readiness_score ?? null,
      },
    });

    return NextResponse.json({
      success: true,
      campaign: copyAudit
        ? {
            ...updated,
            copy_readiness_score: copyAudit.readiness_score,
            copy_warnings: copyAudit.warnings,
          }
        : updated,
      copy_check: copyAudit,
      message: 'Campaign started successfully',
    });
  } catch (err: any) {
    return safeApiError(err, { service: 'campaigns:[id]:start', action: 'handler_error', fallbackMessage: 'Failed to start campaign', request });
  }
}
