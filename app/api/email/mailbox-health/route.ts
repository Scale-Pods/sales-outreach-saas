import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { buildInternalAccountRecord } from '@/lib/email/supabase-dispatch';
import { ensureFreshGoogleAccessToken, isInvalidGrantError, markAccountNeedsReconnect } from '@/lib/email/google-auth';
import { getMailboxProfile } from '@/lib/email/google';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);
    const accountId = request.nextUrl.searchParams.get('accountId');

    let query = supabase
      .from('email_accounts')
      .select('*')
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: false });

    if (accountId && accountId !== 'all') {
      query = query.eq('id', accountId);
    }

    const { data: accounts, error } = await query;
    if (error) {
      return safeApiError(error, { service: 'mailbox-health', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    const profiles = await Promise.all(
      (accounts || []).map(async (acc: any) => {
        if (acc.provider === 'google_oauth' && acc.is_active && acc.connection_status !== 'needs_reconnect') {
          try {
            const internalAcc = buildInternalAccountRecord(acc);
            const fresh = await ensureFreshGoogleAccessToken(acc);
            internalAcc.access_token = fresh.accessToken;
            internalAcc.refresh_token = fresh.refreshToken;
            internalAcc.token_expiry = fresh.expiryDate;

            const prof = await getMailboxProfile({ account: internalAcc });
            return {
              accountId: acc.id,
              email: acc.email,
              provider: acc.provider,
              connection_status: acc.connection_status,
              ...prof,
            };
          } catch (err: any) {
            if (isInvalidGrantError(err)) {
              await markAccountNeedsReconnect(acc.id, 'OAuth access revoked or expired (invalid_grant).');
            }
            return {
              accountId: acc.id,
              email: acc.email,
              provider: acc.provider,
              connection_status: 'needs_reconnect',
              emailAddress: acc.email,
              messagesTotal: 0,
              threadsTotal: 0,
              dailyLimitEstimate: acc.daily_send_limit || 30,
              sendAsAliases: [acc.email],
              error: err?.message || 'Unable to inspect Google mailbox',
            };
          }
        }

        // Non-OAuth or paused account summary from Supabase
        return {
          accountId: acc.id,
          email: acc.email,
          provider: acc.provider,
          connection_status: acc.connection_status,
          emailAddress: acc.email,
          messagesTotal: 0,
          threadsTotal: 0,
          dailyLimitEstimate: acc.daily_send_limit || 30,
          sendAsAliases: [acc.email],
        };
      })
    );

    if (accountId && accountId !== 'all') {
      if (profiles.length === 0) {
        return NextResponse.json({ success: false, error: 'Account not found' }, { status: 404 });
      }
      return NextResponse.json({ success: true, profile: profiles[0] });
    }

    return NextResponse.json({ success: true, profiles });
  } catch (err: any) {
    console.error('Failed to get mailbox health:', err);
    return safeApiError(err, { service: 'mailbox-health', action: 'handler_error', fallbackMessage: 'Failed to inspect mailbox health', request });
  }
}
