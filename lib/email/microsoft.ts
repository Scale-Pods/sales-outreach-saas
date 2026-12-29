/**
 * Microsoft (Outlook.com / Hotmail / Microsoft 365) inbox connection.
 *
 * Sign-in: Microsoft identity platform v2 authorization code flow with offline_access,
 * so a refresh token is stored (encrypted in the credential vault, like every other inbox).
 *
 * Sending: SMTP with XOAUTH2 (smtp-mail.outlook.com for personal accounts,
 * smtp.office365.com for work accounts). Microsoft turns SMTP sign-in off on many new
 * personal accounts ("SmtpClientAuthentication is disabled for the Mailbox"); when that
 * happens the send falls back to Microsoft Graph sendMail with the same MIME message
 * (our own Message-ID, threading and List-Unsubscribe headers), and the inbox remembers
 * to use Graph from then on.
 *
 * Replies: IMAP with XOAUTH2 (outlook.office365.com:993), through the existing IMAP
 * reply sync, so cursors, threading and classification work the same as other inboxes.
 *
 * One refresh token serves both resources: the Outlook resource (IMAP + SMTP scopes)
 * and Microsoft Graph (Mail.Send). Each has its own short-lived access token.
 */

import nodemailer from 'nodemailer';
import { htmlToPlainText } from './html-to-text';
import type { OutgoingAttachment } from './mail-extras';
import type { OriginRequestLike } from './app-url';
import { getAppOrigin } from './app-url';
import { createAdminClient } from './supabase/admin';
import {
  decryptCredentialVault,
  encryptCredentialVault,
  getCurrentKeyVersion,
} from './crypto';
import { markAccountNeedsReconnect } from './google-auth';
import { recordConnectionEvent } from './ops-telemetry';
import { sendEmailViaSmtp } from './smtp-imap';
import type { InternalAccountRecord } from './types';

export const MICROSOFT_PROVIDER = 'microsoft_oauth';

/** Tenant id Microsoft uses for every personal (Outlook.com / Hotmail / Live) account. */
export const MSA_CONSUMER_TENANT_ID = '9188040d-6c67-4c5b-b112-36a304b66dad';

export const OUTLOOK_SCOPES = [
  'https://outlook.office.com/IMAP.AccessAsUser.All',
  'https://outlook.office.com/SMTP.Send',
];
export const GRAPH_SCOPES = ['https://graph.microsoft.com/Mail.Send'];
const BASE_SCOPES = ['offline_access', 'openid', 'email', 'profile'];

export const MICROSOFT_HOSTS = {
  personal: { smtpHost: 'smtp-mail.outlook.com', smtpPort: 587, imapHost: 'outlook.office365.com', imapPort: 993 },
  work: { smtpHost: 'smtp.office365.com', smtpPort: 587, imapHost: 'outlook.office365.com', imapPort: 993 },
} as const;

/**
 * Safe starting limits for a newly connected personal Outlook.com inbox. Microsoft does not
 * publish exact limits for free accounts, keeps new accounts on a low quota for a while,
 * and blocks accounts that send bulk mail to people they never wrote to before.
 */
export const MICROSOFT_PERSONAL_DEFAULT_DAILY_LIMIT = 20;
export const MICROSOFT_WORK_DEFAULT_DAILY_LIMIT = 30;

export class MicrosoftReconnectRequiredError extends Error {
  public readonly accountId: string;
  public readonly code = 'needs_reconnect';

  constructor(accountId: string, message: string) {
    super(message);
    this.name = 'MicrosoftReconnectRequiredError';
    this.accountId = accountId;
  }
}

export interface MicrosoftOAuthConfig {
  clientId: string;
  clientSecret: string;
  tenant: string;
  redirectUri: string;
}

export function isMicrosoftOAuthConfigured(): boolean {
  return Boolean(process.env.MICROSOFT_CLIENT_ID?.trim() && process.env.MICROSOFT_CLIENT_SECRET?.trim());
}

export function resolveMicrosoftRedirectUri(req?: OriginRequestLike): string {
  const explicit = process.env.MICROSOFT_REDIRECT_URI?.trim();
  if (explicit) return explicit;
  return `${getAppOrigin(req)}/api/email/auth/callback/microsoft`;
}

