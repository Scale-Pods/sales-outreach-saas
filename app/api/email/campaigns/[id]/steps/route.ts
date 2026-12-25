import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { normalizeTemplateVariables } from '@/lib/email/spintax';
import { detectStepWindowConflict, normalizeWeekdayList } from '@/lib/email/schedule-engine';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

async function getWorkspaceCustomVarKeys(supabase: any, workspaceId: string): Promise<string[]> {
  const { data } = await supabase
    .from('leads')
    .select('custom_variables')
    .eq('workspace_id', workspaceId)
    .not('custom_variables', 'is', null)
    .limit(50);
  const keys = new Set<string>();
  for (const row of data || []) {
    if (row.custom_variables && typeof row.custom_variables === 'object') {
      Object.keys(row.custom_variables).forEach((k) => keys.add(k));
    }
  }
  return Array.from(keys);
}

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

    // Verify campaign belongs to workspace
    const { data: campaign, error: campErr } = await supabase
      .from('campaigns')
      .select('id, timezone, send_days, send_window_start, send_window_end')
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .single();

    if (campErr || !campaign) {
      return NextResponse.json({ success: false, error: 'Campaign not found' }, { status: 404 });
    }

    const body = await request.json();
    const badInput = inputError(body);
    if (badInput) return badInput;
    const {
      schedule_mode = 'relative',
      delay_days = 2,
      delay_hours = 0,
      delay_minutes = 0,
      allowed_days,
      window_start,
      window_end,
      exact_send_at,
      respect_global_window = true,
      text_only = false,
      variants = [],
    } = body;

    const effectiveMode = ['relative', 'window', 'exact'].includes(schedule_mode)
      ? schedule_mode
      : 'relative';
    const normalizedDays = Array.isArray(allowed_days) ? normalizeWeekdayList(allowed_days) : null;

    if (effectiveMode === 'window') {
      const conflict = detectStepWindowConflict(
        {
          schedule_mode: 'window',
          allowed_days: normalizedDays,
          window_start: window_start || null,
          window_end: window_end || null,
        },
        campaign
      );
      if (conflict.hasConflict) {
        return NextResponse.json(
          { success: false, error: conflict.message },
          { status: 400 }
        );
      }
    }

    if (effectiveMode === 'exact' && exact_send_at) {
      const targetTs = new Date(exact_send_at).getTime();
      if (Number.isNaN(targetTs) || targetTs <= Date.now()) {
        return NextResponse.json(
          { success: false, error: 'Exact Date & Time must be in the future.' },
          { status: 400 }
        );
      }
    }

    // Get current highest step_order
    const { data: existingSteps } = await supabase
      .from('campaign_steps')
      .select('step_order')
      .eq('campaign_id', params.id)
      .order('step_order', { ascending: false })
      .limit(1);

    const nextOrder = (existingSteps?.[0]?.step_order || 0) + 1;

    const customKeys = await getWorkspaceCustomVarKeys(supabase, workspace.id);

    // Default variant if none supplied, and normalize any alias variables to canonical ScalePods tokens
    const rawVariants =
      Array.isArray(variants) && variants.length > 0
        ? variants
        : [
            {
              id: `var_${Date.now()}`,
              name: 'Variant A',
              subject: `Re: Follow up ${nextOrder}`,
              body: `Hi {{first_name}},\n\nWanted to follow up on my previous email. Would love to chat this week.`,
              weight: 100,
            },
          ];

    const finalVariants = rawVariants.map((v: any, idx: number) => ({
      ...v,
      id: v.id || `var_${Date.now()}_${idx}`,
      name: v.name || v.label || `Variant ${String.fromCharCode(65 + idx)}`,
      subject: normalizeTemplateVariables(String(v.subject || ''), customKeys),
      body: normalizeTemplateVariables(String(v.body || ''), customKeys),
      weight: v.weight === null || v.weight === undefined || v.weight === '' || !Number.isFinite(Number(v.weight)) ? 100 : Math.max(0, Math.min(100, Number(v.weight))),
    }));

    const { data: newStep, error: stepErr } = await supabase
      .from('campaign_steps')
      .insert({
        campaign_id: params.id,
        workspace_id: workspace.id,
        step_order: nextOrder,
        schedule_mode: effectiveMode,
        delay_days: Math.max(0, parseInt(String(delay_days), 10) || 0),
        delay_hours: Math.max(0, Math.min(23, parseInt(String(delay_hours), 10) || 0)),
        delay_minutes: Math.max(0, Math.min(59, parseInt(String(delay_minutes), 10) || 0)),
        allowed_days: normalizedDays,
        window_start: window_start || null,
        window_end: window_end || null,
        exact_send_at: exact_send_at || null,
        respect_global_window: Boolean(respect_global_window),
        text_only: Boolean(text_only),
        variants: finalVariants,
      })
      .select('*')
      .single();

    if (stepErr || !newStep) {
      console.error('Failed to insert step:', stepErr);
      return safeApiError(stepErr, { service: 'campaigns:[id]:steps', action: 'handler_error', fallbackMessage: 'Failed to create step', request });
    }

    return NextResponse.json({
      success: true,
      step: newStep,
    });
  } catch (err: any) {
    console.error('Error in POST /api/campaigns/[id]/steps:', err);
    return safeApiError(err, { service: 'campaigns:[id]:steps', action: 'handler_error', fallbackMessage: 'Failed to add step', request });
  }
}
