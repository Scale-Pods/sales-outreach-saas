import { NextRequest, NextResponse } from 'next/server';
import { exchangeCodeForTokens } from '@/lib/email/google';
import { getAppOrigin } from '@/lib/email/app-url';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import {
  decryptCredentialVault,
  encryptCredentialVault,
  getCurrentKeyVersion,
} from '@/lib/email/crypto';
import { OAUTH_BIND_COOKIE, verifyOAuthState } from '@/lib/email/google-auth';
import { checkCanAddEmailAccount } from '@/lib/email/quotas';
import { getNewAccountSyncScopeDefault } from '@/lib/email/agent-audience';
import { newInboxRampDefaults } from '@/lib/email/send-ramp';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const code = searchParams.get('code');
  const error = searchParams.get('error');
  const stateParam = searchParams.get('state');

  const origin = getAppOrigin(request);

  if (error) {
    console.error('OAuth authorization returned error:', error);
    return NextResponse.redirect(
      new URL(`/?auth_status=error&message=${encodeURIComponent(error)}`, origin)
    );
  }

  if (!code) {
    return NextResponse.redirect(
      new URL('/?auth_status=error&message=No+authorization+code+provided', origin)
    );
  }

  try {
    // 1. Resolve target userId and workspaceId ONLY from a signed state that was
    //    started in this same browser (cookie binding). No session fallback: a callback
    //    link crafted elsewhere must never attach someone else's mailbox to this workspace.
    const browserBind = request.cookies.get(OAUTH_BIND_COOKIE)?.value ?? null;
    const verifiedState = verifyOAuthState(stateParam, browserBind);
    const targetUserId: string | null = verifiedState?.userId ?? null;
    const targetWorkspaceId: string | null = verifiedState?.workspaceId ?? null;

    if (!targetUserId || !targetWorkspaceId) {
      return NextResponse.redirect(
        new URL(
          '/?auth_status=error&message=' +
            encodeURIComponent('This Google connect link has expired or was started in another browser. Please start the connection again from Email Accounts.'),
          origin
        )
      );
    }

    // The signed-in session (if any) must be the same user who started the flow.
    try {
      const { user } = await getSessionUser(request);
      if (user && user.id !== targetUserId) {
        return NextResponse.redirect(
          new URL(
            '/?auth_status=error&message=' +
              encodeURIComponent('You are signed in as a different user than the one who started this connection. Please try again.'),
            origin
          )
        );
      }
    } catch (_) {}

    // 2. Exchange authorization code for OAuth tokens & profile
    const { tokens, profile } = await exchangeCodeForTokens(code, request);

    if (!profile.email) {
      throw new Error('Could not retrieve user email from Google Profile.');
    }

    const cleanEmail = profile.email.trim().toLowerCase();
    const admin = createAdminClient();

    // 3. Check if account already exists in workspace (supports seamless reconnect without tripping quota limit)
    const { data: existingRow } = await admin
      .from('email_accounts')
      .select('id, credentials_encrypted, key_version')
      .eq('workspace_id', targetWorkspaceId)
      .eq('email', cleanEmail)
      .maybeSingle();

    if (!existingRow) {
      await checkCanAddEmailAccount(targetWorkspaceId);
    }

    // Preserve previous refresh_token if Google ever omits it on subsequent re-consents
    let existingRefreshToken = '';
    if (existingRow?.credentials_encrypted) {
      try {
        const oldVault = decryptCredentialVault(
          existingRow.credentials_encrypted,
          existingRow.key_version || 1
        );
        existingRefreshToken = oldVault.refresh_token || '';
      } catch (_) {}
    }

    const finalRefreshToken = tokens.refresh_token || existingRefreshToken;
    if (!finalRefreshToken) {
      throw new Error('Google did not return an offline refresh_token. Please remove app access in myaccount.google.com/permissions and reconnect.');
    }

    const keyVersion = getCurrentKeyVersion();
    const encryptedVault = encryptCredentialVault(
      {
        access_token: tokens.access_token || '',
        refresh_token: finalRefreshToken,
        expiry_date: tokens.expiry_date || Date.now() + 3500 * 1000,
        scope: tokens.scope || null,
      },
      keyVersion
    );

    const scopeList = typeof tokens.scope === 'string' && tokens.scope.trim()
      ? tokens.scope.trim().split(/\s+/).filter(Boolean)
      : null;

    const tokenExpiresAt = tokens.expiry_date
      ? new Date(tokens.expiry_date).toISOString()
      : new Date(Date.now() + 3500 * 1000).toISOString();

    const { data: existingAccount } = await admin
      .from('email_accounts')
      .select('id')
      .eq('workspace_id', targetWorkspaceId)
      .eq('email', cleanEmail)
      .maybeSingle();

    const baseAccountPayload = {
      workspace_id: targetWorkspaceId,
      user_id: targetUserId,
      email: cleanEmail,
      display_name: profile.name || cleanEmail.split('@')[0],
      provider: 'google_oauth',
      esp_type: 'google',
      imap_enabled: true,
      credentials_encrypted: encryptedVault,
      key_version: keyVersion,
      token_expires_at: tokenExpiresAt,
      ...(scopeList ? { oauth_scopes: scopeList } : {}),
      connection_status: 'connected',
      status: 'connected',
      is_active: true,
      last_error: null,
      updated_at: new Date().toISOString(),
    };

    let { data: savedRow, error: upsertErr } = await admin
      .from('email_accounts')
      .upsert(
        existingAccount
          ? baseAccountPayload
          : ({
              ...baseAccountPayload,
              sync_scope: getNewAccountSyncScopeDefault(),
              ...newInboxRampDefaults(),
            } as any),
        { onConflict: 'workspace_id,email' }
      )
      .select('id, email')
      .single();

    if (
      upsertErr &&
      (upsertErr.code === '42703' || upsertErr.code === 'PGRST204' || /sync_scope/i.test(upsertErr.message || ''))
    ) {
      const retry = await admin
        .from('email_accounts')
        .upsert(baseAccountPayload, { onConflict: 'workspace_id,email' })
        .select('id, email')
        .single();
      savedRow = retry.data;
      upsertErr = retry.error;
    }

    if (upsertErr || !savedRow) {
      throw new Error(`Failed to persist connected Google inbox: ${upsertErr?.message || 'Unknown error'}`);
    }

    console.log(`Successfully persisted Google OAuth account to Supabase: ${savedRow.email}`);

    return NextResponse.redirect(
      new URL(
        `/?auth_status=success&email=${encodeURIComponent(savedRow.email)}&account_id=${encodeURIComponent(savedRow.id)}`,
        origin
      )
    );
  } catch (err: any) {
    console.error('Error in Google OAuth callback:', err);
    const message = err?.message || 'Failed to complete Google OAuth authentication';
    return NextResponse.redirect(
      new URL(`/?auth_status=error&message=${encodeURIComponent(message)}`, origin)
    );
  }
}