function resolveTenant(): string {
  const raw = (process.env.MICROSOFT_TENANT || 'common').trim();
  // Only the documented multi-tenant aliases or a GUID / domain name; never a path.
  if (/^(common|consumers|organizations)$/i.test(raw)) return raw.toLowerCase();
  if (/^[A-Za-z0-9.-]{3,253}$/.test(raw)) return raw;
  return 'common';
}

export function getMicrosoftOAuthConfig(req?: OriginRequestLike): MicrosoftOAuthConfig {
  const clientId = process.env.MICROSOFT_CLIENT_ID?.trim() || '';
  const clientSecret = process.env.MICROSOFT_CLIENT_SECRET?.trim() || '';
  if (!clientId || !clientSecret) {
    throw new Error('MICROSOFT_CLIENT_ID or MICROSOFT_CLIENT_SECRET is missing from environment variables.');
  }
  return { clientId, clientSecret, tenant: resolveTenant(), redirectUri: resolveMicrosoftRedirectUri(req) };
}

function tokenEndpoint(tenant: string): string {
  return `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`;
}

export function generateMicrosoftAuthUrl(state: string, req?: OriginRequestLike, opts?: { loginHint?: string | null }): string {
  const cfg = getMicrosoftOAuthConfig(req);
  const url = new URL(`https://login.microsoftonline.com/${encodeURIComponent(cfg.tenant)}/oauth2/v2.0/authorize`);
  url.searchParams.set('client_id', cfg.clientId);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', cfg.redirectUri);
  url.searchParams.set('response_mode', 'query');
  // Consent for both resources up front; the code is redeemed for the Outlook resource.
  url.searchParams.set('scope', [...BASE_SCOPES, ...OUTLOOK_SCOPES, ...GRAPH_SCOPES].join(' '));
  url.searchParams.set('state', state);
  url.searchParams.set('prompt', 'select_account');
  if (opts?.loginHint) url.searchParams.set('login_hint', opts.loginHint);
  return url.toString();
}

export interface MicrosoftTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  id_token?: string;
  token_type?: string;
}

export class MicrosoftTokenError extends Error {
  public readonly status: number;
  public readonly response: { status: number; data: { error?: string; error_description?: string } };
  public readonly errorCode: string;

  constructor(status: number, data: { error?: string; error_description?: string }) {
    const desc = String(data?.error_description || '').split('\n')[0].slice(0, 300);
    super(`Microsoft token request failed (${status}): ${data?.error || 'unknown_error'}${desc ? ` - ${desc}` : ''}`);
    this.name = 'MicrosoftTokenError';
    this.status = status;
    this.errorCode = String(data?.error || '');
    this.response = { status, data: { error: data?.error, error_description: desc } };
  }
}

/** True when the refresh token is gone for good (revoked, expired, password changed, consent removed). */
export function isMicrosoftReconnectError(err: any): boolean {
  if (!err) return false;
  if (err instanceof MicrosoftReconnectRequiredError) return true;
  const code = String(err?.errorCode || err?.response?.data?.error || '').toLowerCase();
  return code === 'invalid_grant' || code === 'interaction_required' || code === 'consent_required';
}

type FetchLike = typeof fetch;
let fetchImpl: FetchLike = (...args) => fetch(...args);

/** Test hook: swap the HTTP client used for Microsoft token and Graph calls. */
export function __setMicrosoftFetchForTests(impl: FetchLike | null): void {
  fetchImpl = impl || ((...args) => fetch(...args));
}

async function postTokenRequest(cfg: MicrosoftOAuthConfig, body: Record<string, string>): Promise<MicrosoftTokenResponse> {
  const form = new URLSearchParams({
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    ...body,
  });
  const res = await fetchImpl(tokenEndpoint(cfg.tenant), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: form.toString(),
    signal: AbortSignal.timeout(15_000),
  });
  let data: any = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  if (!res.ok || !data?.access_token) {
    throw new MicrosoftTokenError(res.status || 500, data || {});
  }
  return data as MicrosoftTokenResponse;
}

export interface MicrosoftIdentity {
  email: string;
  name: string | null;
  tenantId: string | null;
  accountKind: 'personal' | 'work';
}

/**
 * Reads the signed-in mailbox from the id_token. The token came straight from Microsoft's
 * token endpoint over TLS (not from the browser), so its claims are trusted without a
 * separate signature check; the audience must still be this app.
 */
