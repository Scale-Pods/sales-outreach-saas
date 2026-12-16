import crypto from 'node:crypto';
import { createAdminClient } from './supabase/admin';
import {
  getWorkspaceCreditBalance,
  releaseTurnCredits,
  reserveTurnCredits,
  settleTurnCredits,
} from '@/lib/ai/core/credits';
import {
  calculateReoonVerificationCredits,
  UNIFIED_CREDIT_RATES,
} from '@/lib/credits/pricing';
import {
  partitionLeadsByVerificationCache,
  UnifiedInsufficientCreditsError,
} from './reoon-metering';
import {
  verifySingleEmailWithReoon,
  createReoonBulkTask,
  getReoonBulkTaskResult,
  ReoonSingleResult,
} from './reoon';
import { acquireWorkerLock, releaseWorkerLock, type WorkerLock } from './worker-lock';

export { UnifiedInsufficientCreditsError as InsufficientCreditsError };

export interface VerificationSummaryCounts {
  safe: number;
  invalid: number;
  disposable: number;
  catch_all: number;
  role_account: number;
  spamtrap: number;
  inbox_full: number;
  disabled: number;
  unknown: number;
}

function emptyCounts(): VerificationSummaryCounts {
  return {
    safe: 0,
    invalid: 0,
    disposable: 0,
    catch_all: 0,
    role_account: 0,
    spamtrap: 0,
    inbox_full: 0,
    disabled: 0,
    unknown: 0,
  };
}

export async function startVerificationJob(params: {
  workspaceId: string;
  userId: string | null;
  leadIds: string[];
  campaignId?: string | null;
}) {
  const admin = createAdminClient();
  const uniqueIds = Array.from(new Set((params.leadIds || []).filter(Boolean)));
  if (uniqueIds.length === 0) {
    throw new Error('No lead IDs provided for verification');
  }

  const { data: leadRows, error: lErr } = await admin
    .from('leads')
    .select('id, email, verification_status, verified_at')
    .eq('workspace_id', params.workspaceId)
    .in('id', uniqueIds);

  if (lErr) {
    throw new Error(`Failed loading leads: ${lErr.message}`);
  }

  const { cached, uncached, uniqueUncachedEmails } = partitionLeadsByVerificationCache(
    (leadRows || []) as Array<{
      id: string;
      email: string;
      verification_status?: string | null;
      verified_at?: string | null;
    }>
  );

  const uniqueEmailCount = uniqueUncachedEmails.length;
  if (uniqueEmailCount === 0) {
    const balance = await getWorkspaceCreditBalance(params.workspaceId);
    return {
      job: null,
      alreadyVerified: true,
      message: 'All selected leads were already verified within the last 30 days (0 credits).',
      results: cached.map((l) => ({
        email: String(l.email).toLowerCase().trim(),
        status: String(l.verification_status || 'safe').toLowerCase(),
        cached: true,
        creditsCharged: 0,
      })),
      summary: {
        total: (leadRows || []).length,
        cachedCount: cached.length,
        verifiedCount: 0,
        unknownRefundedCount: 0,
        creditsCharged: 0,
        remainingCredits: balance.available,
      },
    };
  }

  const targetLeadIds = uncached.map((l) => l.id);
  const { creditsRequired } = calculateReoonVerificationCredits(uniqueEmailCount);

  // Pre-flight balance check BEFORE creating job or calling Reoon
  const balanceBefore = await getWorkspaceCreditBalance(params.workspaceId);
  if (balanceBefore.available < creditsRequired) {
    throw new UnifiedInsufficientCreditsError(balanceBefore.available, creditsRequired);
  }

  const jobId = crypto.randomUUID();
  const idempotencyKey = `reoon_verify:${jobId}`;

  // Atomic reserve via Postgres RPC (FOR UPDATE row lock)
  const reserveRes = await reserveTurnCredits({
    workspaceId: params.workspaceId,
    userId: params.userId || params.workspaceId,
    idempotencyKey,
    estimatedMax: creditsRequired,
    model: 'reoon-power',
  });

  if (!reserveRes.ok) {
    throw new UnifiedInsufficientCreditsError(reserveRes.available, creditsRequired);
  }

  let { data: job, error: jErr } = await admin
    .from('verification_jobs')
    .insert({
      id: jobId,
      workspace_id: params.workspaceId,
      campaign_id: params.campaignId || null,
      created_by: params.userId || null,
      provider: 'reoon',
      status: 'queued',
      total_emails: uniqueEmailCount,
      processed_emails: 0,
      credits_deducted: creditsRequired,
      credits_refunded: 0,
      summary_counts: emptyCounts(),
      lead_ids: targetLeadIds,
    })
    .select('*')
    .single();

  // Graceful fallback if Migration 047 (numeric credits_deducted) has not been applied yet
  if (jErr && /invalid input syntax for type integer/i.test(jErr.message || '')) {
    const retry = await admin
      .from('verification_jobs')
      .insert({
        id: jobId,
        workspace_id: params.workspaceId,
        campaign_id: params.campaignId || null,
        created_by: params.userId || null,
        provider: 'reoon',
        status: 'queued',
        total_emails: uniqueEmailCount,
        processed_emails: 0,
        credits_deducted: Math.ceil(creditsRequired),
        credits_refunded: 0,
        summary_counts: emptyCounts(),
        lead_ids: targetLeadIds,
      })
      .select('*')
      .single();
    job = retry.data;
    jErr = retry.error;
  }

  if (jErr || !job) {
    await releaseTurnCredits({
      workspaceId: params.workspaceId,
      idempotencyKey,
    }).catch(() => {});
    throw new Error(`Failed creating verification job: ${jErr?.message}`);
  }

  // Mark target leads as pending
  await admin
    .from('leads')
    .update({ verification_status: 'pending' })
    .eq('workspace_id', params.workspaceId)
    .in('id', targetLeadIds);

  // Kick off background processing (non-blocking)
  void processVerificationJob(job.id).catch((err) => {
    console.error(`[verification-job ${job.id}] Background error:`, err?.message || err);
  });

  return {
    job,
    alreadyVerified: false,
    balanceAfter: reserveRes.available,
    summary: {
      total: (leadRows || []).length,
      cachedCount: cached.length,
      verifiedCount: uniqueEmailCount,
      unknownRefundedCount: 0,
      creditsCharged: creditsRequired,
      remainingCredits: reserveRes.available,
    },
  };
}

