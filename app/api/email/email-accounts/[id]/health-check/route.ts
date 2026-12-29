import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { SAFE_EMAIL_ACCOUNT_COLUMNS } from '@/lib/email/safe-account-columns';
import { checkSenderDomainHealth, classifyDomainMx } from '@/lib/email/deliverability';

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

    const workspace = await getActiveWorkspace(supabase, user, request);

    // 1. Fetch account ensuring workspace tenant isolation
    const { data: account, error: accErr } = await supabase
      .from('email_accounts')
      .select('id, email, provider, dkim_selector')
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (accErr || !account) {
      return NextResponse.json(
        { success: false, error: 'Email account not found' },
        { status: 404 }
      );
    }

    const domain = (account.email.split('@')[1] || '').toLowerCase().trim();

    // 2. Run parallel MX classification and SPF/DKIM/DMARC health check
    const [mxResult, dnsHealth] = await Promise.all([
      classifyDomainMx(domain),
      checkSenderDomainHealth(account.email, account.dkim_selector),
    ]);

    const espType =
      account.provider === 'google_oauth'
        ? 'google'
        : account.provider === 'microsoft_oauth'
        ? 'microsoft'
        : mxResult.esp_type || 'other';

    // 3. Persist health state into Supabase email_accounts
    const { data: updatedAccount, error: updateErr } = await supabase
      .from('email_accounts')
      .update({
        esp_type: espType,
        dns_health: dnsHealth,
        updated_at: new Date().toISOString(),
      })
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .select(SAFE_EMAIL_ACCOUNT_COLUMNS)
      .single();

    if (updateErr) {
      return safeApiError(updateErr, { service: 'email-accounts:[id]:health-check', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    return NextResponse.json({
      success: true,
      account: updatedAccount,
      dns_health: dnsHealth,
      esp_type: espType,
    });
  } catch (error: any) {
    const wsResponse = handleWorkspaceError(error);
    if (wsResponse) return wsResponse;
    console.error('POST /api/email-accounts/[id]/health-check error:', error);
    return safeApiError(error, { service: 'email-accounts:[id]:health-check', action: 'handler_error', fallbackMessage: 'Failed to check domain health', request });
  }
}
