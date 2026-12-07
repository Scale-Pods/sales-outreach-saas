/**
 * Shared billing/usage quota formatting and unlimited sentinel helpers.
 * Sentinel values (`-1` or `>= 999_000`) always display as "Unlimited" in UI copy.
 */

export const UNLIMITED_QUOTA_THRESHOLD = 999_000;

export function isUnlimitedQuota(limit: number | null | undefined): boolean {
  if (limit === null || limit === undefined) return false;
  if (!Number.isFinite(limit)) return true;
  return limit === -1 || limit >= UNLIMITED_QUOTA_THRESHOLD;
}

export function formatQuotaLimit(limit: number | null | undefined, unit?: string): string {
  if (limit === null || limit === undefined) {
    return unit ? `0 ${unit}` : '0';
  }
  if (isUnlimitedQuota(limit)) {
    return unit ? `Unlimited ${unit}` : 'Unlimited';
  }
  const formatted = limit.toLocaleString();
  return unit ? `${formatted} ${unit}` : formatted;
}

export function formatCompactQuotaLimit(limit: number | null | undefined): string {
  if (limit === null || limit === undefined) return '0';
  if (isUnlimitedQuota(limit)) return 'Unlimited';
  if (limit >= 1000 && limit % 1000 === 0) {
    return `${limit / 1000}K`;
  }
  return limit.toLocaleString();
}

export function getQuotaProgressPercent(used: number, limit: number | null | undefined): number {
  if (limit === null || limit === undefined || isUnlimitedQuota(limit) || limit <= 0) {
    return 0;
  }
  return Math.min(100, Math.round((Math.max(0, used) / limit) * 100));
}
