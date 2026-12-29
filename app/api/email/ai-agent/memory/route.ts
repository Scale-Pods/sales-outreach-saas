import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);
    const { data: memory, error } = await supabase
      .from('workspace_ai_memory')
      .select('*')
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (error) {
      return safeApiError(error, { service: 'ai-agent:memory', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    return NextResponse.json({
      success: true,
      memory: memory || {
        workspace_id: workspace.id,
        business_description: '',
        offerings: [],
        icps: [],
        case_studies: [],
        guidance_rules: '',
      },
    });
  } catch (err: any) {
    return safeApiError(err, { service: 'ai-agent:memory', action: 'handler_error', fallbackMessage: 'Failed loading workspace AI memory', request });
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
    const badInput = inputError(body);
    if (badInput) return badInput;

    const payload = {
      workspace_id: workspace.id,
      business_description:
        typeof body.business_description === 'string' ? body.business_description.trim() : null,
      offerings: Array.isArray(body.offerings) ? body.offerings : [],
      icps: Array.isArray(body.icps) ? body.icps : [],
      case_studies: Array.isArray(body.case_studies) ? body.case_studies : [],
      guidance_rules: typeof body.guidance_rules === 'string' ? body.guidance_rules.trim() : null,
      updated_at: new Date().toISOString(),
    };

    const { data: saved, error } = await supabase
      .from('workspace_ai_memory')
      .upsert(payload, { onConflict: 'workspace_id' })
      .select('*')
      .single();

    if (error) {
      return safeApiError(error, { service: 'ai-agent:memory', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    return NextResponse.json({ success: true, memory: saved });
  } catch (err: any) {
    return safeApiError(err, { service: 'ai-agent:memory', action: 'handler_error', fallbackMessage: 'Failed saving workspace AI memory', request });
  }
}
