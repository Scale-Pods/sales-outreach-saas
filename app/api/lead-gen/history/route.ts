import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { safeApiError } from '@/lib/email/security';
import { enforceRateLimit } from '@/lib/email/rate-limit';
import { leadRetentionDays } from '@/lib/email/lead-retention';
import { workspaceLeadStorage } from '@/lib/email/lead-retention-runner';
import { hasRealEmail, hasRealPhone } from '@/lib/lead-gen/credit-charge';
import { PROGRESS_TABLE } from '@/lib/lead-gen/job-progress';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const PAGE = 20;
const DAY_MS = 86_400_000;
const Query = z.object({
  jobId: z.string().uuid().optional(),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

/** When a stored search can be removed, or null while a paid plan keeps everything. */
async function keptUntilFor(workspaceId: string): Promise<((updatedAt: string) => string | null) | null> {
  try {
    const storage = await workspaceLeadStorage(workspaceId);
    if (storage.paying) return () => null;
    const days = leadRetentionDays(storage.planSlug);
    return (updatedAt) =>
      new Date(
        Math.max(Date.parse(updatedAt), storage.endedAt ?? 0) + days * DAY_MS
      ).toISOString();
  } catch {
    return null;
  }
}

/**
 * GET /api/lead-gen/history            the workspace's stored searches and reveals, newest first
 * GET /api/lead-gen/history?jobId=...  the people found by one of them, to download
 */
export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
    const limited = enforceRateLimit({ namespace: 'lead_gen_history', limit: 60, windowMs: 60_000, userId: user.id, request });
    if (limited) return limited;
    const workspace = await getActiveWorkspace(supabase, user, request);
    const query = Query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!query.success) return NextResponse.json({ ok: false, error: 'Invalid request' }, { status: 400 });
    const admin = createAdminClient();

    if (query.data.jobId) {
      const { data, error } = await admin
        .from(PROGRESS_TABLE)
        .select('results')
        .eq('workspace_id', workspace.id)
        .eq('job_id', query.data.jobId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return NextResponse.json({ ok: false, error: 'Those results are no longer saved.' }, { status: 404 });
      return NextResponse.json({ ok: true, leads: Array.isArray(data.results) ? data.results : [] });
    }

    const { offset } = query.data;
    const { data, error } = await admin
      .from(PROGRESS_TABLE)
      .select('job_id, state, results, search, created_at, updated_at')
      .eq('workspace_id', workspace.id)
      .order('updated_at', { ascending: false })
      .range(offset, offset + PAGE);
    if (error) throw new Error(error.message);
    const rows = (Array.isArray(data) ? data : []) as any[];
    const keptUntil = await keptUntilFor(workspace.id);

    return NextResponse.json({
      ok: true,
      hasMore: rows.length > PAGE,
      // Null when billing couldn't be read: the screen then says nothing about dates.
      paid: keptUntil ? keptUntil(new Date().toISOString()) === null : null,
      searches: rows.slice(0, PAGE).map((row) => {
        const leads: any[] = Array.isArray(row.results) ? row.results : [];
        const filters = row.search?.filters || {};
        return {
          jobId: row.job_id,
          at: row.created_at || row.updated_at,
          people: leads.length,
          emails: leads.filter((l) => hasRealEmail(l)).length,
          phones: leads.filter((l) => hasRealPhone(l)).length,
          providers: row.search?.provider_order || [],
          about: [filters.titles, filters.personLocations, filters.industries, filters.keywords]
            .flat()
            .filter(Boolean)
            .slice(0, 6)
            .join(', '),
          keptUntil: keptUntil ? keptUntil(row.updated_at) : null,
        };
      }),
    });
  } catch (err) {
    const wsRes = handleWorkspaceError(err);
    if (wsRes) return wsRes;
    return safeApiError(err, { service: 'lead_gen', action: 'history', fallbackMessage: 'Failed to load past searches', request });
  }
}
