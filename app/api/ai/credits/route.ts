import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { safeApiError } from '@/lib/email/security';
import { CreditSystemUnavailableError, getWorkspaceCreditBalance } from '@/lib/ai/core/credits';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const creditState = await getWorkspaceCreditBalance(workspace.id);

    let recentLedger: any[] = [];
    try {
      const admin = createAdminClient();
      const { data } = await admin
        .from('ai_credit_ledger')
        .select(
          'id, conversation_id, message_id, tier, status, reserved_amount, credits_delta, input_tokens, cached_input_tokens, output_tokens, reasoning_tokens, tool_summary, model, created_at, settled_at'
        )
        .eq('workspace_id', workspace.id)
        .order('created_at', { ascending: false })
        .limit(20);
      recentLedger = data || [];
    } catch {
      // Balance already succeeded via fallback in non-prod; keep ledger empty
    }

    return NextResponse.json({
      ok: true,
      credits: creditState,
      recent_ledger: recentLedger,
    });
  } catch (err) {
    if (err instanceof CreditSystemUnavailableError) {
      return NextResponse.json(
        { ok: false, code: err.code, error: err.message },
        { status: err.status }
      );
    }
    const wsRes = handleWorkspaceError(err);
    if (wsRes) return wsRes;
    return safeApiError(err, {
      service: 'ai_credits',
      action: 'get_balance',
      fallbackMessage: 'Failed to load AI credit balance',
      request,
    });
  }
}