export function readMicrosoftIdentity(idToken: string | undefined, clientId: string): MicrosoftIdentity {
  if (!idToken || idToken.split('.').length < 2) {
    throw new Error('Microsoft did not return an id_token. Make sure the openid, email and profile permissions are allowed.');
  }
  let claims: any;
  try {
    claims = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8'));
  } catch {
    throw new Error('Could not read the Microsoft id_token.');
  }
  if (claims?.aud && String(claims.aud) !== clientId) {
    throw new Error('Microsoft sign-in was issued for a different app.');
  }
  const rawEmail = String(claims?.email || claims?.preferred_username || claims?.upn || '').trim().toLowerCase();
  if (!rawEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(rawEmail)) {
    throw new Error('Could not read the mailbox address from the Microsoft sign-in.');
  }
  const tenantId = claims?.tid ? String(claims.tid) : null;
  return {
    email: rawEmail,
    name: claims?.name ? String(claims.name).slice(0, 200) : null,
    tenantId,
    accountKind: tenantId === MSA_CONSUMER_TENANT_ID ? 'personal' : 'work',
  };
}

export async function exchangeMicrosoftCode(code: string, req?: OriginRequestLike) {
  const cfg = getMicrosoftOAuthConfig(req);
  const tokens = await postTokenRequest(cfg, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: cfg.redirectUri,
    scope: [...BASE_SCOPES, ...OUTLOOK_SCOPES].join(' '),
  });
  const identity = readMicrosoftIdentity(tokens.id_token, cfg.clientId);
  return { tokens, identity };
}

export async function refreshMicrosoftToken(
  refreshToken: string,
  resource: 'outlook' | 'graph',
  req?: OriginRequestLike
): Promise<MicrosoftTokenResponse> {
  const cfg = getMicrosoftOAuthConfig(req);
  const scopes = resource === 'graph' ? GRAPH_SCOPES : OUTLOOK_SCOPES;
  return postTokenRequest(cfg, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    scope: ['offline_access', ...scopes].join(' '),
  });
}

/** Vault fields kept for a Microsoft inbox (encrypted as a whole, like other inboxes). */
export interface MicrosoftVault {
  refresh_token: string;
  access_token?: string;
  expiry_date?: number;
  graph_access_token?: string;
  graph_expiry_date?: number;
  scope?: string | null;
  tenant_id?: string | null;
  account_kind?: 'personal' | 'work';
  /** 'smtp' (default) or 'graph' once SMTP sign-in turned out to be disabled for the mailbox. */
  send_transport?: 'smtp' | 'graph';
}

export function microsoftHostsFor(kind: 'personal' | 'work' | undefined | null) {
  return kind === 'work' ? MICROSOFT_HOSTS.work : MICROSOFT_HOSTS.personal;
}

export interface FreshMicrosoftToken {
  accessToken: string;
  expiryDate: number;
  refreshed: boolean;
  vault: MicrosoftVault;
}

const FIVE_MINUTES_MS = 5 * 60 * 1000;

function readVault(accountRow: any): MicrosoftVault {
  try {
    return decryptCredentialVault<MicrosoftVault>(accountRow.credentials_encrypted, accountRow.key_version || 1);
  } catch {
    return { refresh_token: '' };
  }
}

async function saveVault(accountRow: any, vault: MicrosoftVault, extra: Record<string, unknown> = {}) {
  const keyVersion = getCurrentKeyVersion();
  const encrypted = encryptCredentialVault(vault as any, keyVersion);
  const admin = createAdminClient();
  await admin
    .from('email_accounts')
    .update({
      credentials_encrypted: encrypted,
      key_version: keyVersion,
      updated_at: new Date().toISOString(),
      ...extra,
    })
    .eq('id', accountRow.id);
  // Keep the in-memory row current so a later call in the same run decrypts the new vault.
  accountRow.credentials_encrypted = encrypted;
  accountRow.key_version = keyVersion;
}

/**
 * Returns a valid access token for the Outlook resource (IMAP/SMTP) or Microsoft Graph,
 * refreshing it when it expires within 5 minutes. A revoked or expired refresh token
 * marks the inbox as needing reconnect (campaigns and history are kept) and throws
 * MicrosoftReconnectRequiredError.
 */
