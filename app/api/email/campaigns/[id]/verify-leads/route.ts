import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, requireWorkspaceRole } from '@/lib/email/workspace';
import { verifyEmailAddress } from '@/lib/email/deliverability';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);

    const roleGuard = await requireWorkspaceRole(supabase, workspace, user.id, ['owner', 'admin'], 'Verifying campaign leads (uses credits)');

    if (!roleGuard.authorized) return roleGuard.response;

    // 1. Verify campaign ownership
    const { data: campaign, error: cErr } = await supabase
      .from('campaigns')
      .select('id, name')
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (cErr || !campaign) {
      return NextResponse.json(
        { success: false, error: cErr?.message || 'Campaign not found' },
        { status: 404 }
      );
    }

    // 2. Fetch up to 100 enrolled leads for this campaign
    const { data: enrolled, error: clErr } = await supabase
      .from('campaign_leads')
      .select('id, lead_id, leads(id, email, verification_status, esp_type)')
      .eq('campaign_id', params.id)
      .eq('workspace_id', workspace.id)
      .limit(100);

    if (clErr) {
      return safeApiError(clErr, { service: 'campaigns:[id]:verify-leads', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    // Collect unique unverified leads
    const unverifiedLeadsMap = new Map<string, { id: string; email: string }>();
    for (const row of enrolled || []) {
      const rawLead = (row.leads as any) || {};
      if (rawLead.id && rawLead.email && (!rawLead.verification_status || rawLead.verification_status === 'unverified')) {
        unverifiedLeadsMap.set(rawLead.id, { id: rawLead.id, email: rawLead.email });
      }
    }

    const targetLeads = Array.from(unverifiedLeadsMap.values());
    if (targetLeads.length === 0) {
      return NextResponse.json({
        success: true,
        message: 'All enrolled leads in this campaign are already verified.',
        verified_count: 0,
        summary: { valid: 0, invalid: 0, disposable: 0 },
      });
    }

    // 3. Batch verify with bounded concurrency of 10
    const CONCURRENCY = 10;
    const summary = { valid: 0, invalid: 0, disposable: 0 };
    const verificationResults: Array<{ id: string; email: string; status: string; esp_type: string }> = [];

    for (let i = 0; i < targetLeads.length; i += CONCURRENCY) {
      const chunk = targetLeads.slice(i, i + CONCURRENCY);
      await Promise.all(
        chunk.map(async (lead) => {
          const res = await verifyEmailAddress(lead.email);
          summary[res.verification_status === 'valid' ? 'valid' : res.verification_status === 'disposable' ? 'disposable' : 'invalid']++;

          // Update lead in Supabase
          const nowIso = new Date().toISOString();
          await supabase
            .from('leads')
            .update({
              verification_status: res.verification_status,
              esp_type: res.esp_type,
              verified_at: nowIso,
            })
            .eq('id', lead.id)
            .eq('workspace_id', workspace.id);

          verificationResults.push({
            id: lead.id,
            email: lead.email,
            status: res.verification_status,
            esp_type: res.esp_type,
          });
        })
      );
    }

    return NextResponse.json({
      success: true,
      processed: verificationResults.length,
      verified_count: verificationResults.length,
      valid: summary.valid,
      invalid: summary.invalid,
      disposable: summary.disposable,
      summary,
      results: verificationResults,
    });
  } catch (error: any) {
    console.error('POST /api/campaigns/[id]/verify-leads error:', error);
    return safeApiError(error, { service: 'campaigns:[id]:verify-leads', action: 'handler_error', fallbackMessage: 'Failed to batch verify leads', request });
  }
}
