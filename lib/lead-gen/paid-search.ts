/**
 * A paid Lead Discovery search (one that reveals emails or phones) that saves what it finds
 * as it goes, charges at each checkpoint, and can be stopped and resumed.
 */
import type { LeadGenStore, RunLeadGenWaterfallOptions } from './waterfall';
import type { LeadGenProvider, LeadGenProviderId, NormalizedLead, WaterfallDiscoveryResult } from './types';
import {
  ENRICH_BATCH,
  ledgerCharge,
  mergeById,
  needsReveal,
  type ChargeLedger,
  type JobProgress,
  type ProgressStore,
} from './job-progress';

export interface PaidSearchParams {
  workspaceId: string;
  userId: string;
  clientRef: string | null;
  /** A stopped or interrupted search this request has claimed. */
  resume?: JobProgress | null;
  filters: Record<string, any>;
  targetCount: number;
  providerOrder: LeadGenProviderId[];
  page: number;
  revealMode: 'email_only' | 'phone_only' | 'email_and_phone';
}

export interface PaidSearchDeps {
  store: LeadGenStore;
  progress: ProgressStore;
  runWaterfall: (o: RunLeadGenWaterfallOptions) => Promise<WaterfallDiscoveryResult>;
  enrich: (
    leads: NormalizedLead[],
    preference: PaidSearchParams['revealMode']
  ) => Promise<{ leads: NormalizedLead[]; errors: Array<{ lead: string; provider: string; error: string }> }>;
  charge: (p: { afters: NormalizedLead[]; befores: Array<Partial<NormalizedLead>>; jobKey: string }) => Promise<{ charged: number }>;
  providers?: LeadGenProvider[];
}

export interface PaidSearchOutcome {
  result: WaterfallDiscoveryResult;
  creditsCharged: number;
  enrichErrors: Array<{ lead: string; provider: string; error: string }>;
  stopped: boolean;
  /** True when a stopped search still has work left that Resume would do. */
  resumable: boolean;
}

function withIds(leads: NormalizedLead[], jobId: string): NormalizedLead[] {
  return leads.map((l, i) => (l.id ? l : { ...l, id: `${jobId}:${l.email || l.linkedin_url || l.full_name}:${i}` }));
}

