import { NextRequest, NextResponse } from 'next/server';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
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

const MAX_PREVIEW_EMAILS = 100_000;

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);
    // Bounded: ~100k addresses fit in 8 MB; each 200 addresses is one DB query.
    const parsed = await readBoundedJson(request, { maxBytes: 8 * 1024 * 1024 });
    if (!parsed.ok) return parsed.response;
    const body: any = parsed.data && typeof parsed.data === 'object' ? parsed.data : {};
    const rawEmails: unknown[] = Array.isArray(body.emails) ? body.emails : [];
    if (rawEmails.length > MAX_PREVIEW_EMAILS) {
      return NextResponse.json(
        {
          success: false,
          error: `Too many emails to check at once. The limit is ${MAX_PREVIEW_EMAILS.toLocaleString()} per import.`,
        },
        { status: 413 }
      );
    }
    const emails = rawEmails.map((e) => String(e ?? '').slice(0, 320));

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