export async function ensureFreshMicrosoftToken(
  accountRow: any,
  resource: 'outlook' | 'graph' = 'outlook',
  opts?: { forceRefresh?: boolean }
): Promise<FreshMicrosoftToken> {
  const vault = readVault(accountRow);
  if (!vault.refresh_token) {
    const msg = 'Stored Microsoft sign-in could not be read. Please reconnect the inbox.';
    await markAccountNeedsReconnect(accountRow.id, msg, accountRow.workspace_id);
    throw new MicrosoftReconnectRequiredError(accountRow.id, msg);
  }

  const current = resource === 'graph' ? vault.graph_access_token : vault.access_token;
  const expiry = resource === 'graph' ? vault.graph_expiry_date || 0 : vault.expiry_date || 0;
  if (!opts?.forceRefresh && current && expiry - Date.now() > FIVE_MINUTES_MS) {
    return { accessToken: current, expiryDate: expiry, refreshed: false, vault };
  }

  try {
    const tokens = await refreshMicrosoftToken(vault.refresh_token, resource);
    const expiryDate = Date.now() + Math.max(60, Number(tokens.expires_in || 3600) - 60) * 1000;
    const next: MicrosoftVault = {
      ...vault,
      // Microsoft rotates refresh tokens; keep the newest one.
      refresh_token: tokens.refresh_token || vault.refresh_token,
    };
    if (resource === 'graph') {
      next.graph_access_token = tokens.access_token;
      next.graph_expiry_date = expiryDate;
    } else {
      next.access_token = tokens.access_token;
      next.expiry_date = expiryDate;
      next.scope = tokens.scope || vault.scope || null;
    }
    await saveVault(
      accountRow,
      next,
      resource === 'outlook'
        ? {
            token_expires_at: new Date(expiryDate).toISOString(),
            connection_status: 'connected',
            status: 'connected',
            pause_reason: null,
            last_error: null,
          }
        : {}
    );
    return { accessToken: tokens.access_token, expiryDate, refreshed: true, vault: next };
  } catch (err: any) {
    if (isMicrosoftReconnectError(err)) {
      const reason = 'Microsoft sign-in was revoked or has expired. Click Reconnect to sign in again.';
      if (accountRow.workspace_id) {
        await recordConnectionEvent({
          workspaceId: accountRow.workspace_id,
          channel: 'email',
          provider: MICROSOFT_PROVIDER,
          accountId: accountRow.id,
          eventType: 'auth_revoked',
          errorCode: String(err?.errorCode || 'invalid_grant'),
          errorMessage: reason,
        });
      }
      await markAccountNeedsReconnect(accountRow.id, reason, accountRow.workspace_id);
      throw new MicrosoftReconnectRequiredError(accountRow.id, reason);
    }
    if (accountRow.workspace_id) {
      await recordConnectionEvent({
        workspaceId: accountRow.workspace_id,
        channel: 'email',
        provider: MICROSOFT_PROVIDER,
        accountId: accountRow.id,
        eventType: 'token_refresh_failed',
        errorCode: String(err?.errorCode || err?.status || 'REFRESH_FAILED'),
        errorMessage: err?.message || 'Microsoft token refresh failed',
      });
    }
    throw err;
  }
}

/** True for the SMTP answer Microsoft gives when SMTP sign-in is switched off for the mailbox. */
export function isSmtpAuthDisabledError(err: any): boolean {
  const text = `${err?.response || ''} ${err?.message || ''}`.toLowerCase();
  return text.includes('smtpclientauthentication is disabled') || /\b5\.7\.139\b/.test(text);
}

function isSmtpAuthError(err: any): boolean {
  return String(err?.code || '').toUpperCase() === 'EAUTH' || Number(err?.responseCode) === 535;
}

export interface MicrosoftSendArgs {
  to: string;
  subject: string;
  body: string;
  isHtml?: boolean;
  inReplyTo?: string | null;
  references?: string | null;
  listUnsubscribe?: string | null;
  listUnsubscribePost?: string | null;
  replyTo?: string | null;
  cc?: string[];
  bcc?: string[];
  attachments?: OutgoingAttachment[];
}

