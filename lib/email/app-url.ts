/**
 * Dynamic application origin resolution across custom subdomains (`*.scalepods.tech`),
 * Cloudflare / reverse proxies, and local development.
 */

export type OriginRequestLike =
  | Request
  | {
      nextUrl?: { origin?: string };
      headers?: Headers;
    };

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

export function getAppOrigin(req?: OriginRequestLike): string {
  const publicOrigin = normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL);
  if (publicOrigin) {
    return publicOrigin;
  }

  const explicitOrigin = normalizeOrigin(
    process.env.APP_URL || process.env.NEXTAUTH_URL
  );
  if (explicitOrigin) {
    return explicitOrigin;
  }

  if (req && 'headers' in req && req.headers) {
    const forwardedHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
    const host = forwardedHost || req.headers.get('host')?.trim();
    if (host) {
      const forwardedProto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
      const proto =
        forwardedProto ||
        (host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https');
      return `${proto}://${host}`.replace(/\/+$/, '');
    }
  }

  if (req && 'nextUrl' in req && req.nextUrl?.origin && req.nextUrl.origin !== 'null') {
    return req.nextUrl.origin.replace(/\/+$/, '');
  }

  const vercelOrigin = normalizeOrigin(process.env.VERCEL_URL);
  if (vercelOrigin) {
    return vercelOrigin;
  }

  return 'http://localhost:3000';
}

export function getAppBaseUrl(req?: OriginRequestLike): string {
  return getAppOrigin(req);
}
