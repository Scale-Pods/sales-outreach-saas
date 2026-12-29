import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { recordWorkspaceAuditLog } from '@/lib/email/workspace-audit';
import { enforceRateLimit } from '@/lib/email/rate-limit';
import { MAX_RUN_LEADS, MAX_SEARCH_PAGE, PAGEABLE_PROVIDERS, RUN_BATCH_SIZE } from '@/lib/lead-gen/filter-resolver';
import { chargeLeadGenCredits, leadGenOutOfCredits, leadRevealCredits } from '@/lib/lead-gen/credit-charge';
import { freshAvailableCredits, openCreditHold, type CreditHold } from '@/lib/lead-gen/credit-hold';
import { createProgressStore, markOwnedContacts, needsReveal } from '@/lib/lead-gen/job-progress';
import { configuredProviders } from '@/lib/lead-gen/keys';
import { friendlyProviderError } from '@/lib/lead-gen/messages';
import { runPaidSearch } from '@/lib/lead-gen/paid-search';
import { maxRunCredits, maxSearchFeeCredits, searchFeeForRuns } from '@/lib/lead-gen/pricing';
import { loadStoredContacts, saveSearchResults, withStoredContact } from '@/lib/lead-gen/stored-contacts';
import {
  buildPreviewLinks,
  createMockLeadGenProvider,
  createSupabaseLeadGenStore,
  enrichPreviewLeads,
  runLeadGenWaterfall,
  sanitizeIcpFilters,
  type LeadGenProviderId,
  type NormalizedLead,
  type ProviderRunTelemetry,
  type RevealMode,
} from '@/lib/lead-gen';

export const dynamic = 'force-dynamic';
/** A Forager email can take up to two minutes to arrive. */
export const maxDuration = 300;
export const runtime = 'nodejs';

const StringOrArray = z.union([z.string().max(400), z.array(z.string().max(150)).max(20)]).optional();

const SearchSchema = z.object({
  mode: z.enum(['mock', 'live']).default('live'),
  // Canonical & legacy ICP filter fields
  titles: StringOrArray,
  excludeTitles: StringOrArray,
  seniorities: StringOrArray,
  departments: StringOrArray,
  personLocations: StringOrArray,
  companyLocations: StringOrArray,
  locations: StringOrArray,
  location: z.string().max(200).optional(),
  industries: StringOrArray,
  industry: z.string().max(200).optional(),
  keywords: StringOrArray,
  excludeKeywords: StringOrArray,
  companyNames: StringOrArray,
  companyName: z.string().max(200).optional(),
  companyDomains: StringOrArray,
  companySize: z.string().max(60).optional(),
  companyType: z.string().max(60).optional(),
  technologies: StringOrArray,
  revenueRange: z.string().max(80).optional(),
  fundingStage: z.string().max(80).optional(),
  yearFoundedMin: z.number().int().min(1800).max(2100).optional(),
  yearFoundedMax: z.number().int().min(1800).max(2100).optional(),
  emailStatus: StringOrArray,
  hasPhone: z.boolean().optional(),
  revealMode: z.enum(['preview', 'email_only', 'phone_only', 'email_and_phone']).optional(),
  enrichPreference: z.enum(['preview_only', 'email_only', 'phone_only', 'email_and_phone']).optional(),
  targetCount: z.number().int().min(1).max(200).default(5),
  page: z.number().int().min(1).max(MAX_SEARCH_PAGE).default(1),
  pdlScrollToken: z.string().max(2000).optional(),
  providerOrder: z.array(z.enum(['mock', 'apollo', 'hunter', 'pdl', 'prospeo', 'forager'])).min(1).max(6).optional(),
  /** A large run: the page size of every batch, leads still wanted, and who was already found. */
  batchSize: z.number().int().min(1).max(RUN_BATCH_SIZE).optional(),
  remaining: z.number().int().min(1).max(MAX_RUN_LEADS).optional(),
  exclude: z
    .object({
      emails: z.array(z.string().max(320)).max(MAX_RUN_LEADS).optional(),
      linkedin: z.array(z.string().max(500)).max(MAX_RUN_LEADS).optional(),
      nameDomain: z.array(z.string().max(500)).max(MAX_RUN_LEADS).optional(),
    })
    .optional(),
  /** Made by the browser before a paid search starts, so Stop can find it. */
  searchRef: z.string().uuid().optional(),
  /** Carry on a stopped or interrupted paid search. Its saved filters are used. */
  resumeJobId: z.string().uuid().optional(),
});

