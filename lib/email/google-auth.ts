/**
 * Google OAuth Lifecycle, Signed State Binding, Silent Token Refresh,
 * and Automatic `invalid_grant` Recovery Handling.
 */

import crypto from 'crypto';
import { google } from 'googleapis';
import { createAdminClient } from './supabase/admin';
import {
  constantTimeEqual,
  decryptCredentialVault,
  encryptCredentialVault,
  getCurrentKeyVersion,
} from './crypto';
import { getOAuth2Client } from './google';
import { recordAuditLog } from './audit-log';
import { classifyTransportError, sanitizeTransportError } from './transport-resilience';
import { recordConnectionEvent } from './ops-telemetry';
import { evaluateAndNotifyAccountError } from './reply-notifications';

export class GoogleReconnectRequiredError extends Error {
  public readonly accountId: string;
  public readonly code = 'needs_reconnect';

  constructor(accountId: string, message: string) {
    super(message);
    this.name = 'GoogleReconnectRequiredError';
    this.accountId = accountId;
  }
}

export interface SignedOAuthStatePayload {
  userId: string;
  workspaceId: string;
  exp: number;
  nonce: string;
  /** Random per-browser value also stored in an httpOnly cookie; ties the flow to the browser that started it. */
  bind?: string;
}

/** Cookie holding the per-browser binding value checked on the OAuth callback. */
export const OAUTH_BIND_COOKIE = 'email_oauth_bind';

export function newOAuthBindValue(): string {
  return crypto.randomBytes(24).toString('base64url');
}

export function isValidOAuthBindValue(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{24,64}$/.test(value);
}

function getStateSigningSecret(): string {
  const secret =
    process.env.ENCRYPTION_KEY ||
    process.env.CRON_SECRET ||
    process.env.GCP_CLIENT_SECRET;
  if (!secret) {
    throw new Error('Missing server signing secret for OAuth state protection');
  }
  return secret;
}

/**
 * Generates an HMAC-SHA256 signed OAuth `state` parameter tying the consent flow
 * strictly to the initiating authenticated Supabase user & workspace.
 */
