import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { recordWorkspaceAuditLog } from '@/lib/email/workspace-audit';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { createSupabaseLeadGenStore, enrichPreviewLeads, type LeadGenProviderId } from '@/lib/lead-gen';
import { hasRealEmail, hasRealPhone } from '@/lib/lead-gen/credit-charge';
import { loadStoredContacts, saveSearchResults, withStoredContact } from '@/lib/lead-gen/stored-contacts';
import { leadGenOutOfCredits, leadRevealCredits } from '@/lib/lead-gen/credit-charge';
import { freshAvailableCredits, openCreditHold } from '@/lib/lead-gen/credit-hold';
import { markOwnedContacts, needsReveal } from '@/lib/lead-gen/job-progress';
import { configuredProviders } from '@/lib/lead-gen/keys';
import { friendlyProviderError } from '@/lib/lead-gen/messages';
import { maxRunCredits } from '@/lib/lead-gen/pricing';

export const dynamic = 'force-dynamic';
/** A Forager email can take up to two minutes to arrive. */
export const maxDuration = 300;
export const runtime = 'nodejs';

const EnrichSchema = z.object({
  preference: z.enum(['email_only', 'phone_only', 'email_and_phone']).default('email_only'),
  domainContactLimit: z.number().int().min(1).max(10).optional(),
  /** One per click, so the same reveal sent twice runs once. */
  requestRef: z.string().uuid().optional(),
  icpFilterContext: z
    .object({
      titles: z.array(z.string()).optional(),
      departments: z.array(z.string()).optional(),
      seniorities: z.array(z.string()).optional(),
    })
    .optional(),
  leads: z
    .array(
      z.object({
        id: z.string().optional(),
        provider_person_id: z.string().nullable().optional(),
        first_name: z.string().default(''),
        last_name: z.string().default(''),
        full_name: z.string().default(''),
        email: z.string().default(''),
        email_status: z.string().nullable().optional(),
        email_confidence: z.number().nullable().optional(),
        email_verified_at: z.string().nullable().optional(),
        all_emails: z.array(z.object({ address: z.string(), type: z.string().optional(), status: z.string().optional() })).optional(),
        phone: z.string().nullable().optional(),
        phone_numbers: z.array(z.object({ number: z.string(), type: z.string().optional(), status: z.string().optional() })).optional(),
        all_phones: z.array(z.object({ number: z.string(), type: z.string().optional(), status: z.string().optional() })).optional(),
        phone_status: z.enum(['available', 'pending', 'revealed', 'not_found']).nullable().optional(),
        phone_poll_request_id: z.string().nullable().optional(),
        company_phone: z.string().nullable().optional(),
        title: z.string().default(''),
        headline: z.string().nullable().optional(),
        summary: z.string().nullable().optional(),
        seniority: z.string().nullable().optional(),
        department: z.string().nullable().optional(),
        decision_maker: z.boolean().nullable().optional(),
        company: z.string().default(''),
        domain: z.string().default(''),
        website: z.string().nullable().optional(),
        location: z.string().default(''),
        company_location: z.string().nullable().optional(),
        city: z.string().nullable().optional(),
        state: z.string().nullable().optional(),
        country: z.string().nullable().optional(),
        industry: z.string().default(''),
        company_size: z.string().nullable().optional(),
        employee_count: z.number().nullable().optional(),
        annual_revenue: z.string().nullable().optional(),
        founded_year: z.number().nullable().optional(),
        inferred_years_experience: z.number().nullable().optional(),
        inferred_salary: z.string().nullable().optional(),
        experience: z.array(z.any()).optional(),
        education: z.array(z.any()).optional(),
        skills: z.array(z.string()).optional(),
        languages: z.array(z.string()).optional(),
        keywords: z.array(z.string()).optional(),
        technologies: z.array(z.string()).optional(),
        funding_stage: z.string().nullable().optional(),
        linkedin_url: z.string().optional(),
        company_linkedin_url: z.string().nullable().optional(),
        twitter_url: z.string().nullable().optional(),
        company_twitter_url: z.string().nullable().optional(),
        facebook_url: z.string().nullable().optional(),
        github_url: z.string().nullable().optional(),
        sources: z.array(z.any()).optional(),
        company_email_counts: z.record(z.string(), z.any()).nullable().optional(),
        source_provider: z.string().default('apollo'),
        record_kind: z.enum(['person', 'company']).optional(),
        reveal_handle: z.string().nullable().optional(),
        contacts_count: z.number().nullable().optional(),
        preview_only: z.boolean().optional(),
        enriched: z.boolean().optional(),
        enriched_by: z.string().nullable().optional(),
        credits_used: z.number().nullable().optional(),
        access_tier: z.enum(['apollo_preview', 'hunter_preview', 'pdl_starter_masked', 'pdl_unlocked', 'prospeo_preview', 'forager_preview', 'enriched']).optional(),
        is_obfuscated_contact: z.boolean().optional(),
        has_email_available: z.boolean().optional(),
        has_phone_available: z.boolean().optional(),
        last_refreshed_at: z.string().nullable().optional(),
        enriched_at: z.string().nullable().optional(),
        availability: z.record(z.string(), z.any()).optional(),
        raw_metadata: z.record(z.string(), z.any()).nullable().optional(),
        raw_payload: z.record(z.string(), z.any()).nullable().optional(),
      })
    )
    .min(1)
    .max(50),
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

    const workspace = await getActiveWorkspace(supabase, user, request);
    const parsedJson = await readBoundedJson<Record<string, any>>(request, { input: {}, maxBytes: 1024 * 1024 });
    if (!parsedJson.ok) return parsedJson.response;

    const parsed = EnrichSchema.safeParse(parsedJson.data);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: 'Invalid enrich payload', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    if (await leadGenOutOfCredits(workspace.id)) {
      return NextResponse.json(
        { ok: false, code: 'credits_exhausted', error: 'This workspace has no credits left this month. Top up or upgrade to reveal more contacts.' },
        { status: 402 }
      );
    }

    // The most these reveals can cost, checked and held before any provider is paid.
    const { preference, domainContactLimit = 5 } = parsed.data;
    const adminDb = createAdminClient();
    // A contact this workspace already paid for is filled in, not bought a second time.
    const stored = await loadStoredContacts(adminDb, workspace.id);
    const requested = parsed.data.leads.map((lead) => withStoredContact(lead as any, stored, preference) as typeof lead);
    const configured = configuredProviders();
    let needed = 0;
    let people = 0;
    let dearest = 0;
    for (const lead of requested) {
      if (!needsReveal(lead as any, preference)) continue;
      const own = lead.source_provider.toLowerCase();
      // Anything that isn't Hunter, PDL, Prospeo or Forager is revealed through Apollo.
      const via = (['hunter', 'pdl', 'prospeo', 'forager'].includes(own) ? own : 'apollo') as LeadGenProviderId;
      // A fallback can serve the reveal even when the lead's own provider has lost its key.
      const perLead = maxRunCredits([via], preference, 1, undefined, (id) => Boolean(configured[id as keyof typeof configured]));
      const count = lead.record_kind === 'company' ? domainContactLimit : 1;
      needed += perLead * count;
      people += count;
      dearest = Math.max(dearest, perLead);
    }
    needed = Math.round(needed * 100) / 100;

    const notEnough = (available: number) => {
      const affordable = dearest > 0 ? Math.min(people, Math.floor(available / dearest)) : 0;
      return NextResponse.json(
        {
          ok: false,
          code: 'not_enough_credits',
          needed,
          available,
          affordable,
          error:
            `Revealing these can cost up to ${needed.toLocaleString('en-US')} credits and you have ${available.toLocaleString('en-US')}. ` +
            (affordable > 0 ? `Select ${affordable} or fewer, or top up.` : 'Top up or upgrade to reveal contacts.'),
        },
        { status: 402 }
      );
    };
    const available = await freshAvailableCredits(workspace.id, adminDb);
    if (available !== null && available + 0.005 < needed) return notEnough(available);
    const held = await openCreditHold({
      workspaceId: workspace.id,
      userId: user.id,
      feature: 'leads.enrich',
      runRef: parsed.data.requestRef || null,
      amount: needed,
      admin: adminDb,
    });
    if (!held.ok) {
      if (held.reason === 'duplicate') {
        return NextResponse.json({ ok: false, code: 'already_running', error: 'This reveal was already sent.' }, { status: 409 });
      }
      return notEnough(held.available);
    }

    // Match each returned lead to what was submitted, so only new reveals are charged.
    const keyOf = (l: any) => String(l?.id || l?.provider_person_id || l?.linkedin_url || `${l?.full_name}|${l?.domain}`);
    const submitted = new Map(requested.map((l) => [keyOf(l), l]));
    let result;
    let charged = 0;
    try {
      result = await enrichPreviewLeads({
        leads: requested as any,
        preference,
        domainContactLimit,
        icpFilterContext: parsed.data.icpFilterContext,
      });
      const store = createSupabaseLeadGenStore(adminDb, workspace.id, true);
      result.leads = await markOwnedContacts(
        result.leads || [],
        async (emails) => {
          const hits = await store.checkCandidates!(emails, []);
          return new Set([...hits.existingEmails, ...hits.blocklistedEmails]);
        },
        (lead) => Boolean(submitted.get(keyOf(lead))?.email)
      );
      // The same address on two rows is charged once.
      const paid = new Set<string>();
      const due = result.leads.reduce((sum, lead) => {
        const before = submitted.get(keyOf(lead)) || null;
        const email = String(lead.email || '').trim().toLowerCase();
        const repeat = Boolean(email) && paid.has(email);
        if (email) paid.add(email);
        return sum + leadRevealCredits(repeat ? { ...lead, already_owned: true } : lead, before);
      }, 0);
      charged = (await held.hold.charge(due, parsed.data.requestRef || crypto.randomUUID())).charged;
    } finally {
      await held.hold.close();
    }

    // Kept so the revealed contacts can be downloaded again later.
    const revealed = (result.leads || []).filter((l) => hasRealEmail(l) || hasRealPhone(l) || l.phone_poll_request_id);
    await saveSearchResults({
      store: createSupabaseLeadGenStore(adminDb, workspace.id, true),
      admin: adminDb,
      workspaceId: workspace.id,
      userId: user.id,
      leads: revealed,
      search: {
        filters: (parsed.data.icpFilterContext || {}) as Record<string, any>,
        provider_order: Array.from(new Set(revealed.map((l) => String(l.source_provider).toLowerCase()))),
        reveal_mode: preference,
        target_count: revealed.length,
      },
    });

    void recordWorkspaceAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      userName: user.email || null,
      activityType: 'lead_gen.enrich_preview',
      request,
      details: {
        preference: parsed.data.preference,
        submitted: parsed.data.leads.length,
        enriched: result.enrichedCount,
        credits_charged: charged,
      },
      affectedCount: result.enrichedCount,
    });

    return NextResponse.json({
      ok: true,
      ...result,
      errors: result.errors.map((x) => ({ ...x, error: friendlyProviderError(x.provider, x.error) })),
      creditsCharged: charged,
    });
  } catch (err) {
    const wsRes = handleWorkspaceError(err);
    if (wsRes) return wsRes;
    return safeApiError(err, {
      service: 'lead_gen',
      action: 'enrich_preview',
      fallbackMessage: 'Failed to enrich preview leads',
      request,
    });
  }
}
