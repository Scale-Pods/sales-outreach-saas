import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError, requireWorkspaceRole } from '@/lib/email/workspace';
import { getWorkspaceAiSettings } from '@/lib/email/supabase-ai-copilot';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

const TEXT_LIMITS: Record<string, number> = {
  company_name: 120,
  offer_summary: 2000,
  tone_guidelines: 1000,
  booking_link: 500,
};
const REPLY_MODES = new Set(['off', 'draft_only', 'autopilot']);

function bad(error: string) {
  return NextResponse.json({ success: false, error }, { status: 400 });
}

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);
    const settings = await getWorkspaceAiSettings(workspace.id);

    return NextResponse.json({ success: true, settings });
  } catch (error: any) {
    const wsErr = handleWorkspaceError(error);
    if (wsErr) return wsErr;
    console.error('GET /api/ai/settings error:', error);
    return safeApiError(error, { service: 'ai:settings', action: 'handler_error', fallbackMessage: 'Failed to fetch AI settings', request });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    let body: any;
    try {
      body = await request.json();
    } catch {
      return bad('Invalid JSON body');
    }
    const badInput = inputError(body);
    if (badInput) return badInput;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return bad('Invalid settings payload');
    }

    const updates: Record<string, any> = {};

    for (const key of Object.keys(TEXT_LIMITS)) {
      if (body[key] === undefined) continue;
      const raw = body[key];
      if (raw === null || (typeof raw === 'string' && raw.trim() === '')) {
        updates[key] = null;
        continue;
      }
      if (typeof raw !== 'string') return bad(`${key} must be text`);
      const value = raw.trim();
      if (value.length > TEXT_LIMITS[key]) {
        return bad(`${key} must be ${TEXT_LIMITS[key]} characters or fewer`);
      }
      if (key === 'booking_link') {
        let url: URL;
        try {
          url = new URL(value);
        } catch {
          return bad('Booking link must be a full https:// address');
        }
        if (url.protocol !== 'https:') return bad('Booking link must start with https://');
        updates[key] = url.toString();
      } else {
        updates[key] = value;
      }
    }

    if (body.auto_classify_enabled !== undefined) {
      if (typeof body.auto_classify_enabled !== 'boolean') return bad('auto_classify_enabled must be true or false');
      updates.auto_classify_enabled = body.auto_classify_enabled;
    }

    if (body.classify_confidence_threshold !== undefined) {
      const n = Number(body.classify_confidence_threshold);
      if (body.classify_confidence_threshold === null || !Number.isFinite(n)) {
        return bad('classify_confidence_threshold must be a number');
      }
      updates.classify_confidence_threshold = Math.max(0.1, Math.min(1.0, n));
    }

    if (body.auto_reply_mode !== undefined) {
      if (!REPLY_MODES.has(body.auto_reply_mode)) return bad('auto_reply_mode must be off, draft_only or autopilot');
      updates.auto_reply_mode = body.auto_reply_mode;
    }

    if (body.max_autopilot_replies_per_thread !== undefined) {
      const n = parseInt(String(body.max_autopilot_replies_per_thread), 10);
      if (!Number.isFinite(n)) return bad('max_autopilot_replies_per_thread must be a whole number');
      updates.max_autopilot_replies_per_thread = Math.max(1, Math.min(5, n));
    }

    if (Object.keys(updates).length === 0) {
      return bad('No settings to update');
    }

    const workspace = await getActiveWorkspace(supabase, user);

    // Autopilot sends email in the workspace's name without review, so only
    // owners and admins may switch it on or change how far it goes. The UI
    // sends every field on save, so compare with what is stored and only gate
    // a real change.
    const current = await getWorkspaceAiSettings(workspace.id);
    const enablesAutopilot = updates.auto_reply_mode === 'autopilot' && current.auto_reply_mode !== 'autopilot';
    const changesAutopilotLimit =
      updates.max_autopilot_replies_per_thread !== undefined &&
      updates.max_autopilot_replies_per_thread !== Number(current.max_autopilot_replies_per_thread);
    if (enablesAutopilot || changesAutopilotLimit) {
      const guard = await requireWorkspaceRole(supabase, workspace, user.id, ['owner', 'admin'], 'Changing autopilot replies');
      if (!guard.authorized) return guard.response;
    }

    updates.updated_at = new Date().toISOString();

    const { data: updated, error: upErr } = await supabase
      .from('workspace_ai_settings')
      .upsert(
        {
          workspace_id: workspace.id,
          ...updates,
        },
        { onConflict: 'workspace_id' }
      )
      .select('*')
      .single();

    if (upErr) {
      return safeApiError(upErr, { service: 'ai:settings', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    // Return the normalised view (legacy vendor defaults shown as empty).
    const settings = updated ? await getWorkspaceAiSettings(workspace.id) : updated;
    return NextResponse.json({ success: true, settings });
  } catch (error: any) {
    const wsErr = handleWorkspaceError(error);
    if (wsErr) return wsErr;
    console.error('PATCH /api/ai/settings error:', error);
    return safeApiError(error, { service: 'ai:settings', action: 'handler_error', fallbackMessage: 'Failed to update AI settings', request });
  }
}
