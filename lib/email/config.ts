import { getAppOrigin, type OriginRequestLike } from './app-url';

/**
 * Centralized application configuration and runtime environment resolution.
 */

let warnedMissingUnsubSecret = false;

export function getAppUrl(req?: OriginRequestLike): string {
  return getAppOrigin(req);
}

export function getGoogleRedirectUri(req?: OriginRequestLike): string {
  if (process.env.GOOGLE_REDIRECT_URI) {
    return process.env.GOOGLE_REDIRECT_URI.trim();
  }
  return `${getAppOrigin(req)}/api/email/auth/callback/google`;
}

/**
 * Resolves the Google OAuth callback URI for Email inbox connection.
 * Guards against legacy `GCP_redirect_uris` values pointing at `/api/auth/callback/google`
 * or `localhost` in production deployments.
 */
export function resolveGoogleRedirectUri(req?: OriginRequestLike): string {
  if (process.env.GOOGLE_REDIRECT_URI?.trim()) {
    return process.env.GOOGLE_REDIRECT_URI.trim();
  }

  const dynamicUri = getGoogleRedirectUri(req);
  const legacyRaw = (
    process.env.GCP_redirect_uris ||
    process.env.GCP_REDIRECT_URIS ||
    ''
  ).trim();

  if (!legacyRaw) {
    return dynamicUri;
  }

  try {
    const parsed = new URL(legacyRaw);
    const matchesEmailCallbackPath = parsed.pathname.replace(/\/+$/, '') === '/api/email/auth/callback/google';
    if (!matchesEmailCallbackPath) {
      return dynamicUri;
    }

    const dynamicOrigin = new URL(dynamicUri).origin;
    if (req) {
      return parsed.origin === dynamicOrigin ? parsed.toString() : dynamicUri;
    }

    const isLocalHost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (process.env.NODE_ENV === 'production' && isLocalHost) {
      return dynamicUri;
    }

    return parsed.toString();
  } catch {
    return dynamicUri;
  }
}

export function getUnsubscribeSecret(): string {
  const explicit =
    process.env.UNSUBSCRIBE_TOKEN_SECRET?.trim() ||
    process.env.UNSUBSCRIBE_SECRET?.trim() ||
    process.env.NEXTAUTH_SECRET?.trim();

  if (explicit) {
    return explicit;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('UNSUBSCRIBE_TOKEN_SECRET is required in production');
  }

  if (!warnedMissingUnsubSecret) {
    warnedMissingUnsubSecret = true;
    console.warn(
      '[unsubscribe] UNSUBSCRIBE_TOKEN_SECRET is not set; using dev-only fallback secret.'
    );
  }
  return 'scalepods-dev-only-unsubscribe-secret-key';
}

export function getUnsubscribeVerificationSecrets(): string[] {
  const primary = getUnsubscribeSecret();
  const prevRaw = process.env.UNSUBSCRIBE_TOKEN_SECRET_PREVIOUS?.trim() || '';
  const extras = prevRaw
    ? prevRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  return Array.from(new Set([primary, ...extras]));
}

export function getEncryptionKey(): string {
  return (
    process.env.ENCRYPTION_KEY ||
    process.env.NEXTAUTH_SECRET ||
    process.env.UNSUBSCRIBE_TOKEN_SECRET ||
    process.env.UNSUBSCRIBE_SECRET ||
    'scalepods-outreach-secret-encryption-key-32chars!'
  );
}
