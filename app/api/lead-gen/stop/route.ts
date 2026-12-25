import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { enforceRateLimit } from '@/lib/email/rate-limit';
import { createProgressStore } from '@/lib/lead-gen/job-progress';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const StopSchema = z.object({ searchRef: z.string().uuid() });

/**
 * POST /api/lead-gen/stop
 * Asks a running paid search to stop. It finishes the lead it is on, keeps everything found
 * and paid for so far, and returns it to the browser that started it.
 */
export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
    const limited = enforceRateLimit({ namespace: 'lead_gen_stop', limit: 30, windowMs: 60_000, userId: user.id, request });
    if (limited) return limited;
    const workspace = await getActiveWorkspace(supabase, user, request);
    const parsedJson = await readBoundedJson<Record<string, any>>(request, { input: {}, maxBytes: 4 * 1024 });
    if (!parsedJson.ok) return parsedJson.response;
    const parsed = StopSchema.safeParse(parsedJson.data);
    if (!parsed.success) return NextResponse.json({ ok: false, error: 'Invalid stop request' }, { status: 400 });

    const stopped = await createProgressStore(createAdminClient(), workspace.id).requestStop(parsed.data.searchRef, user.id);
    return NextResponse.json({ ok: true, stopping: stopped });
  } catch (err) {
    const wsRes = handleWorkspaceError(err);
    if (wsRes) return wsRes;
    return safeApiError(err, { service: 'lead_gen', action: 'stop', fallbackMessage: 'Failed to stop the search', request });
  }
}
