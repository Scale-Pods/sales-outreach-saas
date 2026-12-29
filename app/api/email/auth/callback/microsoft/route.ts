import { NextRequest, NextResponse } from 'next/server';
import { getAppOrigin } from '@/lib/email/app-url';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { decryptCredentialVault, encryptCredentialVault, getCurrentKeyVersion } from '@/lib/email/crypto';
import { OAUTH_BIND_COOKIE, verifyOAuthState } from '@/lib/email/google-auth';
import { checkCanAddEmailAccount } from '@/lib/email/quotas';
import { getNewAccountSyncScopeDefault } from '@/lib/email/agent-audience';
import {
  MICROSOFT_PERSONAL_DEFAULT_DAILY_LIMIT,
  MICROSOFT_PROVIDER,
  MICROSOFT_WORK_DEFAULT_DAILY_LIMIT,
  exchangeMicrosoftCode,
  microsoftHostsFor,
  type MicrosoftVault,
} from '@/lib/email/microsoft';

export const dynamic = 'force-dynamic';

function errorRedirect(origin: string, message: string) {
  return NextResponse.redirect(
    new URL(`/?auth_status=error&message=${encodeURIComponent(message)}`, origin)
  );
}

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const code = searchParams.get('code');
  const error = searchParams.get('error');
  const stateParam = searchParams.get('state');
  const origin = getAppOrigin(request);

  if (error) {
    // Microsoft sends error=access_denied when the person cancels or declines consent.
    const desc = (searchParams.get('error_description') || '').split(/\r?\n/)[0].slice(0, 200);
    console.error('Microsoft OAuth returned error:', error, desc);
    return errorRedirect(
      origin,
      error === 'access_denied'
        ? 'Microsoft sign-in was cancelled or permission was not granted.'
        : `Microsoft sign-in failed: ${error}`
    );
  }
  if (!code) return errorRedirect(origin, 'No authorization code provided');

  try {
    // Only a signed state started in this same browser can attach an inbox (no session fallback).
    const browserBind = request.cookies.get(OAUTH_BIND_COOKIE)?.value ?? null;
    const verifiedState = verifyOAuthState(stateParam, browserBind);
    const targetUserId = verifiedState?.userId ?? null;
    const targetWorkspaceId = verifiedState?.workspaceId ?? null;
    if (!targetUserId || !targetWorkspaceId) {
      return errorRedirect(
        origin,
        'This Microsoft connect link has expired or was started in another browser. Please start the connection again from Email Accounts.'
      );
    }

    try {
      const { user } = await getSessionUser(request);
      if (user && user.id !== targetUserId) {
        return errorRedirect(
          origin,
          'You are signed in as a different user than the one who started this connection. Please try again.'
        );
      }
    } catch (_) {}

    const { tokens, identity } = await exchangeMicrosoftCode(code, request);
    const cleanEmail = identity.email;
    const admin = createAdminClient();

    const { data: existingRow } = await admin
      .from('email_accounts')
      .select('id, provider, credentials_encrypted, key_version')
      .eq('workspace_id', targetWorkspaceId)
      .eq('email', cleanEmail)
      .maybeSingle();

    if (!existingRow) {
      await checkCanAddEmailAccount(targetWorkspaceId);
    }

    // Keep an earlier refresh token and the remembered send route when reconnecting.
    let previous: Partial<MicrosoftVault> = {};
    if (existingRow?.credentials_encrypted && existingRow.provider === MICROSOFT_PROVIDER) {
      try {
        previous = decryptCredentialVault<MicrosoftVault>(existingRow.credentials_encrypted, existingRow.key_version || 1);
      } catch (_) {}
    }
    const refreshToken = tokens.refresh_token || previous.refresh_token || '';
    if (!refreshToken) {
      throw new Error('Microsoft did not return a refresh token. Please try connecting again.');
    }

    const expiryDate = Date.now() + Math.max(60, Number(tokens.expires_in || 3600) - 60) * 1000;
    const vault: MicrosoftVault = {
      refresh_token: refreshToken,
      access_token: tokens.access_token,
      expiry_date: expiryDate,
      scope: tokens.scope || null,
      tenant_id: identity.tenantId,
      account_kind: identity.accountKind,
      ...(previous.send_transport ? { send_transport: previous.send_transport } : {}),
    };
    const keyVersion = getCurrentKeyVersion();
    const encryptedVault = encryptCredentialVault(vault as any, keyVersion);
    const hosts = microsoftHostsFor(identity.accountKind);
    const scopeList = tokens.scope ? tokens.scope.split(/\s+/).filter(Boolean) : null;
    const nowIso = new Date().toISOString();

    const basePayload: Record<string, unknown> = {
      workspace_id: targetWorkspaceId,
      user_id: targetUserId,
      email: cleanEmail,
      display_name: identity.name || cleanEmail.split('@')[0],
      provider: MICROSOFT_PROVIDER,
      esp_type: 'microsoft',
      smtp_host: hosts.smtpHost,
      smtp_port: hosts.smtpPort,
      imap_host: hosts.imapHost,
      imap_port: hosts.imapPort,
      imap_enabled: true,
      credentials_encrypted: encryptedVault,
      key_version: keyVersion,
      token_expires_at: new Date(expiryDate).toISOString(),
      ...(scopeList ? { oauth_scopes: scopeList } : {}),
      connection_status: 'connected',
      status: 'connected',
      is_active: true,
      pause_reason: null,
      last_error: null,
      updated_at: nowIso,
    };

    // New inboxes start with a low daily limit and the slow ramp on: Microsoft keeps new
    // accounts on a low quota and blocks ones that send bulk mail straight away.
    const newInboxExtras: Record<string, unknown> = {
      daily_send_limit:
        identity.accountKind === 'personal' ? MICROSOFT_PERSONAL_DEFAULT_DAILY_LIMIT : MICROSOFT_WORK_DEFAULT_DAILY_LIMIT,
      slow_ramp_enabled: true,
      slow_ramp_started_at: nowIso,
      sync_scope: getNewAccountSyncScopeDefault(),
    };

    let { data: savedRow, error: upsertErr } = await admin
      .from('email_accounts')
      .upsert(existingRow ? basePayload : { ...basePayload, ...newInboxExtras }, { onConflict: 'workspace_id,email' })
      .select('id, email')
      .single();

    if (upsertErr && (upsertErr.code === '42703' || upsertErr.code === 'PGRST204')) {
      // An optional column is missing on this database: save the core fields only.
      const retry = await admin
        .from('email_accounts')
        .upsert(
          existingRow ? basePayload : { ...basePayload, daily_send_limit: newInboxExtras.daily_send_limit },
          { onConflict: 'workspace_id,email' }
        )
        .select('id, email')
        .single();
      savedRow = retry.data;
      upsertErr = retry.error;
    }

    if (upsertErr && upsertErr.code === '23514') {
      throw new Error(
        'The database does not accept Microsoft inboxes yet. Run migration 077_microsoft_inboxes.sql, then connect again.'
      );
    }
    if (upsertErr || !savedRow) {
      throw new Error(`Failed to save the connected Microsoft inbox: ${upsertErr?.message || 'Unknown error'}`);
    }

    return NextResponse.redirect(
      new URL(
        `/?auth_status=success&email=${encodeURIComponent(savedRow.email)}&account_id=${encodeURIComponent(savedRow.id)}`,
        origin
      )
    );
  } catch (err: any) {
    console.error('Error in Microsoft OAuth callback:', err?.message || err);
    return errorRedirect(origin, err?.message || 'Failed to complete the Microsoft connection');
  }
}
