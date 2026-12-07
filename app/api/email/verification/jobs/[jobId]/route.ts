import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { processVerificationJob } from '@/lib/email/verification-jobs';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ jobId: string }> }
) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const workspace = await getActiveWorkspace(supabase, user);
    const jobId = (await context.params).jobId;

    const { data: job } = await supabase
      .from('verification_jobs')
      .select('*')
      .eq('id', jobId)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (!job) {
      return NextResponse.json({ success: false, error: 'Verification job not found' }, { status: 404 });
    }

    let currentJob = job;
    if (job.status === 'queued' || job.status === 'processing') {
      const polled = await processVerificationJob(job.id).catch(() => null);
      if (polled) currentJob = polled;
    }

    return NextResponse.json({ success: true, job: currentJob });
  } catch (err: any) {
    console.error('GET /api/verification/jobs/[jobId] error:', err);
    return safeApiError(err, { service: 'verification:jobs:[jobId]', action: 'handler_error', fallbackMessage: 'Failed fetching verification job', request });
  }
}
