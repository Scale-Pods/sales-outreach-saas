import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { getWorkspaceAiSettings } from '@/lib/email/supabase-ai-copilot';

export const dynamic = 'force-dynamic';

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

    const workspace = await getActiveWorkspace(supabase, user);
    const body = await request.json();

    const allowedFields = [
      'company_name',
      'offer_summary',
      'tone_guidelines',
      'booking_link',
      'auto_classify_enabled',
      'classify_confidence_threshold',
      'auto_reply_mode',
      'max_autopilot_replies_per_thread',
    ];

    const updates: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };

    for (const key of allowedFields) {
      if (body[key] !== undefined) {
        if (key === 'classify_confidence_threshold') {
          updates[key] = Math.max(0.1, Math.min(1.0, Number(body[key])));
        } else if (key === 'max_autopilot_replies_per_thread') {
          updates[key] = Math.max(1, Math.min(5, parseInt(body[key], 10) || 1));
        } else {
          updates[key] = body[key];
        }
      }
    }

    // Upsert into workspace_ai_settings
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

    return NextResponse.json({ success: true, settings: updated });
  } catch (error: any) {
    console.error('PATCH /api/ai/settings error:', error);
    return safeApiError(error, { service: 'ai:settings', action: 'handler_error', fallbackMessage: 'Failed to update AI settings', request });
  }
}
