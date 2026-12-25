import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { recordWorkspaceAuditLog } from '@/lib/email/workspace-audit';
import { saveDiscoveredLeads } from '@/lib/lead-gen';
import { getWorkspaceLeadQuotaStatus } from '@/lib/email/quotas';
import { isUnlimitedQuota } from '@/lib/email/billing/format';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const NormalizedLeadSchema = z.object({
  id: z.string().optional(),
  first_name: z.string().max(120).default(''),
  last_name: z.string().max(120).default(''),
  full_name: z.string().max(240).default(''),
  email: z.string().trim().max(320).default(''),
  email_status: z.string().max(80).nullable().optional(),
  phone: z.string().max(80).nullable().optional(),
  company_phone: z.string().max(80).nullable().optional(),
  title: z.string().max(240).default(''),
  headline: z.string().max(500).nullable().optional(),
  seniority: z.string().max(80).nullable().optional(),
  department: z.string().max(80).nullable().optional(),
  company: z.string().max(240).default(''),
  domain: z.string().max(255).default(''),
  website: z.string().max(500).nullable().optional(),
  location: z.string().max(240).default(''),
  city: z.string().max(120).nullable().optional(),
  state: z.string().max(120).nullable().optional(),
  country: z.string().max(120).nullable().optional(),
  industry: z.string().max(200).default(''),
  company_size: z.string().max(80).nullable().optional(),
  employee_count: z.number().nullable().optional(),
  annual_revenue: z.string().max(120).nullable().optional(),
  founded_year: z.number().nullable().optional(),
  keywords: z.array(z.string()).optional(),
  technologies: z.array(z.string()).optional(),
  funding_stage: z.string().max(120).nullable().optional(),
  linkedin_url: z.string().max(500).optional(),
  company_linkedin_url: z.string().max(500).nullable().optional(),
  twitter_url: z.string().max(500).nullable().optional(),
  facebook_url: z.string().max(500).nullable().optional(),
  source_provider: z.string().max(60).default('unknown'),
  record_kind: z.enum(['person', 'company']).optional(),
  email_confidence: z.number().nullable().optional(),
  decision_maker: z.boolean().nullable().optional(),
  summary: z.string().nullable().optional(),
  skills: z.array(z.string()).optional(),
  enriched: z.boolean().optional(),
  enriched_by: z.string().max(60).nullable().optional(),
  availability: z.record(z.string(), z.any()).optional(),
  enriched_at: z.string().nullable().optional(),
});

const SaveLeadsSchema = z.object({
  jobId: z.string().uuid().optional().nullable(),
  campaignId: z.string().uuid().optional().nullable(),
  listTag: z.string().trim().max(120).optional().nullable(),
  fieldMap: z.record(z.string().max(40), z.string().max(40)).optional().nullable(),
  leads: z.array(NormalizedLeadSchema).min(1).max(200),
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
    const parsedJson = await readBoundedJson<Record<string, any>>(request, { input: {}, maxBytes: 512 * 1024 });
    if (!parsedJson.ok) return parsedJson.response;

    const parsed = SaveLeadsSchema.safeParse(parsedJson.data);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: 'Invalid save payload', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const adminDb = createAdminClient();
    const { jobId, campaignId, listTag, leads, fieldMap } = parsed.data;

    // The plan's lead limit: save only as many new leads as there is room for.
    const quota = await getWorkspaceLeadQuotaStatus(workspace.id);
    const maxNewLeads = isUnlimitedQuota(quota.max_leads) ? null : quota.remaining_leads;

    const saved = await saveDiscoveredLeads({
      supabase: adminDb,
      workspaceId: workspace.id,
      jobId,
      leads,
      campaignId,
      listTag,
      fieldMap: campaignId ? fieldMap : null,
      maxNewLeads,
    });

    void recordWorkspaceAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      userName: user.email || null,
      activityType: 'lead_gen.save_to_campaign',
      request,
      campaignId: campaignId || null,
      listId: listTag || jobId || null,
      details: {
        submitted: leads.length,
        saved_new_leads: saved.savedCount,
        skipped_plan_limit: saved.skippedLimitCount,
        enrolled_in_campaign: saved.enrolledCount,
        skipped_preview_from_campaign: saved.skippedPreviewCount,
        skipped_blocklisted: saved.blockedCount,
        skipped_in_other_campaign: saved.skippedOtherCampaignCount,
        list_tag: listTag || null,
      },
      affectedCount: saved.leadIds.length,
    });

    return NextResponse.json({
      ok: true,
      savedCount: saved.savedCount,
      skippedLimitCount: saved.skippedLimitCount,
      leadLimit: isUnlimitedQuota(quota.max_leads) ? null : quota.max_leads,
      enrolledCount: saved.enrolledCount,
      skippedPreviewCount: saved.skippedPreviewCount,
      blockedCount: saved.blockedCount,
      skippedOtherCampaignCount: saved.skippedOtherCampaignCount,
      leadIds: saved.leadIds,
    });
  } catch (err) {
    const wsRes = handleWorkspaceError(err);
    if (wsRes) return wsRes;
    return safeApiError(err, {
      service: 'lead_gen',
      action: 'save',
      fallbackMessage: 'Failed to save discovered leads',
      request,
    });
  }
}
