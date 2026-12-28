import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, requireWorkspaceRole } from '@/lib/email/workspace';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import {
  startVerificationJob,
  pollPendingVerificationJobs,
  InsufficientCreditsError,
} from '@/lib/email/verification-jobs';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const workspace = await getActiveWorkspace(supabase, user);

    const loadJobs = () =>
      supabase
        .from('verification_jobs')
        .select('*')
        .eq('workspace_id', workspace.id)
        .order('created_at', { ascending: false })
        .limit(10);

    // Usually nothing is pending, so read the list alongside the check; read it again only
    // when a job was moved forward.
    const [advanced, firstRead] = await Promise.all([
      pollPendingVerificationJobs(workspace.id).catch(() => 1),
      loadJobs(),
    ]);
    const { data: jobs, error } = advanced ? await loadJobs() : firstRead;

    if (error) {
      return safeApiError(error, { service: 'verification:jobs', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    return NextResponse.json({ success: true, jobs: jobs || [] });
  } catch (err: any) {
    console.error('GET /api/verification/jobs error:', err);
    return safeApiError(err, { service: 'verification:jobs', action: 'handler_error', fallbackMessage: 'Failed loading verification jobs', request });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const rateLimited = await enforcePersistentRateLimit({
      namespace: 'verification_jobs_create',
      limit: 10,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const workspace = await getActiveWorkspace(supabase, user);

    const roleGuard = await requireWorkspaceRole(supabase, workspace, user.id, ['owner', 'admin'], 'Starting an email verification job (uses credits)');

    if (!roleGuard.authorized) return roleGuard.response;
    const body = await request.json();
    const badInput = inputError(body);
    if (badInput) return badInput;

    const leadIds = Array.isArray(body.leadIds)
      ? body.leadIds.filter((x: any) => typeof x === 'string' && x.trim())
      : [];
    const campaignId =
      typeof body.campaignId === 'string' && body.campaignId.trim()
        ? body.campaignId.trim()
        : null;

    if (leadIds.length === 0) {
      return NextResponse.json(
        { success: false, error: 'leadIds array is required' },
        { status: 400 }
      );
    }

    const res = await startVerificationJob({
      workspaceId: workspace.id,
      userId: user.id,
      leadIds,
      campaignId,
    });

    return NextResponse.json(
      {
        success: true,
        ...res,
      },
      { status: 201 }
    );
  } catch (err: any) {
    if (
      err instanceof InsufficientCreditsError ||
      err?.code === 'INSUFFICIENT_CREDITS' ||
      err?.code === 'insufficient_credits'
    ) {
      const requiredCredits = err.requiredCredits ?? err.required ?? 0;
      const availableCredits = err.availableCredits ?? err.available ?? 0;
      return NextResponse.json(
        {
          success: false,
          error: 'INSUFFICIENT_CREDITS',
          code: 'INSUFFICIENT_CREDITS',
          message: err.message || 'Not enough workspace credits to verify these emails.',
          requiredCredits,
          availableCredits,
          upgradeUrl: err.upgradeUrl || '/dashboard/billing',
        },
        { status: 402 }
      );
    }
    console.error('POST /api/verification/jobs error:', err);
    return safeApiError(err, { service: 'verification:jobs', action: 'handler_error', fallbackMessage: 'Failed starting verification job', request });
  }
}