/** Builds the RFC 5322 message (with our own Message-ID) that Graph sendMail takes. */
export async function buildMicrosoftMime(fromName: string | null, fromEmail: string, args: MicrosoftSendArgs) {
  const composer = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });
  const headers: Record<string, string> = {};
  if (args.listUnsubscribe) headers['List-Unsubscribe'] = args.listUnsubscribe.replace(/[\r\n]+/g, ' ');
  if (args.listUnsubscribePost) headers['List-Unsubscribe-Post'] = args.listUnsubscribePost.replace(/[\r\n]+/g, ' ');
  const isHtml = args.isHtml !== false;
  const info = await composer.sendMail({
    from: fromName ? { name: fromName.replace(/["\r\n]/g, ''), address: fromEmail } : fromEmail,
    to: args.to.trim(),
    cc: args.cc?.length ? args.cc : undefined,
    bcc: args.bcc?.length ? args.bcc : undefined,
    attachments: args.attachments?.length ? args.attachments : undefined,
    subject: args.subject.replace(/[\r\n]+/g, ' ').trim(),
    replyTo: args.replyTo && args.replyTo.trim() ? args.replyTo.replace(/[\r\n]/g, '').trim() : undefined,
    inReplyTo: args.inReplyTo ? args.inReplyTo.replace(/[\r\n]+/g, ' ') : undefined,
    references: args.references ? args.references.replace(/[\r\n]+/g, ' ') : undefined,
    html: isHtml ? args.body : undefined,
    text: isHtml ? htmlToPlainText(args.body) : args.body,
    headers: Object.keys(headers).length > 0 ? headers : undefined,
  });
  return { raw: info.message as Buffer, messageId: String(info.messageId || '') };
}

export class GraphSendError extends Error {
  public readonly status: number;
  public readonly response: { status: number; data: any };

  constructor(status: number, data: any) {
    const code = data?.error?.code || 'GraphError';
    const msg = String(data?.error?.message || '').slice(0, 300);
    super(`Microsoft Graph sendMail failed (${status}): ${code}${msg ? ` - ${msg}` : ''}`);
    this.name = 'GraphSendError';
    this.status = status;
    this.response = { status, data: { error: { code, message: msg } } };
  }
}

async function graphSendMime(accessToken: string, raw: Buffer): Promise<void> {
  const res = await fetchImpl('https://graph.microsoft.com/v1.0/me/sendMail', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'text/plain' },
    body: raw.toString('base64'),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 202 || res.ok) return;
  let data: any = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  throw new GraphSendError(res.status, data);
}

async function sendViaGraph(accountRow: any, internalAccount: InternalAccountRecord, args: MicrosoftSendArgs) {
  const { raw, messageId } = await buildMicrosoftMime(internalAccount.name || null, internalAccount.email, args);
  // Graph takes the whole message base64-encoded in one request of at most 4 MB.
  if (raw.length > 3 * 1024 * 1024) {
    throw new Error('These files are too large to send from this Microsoft inbox. Keep them under 2 MB in total.');
  }
  let token = await ensureFreshMicrosoftToken(accountRow, 'graph');
  try {
    await graphSendMime(token.accessToken, raw);
  } catch (err: any) {
    // A 401 before acceptance means nothing was sent: refresh once and retry.
    if (err instanceof GraphSendError && err.status === 401) {
      token = await ensureFreshMicrosoftToken(accountRow, 'graph', { forceRefresh: true });
      await graphSendMime(token.accessToken, raw);
    } else {
      throw err;
    }
  }
  return { messageId, threadId: args.inReplyTo || messageId, transport: 'graph' as const };
}

async function rememberGraphTransport(accountRow: any) {
  const vault = readVault(accountRow);
  if (vault.send_transport === 'graph' || !vault.refresh_token) return;
  try {
    await saveVault(accountRow, { ...vault, send_transport: 'graph' });
  } catch (err) {
    console.warn('[microsoft] could not save the Graph send choice:', err);
  }
}

/**
 * Sends one email from a Microsoft inbox. Tries SMTP (XOAUTH2) first, and falls back to
 * Graph sendMail when Microsoft refuses SMTP sign-in for the mailbox. A failed SMTP
 * sign-in happens before the message is handed over, so the fallback cannot send twice.
 */
export async function sendEmailViaMicrosoft(
  accountRow: any,
  internalAccount: InternalAccountRecord,
  args: MicrosoftSendArgs
): Promise<{ messageId: string | null; threadId: string | null; transport: 'smtp' | 'graph' }> {
  const vault = readVault(accountRow);
  if (vault.send_transport === 'graph') {
    return sendViaGraph(accountRow, internalAccount, args);
  }

  const hosts = microsoftHostsFor(vault.account_kind);
  const smtpAccount = (accessToken: string): InternalAccountRecord => ({
    ...internalAccount,
    smtp_host: internalAccount.smtp_host || hosts.smtpHost,
    smtp_port: internalAccount.smtp_port || hosts.smtpPort,
    smtp_user: internalAccount.email,
    smtp_password: null,
    app_password: null,
    access_token: accessToken,
  });
  const smtpArgs = {
    to: args.to,
    subject: args.subject,
    body: args.body,
    isHtml: args.isHtml,
    inReplyTo: args.inReplyTo || undefined,
    references: args.references || undefined,
    listUnsubscribe: args.listUnsubscribe || null,
    listUnsubscribePost: args.listUnsubscribePost || null,
    replyTo: args.replyTo || null,
    cc: args.cc,
    bcc: args.bcc,
    attachments: args.attachments,
  };

  let token = await ensureFreshMicrosoftToken(accountRow, 'outlook');
  try {
    const res = await sendEmailViaSmtp({ account: smtpAccount(token.accessToken), ...smtpArgs });
    return { messageId: res.messageId || null, threadId: res.threadId || null, transport: 'smtp' };
  } catch (firstErr: any) {
    if (!isSmtpAuthError(firstErr)) throw firstErr;
    if (!isSmtpAuthDisabledError(firstErr)) {
      // Possibly a stale token: refresh once and retry SMTP.
      token = await ensureFreshMicrosoftToken(accountRow, 'outlook', { forceRefresh: true });
      try {
        const res = await sendEmailViaSmtp({ account: smtpAccount(token.accessToken), ...smtpArgs });
        return { messageId: res.messageId || null, threadId: res.threadId || null, transport: 'smtp' };
      } catch (secondErr: any) {
        if (!isSmtpAuthError(secondErr)) throw secondErr;
      }
    }
    console.warn(`[microsoft] SMTP sign-in refused for ${internalAccount.email}; sending through Microsoft Graph.`);
    const res = await sendViaGraph(accountRow, internalAccount, args);
    await rememberGraphTransport(accountRow);
    return res;
  }
}

/**
 * Health check for a Microsoft inbox: refreshes the sign-in and opens INBOX over IMAP.
 * Sends nothing.
 */
export async function verifyMicrosoftInbox(accountRow: any): Promise<{
  healthy: boolean;
  tokenRefreshed: boolean;
  tokenExpiresAt: string | null;
  sendTransport: 'smtp' | 'graph';
  accountKind: 'personal' | 'work';
  imap: { host: string; port: number; valid: boolean; error: string | null };
}> {
  const { createSafeImapClient } = await import('./smtp-imap');
  const { sanitizeTransportError } = await import('./transport-resilience');
  const token = await ensureFreshMicrosoftToken(accountRow, 'outlook');
  const hosts = microsoftHostsFor(token.vault.account_kind);
  const host = accountRow.imap_host || hosts.imapHost;
  const port = accountRow.imap_port || hosts.imapPort;
  const client = createSafeImapClient({
    host,
    port,
    user: accountRow.email,
    accessToken: token.accessToken,
    label: `verify:${accountRow.email}`,
    connectionTimeout: 10_000,
    greetingTimeout: 12_000,
    socketTimeout: 12_000,
  });
  let imapError: string | null = null;
  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');
    lock.release();
    await client.logout();
  } catch (err: any) {
    imapError = sanitizeTransportError(err);
    try {
      await client.logout();
    } catch {
      // already closed
    }
  }
  return {
    healthy: !imapError,
    tokenRefreshed: token.refreshed,
    tokenExpiresAt: token.expiryDate ? new Date(token.expiryDate).toISOString() : null,
    sendTransport: token.vault.send_transport === 'graph' ? 'graph' : 'smtp',
    accountKind: token.vault.account_kind === 'work' ? 'work' : 'personal',
    imap: { host, port, valid: !imapError, error: imapError },
  };
}
