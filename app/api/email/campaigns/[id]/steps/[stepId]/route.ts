import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import {
  computeStepOneInitialNextSendAt,
  detectStepWindowConflict,
  normalizeWeekdayList,
} from '@/lib/email/schedule-engine';
import { normalizeTemplateVariables } from '@/lib/email/spintax';

export const dynamic = 'force-dynamic';

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string; stepId: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);

    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);
    const body = await request.json();

    const [{ data: existingStep }, { data: camp }] = await Promise.all([
      supabase
        .from('campaign_steps')
        .select('*')
        .eq('id', params.stepId)
        .eq('campaign_id', params.id)
        .eq('workspace_id', workspace.id)
        .single(),
      supabase
        .from('campaigns')
        .select('timezone, send_days, send_window_start, send_window_end')
        .eq('id', params.id)
        .eq('workspace_id', workspace.id)
        .single(),
    ]);

    if (!existingStep || !camp) {
      return NextResponse.json({ success: false, error: 'Campaign step not found' }, { status: 404 });
    }

    const allowedFields = [
      'schedule_mode',
      'delay_days',
      'delay_hours',
      'delay_minutes',
      'allowed_days',
      'window_start',
      'window_end',
      'exact_send_at',
      'respect_global_window',
      'text_only',
      'variants',
    ];

    const updatePayload: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };

    for (const key of allowedFields) {
      if (body[key] !== undefined) {
        if (key === 'delay_days') {
          updatePayload[key] = Math.max(0, parseInt(String(body[key]), 10) || 0);
        } else if (key === 'delay_hours') {
          updatePayload[key] = Math.max(0, Math.min(23, parseInt(String(body[key]), 10) || 0));
        } else if (key === 'delay_minutes') {
          updatePayload[key] = Math.max(0, Math.min(59, parseInt(String(body[key]), 10) || 0));
        } else if (key === 'allowed_days') {
          updatePayload[key] = normalizeWeekdayList(body[key]);
        } else if (key === 'respect_global_window') {
          updatePayload[key] = Boolean(body[key]);
        } else if (key === 'variants' && Array.isArray(body[key])) {
          const { data: leadSample } = await supabase
            .from('leads')
            .select('custom_variables')
            .eq('workspace_id', workspace.id)
            .not('custom_variables', 'is', null)
            .limit(50);
          const customKeys = new Set<string>();
          for (const r of leadSample || []) {
            if (r.custom_variables && typeof r.custom_variables === 'object') {
              Object.keys(r.custom_variables).forEach((k) => customKeys.add(k));
            }
          }
          const preserve = Array.from(customKeys);
          updatePayload[key] = body[key].map((v: any, idx: number) => ({
            ...v,
            id: v.id || `var_${Date.now()}_${idx}`,
            name: v.name || v.label || `Variant ${String.fromCharCode(65 + idx)}`,
            subject: normalizeTemplateVariables(String(v.subject || ''), preserve),
            body: normalizeTemplateVariables(String(v.body || ''), preserve),
          }));
        } else {
          updatePayload[key] = body[key];
        }
      }
    }

    // Validate Mode 2 (window) conflict against Campaign Global Window
    const mergedStep = { ...existingStep, ...updatePayload };
    if (mergedStep.schedule_mode === 'window') {
      const conflict = detectStepWindowConflict(mergedStep, camp);
      if (conflict.hasConflict) {
        return NextResponse.json(
          { success: false, error: conflict.message },
          { status: 400 }
        );
      }
    }

    // Reject saving a past exact_send_at
    if (mergedStep.schedule_mode === 'exact' && body.exact_send_at !== undefined && body.exact_send_at !== null) {
      const targetTs = new Date(body.exact_send_at).getTime();
      if (Number.isNaN(targetTs)) {
        return NextResponse.json(
          { success: false, error: 'Invalid exact_send_at timestamp.' },
          { status: 400 }
        );
      }
      if (targetTs <= Date.now()) {
        return NextResponse.json(
          { success: false, error: 'Exact Date & Time must be in the future.' },
          { status: 400 }
        );
      }
    }

    const { data: updatedStep, error: stepErr } = await supabase
      .from('campaign_steps')
      .update(updatePayload)
      .eq('id', params.stepId)
      .eq('campaign_id', params.id)
      .eq('workspace_id', workspace.id)
      .select('*')
      .single();

    if (stepErr || !updatedStep) {
      console.error('Failed to update step:', stepErr);
      return safeApiError(stepErr, { service: 'campaigns:[id]:steps:[stepId]', action: 'handler_error', fallbackMessage: 'Failed to update step', request });
    }

    // If Step 1 schedule changed, keep pending Step 1 leads' next_send_at synchronized
    if (updatedStep.step_order === 1) {
      const { data: camp } = await supabase
        .from('campaigns')
        .select('timezone, send_days, send_window_start, send_window_end')
        .eq('id', params.id)
        .maybeSingle();

      if (camp) {
        const nextAt = computeStepOneInitialNextSendAt(updatedStep, {
          timezone: camp.timezone || 'Asia/Kolkata',
          send_days: camp.send_days || ['mon', 'tue', 'wed', 'thu', 'fri'],
          send_window_start: camp.send_window_start || '09:00',
          send_window_end: camp.send_window_end || '18:00',
        });
        await supabase
          .from('campaign_leads')
          .update({ next_send_at: nextAt, updated_at: new Date().toISOString() })
          .eq('campaign_id', params.id)
          .eq('workspace_id', workspace.id)
          .eq('status', 'pending')
          .eq('current_step_order', 1);
      }
    }

    return NextResponse.json({
      success: true,
      step: updatedStep,
    });
  } catch (err: any) {
    console.error('Error in PATCH /api/campaigns/[id]/steps/[stepId]:', err);
    return safeApiError(err, { service: 'campaigns:[id]:steps:[stepId]', action: 'handler_error', fallbackMessage: 'Failed to update step', request });
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string; stepId: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);

    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);

    // 1. Delete target step
    const { error: delErr } = await supabase
      .from('campaign_steps')
      .delete()
      .eq('id', params.stepId)
      .eq('campaign_id', params.id)
      .eq('workspace_id', workspace.id);

    if (delErr) {
      return safeApiError(delErr, { service: 'campaigns:[id]:steps:[stepId]', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    // 2. Fetch remaining steps ordered by current step_order
    const { data: remainingSteps } = await supabase
      .from('campaign_steps')
      .select('id, step_order')
      .eq('campaign_id', params.id)
      .order('step_order', { ascending: true });

    // 3. Re-number step_order sequentially: 1, 2, 3...
    if (remainingSteps && remainingSteps.length > 0) {
      for (let i = 0; i < remainingSteps.length; i++) {
        const expectedOrder = i + 1;
        if (remainingSteps[i].step_order !== expectedOrder) {
          await supabase
            .from('campaign_steps')
            .update({ step_order: expectedOrder })
            .eq('id', remainingSteps[i].id);
        }
      }
    }

    return NextResponse.json({
      success: true,
      message: 'Step deleted and remaining steps re-numbered successfully',
    });
  } catch (err: any) {
    console.error('Error in DELETE /api/campaigns/[id]/steps/[stepId]:', err);
    return safeApiError(err, { service: 'campaigns:[id]:steps:[stepId]', action: 'handler_error', fallbackMessage: 'Failed to delete step', request });
  }
}
