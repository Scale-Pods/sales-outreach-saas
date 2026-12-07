import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { getWorkspaceLeadQuotaStatus, previewNetNewLeads } from '@/lib/email/quotas';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);
    const quota = await getWorkspaceLeadQuotaStatus(workspace.id);

    return NextResponse.json({
      success: true,
      ...quota,
    });
  } catch (err: any) {
    return safeApiError(err, { service: 'workspace:quotas', action: 'handler_error', fallbackMessage: 'Failed to fetch workspace lead quotas', request });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);
    const body = await request.json().catch(() => ({}));
    const emails = Array.isArray(body.emails) ? body.emails.map((e: any) => String(e || '')) : [];

    const preview = await previewNetNewLeads(workspace.id, emails);
    return NextResponse.json({
      success: true,
      current_leads: preview.current_leads,
      max_leads: preview.max_leads,
      remaining_leads: preview.remaining_leads,
      plan_tier: preview.plan_tier,
      existing_leads: preview.existing_leads,
      attempted_new_leads: preview.attempted_new_leads,
      existing_emails: preview.existing_emails,
      exceeds_quota: preview.attempted_new_leads > preview.remaining_leads,
    });
  } catch (err: any) {
    return safeApiError(err, { service: 'workspace:quotas', action: 'handler_error', fallbackMessage: 'Failed to preview lead quota', request });
  }
}
