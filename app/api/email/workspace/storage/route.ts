import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';

export const dynamic = 'force-dynamic';

/**
 * GET /api/workspace/storage
 * Returns live multi-tenant storage counts (Leads, Campaigns, KB Docs, AI Sessions)
 * and the active retention schedule.
 */
export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);

    const [leadsRes, campaignsRes, kbRes, aiSessionsRes] = await Promise.all([
      supabase
        .from('leads')
        .select('id', { count: 'exact', head: true })
        .eq('workspace_id', workspace.id),
      supabase
        .from('campaigns')
        .select('id', { count: 'exact', head: true })
        .eq('workspace_id', workspace.id),
      supabase
        .from('agent_knowledge_files')
        .select('id, size_bytes')
        .eq('workspace_id', workspace.id),
      supabase
        .from('ai_agent_sessions')
        .select('id', { count: 'exact', head: true })
        .eq('workspace_id', workspace.id),
    ]);

    const kbDocs = kbRes.data || [];
    const kbBytes = kbDocs.reduce((sum: number, row: any) => sum + Number(row.size_bytes || 0), 0);

    return NextResponse.json({
      success: true,
      counts: {
        leads: leadsRes.count || 0,
        campaigns: campaignsRes.count || 0,
        kb_docs: kbDocs.length,
        kb_bytes: kbBytes,
        ai_sessions: aiSessionsRes.count || 0,
      },
      retention_policy: '30d AI & Webhooks · 60d Agent Runs · 90d Raw Logs',
    });
  } catch (err: any) {
    return safeApiError(err, { service: 'workspace:storage', action: 'handler_error', fallbackMessage: 'Failed to load workspace storage stats', request });
  }
}
