import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { ensureWorkspaceWallet } from '@/lib/email/credits';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);
    const wallet = await ensureWorkspaceWallet(workspace.id);

    const { data: transactions } = await supabase
      .from('credit_transactions')
      .select('*')
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: false })
      .limit(20);

    return NextResponse.json({
      success: true,
      wallet,
      transactions: transactions || [],
    });
  } catch (err: any) {
    console.error('GET /api/credits error:', err);
    return safeApiError(err, { service: 'credits', action: 'handler_error', fallbackMessage: 'Failed loading credit wallet', request });
  }
}
