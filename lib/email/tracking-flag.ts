/**
 * Custom tracking domains (CNAME) are switched off for now: a misconfigured
 * customer domain can hurt the shared scalepods.tech tracking reputation.
 * Set NEXT_PUBLIC_ENABLE_TRACKING_DOMAINS=true to show the setup UI again.
 */
export function isTrackingDomainsEnabled(): boolean {
  return process.env.NEXT_PUBLIC_ENABLE_TRACKING_DOMAINS === 'true';
}
