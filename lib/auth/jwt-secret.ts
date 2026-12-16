/**
 * Single source for the app session (auth_token) signing secret.
 *
 * Production never falls back to a built-in string: a missing JWT_SECRET would
 * otherwise let anyone forge a session cookie. Outside production a clearly
 * labelled dev-only value is used so local setups keep working.
 */
const DEV_ONLY_FALLBACK = 'scalepods-local-dev-only-jwt-secret-not-for-production';

let cachedKey: Uint8Array | null = null;
let cachedFrom: string | null = null;

export function getJwtSecretString(): string {
  const configured = process.env.JWT_SECRET?.trim();
  if (configured) return configured;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Server misconfiguration: JWT_SECRET must be set in production.');
  }
  return DEV_ONLY_FALLBACK;
}

export function getJwtSecretKey(): Uint8Array {
  const raw = getJwtSecretString();
  if (!cachedKey || cachedFrom !== raw) {
    cachedKey = new TextEncoder().encode(raw);
    cachedFrom = raw;
  }
  return cachedKey;
}
