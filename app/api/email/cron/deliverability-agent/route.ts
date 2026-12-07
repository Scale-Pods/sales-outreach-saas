import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { runDeliverabilityCycle } from '@/lib/email/deliverability-agent';
import { isAuthorizedCronRequest } from '@/lib/email/cron-auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  try {
    if (!isAuthorizedCronRequest(request)) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const admin = createAdminClient();
    const { data: activeAgents, error } = await admin
      .from('workspace_agents')
      .select('id, workspace_id')
      .eq('agent_type', 'deliverability_agent')
      .eq('status', 'active');

    if (error) {
      return safeApiError(error, { service: 'cron:deliverability-agent', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    const results: Array<{ workspaceId: string; agentId: string; healthScore?: number; error?: string }> = [];
    for (const ag of activeAgents || []) {
      try {
        const res = await runDeliverabilityCycle(ag.workspace_id, ag.id);
        results.push({
          workspaceId: ag.workspace_id,
          agentId: ag.id,
          healthScore: res.cycle.health_score,
        });
      } catch (err: any) {
        results.push({
          workspaceId: ag.workspace_id,
          agentId: ag.id,
          error: err?.message || 'Cycle failed',
        });
      }
    }

    return NextResponse.json({
      success: true,
      processed: results.length,
      results,
    });
  } catch (err: any) {
    console.error('POST /api/cron/deliverability-agent error:', err);
    return safeApiError(err, { service: 'cron:deliverability-agent', action: 'handler_error', fallbackMessage: 'Deliverability cron failed', request });
  }
}
