import { getAppOrigin, type OriginRequestLike } from './app-url';

/**
 * Centralized application configuration and runtime environment resolution.
 */

export function getAppUrl(req?: OriginRequestLike): string {
  return getAppOrigin(req);
}

export function getGoogleRedirectUri(req?: OriginRequestLike): string {
  if (process.env.GOOGLE_REDIRECT_URI) {
    return process.env.GOOGLE_REDIRECT_URI;
  }
  return `${getAppOrigin(req)}/api/email/auth/callback/google`;
}

export function getUnsubscribeSecret(): string {
  return (
    process.env.UNSUBSCRIBE_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    'scalepods-outreach-unsub-secret-key'
  );
}

export function getEncryptionKey(): string {
  return (
    process.env.ENCRYPTION_KEY ||
    process.env.NEXTAUTH_SECRET ||
    process.env.UNSUBSCRIBE_SECRET ||
    'scalepods-outreach-secret-encryption-key-32chars!'
  );
}
