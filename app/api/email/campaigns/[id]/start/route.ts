import { NextRequest, NextResponse } from 'next/server';
import { fetchAllRows, queryInChunks, writeInChunks } from '@/lib/email/chunked-supabase';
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
import { findActiveSuppressions } from '@/lib/email/suppression';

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

    // Scrub any actively suppressed pending/queued leads right at campaign launch
    let suppressedSkipped = 0;
    // All pending rows, not just the first 1,000 PostgREST returns by default.
    const { rows: pendingEnrollments } = await fetchAllRows<any>(
      () =>
        supabase
          .from('campaign_leads')
          .select('id, leads!inner(email)')
          .eq('campaign_id', params.id)
          .eq('workspace_id', workspace.id)
          .in('status', ['pending', 'queued']),
      { maxRows: 200_000 }
    );

    if (pendingEnrollments && pendingEnrollments.length > 0) {
      const lookupKeys = Array.from(
        new Set(
          pendingEnrollments.flatMap((row: any) => {
            const em = String(row.leads?.email || '').toLowerCase().trim();
            const dom = em.split('@')[1] || '';
            return dom ? [em, dom] : em ? [em] : [];
          })
        )
      );
      // Chunked so a big campaign doesn't build one URL too long for the API.
      const activeSuppressions = await queryInChunks(
        lookupKeys,
        (chunk) => findActiveSuppressions(supabase, workspace.id, chunk),
        { chunkSize: 200, concurrency: 4 }
      );
      if (activeSuppressions.length > 0) {
        const suppressedSet = new Set(
          activeSuppressions.map((s) => String(s.value || '').toLowerCase().trim())
        );
        const idsToSuppress = pendingEnrollments
          .filter((row: any) => {
            const em = String(row.leads?.email || '').toLowerCase().trim();
            const dom = em.split('@')[1] || '';
            return suppressedSet.has(em) || (Boolean(dom) && suppressedSet.has(dom));
          })
          .map((row: any) => row.id);

        if (idsToSuppress.length > 0) {
          suppressedSkipped = idsToSuppress.length;
          const nowIso = new Date().toISOString();
          await writeInChunks(
            idsToSuppress,
            async (chunk) => {
              const { error } = await supabase
                .from('campaign_leads')
                .update({
                  status: 'unsubscribed',
                  crm_status: 'unsubscribe',
                  unsubscribed_at: nowIso,
                  next_send_at: null,
                  dispatch_lock_until: null,
                  last_error: 'suppressed: unsubscribed',
                  updated_at: nowIso,
                })
                .in('id', chunk)
                .eq('workspace_id', workspace.id);
              if (error) throw new Error(error.message);
              return chunk.length;
            },
            { chunkSize: 200 }
          );
        }
      }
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
          workspaceId: workspace.id,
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
      suppressed_skipped: suppressedSkipped,
      message:
        suppressedSkipped > 0
          ? `Campaign started (${suppressedSkipped} suppressed lead${suppressedSkipped === 1 ? '' : 's'} skipped)`
          : 'Campaign started successfully',
    });
  } catch (err: any) {
    return safeApiError(err, { service: 'campaigns:[id]:start', action: 'handler_error', fallbackMessage: 'Failed to start campaign', request });
  }
}