export function signOAuthState(
  userId: string,
  workspaceId: string,
  ttlSeconds: number = 900,
  bind?: string
): string {
  const payload: SignedOAuthStatePayload = {
    userId,
    workspaceId,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
    nonce: crypto.randomBytes(12).toString('hex'),
    ...(bind ? { bind } : {}),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getStateSigningSecret())
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sig}`;
}

/**
 * Verifies an HMAC-SHA256 signed OAuth `state` parameter in constant time.
 */
export function verifyOAuthState(
  stateToken: string | null | undefined,
  browserBind?: string | null
): SignedOAuthStatePayload | null {
  if (!stateToken || !stateToken.includes('.')) return null;
  const parts = stateToken.split('.');
  if (parts.length !== 2) return null;

  const [payloadB64, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getStateSigningSecret())
    .update(payloadB64)
    .digest('base64url');

  if (!constantTimeEqual(providedSig, expectedSig)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as SignedOAuthStatePayload;
    if (!parsed.userId || !parsed.workspaceId || !parsed.exp) return null;
    if (Math.floor(Date.now() / 1000) > parsed.exp) return null;
    // Browser binding: when the caller passes the cookie value, the state must carry the same value.
    if (browserBind !== undefined) {
      if (!parsed.bind || !browserBind || !constantTimeEqual(parsed.bind, browserBind)) return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Detects Google OAuth `invalid_grant` errors (revoked token, password change, expired refresh token).
 */
export function isInvalidGrantError(err: any): boolean {
  if (!err) return false;
  return classifyTransportError(err) === 'auth_permanent';
}

/**
 * Marks an OAuth or SMTP/IMAP account as `needs_reconnect` WITHOUT deleting it,
 * halting background sends for that inbox while preserving campaigns and history.
 */
export async function markAccountNeedsReconnect(
  accountId: string,
  reason: string,
  workspaceId?: string | null
): Promise<void> {
  const cleanReason = sanitizeTransportError(reason);
  try {
    const admin = createAdminClient();
    const { data: prior } = await admin
      .from('email_accounts')
      .select('connection_status, updated_at')
      .eq('id', accountId)
      .maybeSingle();

    const { data: updated } = await admin
      .from('email_accounts')
      .update({
        connection_status: 'needs_reconnect',
        status: 'needs_reconnect',
        is_active: false,
        pause_reason: cleanReason,
        last_error: cleanReason,
        updated_at: new Date().toISOString(),
      })
      .eq('id', accountId)
      .select('workspace_id, email')
      .maybeSingle();

    const wsId = workspaceId || updated?.workspace_id;
    if (wsId) {
      await recordAuditLog({
        workspaceId: wsId,
        action: 'email_account.needs_reconnect',
        resourceType: 'email_account',
        resourceId: accountId,
        metadata: {
          email: updated?.email || null,
          pause_reason: cleanReason,
        },
      });
      await recordConnectionEvent({
        workspaceId: wsId,
        channel: 'email',
        provider: null,
        accountId,
        eventType: 'needs_reconnect',
        errorCode: 'NEEDS_RECONNECT',
        errorMessage: cleanReason,
      });
      await evaluateAndNotifyAccountError({
        workspaceId: wsId,
        accountId,
        accountEmail: updated?.email || null,
        reason: cleanReason,
        previousConnectionStatus: prior?.connection_status || null,
        lastConnectedAt: prior?.connection_status === 'connected' ? prior?.updated_at || null : null,
      });
    }
  } catch (dbErr) {
    console.error(`[google-auth] failed to mark account ${accountId} needs_reconnect:`, dbErr);
  }
}

export interface FreshTokenResult {
  accessToken: string;
  refreshToken: string;
  expiryDate: number | null;
  refreshed: boolean;
}

/**
 * Ensures the Google OAuth account has a valid, non-expiring access_token.
 * If expiring within 5 minutes (or missing), silently refreshes using the AES-256-GCM encrypted
 * refresh_token, re-encrypts the updated vault, and persists token_expires_at in Supabase.
 *
 * On `invalid_grant`, transitions the account to `connection_status = 'needs_reconnect'`
 * without deleting it and throws `GoogleReconnectRequiredError`.
 */
export async function ensureFreshGoogleAccessToken(
  accountRow: any,
  oauthClientOrOpts?:
    | any
    | {
        oauthClientOverride?: any;
        forceRefresh?: boolean;
      }
): Promise<FreshTokenResult> {
  const opts =
    oauthClientOrOpts &&
    (typeof oauthClientOrOpts.forceRefresh === 'boolean' || 'oauthClientOverride' in oauthClientOrOpts)
      ? (oauthClientOrOpts as { oauthClientOverride?: any; forceRefresh?: boolean })
      : { oauthClientOverride: oauthClientOrOpts, forceRefresh: false };
  const oauthClientOverride = opts.oauthClientOverride;
  const forceRefresh = Boolean(opts.forceRefresh);
  const keyVersion = accountRow.key_version || 1;
  let vault: any = {};

  try {
    vault = decryptCredentialVault(accountRow.credentials_encrypted, keyVersion);
  } catch (decryptErr: any) {
    await markAccountNeedsReconnect(
      accountRow.id,
      'Stored credentials could not be decrypted. Please reconnect account.',
      accountRow.workspace_id
    );
    throw new GoogleReconnectRequiredError(accountRow.id, decryptErr?.message || 'Credential decryption failed');
  }

  const refreshToken = vault.refresh_token || '';
  const accessToken = vault.access_token || '';
  const expiresAtMs = accountRow.token_expires_at
    ? new Date(accountRow.token_expires_at).getTime()
    : typeof vault.expiry_date === 'number'
    ? vault.expiry_date
    : 0;

  if (!refreshToken) {
    const msg = 'Missing Google refresh_token. Please reconnect using Google OAuth.';
    await markAccountNeedsReconnect(accountRow.id, msg, accountRow.workspace_id);
    throw new GoogleReconnectRequiredError(accountRow.id, msg);
  }

  const FIVE_MINUTES_MS = 5 * 60 * 1000;
  const needsRefresh =
    forceRefresh || !accessToken || !expiresAtMs || expiresAtMs - Date.now() <= FIVE_MINUTES_MS;

  if (!needsRefresh) {
    return {
      accessToken,
      refreshToken,
      expiryDate: expiresAtMs || null,
      refreshed: false,
    };
  }

  const oauth2Client = oauthClientOverride || getOAuth2Client();
  oauth2Client.setCredentials({
    refresh_token: refreshToken,
    access_token: accessToken || undefined,
    expiry_date: expiresAtMs || undefined,
  });

  try {
    const refreshRes = await oauth2Client.refreshAccessToken();
    const creds = refreshRes.credentials || {};
    const newAccessToken = creds.access_token;
    const newRefreshToken = creds.refresh_token || refreshToken;
    const newExpiryDate = creds.expiry_date || Date.now() + 3500 * 1000;

    if (!newAccessToken) {
      throw new Error('Google OAuth refresh returned empty access_token');
    }

    const nextKeyVersion = getCurrentKeyVersion();
    const scopeStr = typeof (creds.scope || vault.scope) === 'string' ? (creds.scope || vault.scope) : '';
    const scopeList = scopeStr
      ? scopeStr
          .split(/\s+/)
          .map((s: string) => s.trim())
          .filter(Boolean)
      : null;
    const updatedVault = {
      ...vault,
      access_token: newAccessToken,
      refresh_token: newRefreshToken,
      expiry_date: newExpiryDate,
      scope: creds.scope || vault.scope || null,
    };

    const encryptedVault = encryptCredentialVault(updatedVault, nextKeyVersion);
    const admin = createAdminClient();
    await admin
      .from('email_accounts')
      .update({
        credentials_encrypted: encryptedVault,
        key_version: nextKeyVersion,
        token_expires_at: new Date(newExpiryDate).toISOString(),
        ...(scopeList ? { oauth_scopes: scopeList } : {}),
        connection_status: 'connected',
        status: 'connected',
        pause_reason: null,
        last_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', accountRow.id);

    return {
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
      expiryDate: newExpiryDate,
      refreshed: true,
    };
  } catch (refreshErr: any) {
    if (isInvalidGrantError(refreshErr)) {
      const reason =
        'Google OAuth authorization revoked or expired (invalid_grant). Click Reconnect to re-authorize.';
      if (accountRow.workspace_id) {
        await recordConnectionEvent({
          workspaceId: accountRow.workspace_id,
          channel: 'email',
          provider: accountRow.provider || 'google_oauth',
          accountId: accountRow.id,
          eventType: 'auth_revoked',
          errorCode: 'invalid_grant',
          errorMessage: reason,
        });
      }
      await markAccountNeedsReconnect(accountRow.id, reason, accountRow.workspace_id);
      throw new GoogleReconnectRequiredError(accountRow.id, reason);
    }
    if (accountRow.workspace_id) {
      await recordConnectionEvent({
        workspaceId: accountRow.workspace_id,
        channel: 'email',
        provider: accountRow.provider || 'google_oauth',
        accountId: accountRow.id,
        eventType: 'token_refresh_failed',
        errorCode: String(refreshErr?.code || refreshErr?.status || 'REFRESH_FAILED'),
        errorMessage: refreshErr?.message || 'Google OAuth token refresh failed',
      });
    }
    throw refreshErr;
  }
}

/**
 * Returns an authenticated `gmail` v1 client guaranteed to hold a fresh access_token.
 */
export async function getFreshGmailClientForAccount(accountRow: any) {
  const { accessToken, refreshToken, expiryDate } = await ensureFreshGoogleAccessToken(accountRow);
  const oauth2Client = getOAuth2Client();
  oauth2Client.setCredentials({
    access_token: accessToken,
    refresh_token: refreshToken,
    expiry_date: expiryDate || undefined,
  });

  const gmail = google.gmail({ version: 'v1', auth: oauth2Client });
  return { gmail, oauth2Client, accessToken, refreshToken, expiryDate };
}