async function finalizeJobWithResults(
  job: any,
  resultsByEmail: Map<string, ReoonSingleResult>
) {
  const admin = createAdminClient();
  const { data: leads } = await admin
    .from('leads')
    .select('id, email')
    .eq('workspace_id', job.workspace_id)
    .in('id', job.lead_ids || []);

  const counts = emptyCounts();
  const nowIso = new Date().toISOString();
  const seenEmails = new Set<string>();
  let unknownEmailCount = 0;

  for (const lead of leads || []) {
    const cleanEmail = String(lead.email || '').toLowerCase().trim();
    const res = resultsByEmail.get(cleanEmail);
    const status = res?.status || 'unknown';

    if (!seenEmails.has(cleanEmail)) {
      seenEmails.add(cleanEmail);
      counts[status] = (counts[status] || 0) + 1;
      if (status === 'unknown') {
        unknownEmailCount++;
      }
    }

    await admin
      .from('leads')
      .update({
        verification_status: status,
        verification_details: res?.raw || {},
        verified_at: nowIso,
      })
      .eq('id', lead.id)
      .eq('workspace_id', job.workspace_id);
  }

  const conclusiveCount = Math.max(0, seenEmails.size - unknownEmailCount);
  const { creditsRequired: actualCredits, estimatedProviderCostUsd } =
    calculateReoonVerificationCredits(conclusiveCount);
  const refunded = calculateReoonVerificationCredits(unknownEmailCount).creditsRequired;

  await settleTurnCredits({
    workspaceId: job.workspace_id,
    idempotencyKey: `reoon_verify:${job.id}`,
    actualCredits,
    providerCostUsd: estimatedProviderCostUsd,
    inputTokens: 0,
    outputTokens: 0,
    toolSummary: [
      {
        name: 'reoon_verify',
        count: conclusiveCount,
        weight: UNIFIED_CREDIT_RATES.reoon_verify,
      },
    ],
  }).catch(() => {});

  const { data: updatedJob } = await admin
    .from('verification_jobs')
    .update({
      status: 'completed',
      processed_emails: job.total_emails,
      credits_refunded: refunded,
      summary_counts: counts,
      completed_at: nowIso,
    })
    .eq('id', job.id)
    .select('*')
    .single();

  return updatedJob;
}

const VERIFY_JOB_LOCK_TTL_SECONDS = 300;

/**
 * Advances one verification job. The open tab, the job's own page and the background tick
 * can all call this at the same moment, so each job is worked on by one caller at a time
 * (a per-job worker lock). Without it, two callers could both send the same emails to Reoon,
 * paying the provider twice. A caller that finds the job busy just returns its current state.
 */
export async function processVerificationJob(jobId: string) {
  const admin = createAdminClient();
  const { data: job } = await admin
    .from('verification_jobs')
    .select('*')
    .eq('id', jobId)
    .maybeSingle();

  if (!job || job.status === 'completed' || job.status === 'resolved' || job.status === 'failed') {
    return job;
  }

  const lockKey = `verify_job:${job.id}`;
  let lock: WorkerLock;
  try {
    lock = await acquireWorkerLock(admin as any, lockKey, VERIFY_JOB_LOCK_TTL_SECONDS);
  } catch (err: any) {
    lock = { acquired: false, token: null, error: { message: err?.message || 'lock call failed' } };
  }
  // Busy elsewhere: report where it stands. If the lock table can't be read, carry on as before.
  if (!lock.acquired && !lock.error) return job;

  try {
    return await advanceVerificationJob(admin, job);
  } finally {
    await releaseWorkerLock(admin as any, lockKey, lock).catch(() => {});
  }
}