const PROVIDER_IDS = new Set(['mock', 'apollo', 'hunter', 'pdl', 'prospeo', 'forager']);

/** Reveals pause after this long and the page carries on, so a request is never cut off mid-lead. */
const TIME_BUDGET_MS = Number(process.env.LEAD_SEARCH_TIME_BUDGET_MS) || 45_000;

/** The largest lead count, up to `most`, whose worst-case cost fits in the balance. */
function affordableCount(available: number, most: number, costFor: (n: number) => number): number {
  let lo = 0;
  let hi = Math.max(0, Math.floor(most));
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (costFor(mid) <= available + 0.005) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function notEnoughCredits(needed: number, available: number, affordable: number) {
  return NextResponse.json(
    {
      ok: false,
      code: 'not_enough_credits',
      needed,
      available,
      affordable,
      error:
        `This search can cost up to ${needed.toLocaleString('en-US')} credits and you have ${available.toLocaleString('en-US')}. ` +
        (affordable > 0
          ? `Lower the limit to ${affordable.toLocaleString('en-US')} or top up.`
          : 'Top up or upgrade to search.'),
    },
    { status: 402 }
  );
}

const alreadyRunning = () =>
  NextResponse.json(
    { ok: false, code: 'already_running', error: 'This search is already running. Wait for it to finish, or stop it.' },
    { status: 409 }
  );

/** Provider problems in plain words for the screen; the raw text stays in the database. */
const forScreen = (runs: ProviderRunTelemetry[]) =>
  runs.map((r) => (r.error_message ? { ...r, error_message: friendlyProviderError(r.provider_id, r.error_message) } : r));

const errorsForScreen = (errors: Array<{ lead: string; provider: string; error: string }>) =>
  errors.map((e) => ({ ...e, error: friendlyProviderError(e.provider, e.error) }));

export async function POST(request: NextRequest) {
  if (process.env.NEXT_PUBLIC_ENABLE_LEAD_WATERFALL !== 'true') {
    return NextResponse.json({ ok: false, error: 'Feature disabled' }, { status: 404 });
  }

  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
    }

    const limited = enforceRateLimit({
      namespace: 'lead_gen_search',
      // A large run is many batches, one request each.
      limit: 40,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (limited) return limited;

    const workspace = await getActiveWorkspace(supabase, user, request);
    const parsedJson = await readBoundedJson<Record<string, any>>(request, { input: {}, maxBytes: 512 * 1024 });
    if (!parsedJson.ok) return parsedJson.response;

    const parsed = SearchSchema.safeParse(parsedJson.data);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: 'Invalid lead discovery filters', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { mode, targetCount, providerOrder, page, pdlScrollToken, searchRef, resumeJobId, batchSize, remaining, exclude, ...rawFilters } =
      parsed.data;
    const sanitized = sanitizeIcpFilters({ ...rawFilters, limit: targetCount, page, pdlScrollToken } as any);
    // PDL can load more only with the bookmark from the batch before; without one it would
    // return (and bill for) the same people again.
    const canPageProvider = (id: LeadGenProviderId) =>
      PAGEABLE_PROVIDERS.includes(id) || (id === 'pdl' && Boolean(sanitized.pdlScrollToken));
    const requestedOrder =
      (providerOrder as LeadGenProviderId[] | undefined) ??
      (mode === 'live' ? (['apollo', 'hunter', 'pdl'] as LeadGenProviderId[]) : undefined);
    // Later batches only go to providers that can skip ahead; the rest would
    // return (and bill for) the same people again.
    const skippedForPaging =
      page > 1 && requestedOrder ? requestedOrder.filter((id) => !canPageProvider(id)) : [];
    const effectiveOrder =
      page > 1 && requestedOrder ? requestedOrder.filter((id) => canPageProvider(id)) : requestedOrder;
    if (effectiveOrder && effectiveOrder.length === 0) {
      return NextResponse.json(
        {
          ok: false,
          error: 'None of the selected providers can load more results. Turn on Apollo, Prospeo or Forager, or run a new search with People Data Labs, to find more.',
          skippedForPaging,
        },
        { status: 400 }
      );
    }
    if (mode === 'live' && (await leadGenOutOfCredits(workspace.id))) {
      return NextResponse.json(
        { ok: false, code: 'credits_exhausted', error: 'This workspace has no credits left this month. Top up or upgrade to find more leads.' },
        { status: 402 }
      );
    }
    const links = buildPreviewLinks(sanitized, 'all');

    const adminDb = createAdminClient();
    let tablesReady = false;
    try {
      const { error: probeErr } = await adminDb.from('lead_gen_jobs').select('id').limit(1);
      tablesReady = !probeErr;
    } catch {
      tablesReady = false;
    }

    const store = createSupabaseLeadGenStore(adminDb, workspace.id, tablesReady);
    const owned = async (emails: string[]) => {
      const hits = await store.checkCandidates!(emails, []);
      return new Set([...hits.existingEmails, ...hits.blocklistedEmails]);
    };
    const configured = configuredProviders();
    /** The most one lead can cost with the providers that are actually set up. */
    const perLeadFor = (order: string[], reveal: string) =>
      maxRunCredits(order as LeadGenProviderId[], reveal as RevealMode, 1, undefined, (id) =>
        Boolean(configured[id as keyof typeof configured])
      );
    const round2 = (n: number) => Math.round(n * 100) / 100;
    /** The providers that are set up, whose searches can be billed. */
    const setUp = (order: string[]) => order.filter((id) => configured[id as keyof typeof configured]);

    // Paid searches (revealing emails or phones) save leads as they are found and charge at
    // each checkpoint, so they can be stopped and resumed without losing paid-for leads.
    const progress = createProgressStore(adminDb, workspace.id);
    const isPaid = mode === 'live' && (resumeJobId ? true : sanitized.revealMode !== 'preview');
    const progressReady = isPaid && tablesReady && (await progress.available());
    if (resumeJobId && !progressReady) {
      return NextResponse.json({ ok: false, error: 'Resuming searches needs a database update first.' }, { status: 409 });
    }
    if (progressReady) {
      let resume = null;
      if (resumeJobId) {
        resume = await progress.load(resumeJobId);
        if (!resume || resume.created_by !== user.id) {
          return NextResponse.json({ ok: false, error: 'Search not found.' }, { status: 404 });
        }
        if (!(await progress.claimForResume(resume, Date.now(), searchRef || null))) {
          return NextResponse.json(
            { ok: false, error: 'This search is already running or has finished.' },
            { status: 409 }
          );
        }
      }
      const order = ((resume?.search.provider_order as LeadGenProviderId[]) || effectiveOrder || ['apollo', 'hunter', 'pdl']).filter(
        (id) => PROVIDER_IDS.has(id)
      );
      const revealMode = (resume?.search.reveal_mode || sanitized.revealMode) as 'email_only' | 'phone_only' | 'email_and_phone';
      const filters = (({ pdlScrollToken: _bookmark, ...rest }) => rest)(sanitized as any);

      // Before anything is asked of a provider: can the workspace pay for all of it?
      const perLead = perLeadFor(order, revealMode);
      let leadsToPay = targetCount;
      // A large run asks page-numbered providers for a full batch, even on its last one.
      let leadsToSearch = Math.max(targetCount, batchSize ?? 0);
      let searchOrder = setUp(order);
      if (resume) {
        const found = Array.isArray(resume.results) ? resume.results : [];
        const done = new Set(resume.enrich_done || []);
        const toReveal = found.filter((l) => needsReveal(l, revealMode) && !done.has(String(l.id))).length;
        leadsToSearch = Math.max(0, resume.search.target_count - found.length);
        leadsToPay = toReveal + leadsToSearch;
        const asked = new Set(resume.providers_done || []);
        searchOrder = searchOrder.filter((id) => !asked.has(id));
      }
      const searchFee = (count: number) => (count > 0 ? maxSearchFeeCredits(searchOrder, revealMode, count) : 0);
      const costFor = (n: number) => round2(perLead * n + searchFee(n));
      const needed = round2(perLead * leadsToPay + searchFee(leadsToSearch));
      const neededForRun = round2(
        perLead * Math.max(leadsToPay, remaining ?? 0) + searchFee(Math.max(leadsToSearch, remaining ?? 0))
      );
      const available = await freshAvailableCredits(workspace.id, adminDb);
      const release = async () => {
        // The claim above marked it running; give it back so it can be resumed after a top-up.
        if (resume) await progress.save(resume.job_id, { state: 'stopped' });
      };
      if (available !== null && available + 0.005 < neededForRun) {
        await release();
        return notEnoughCredits(neededForRun, available, affordableCount(available, Math.max(leadsToPay, remaining ?? 0), costFor));
      }
      if (
        !resume &&
        (await progress.hasRunning(user.id, {
          filters,
          provider_order: order,
          target_count: targetCount,
          page,
          reveal_mode: revealMode,
        }))
      ) {
        return alreadyRunning();
      }
      const held = await openCreditHold({
        workspaceId: workspace.id,
        userId: user.id,
        feature: 'leads.search',
        runRef: searchRef && !resume ? searchRef : null,
        amount: needed,
        admin: adminDb,
      });
      if (!held.ok) {
        await release();
        return held.reason === 'duplicate'
          ? alreadyRunning()
          : notEnoughCredits(needed, held.available, affordableCount(held.available, leadsToPay, costFor));
      }

      const stored = await loadStoredContacts(adminDb, workspace.id);
      let outcome;
      try {
        outcome = await runPaidSearch(
          {
            workspaceId: workspace.id,
            userId: user.id,
            clientRef: searchRef || null,
            resume,
            filters,
            targetCount,
            providerOrder: order,
            page,
            revealMode,
            batchSize,
            exclude,
            deadline: Date.now() + TIME_BUDGET_MS,
          },
          {
            store,
            progress,
            runWaterfall: runLeadGenWaterfall,
            enrich: (leads, preference) => enrichPreviewLeads({ leads, preference }),
            owned,
            reuse: (lead, reveal) => withStoredContact(lead, stored, reveal),
            chargeSearch: ({ runs, jobKey }) => held.hold.charge(searchFeeForRuns(runs), jobKey),
            charge: ({ afters, befores, jobKey }) =>
              held.hold.charge(
                afters.reduce((sum, lead, i) => sum + leadRevealCredits(lead, befores[i]), 0),
                jobKey
              ),
          }
        );
      } finally {
        await held.hold.close();
      }
      void recordWorkspaceAuditLog({
        workspaceId: workspace.id,
        actorUserId: user.id,
        userName: user.email || null,
        activityType: 'lead_gen.search',
        request,
        listId: outcome.result.job_id,
        details: {
          mode,
          resumed: Boolean(resume),
          stopped: outcome.stopped,
          target_count: outcome.result.target_count,
          reveal_mode: resume?.search.reveal_mode || sanitized.revealMode,
          credits_charged: outcome.creditsCharged,
          duplicates_skipped: outcome.result.duplicates_skipped,
          provider_runs: outcome.result.provider_runs.map((r) => ({
            provider: r.provider_id,
            accepted: r.accepted_count,
            status: r.status,
            latency_ms: r.latency_ms,
          })),
        },
        affectedCount: outcome.result.leads.length,
      });
      const filtersUsed = (resume?.search.filters as any) || sanitized;
      return NextResponse.json({
        ok: true,
        ...outcome.result,
        provider_runs: forScreen(outcome.result.provider_runs),
        sanitized_filters: filtersUsed,
        preview_links: buildPreviewLinks(filtersUsed, 'all'),
        enrichErrors: errorsForScreen(outcome.enrichErrors),
        stopReason: outcome.stopReason,
        page: resume?.search.page || page,
        skippedForPaging,
        creditsCharged: outcome.creditsCharged,
        stopped: outcome.stopped,
        resumable: outcome.resumable,
      });
    }

    const mockProviders =
      mode === 'mock'
        ? [
            createMockLeadGenProvider({
              id: 'mock',
              maxReturn: Math.max(1, Math.ceil(targetCount * 0.6)),
              seedOffset: (page - 1) * targetCount,
            }),
            createMockLeadGenProvider({
              id: 'apollo',
              seedOffset: 4 + (page - 1) * targetCount,
            }),
          ]
        : undefined;

    // A preview, or a paid search without the progress table, runs in one go. Whatever it can
    // cost (reveals, and searches at providers with no free preview) is checked and held first.
    let hold: CreditHold | null = null;
    if (mode === 'live') {
      const order = effectiveOrder || ['apollo', 'hunter', 'pdl'];
      const perLead = isPaid ? perLeadFor(order, sanitized.revealMode) : 0;
      const searchFee = (count: number) => maxSearchFeeCredits(setUp(order), sanitized.revealMode, count);
      const costFor = (n: number) => round2(perLead * n + searchFee(n));
      const inBatch = Math.max(targetCount, batchSize ?? 0);
      const needed = round2(perLead * targetCount + searchFee(inBatch));
      const neededForRun = round2(
        perLead * Math.max(targetCount, remaining ?? 0) + searchFee(Math.max(inBatch, remaining ?? 0))
      );
      if (needed > 0 || neededForRun > 0) {
        const short = (required: number, available: number) =>
          notEnoughCredits(required, available, affordableCount(available, Math.max(targetCount, remaining ?? 0), costFor));
        const available = await freshAvailableCredits(workspace.id, adminDb);
        if (available !== null && available + 0.005 < neededForRun) return short(neededForRun, available);
        const held = await openCreditHold({
          workspaceId: workspace.id,
          userId: user.id,
          feature: 'leads.search',
          runRef: searchRef || null,
          amount: needed,
          admin: adminDb,
        });
        if (!held.ok) return held.reason === 'duplicate' ? alreadyRunning() : short(needed, held.available);
        hold = held.hold;
      }
    }

    let result;
    let finalLeads: NormalizedLead[];
    let enrichErrors: Array<{ lead: string; provider: string; error: string }> = [];
    let creditCharge = { credits: 0, charged: 0, leads: 0, insufficient: false };
    try {
      result = await runLeadGenWaterfall({
        workspaceId: workspace.id,
        createdBy: user.id,
        icpFilters: sanitized,
        targetCount,
        providerOrder: effectiveOrder,
        providers: mockProviders,
        store,
        signal: request.signal,
        batchSize,
        exclude,
      });
      finalLeads = result.leads;

      if (mode === 'live' && sanitized.revealMode !== 'preview' && finalLeads.length > 0) {
        const enriched = await enrichPreviewLeads({
          leads: finalLeads,
          preference: sanitized.revealMode,
        });
        finalLeads = enriched.leads;
        enrichErrors = enriched.errors;
      }

      if (mode === 'live') {
        finalLeads = await markOwnedContacts(finalLeads, owned);
        if (hold) {
          const due = round2(
            finalLeads.reduce((sum, lead) => sum + leadRevealCredits(lead), 0) + searchFeeForRuns(result.provider_runs)
          );
          const res = await hold.charge(due, `${result.job_id}:${page}`);
          creditCharge = { credits: due, charged: res.charged, leads: finalLeads.length, insufficient: res.insufficient };
        } else {
          creditCharge = await chargeLeadGenCredits({
            workspaceId: workspace.id,
            userId: user.id,
            feature: 'leads.search',
            afters: finalLeads,
            jobKey: result.job_id ? `${result.job_id}:${page}` : null,
          });
        }
      }
    } finally {
      await hold?.close();
    }

    // Kept so these results can be downloaded again later.
    if (mode === 'live' && tablesReady) {
      await saveSearchResults({
        store,
        admin: adminDb,
        workspaceId: workspace.id,
        userId: user.id,
        jobId: result.job_id,
        leads: finalLeads,
        search: {
          filters: (({ pdlScrollToken: _bookmark, ...rest }) => rest)(sanitized as any),
          provider_order: effectiveOrder || ['apollo', 'hunter', 'pdl'],
          reveal_mode: sanitized.revealMode,
          target_count: targetCount,
          page,
        },
      });
    }

    void recordWorkspaceAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      userName: user.email || null,
      activityType: 'lead_gen.search',
      request,
      listId: result.job_id,
      details: {
        mode,
        target_count: targetCount,
        reveal_mode: sanitized.revealMode,
        credits_charged: creditCharge.charged,
        duplicates_skipped: result.duplicates_skipped,
        provider_runs: result.provider_runs.map((r) => ({
          provider: r.provider_id,
          accepted: r.accepted_count,
          status: r.status,
          latency_ms: r.latency_ms,
        })),
      },
      affectedCount: finalLeads.length,
    });

    return NextResponse.json({
      ok: true,
      ...result,
      provider_runs: forScreen(result.provider_runs),
      leads: finalLeads,
      sanitized_filters: sanitized,
      preview_links: links,
      enrichErrors: errorsForScreen(enrichErrors),
      page,
      skippedForPaging,
      creditsCharged: creditCharge.charged,
    });
  } catch (err) {
    const wsRes = handleWorkspaceError(err);
    if (wsRes) return wsRes;
    return safeApiError(err, {
      service: 'lead_gen',
      action: 'search',
      fallbackMessage: 'Failed to run lead discovery waterfall',
      request,
    });
  }
}
