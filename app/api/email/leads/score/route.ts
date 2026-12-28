import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { mapWithConcurrency, scoreLeadProfile } from '@/lib/email/decision-engine';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

/**
 * POST /api/leads/score
 * Scores up to 50 workspace leads for `buyer_role` and `icp_fit_score` using Gemini Decision 1.
 */
export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    // Up to 50 paid AI calls per request: cap how often one user can run it.
    const rateLimited = await enforcePersistentRateLimit({
      namespace: 'leads_score',
      limit: 6,
      windowMs: 60_000,
      userId: user.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const workspace = await getActiveWorkspace(supabase, user);
    const body = await request.json().catch(() => ({}));
    const badInput = inputError(body);
    if (badInput) return badInput;
    const leadIds = Array.isArray(body.leadIds)
      ? body.leadIds.filter((id: any) => typeof id === 'string').slice(0, 50)
      : [];
    const limit = Math.min(Math.max(1, Number(body.limit || 50)), 50);
    const force = body.force === true;

    const admin = createAdminClient();
    let query = admin
      .from('leads')
      .select('id, email, first_name, last_name, job_title, company, website, scored_at')
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (leadIds.length > 0) {
      query = query.in('id', leadIds);
    }
    if (!force) {
      query = query.is('scored_at', null);
    }

    const { data: targetLeads, error: qErr } = await query;
    if (qErr) {
      return safeApiError(qErr, { service: 'leads:score', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    if (!targetLeads || targetLeads.length === 0) {
      return NextResponse.json({
        success: true,
        scored: 0,
        message: 'All targeted leads are already scored.',
        results: [],
      });
    }

    const scoredResults = await mapWithConcurrency(targetLeads, 5, async (lead) => {
      const score = await scoreLeadProfile({
        workspaceId: workspace.id,
        email: lead.email,
        firstName: lead.first_name,
        lastName: lead.last_name,
        jobTitle: lead.job_title,
        company: lead.company,
        website: lead.website,
      });

      const scoredAt = new Date().toISOString();
      await admin
        .from('leads')
        .update({
          buyer_role: score.buyer_role,
          icp_fit_score: score.icp_fit_score,
          scored_at: scoredAt,
        })
        .eq('id', lead.id)
        .eq('workspace_id', workspace.id);

      return {
        id: lead.id,
        buyer_role: score.buyer_role,
        icp_fit_score: score.icp_fit_score,
        scored_at: scoredAt,
        model: score.model,
      };
    });

    return NextResponse.json({
      success: true,
      scored: scoredResults.length,
      results: scoredResults,
    });
  } catch (err: any) {
    console.error('POST /api/leads/score error:', err);
    return safeApiError(err, { service: 'leads:score', action: 'handler_error', fallbackMessage: 'Lead scoring failed', request });
  }
}
