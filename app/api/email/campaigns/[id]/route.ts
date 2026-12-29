import { NextRequest, NextResponse } from 'next/server';
import { fetchAllRows, writeInChunks } from '@/lib/email/chunked-supabase';
import { z } from 'zod';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { CampaignPatchSchema } from '@/lib/email/campaign-schemas';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { recordWorkspaceAuditLog } from '@/lib/email/workspace-audit';
import {
  computeNextSendAt,
  computeStepOneInitialNextSendAt,
  detectStepWindowConflict,
  isWithinCampaignWindow,
  isWithinStepWindow,
  nextValidGlobalWindowStart,
  normalizeWeekdayList,
  validateCampaignSettings,
} from '@/lib/email/schedule-engine';
import { scheduleForLead } from '@/lib/email/lead-timezone';
import { rescheduleStepOnePendingLeads, stepOneNextSendAtForLead } from '@/lib/email/lead-schedule';

export const dynamic = 'force-dynamic';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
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

    if (!UUID_REGEX.test(params.id || '')) {
      return NextResponse.json({ success: false, error: 'Campaign not found' }, { status: 404 });
    }

    // Campaign, ordered steps and assigned inboxes in one round trip. The steps and inboxes are
    // only used once the campaign is confirmed to be in this workspace.
    const [{ data: campaign, error: campErr }, { data: steps }, { data: accounts }] = await Promise.all([
      supabase.from('campaigns').select('*').eq('id', params.id).eq('workspace_id', workspace.id).single(),
      supabase
        .from('campaign_steps')
        .select('*')
        .eq('campaign_id', params.id)
        .order('step_order', { ascending: true }),
      supabase
        .from('campaign_accounts')
        .select('email_account_id, email_accounts(id, email, display_name, provider, daily_send_limit, is_active, status)')
        .eq('campaign_id', params.id),
    ]);

    if (campErr || !campaign) {
      return NextResponse.json({ success: false, error: 'Campaign not found' }, { status: 404 });
    }

    const assignedAccountIds = (accounts || []).map((a: any) => a.email_account_id);
    const assignedAccounts = (accounts || []).map((a: any) => a.email_accounts).filter(Boolean);

    return NextResponse.json({
      success: true,
      campaign: {
        ...campaign,
        steps: steps || [],
        assigned_account_ids: assignedAccountIds,
        assigned_accounts: assignedAccounts,
      },
    });
  } catch (err: any) {
    console.error('Error in GET /api/campaigns/[id]:', err);
    return safeApiError(err, { service: 'campaigns:[id]', action: 'handler_error', fallbackMessage: 'Failed to get campaign', request });
  }
}

