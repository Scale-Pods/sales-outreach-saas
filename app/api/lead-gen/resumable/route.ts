import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { createProgressStore, needsReveal } from '@/lib/lead-gen/job-progress';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/lead-gen/resumable
 * The newest paid search of this user that was stopped or cut off, with the leads it had
 * already found (and paid for), so they can be shown again or the search carried on.
 */
export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
    const workspace = await getActiveWorkspace(supabase, user, request);
    const progress = createProgressStore(createAdminClient(), workspace.id);
    if (!(await progress.available())) return NextResponse.json({ ok: true, search: null });
    const p = await progress.latestResumable(user.id);
    if (!p) return NextResponse.json({ ok: true, search: null });
    const leads = Array.isArray(p.results) ? p.results : [];
    return NextResponse.json({
      ok: true,
      search: {
        job_id: p.job_id,
        state: p.state,
        updated_at: p.updated_at,
        target_count: p.search?.target_count,
        reveal_mode: p.search?.reveal_mode,
        filters: p.search?.filters,
        leads,
        left_to_reveal: leads.filter((l) => needsReveal(l, p.search?.reveal_mode || '')).length,
      },
    });
  } catch (err) {
    const wsRes = handleWorkspaceError(err);
    if (wsRes) return wsRes;
    return safeApiError(err, { service: 'lead_gen', action: 'resumable', fallbackMessage: 'Failed to load stopped searches', request });
  }
}

const DismissSchema = z.object({ jobId: z.string().uuid(), action: z.literal('dismiss') });

/** POST /api/lead-gen/resumable { jobId, action: 'dismiss' }: stop offering that search again. */
export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
    const workspace = await getActiveWorkspace(supabase, user, request);
    const parsedJson = await readBoundedJson<Record<string, any>>(request, { input: {}, maxBytes: 4 * 1024 });
    if (!parsedJson.ok) return parsedJson.response;
    const parsed = DismissSchema.safeParse(parsedJson.data);
    if (!parsed.success) return NextResponse.json({ ok: false, error: 'Invalid request' }, { status: 400 });
    const progress = createProgressStore(createAdminClient(), workspace.id);
    if (!(await progress.available())) return NextResponse.json({ ok: true, dismissed: false });
    const dismissed = await progress.dismiss(parsed.data.jobId, user.id);
    return NextResponse.json({ ok: true, dismissed });
  } catch (err) {
    const wsRes = handleWorkspaceError(err);
    if (wsRes) return wsRes;
    return safeApiError(err, { service: 'lead_gen', action: 'resumable_dismiss', fallbackMessage: 'Failed to update the search', request });
  }
}
