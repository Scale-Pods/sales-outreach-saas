import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { recordWorkspaceAuditLog } from '@/lib/email/workspace-audit';
import { enrichPreviewLeads } from '@/lib/lead-gen';
import { chargeLeadGenCredits, leadGenOutOfCredits } from '@/lib/lead-gen/credit-charge';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const EnrichSchema = z.object({
  preference: z.enum(['email_only', 'phone_only', 'email_and_phone']).default('email_only'),
  domainContactLimit: z.number().int().min(1).max(10).optional(),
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
        access_tier: z.enum(['apollo_preview', 'hunter_preview', 'pdl_starter_masked', 'pdl_unlocked', 'prospeo_preview', 'enriched']).optional(),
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

    const result = await enrichPreviewLeads({
      leads: parsed.data.leads,
      preference: parsed.data.preference,
      domainContactLimit: parsed.data.domainContactLimit,
      icpFilterContext: parsed.data.icpFilterContext,
    });

    // Match each returned lead to what was submitted, so only new reveals are charged.
    const keyOf = (l: any) => String(l?.id || l?.provider_person_id || l?.linkedin_url || `${l?.full_name}|${l?.domain}`);
    const submitted = new Map(parsed.data.leads.map((l) => [keyOf(l), l]));
    const creditCharge = await chargeLeadGenCredits({
      workspaceId: workspace.id,
      userId: user.id,
      feature: 'leads.enrich',
      afters: result.leads || [],
      befores: (result.leads || []).map((l) => submitted.get(keyOf(l)) || null),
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
        credits_charged: creditCharge.charged,
      },
      affectedCount: result.enrichedCount,
    });

    return NextResponse.json({ ok: true, ...result, creditsCharged: creditCharge.charged });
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