export async function PATCH(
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
    if (!UUID_REGEX.test(params.id || '')) {
      return NextResponse.json({ success: false, error: 'Campaign not found' }, { status: 404 });
    }

    const parsedBody = await readBoundedJson<Record<string, any>>(request, { input: { names: { name: 'Campaign name' } },
      schema: CampaignPatchSchema as any,
      allowEmpty: true,
    });
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;

    const { data: existingCamp, error: existingErr } = await supabase
      .from('campaigns')
      .select('*')
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .single();

    if (existingErr || !existingCamp) {
      return NextResponse.json({ success: false, error: 'Campaign not found' }, { status: 404 });
    }

    const allowedFields = [
      'name',
      'status',
      'timezone',
      'send_days',
      'send_window_start',
      'send_window_end',
      'min_delay_seconds',
      'max_delay_seconds',
      'max_delay_jitter_seconds',
      'stop_on_reply',
      'insert_unsubscribe_header',
      'append_unsubscribe_footer',
      'include_physical_address',
      'notification_routing',
      'auto_pause_bounce_rate',
      'auto_pause_on_high_bounce',
      'bounce_rate_threshold',
      'min_sends_before_bounce_check',
      'pause_reason',
      'enable_esp_matching',
      'send_in_lead_timezone',
      'skip_invalid_leads',
      'skip_if_in_other_campaign',
      'track_opens',
      'track_clicks',
      'text_only_first_touch',
      'auto_suppress_crm_statuses',
      'auto_blocklist_on_suppress',
      'stop_on_auto_reply',
      'stop_company_on_reply',
      'daily_limit',
      'start_date',
      'end_date',
      'new_leads_per_day',
      'ab_auto_winner',
    ];

    const VALID_SUPPRESS_STATUSES = new Set([
      'unsubscribe',
      'wrong_person',
      'not_interested',
      'lost',
    ]);

    const updatePayload: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };

    for (const key of allowedFields) {
      if (body[key] !== undefined) {
        if (key === 'send_days') {
          updatePayload[key] = normalizeWeekdayList(body[key]);
        } else if (key === 'auto_suppress_crm_statuses') {
          const list = Array.isArray(body[key]) ? body[key] : [];
          updatePayload[key] = Array.from(
            new Set(
              list
                .map((s: any) => String(s || '').toLowerCase().trim())
                .filter((s: string) => VALID_SUPPRESS_STATUSES.has(s))
            )
          );
        } else {
          updatePayload[key] = body[key];
        }
      }
    }

    // Keep bounce_rate_threshold and legacy auto_pause_bounce_rate in sync
    if (body.bounce_rate_threshold !== undefined && body.auto_pause_bounce_rate === undefined) {
      updatePayload.auto_pause_bounce_rate = body.bounce_rate_threshold;
    } else if (body.auto_pause_bounce_rate !== undefined && body.bounce_rate_threshold === undefined) {
      updatePayload.bounce_rate_threshold = body.auto_pause_bounce_rate;
    }

    // Validate start_date <= end_date when either is updated
    const effectiveStartDate =
      updatePayload.start_date !== undefined ? updatePayload.start_date : existingCamp.start_date;
    const effectiveEndDate =
      updatePayload.end_date !== undefined ? updatePayload.end_date : existingCamp.end_date;
    if (effectiveStartDate && effectiveEndDate && String(effectiveStartDate) > String(effectiveEndDate)) {
      return NextResponse.json(
        { success: false, error: 'Campaign End Date must be on or after Start Date.' },
        { status: 400 }
      );
    }

    // Validate merged schedule & delay settings cleanly
    const mergedSchedule = {
      timezone: updatePayload.timezone ?? existingCamp.timezone,
      send_days: updatePayload.send_days ?? existingCamp.send_days,
      send_window_start: updatePayload.send_window_start ?? existingCamp.send_window_start,
      send_window_end: updatePayload.send_window_end ?? existingCamp.send_window_end,
      min_delay_seconds:
        updatePayload.min_delay_seconds !== undefined
          ? updatePayload.min_delay_seconds
          : existingCamp.min_delay_seconds,
      max_delay_seconds:
        updatePayload.max_delay_seconds !== undefined
          ? updatePayload.max_delay_seconds
          : existingCamp.max_delay_seconds,
      max_delay_jitter_seconds:
        updatePayload.max_delay_jitter_seconds !== undefined
          ? updatePayload.max_delay_jitter_seconds
          : existingCamp.max_delay_jitter_seconds,
    };

    const touchesScheduleFields = [
      'timezone',
      'send_in_lead_timezone',
      'send_days',
      'send_window_start',
      'send_window_end',
      'min_delay_seconds',
      'max_delay_seconds',
      'max_delay_jitter_seconds',
    ].some((k) => body[k] !== undefined);

    if (touchesScheduleFields) {
      const validation = validateCampaignSettings(mergedSchedule);
      if (!validation.valid) {
        return NextResponse.json(
          { success: false, error: validation.error },
          { status: 400 }
        );
      }

      // Check existing window-mode steps against the updated Global Dispatch Window
      const { data: campSteps } = await supabase
        .from('campaign_steps')
        .select('*')
        .eq('campaign_id', params.id)
        .order('step_order', { ascending: true });

      for (const s of campSteps || []) {
        if (s.schedule_mode === 'window') {
          const conflict = detectStepWindowConflict(s, mergedSchedule);
          if (conflict.hasConflict) {
            return NextResponse.json(
              {
                success: false,
                error: `Step ${s.step_order}: ${conflict.message}`,
              },
              { status: 400 }
            );
          }
        }
      }
    }

    // Clear pause_reason automatically when manually resumed to active
    if (body.status === 'active' && body.pause_reason === undefined) {
      updatePayload.pause_reason = null;
    }

    let { data: updatedCampaign, error: campErr } = await supabase
      .from('campaigns')
      .update(updatePayload)
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .select('*')
      .single();

    if (
      campErr &&
      (campErr.code === '42703' || campErr.code === 'PGRST204') &&
      'notification_routing' in updatePayload
    ) {
      delete updatePayload.notification_routing;
      const retry = await supabase
        .from('campaigns')
        .update(updatePayload)
        .eq('id', params.id)
        .eq('workspace_id', workspace.id)
        .select('*')
        .single();
      updatedCampaign = retry.data;
      campErr = retry.error;
    }

    // Before migration 082 these two columns don't exist: save everything else.
    if (campErr && (campErr.code === '42703' || campErr.code === 'PGRST204')) {
      const asksForNew = updatePayload.new_leads_per_day != null || updatePayload.ab_auto_winner === true;
      delete updatePayload.new_leads_per_day;
      delete updatePayload.ab_auto_winner;
      if (asksForNew) {
        return NextResponse.json(
          { success: false, error: 'This setting isn\'t switched on for your account yet. Please contact support.' },
          { status: 400 }
        );
      }
      const retry = await supabase
        .from('campaigns')
        .update(updatePayload)
        .eq('id', params.id)
        .eq('workspace_id', workspace.id)
        .select('*')
        .single();
      updatedCampaign = retry.data;
      campErr = retry.error;
    }

    if (campErr || !updatedCampaign) {
      return safeApiError(campErr, { service: 'campaigns:[id]', action: 'handler_error', fallbackMessage: 'Failed to update campaign', request });
    }

    // Auto-recompute ALL pending campaign_leads whenever Global Window, Days, or Timezone changes
    if (touchesScheduleFields) {
      const updatedSchedule = {
        timezone: updatedCampaign.timezone || 'Asia/Kolkata',
        send_days: updatedCampaign.send_days || ['mon', 'tue', 'wed', 'thu', 'fri'],
        send_window_start: updatedCampaign.send_window_start || '09:00',
        send_window_end: updatedCampaign.send_window_end || '17:00',
      };

      const [{ data: allCampSteps }, { rows: pendingLeads }] = await Promise.all([
        supabase
          .from('campaign_steps')
          .select('*')
          .eq('campaign_id', params.id)
          .order('step_order', { ascending: true }),
        // Every pending lead, not just the first 1,000 the API returns by default.
        fetchAllRows<any>(
          () =>
            supabase
              .from('campaign_leads')
              .select(
                updatedCampaign.send_in_lead_timezone === true
                  ? 'id, current_step_order, next_send_at, sent_at, leads(*)'
                  : 'id, current_step_order, next_send_at, sent_at'
              )
              .eq('campaign_id', params.id)
              .eq('workspace_id', workspace.id)
              .eq('status', 'pending'),
          { maxRows: 200_000 }
        ),
      ]);

      const stepsByOrder = new Map<number, any>();
      for (const st of allCampSteps || []) {
        stepsByOrder.set(st.step_order, st);
      }
      const step1 = stepsByOrder.get(1) || (allCampSteps || [])[0] || null;

      if (step1 && pendingLeads && pendingLeads.length > 0) {
        const nowRef = new Date();
        const updatesByNextIso = new Map<string, string[]>();

        for (const lead of pendingLeads) {
          const step = stepsByOrder.get(lead.current_step_order || 1) || step1;
          let recomputedIso: string | null = null;
          // Lead-timezone campaigns use the lead's own clock when it is known.
          const leadRow = Array.isArray(lead.leads) ? lead.leads[0] : lead.leads;
          const leadSchedule =
            updatedCampaign.send_in_lead_timezone === true
              ? scheduleForLead({ ...updatedCampaign, ...updatedSchedule }, leadRow)
              : updatedSchedule;

          if ((lead.current_step_order || 1) === 1 && !lead.sent_at) {
            recomputedIso = stepOneNextSendAtForLead(
              step,
              { ...updatedCampaign, ...updatedSchedule },
              leadRow,
              nowRef
            );
          } else {
            const baseCandidate = lead.next_send_at ? new Date(lead.next_send_at) : nowRef;
            const effectiveCandidate =
              Number.isNaN(baseCandidate.getTime()) ? nowRef : baseCandidate;

            if (step.schedule_mode === 'exact') {
              recomputedIso = computeNextSendAt({
                step: {
                  step_order: step.step_order,
                  schedule_mode: 'exact',
                  delay_days: 0,
                  delay_hours: 0,
                  delay_minutes: 0,
                  exact_send_at: step.exact_send_at,
                  respect_global_window: step.respect_global_window !== false,
                },
                campaign: leadSchedule,
                referenceTime: nowRef,
              }).toISOString();
            } else if (step.schedule_mode === 'window') {
              recomputedIso = isWithinStepWindow(step, leadSchedule, effectiveCandidate)
                ? effectiveCandidate.toISOString()
                : computeNextSendAt({
                    step: {
                      step_order: step.step_order,
                      schedule_mode: 'window',
                      delay_days: 0,
                      delay_hours: 0,
                      delay_minutes: 0,
                      allowed_days: step.allowed_days,
                      window_start: step.window_start,
                      window_end: step.window_end,
                    },
                    campaign: leadSchedule,
                    referenceTime: effectiveCandidate,
                  }).toISOString();
            } else {
              recomputedIso = isWithinCampaignWindow(leadSchedule, effectiveCandidate)
                ? effectiveCandidate.toISOString()
                : nextValidGlobalWindowStart(effectiveCandidate, leadSchedule).toISOString();
            }
          }

          const currentIso = lead.next_send_at ? new Date(lead.next_send_at).toISOString() : null;
          if (recomputedIso && recomputedIso !== currentIso) {
            const bucket = updatesByNextIso.get(recomputedIso) || [];
            bucket.push(lead.id);
            updatesByNextIso.set(recomputedIso, bucket);
          }
        }

        const nowIso = nowRef.toISOString();
        // One update per (time, up to 200 ids), at most 4 at a time, so a large
        // campaign neither builds over-long URLs nor floods the database.
        const tasks: Array<{ nextAtIso: string; ids: string[] }> = [];
        for (const [nextAtIso, leadIds] of updatesByNextIso) {
          for (let i = 0; i < leadIds.length; i += 200) tasks.push({ nextAtIso, ids: leadIds.slice(i, i + 200) });
        }
        await writeInChunks(
          tasks,
          async ([task]) => {
            const { error } = await supabase
              .from('campaign_leads')
              .update({
                next_send_at: task.nextAtIso,
                dispatch_lock_until: null,
                updated_at: nowIso,
              })
              .in('id', task.ids)
              .eq('campaign_id', params.id)
              .eq('workspace_id', workspace.id);
            if (error) throw new Error(error.message);
          },
          { chunkSize: 1, concurrency: 4 }
        );
      }

      // Turning lead-timezone sending off: Step 1 leads waiting for their own
      // local window go back to the campaign-wide time (which may be "now").
      if (existingCamp.send_in_lead_timezone === true && updatedCampaign.send_in_lead_timezone !== true && step1) {
        await rescheduleStepOnePendingLeads(supabase, {
          campaign: { ...updatedCampaign, id: params.id },
          workspaceId: workspace.id,
          step1,
          now: new Date(),
        });
      }
    }

    // Handle account_ids update if provided
    if (body.account_ids !== undefined && Array.isArray(body.account_ids)) {
      // Delete existing assignments
      await supabase
        .from('campaign_accounts')
        .delete()
        .eq('campaign_id', params.id);

      // Re-insert new assignments
      if (body.account_ids.length > 0) {
        const rows = body.account_ids.map((accId: string) => ({
          campaign_id: params.id,
          email_account_id: accId,
          workspace_id: workspace.id,
        }));
        await supabase.from('campaign_accounts').insert(rows);
      }
    }

    void recordWorkspaceAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      userName: user.email || null,
      activityType: 'campaign.update',
      request,
      campaignId: updatedCampaign.id,
      details: { updated_fields: Object.keys(body || {}) },
      affectedCount: 1,
    });

    return NextResponse.json({
      success: true,
      campaign: updatedCampaign,
    });
  } catch (err: any) {
    console.error('Error in PATCH /api/campaigns/[id]:', err);
    return safeApiError(err, { service: 'campaigns:[id]', action: 'handler_error', fallbackMessage: 'Failed to update campaign', request });
  }
}

export async function DELETE(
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

    if (!UUID_REGEX.test(params.id || '')) {
      return NextResponse.json({ success: false, error: 'Campaign not found' }, { status: 404 });
    }

    const { data: deletedRows, error: dbErr } = await supabase
      .from('campaigns')
      .delete()
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .select('id');

    if (dbErr) {
      return safeApiError(dbErr, { service: 'campaigns:[id]', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }
    if (!deletedRows || deletedRows.length === 0) {
      return NextResponse.json({ success: false, error: 'Campaign not found' }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      message: 'Campaign deleted successfully',
    });
  } catch (err: any) {
    console.error('Error in DELETE /api/campaigns/[id]:', err);
    return safeApiError(err, { service: 'campaigns:[id]', action: 'handler_error', fallbackMessage: 'Failed to delete campaign', request });
  }
}
