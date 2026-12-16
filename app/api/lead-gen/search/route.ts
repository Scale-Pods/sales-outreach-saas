import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { recordWorkspaceAuditLog } from '@/lib/email/workspace-audit';
import { enforceRateLimit } from '@/lib/email/rate-limit';
import { MAX_SEARCH_PAGE, PAGEABLE_PROVIDERS } from '@/lib/lead-gen/filter-resolver';
import { chargeLeadGenCredits, leadGenOutOfCredits } from '@/lib/lead-gen/credit-charge';
import {
  buildPreviewLinks,
  createMockLeadGenProvider,
  createSupabaseLeadGenStore,
  enrichPreviewLeads,
  runLeadGenWaterfall,
  sanitizeIcpFilters,
  type LeadGenProviderId,
} from '@/lib/lead-gen';

export const dynamic = 'force-dynamic';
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
  providerOrder: z.array(z.enum(['mock', 'apollo', 'hunter', 'pdl', 'prospeo'])).min(1).max(5).optional(),
});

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
      limit: 10,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (limited) return limited;

    const workspace = await getActiveWorkspace(supabase, user, request);
    const parsedJson = await readBoundedJson<Record<string, any>>(request, { maxBytes: 64 * 1024 });
    if (!parsedJson.ok) return parsedJson.response;

    const parsed = SearchSchema.safeParse(parsedJson.data);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: 'Invalid lead discovery filters', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { mode, targetCount, providerOrder, page, pdlScrollToken, ...rawFilters } = parsed.data;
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
          error: 'None of the selected providers can load more results. Turn on Apollo or Prospeo, or run a new search with People Data Labs, to find more.',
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

    const result = await runLeadGenWaterfall({
      workspaceId: workspace.id,
      createdBy: user.id,
      icpFilters: sanitized,
      targetCount,
      providerOrder: effectiveOrder,
      providers: mockProviders,
      store,
      signal: request.signal,
    });

    let finalLeads = result.leads;
    let enrichErrors: Array<{ lead: string; provider: string; error: string }> = [];

    if (mode === 'live' && sanitized.revealMode !== 'preview' && finalLeads.length > 0) {
      const enriched = await enrichPreviewLeads({
        leads: finalLeads,
        preference: sanitized.revealMode,
      });
      finalLeads = enriched.leads;
      enrichErrors = enriched.errors;
    }

    const creditCharge =
      mode === 'live'
        ? await chargeLeadGenCredits({
            workspaceId: workspace.id,
            userId: user.id,
            feature: 'leads.search',
            afters: finalLeads,
            jobKey: result.job_id ? `${result.job_id}:${page}` : null,
          })
        : { credits: 0, charged: 0, leads: 0, insufficient: false };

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
      leads: finalLeads,
      sanitized_filters: sanitized,
      preview_links: links,
      enrichErrors,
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
