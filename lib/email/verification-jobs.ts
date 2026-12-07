import { createAdminClient } from './supabase/admin';
import {
  deductWorkspaceCredits,
  refundWorkspaceCredits,
  InsufficientCreditsError,
} from './credits';
import {
  verifySingleEmailWithReoon,
  createReoonBulkTask,
  getReoonBulkTaskResult,
  ReoonSingleResult,
} from './reoon';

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
    .select('id, email, verification_status')
    .eq('workspace_id', params.workspaceId)
    .in('id', uniqueIds);

  if (lErr) {
    throw new Error(`Failed loading leads: ${lErr.message}`);
  }

  const unverifiedLeads = (leadRows || []).filter((l: any) =>
    ['unverified', 'unknown', 'pending'].includes(String(l.verification_status || 'unverified'))
  );

  // Deduplicate by lowercase email for credit calculation
  const emailToLeadIds = new Map<string, string[]>();
  for (const l of unverifiedLeads) {
    const clean = String(l.email || '').toLowerCase().trim();
    if (!clean) continue;
    const arr = emailToLeadIds.get(clean) || [];
    arr.push(l.id);
    emailToLeadIds.set(clean, arr);
  }

  const uniqueEmailCount = emailToLeadIds.size;
  if (uniqueEmailCount === 0) {
    return {
      job: null,
      alreadyVerified: true,
      message: 'All selected leads are already verified.',
    };
  }

  const targetLeadIds = unverifiedLeads.map((l: any) => l.id);

  // Create job row first only after pre-checking credit balance, or deduct atomically
  // Deduct atomically first so insufficient credits throws 402 before creating job or mutating leads
  const { balanceAfter } = await deductWorkspaceCredits(
    params.workspaceId,
    params.userId,
    uniqueEmailCount,
    'reoon_bulk_verification',
    null,
    { campaign_id: params.campaignId || null, email_count: uniqueEmailCount }
  );

  const { data: job, error: jErr } = await admin
    .from('verification_jobs')
    .insert({
      workspace_id: params.workspaceId,
      campaign_id: params.campaignId || null,
      created_by: params.userId || null,
      provider: 'reoon',
      status: 'queued',
      total_emails: uniqueEmailCount,
      processed_emails: 0,
      credits_deducted: uniqueEmailCount,
      credits_refunded: 0,
      summary_counts: emptyCounts(),
      lead_ids: targetLeadIds,
    })
    .select('*')
    .single();

  if (jErr || !job) {
    // Refund if job creation failed
    await refundWorkspaceCredits(
      params.workspaceId,
      uniqueEmailCount,
      'reoon_job_init_failed_refund',
      null
    ).catch(() => {});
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
    balanceAfter,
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

  let refunded = 0;
  if (unknownEmailCount > 0) {
    await refundWorkspaceCredits(
      job.workspace_id,
      unknownEmailCount,
      'reoon_unknown_refund',
      job.id,
      { unknown_count: unknownEmailCount }
    );
    refunded = unknownEmailCount;
  }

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
        await refundWorkspaceCredits(
          job.workspace_id,
          job.credits_deducted || 0,
          'reoon_task_error_refund',
          job.id
        );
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
    await refundWorkspaceCredits(
      job.workspace_id,
      job.credits_deducted || 0,
      'reoon_error_refund',
      job.id
    ).catch(() => {});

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

export async function pollPendingVerificationJobs(workspaceId?: string) {
  const admin = createAdminClient();
  let query = admin
    .from('verification_jobs')
    .select('id')
    .in('status', ['queued', 'processing'])
    .order('created_at', { ascending: true })
    .limit(10);

  if (workspaceId) {
    query = query.eq('workspace_id', workspaceId);
  }

  const { data: pendingJobs } = await query;
  for (const j of pendingJobs || []) {
    await processVerificationJob(j.id).catch(() => {});
  }
  return (pendingJobs || []).length;
}

export { InsufficientCreditsError };
