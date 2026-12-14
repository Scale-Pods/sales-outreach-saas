/**
 * Dynamic application origin resolution across custom domains (`https://sales.scalepods.tech`),
 * Vercel preview deployments, and local development.
 */

export type OriginRequestLike =
  | Request
  | {
      nextUrl?: { origin?: string };
      headers?: Headers;
    };

const PRODUCTION_DEFAULT_ORIGIN = 'https://sales.scalepods.tech';

function normalizeOrigin(raw: string | undefined | null): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    return new URL(withProto).origin;
  } catch {
    return withProto.replace(/\/+$/, '');
  }
}

function isVercelSubdomainOrigin(origin: string): boolean {
  try {
    return new URL(origin).hostname.toLowerCase().endsWith('.vercel.app');
  } catch {
    return false;
  }
}

function extractRequestOrigin(req?: OriginRequestLike): string | null {
  if (!req) return null;

  if ('headers' in req && req.headers) {
    const forwardedHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
    const host = forwardedHost || req.headers.get('host')?.trim();
    if (host) {
      const forwardedProto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
      const isLocal = host.startsWith('localhost') || host.startsWith('127.0.0.1');
      const proto = forwardedProto || (isLocal ? 'http' : 'https');
      const normalized = normalizeOrigin(`${proto}://${host}`);
      if (normalized) return normalized;
    }
  }

  if ('nextUrl' in req && req.nextUrl?.origin && req.nextUrl.origin !== 'null') {
    return normalizeOrigin(req.nextUrl.origin);
  }

  return null;
}

function getConfiguredHostSet(): Set<string> {
  const hosts = new Set<string>();
  const rawVars = [
    process.env.APP_PUBLIC_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.APP_URL,
    process.env.NEXTAUTH_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
    process.env.VERCEL_URL,
  ];
  for (const raw of rawVars) {
    const orig = normalizeOrigin(raw);
    if (!orig) continue;
    try {
      hosts.add(new URL(orig).host.toLowerCase());
    } catch {}
  }
  return hosts;
}

function isTrustedOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    const hostname = parsed.hostname.toLowerCase();
    const host = parsed.host.toLowerCase();
    if (hostname === 'localhost' || hostname === '127.0.0.1') {
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    }
    if (
      parsed.protocol === 'https:' &&
      (hostname === 'scalepods.tech' ||
        hostname.endsWith('.scalepods.tech') ||
        hostname.endsWith('.vercel.app'))
    ) {
      return true;
    }
    return getConfiguredHostSet().has(host);
  } catch {
    return false;
  }
}

export function getAppOrigin(req?: OriginRequestLike): string {
  // 1. When handling a live HTTP request, prefer the verified live host so custom domains
  //    (e.g. https://sales.scalepods.tech) and local dev work cleanly without stale env drift.
  const liveOrigin = extractRequestOrigin(req);
  if (liveOrigin && isTrustedOrigin(liveOrigin)) {
    return liveOrigin;
  }

  // 2. Background / non-request callers: resolve configured public URLs, preferring any
  //    explicit custom domain over a `.vercel.app` fallback.
  const explicitCandidates = [
    normalizeOrigin(process.env.APP_PUBLIC_URL),
    normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL),
    normalizeOrigin(process.env.APP_URL),
    normalizeOrigin(process.env.NEXTAUTH_URL),
  ].filter((v): v is string => Boolean(v));

  const customExplicit = explicitCandidates.find((orig) => !isVercelSubdomainOrigin(orig));
  if (customExplicit) {
    return customExplicit;
  }

  if (process.env.VERCEL_ENV === 'production') {
    const prodVercelCustom = normalizeOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL);
    if (prodVercelCustom && !isVercelSubdomainOrigin(prodVercelCustom)) {
      return prodVercelCustom;
    }
  }

  if (explicitCandidates.length > 0) {
    return explicitCandidates[0];
  }

  const vercelProd = normalizeOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL);
  if (vercelProd) {
    return vercelProd;
  }

  const vercelOrigin = normalizeOrigin(process.env.VERCEL_URL);
  if (vercelOrigin) {
    return vercelOrigin;
  }

  return process.env.NODE_ENV === 'production'
    ? PRODUCTION_DEFAULT_ORIGIN
    : 'http://localhost:3000';
}

export function getAppBaseUrl(req?: OriginRequestLike): string {
  return getAppOrigin(req);
}