export async function runPaidSearch(params: PaidSearchParams, deps: PaidSearchDeps): Promise<PaidSearchOutcome> {
  const { progress, store } = deps;
  const resume = params.resume || null;
  const search = resume?.search || {
    filters: params.filters,
    provider_order: params.providerOrder,
    target_count: params.targetCount,
    page: params.page,
    reveal_mode: params.revealMode,
  };
  const revealMode = search.reveal_mode as PaidSearchParams['revealMode'];
  const target = search.target_count;

  let jobId: string;
  let ledger: ChargeLedger = resume?.charged || {};
  let seq = resume?.charge_seq || 0;
  const providersDone = new Set<string>(resume?.providers_done || []);
  const enrichDone = new Set<string>(resume?.enrich_done || []);
  let tracked = true;

  if (resume) {
    jobId = resume.job_id;
  } else {
    jobId = await store.createJob({
      createdBy: params.userId,
      icpFilters: search.filters as any,
      providerOrder: search.provider_order,
      targetCount: target,
    });
    tracked = await progress.create({
      job_id: jobId,
      created_by: params.userId,
      client_ref: params.clientRef,
      state: 'running',
      stop_requested_at: null,
      results: [],
      charged: {},
      charge_seq: 0,
      providers_done: [],
      enrich_done: [],
      search,
    });
  }

  let creditsCharged = 0;
  const shouldStop = async () => (tracked ? progress.stopRequested(jobId) : false);

  const checkpoint = async (leads: NormalizedLead[]) => {
    const due = ledgerCharge(leads, ledger);
    if (due.credits <= 0) {
      if (tracked) await progress.save(jobId, { results: leads, providers_done: [...providersDone], enrich_done: [...enrichDone] });
      return;
    }
    seq += 1;
    ledger = due.next;
    // Saved before charging: if the charge fails, the customer is charged less, never twice.
    if (tracked) {
      await progress.save(jobId, {
        results: leads,
        charged: ledger,
        charge_seq: seq,
        providers_done: [...providersDone],
        enrich_done: [...enrichDone],
      });
    }
    const res = await deps.charge({ afters: due.afters, befores: due.befores, jobKey: `${jobId}:cp${seq}` });
    creditsCharged += Number(res.charged || 0);
  };

  try {
    const remainingProviders = search.provider_order.filter((id) => !providersDone.has(id)) as LeadGenProviderId[];
    const seed = withIds(resume?.results || [], jobId);

    let result: WaterfallDiscoveryResult;
    if (remainingProviders.length > 0 && seed.length < target) {
      result = await deps.runWaterfall({
        workspaceId: params.workspaceId,
        createdBy: params.userId,
        icpFilters: search.filters as any,
        targetCount: target,
        providerOrder: remainingProviders,
        providers: deps.providers ? deps.providers.filter((p) => remainingProviders.includes(p.id as LeadGenProviderId)) : undefined,
        store,
        existingJobId: jobId,
        seedLeads: seed,
        shouldStop,
        onProgress: async ({ leads, providerId }) => {
          providersDone.add(providerId);
          if (tracked) await progress.save(jobId, { results: withIds(leads, jobId), providers_done: [...providersDone] });
        },
      });
      for (const r of result.provider_runs) providersDone.add(r.provider_id);
    } else {
      result = {
        job_id: jobId,
        persisted: store.persisted,
        status: seed.length >= target ? 'completed' : 'partial',
        target_count: target,
        leads_found: seed.length,
        duplicates_skipped: 0,
        leads: seed,
        provider_runs: [],
        sanitized_filters: search.filters as any,
      };
    }

    let leads = withIds(result.leads, jobId);
    let stopped = result.status === 'stopped';
    await checkpoint(leads);

    const enrichErrors: PaidSearchOutcome['enrichErrors'] = [];
    let queue = stopped ? [] : leads.filter((l) => needsReveal(l, revealMode) && !enrichDone.has(String(l.id)));
    while (queue.length > 0) {
      if (await shouldStop()) {
        stopped = true;
        break;
      }
      const batch = queue.slice(0, ENRICH_BATCH);
      queue = queue.slice(ENRICH_BATCH);
      const out = await deps.enrich(batch, revealMode);
      enrichErrors.push(...out.errors);
      const batchIds = batch.map((l) => String(l.id));
      leads = mergeById(leads, withIds(out.leads, jobId), batchIds);
      batchIds.forEach((id) => enrichDone.add(id));
      await checkpoint(leads);
    }

    const leftToReveal = leads.some((l) => needsReveal(l, revealMode) && !enrichDone.has(String(l.id)));
    const leftToFind =
      leads.length < target && search.provider_order.some((id) => !providersDone.has(id));
    const resumable = stopped && (leftToReveal || leftToFind);
    const finalStatus: WaterfallDiscoveryResult['status'] = stopped
      ? 'stopped'
      : leads.length >= target
      ? 'completed'
      : result.status === 'failed' && leads.length === 0
      ? 'failed'
      : 'partial';

    if (tracked) {
      await progress.save(jobId, {
        state: resumable ? 'stopped' : 'done',
        results: leads,
        providers_done: [...providersDone],
        enrich_done: [...enrichDone],
      });
    }
    await store
      .completeJob(jobId, { status: finalStatus, leadsFound: leads.length, duplicatesSkipped: result.duplicates_skipped })
      .catch(() => {});

    return {
      result: { ...result, job_id: jobId, status: finalStatus, leads, leads_found: leads.length },
      creditsCharged,
      enrichErrors,
      stopped,
      resumable,
    };
  } catch (err) {
    // Whatever was saved stays, and the search can be resumed straight away.
    if (tracked) await progress.save(jobId, { state: 'stopped' }).catch(() => {});
    throw err;
  }
}