async function advanceVerificationJob(admin: ReturnType<typeof createAdminClient>, job: any) {
  try {
    // If bulk task already submitted, poll it
    if (job.external_task_id) {
      const bulkRes = await getReoonBulkTaskResult(job.external_task_id);
      if (bulkRes.status === 'completed') {
        const map = new Map<string, ReoonSingleResult>();
        for (const [k, v] of Object.entries(bulkRes.results)) {
          map.set(k.toLowerCase(), v);
        }
        return await finalizeJobWithResults(job, map);
      }
      if (bulkRes.status === 'error') {
        await releaseTurnCredits({
          workspaceId: job.workspace_id,
          idempotencyKey: `reoon_verify:${job.id}`,
        }).catch(() => {});
        const { data: failedJob } = await admin
          .from('verification_jobs')
          .update({
            status: 'failed',
            credits_refunded: job.credits_deducted || 0,
            error_message: 'Reoon bulk task failed',
          })
          .eq('id', job.id)
          .select('*')
          .single();
        return failedJob;
      }

      const estProcessed = Math.min(
        job.total_emails,
        Math.round(((bulkRes.progressPct || 0) / 100) * job.total_emails)
      );
      const { data: updated } = await admin
        .from('verification_jobs')
        .update({ status: 'processing', processed_emails: estProcessed })
        .eq('id', job.id)
        .select('*')
        .single();
      return updated;
    }

    // Load unique emails for queued job
    const { data: leads } = await admin
      .from('leads')
      .select('id, email')
      .eq('workspace_id', job.workspace_id)
      .in('id', job.lead_ids || []);

    const uniqueEmails = Array.from(
      new Set((leads || []).map((l: any) => String(l.email || '').toLowerCase().trim()).filter(Boolean))
    );

    if (uniqueEmails.length === 0) {
      return await finalizeJobWithResults(job, new Map());
    }

    await admin
      .from('verification_jobs')
      .update({ status: 'processing' })
      .eq('id', job.id);

    // Small batches (<= 10 emails): verify directly via Power mode single endpoint
    if (uniqueEmails.length <= 10) {
      const map = new Map<string, ReoonSingleResult>();
      for (const email of uniqueEmails) {
        try {
          const single = await verifySingleEmailWithReoon(email);
          map.set(email, single);
        } catch (err: any) {
          map.set(email, {
            email,
            status: 'unknown',
            raw: { error: err?.message || 'Reoon verify failed' },
          });
        }
        await admin
          .from('verification_jobs')
          .update({ processed_emails: map.size })
          .eq('id', job.id);
      }
      return await finalizeJobWithResults(job, map);
    }

    // Bulk batches (> 10 emails): submit Reoon Bulk task and return processing state
    const { taskId } = await createReoonBulkTask(uniqueEmails, `ScalePods-${job.id.slice(0, 8)}`);
    const { data: updatedBulk } = await admin
      .from('verification_jobs')
      .update({
        status: 'processing',
        external_task_id: taskId,
      })
      .eq('id', job.id)
      .select('*')
      .single();
    return updatedBulk;
  } catch (err: any) {
    await releaseTurnCredits({
      workspaceId: job.workspace_id,
      idempotencyKey: `reoon_verify:${job.id}`,
    }).catch(() => {});

    await admin
      .from('leads')
      .update({ verification_status: 'unknown' })
      .eq('workspace_id', job.workspace_id)
      .in('id', job.lead_ids || []);

    const { data: failedJob } = await admin
      .from('verification_jobs')
      .update({
        status: 'failed',
        credits_refunded: job.credits_deducted || 0,
        error_message: err?.message || 'Verification failed',
      })
      .eq('id', job.id)
      .select('*')
      .single();
    return failedJob;
  }
}

export async function pollPendingVerificationJobs(
  workspaceId?: string,
  opts: { deadlineMs?: number; limit?: number; maxSmallJobs?: number } = {}
) {
  const admin = createAdminClient();
  let query = admin
    .from('verification_jobs')
    .select('id, external_task_id, total_emails')
    .in('status', ['queued', 'processing'])
    .order('created_at', { ascending: true })
    .limit(opts.limit ?? 10);

  if (workspaceId) {
    query = query.eq('workspace_id', workspaceId);
  }

  const { data: pendingJobs } = await query;
  let processed = 0;
  let smallJobsStarted = 0;
  for (const j of pendingJobs || []) {
    const remaining = opts.deadlineMs ? opts.deadlineMs - Date.now() : Infinity;
    if (remaining <= 0) break;
    // A small job checks each email one by one, which can take a while; the background
    // pass only starts one when there is time left, and only a few per run.
    const isSmallUnsubmitted = !j.external_task_id && Number(j.total_emails || 0) <= 10;
    if (isSmallUnsubmitted && opts.maxSmallJobs !== undefined) {
      if (smallJobsStarted >= opts.maxSmallJobs || remaining < 30_000) continue;
      smallJobsStarted++;
    }
    await processVerificationJob(j.id).catch(() => {});
    processed++;
  }
  return processed;
}
