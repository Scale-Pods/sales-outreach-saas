import assert from 'node:assert/strict';
import { getAppOrigin } from '../lib/email/app-url';
import { resolveGoogleRedirectUri } from '../lib/email/config';

const envKeys = [
  'NODE_ENV',
  'APP_PUBLIC_URL',
  'NEXT_PUBLIC_APP_URL',
  'APP_URL',
  'NEXTAUTH_URL',
  'VERCEL_ENV',
  'VERCEL_PROJECT_PRODUCTION_URL',
  'VERCEL_URL',
  'GOOGLE_REDIRECT_URI',
  'GCP_redirect_uris',
  'GCP_REDIRECT_URIS',
] as const;

const savedEnv: Record<string, string | undefined> = {};
for (const k of envKeys) {
  savedEnv[k] = process.env[k];
}

function resetEnv(overrides: Record<string, string | undefined>) {
  for (const k of envKeys) {
    delete process.env[k];
  }
  for (const [k, v] of Object.entries(overrides)) {
    if (v !== undefined) process.env[k] = v;
  }
}

try {
  // 1. Live request on https://sales.scalepods.tech overrides stale .vercel.app env
  resetEnv({
    NODE_ENV: 'production',
    NEXT_PUBLIC_APP_URL: 'https://sales-outreach-saas-opal.vercel.app',
  });
  const reqCustom = {
    headers: new Headers({
      'x-forwarded-host': 'sales.scalepods.tech',
      'x-forwarded-proto': 'https',
    }),
  };
  assert.equal(getAppOrigin(reqCustom), 'https://sales.scalepods.tech');

  // 2. Spoofed host header is rejected cleanly (anti-Host-Header-Injection)
  const reqSpoofed = {
    headers: new Headers({
      'x-forwarded-host': 'evil.attacker.com',
      'x-forwarded-proto': 'https',
    }),
  };
  assert.equal(getAppOrigin(reqSpoofed), 'https://sales-outreach-saas-opal.vercel.app');

  // 3. Background cron (no req) prefers VERCEL_PROJECT_PRODUCTION_URL custom domain over stale .vercel.app
  resetEnv({
    NODE_ENV: 'production',
    VERCEL_ENV: 'production',
    VERCEL_PROJECT_PRODUCTION_URL: 'sales.scalepods.tech',
    NEXT_PUBLIC_APP_URL: 'https://sales-outreach-saas-opal.vercel.app',
    APP_PUBLIC_URL: 'https://sales-outreach-saas-opal.vercel.app',
  });
  assert.equal(getAppOrigin(), 'https://sales.scalepods.tech');

  // 4. Explicit custom APP_PUBLIC_URL wins over stale .vercel.app NEXT_PUBLIC_APP_URL
  resetEnv({
    NODE_ENV: 'production',
    APP_PUBLIC_URL: 'https://sales.scalepods.tech',
    NEXT_PUBLIC_APP_URL: 'https://sales-outreach-saas-opal.vercel.app',
  });
  assert.equal(getAppOrigin(), 'https://sales.scalepods.tech');

  // 5. Production fallback with zero env vars is https://sales.scalepods.tech
  resetEnv({ NODE_ENV: 'production' });
  assert.equal(getAppOrigin(), 'https://sales.scalepods.tech');

  // 6. Legacy GCP_redirect_uris pointing to localhost /api/auth/callback/google is ignored
  resetEnv({
    NODE_ENV: 'production',
    NEXT_PUBLIC_APP_URL: 'https://sales.scalepods.tech',
    GCP_redirect_uris: 'http://localhost:3000/api/auth/callback/google',
  });
  assert.equal(
    resolveGoogleRedirectUri(reqCustom),
    'https://sales.scalepods.tech/api/email/auth/callback/google'
  );
  assert.equal(
    resolveGoogleRedirectUri(),
    'https://sales.scalepods.tech/api/email/auth/callback/google'
  );

  // 7. Valid matching GCP_redirect_uris with /api/email/auth/callback/google is honored
  resetEnv({
    NODE_ENV: 'production',
    NEXT_PUBLIC_APP_URL: 'https://sales.scalepods.tech',
    GCP_redirect_uris: 'https://sales.scalepods.tech/api/email/auth/callback/google',
  });
  assert.equal(
    resolveGoogleRedirectUri(reqCustom),
    'https://sales.scalepods.tech/api/email/auth/callback/google'
  );

  console.log('verify_production_origins: ALL 7 ASSERTIONS PASSED');
} finally {
  resetEnv(savedEnv);
}
