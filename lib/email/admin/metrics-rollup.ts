/**
 * The platform totals on the admin overview come from one rollup row per day
 * (ops.platform_daily_metrics). Nothing refreshes it on a schedule, so the
 * overview refreshes it on load once it is older than this.
 */
export const ROLLUP_MAX_AGE_MS = 10 * 60_000;

export function isRollupStale(
  row: { metric_date?: string | null; updated_at?: string | null } | null | undefined,
  now: Date = new Date(),
  maxAgeMs: number = ROLLUP_MAX_AGE_MS
): boolean {
  if (!row || !row.updated_at) return true;
  const updatedMs = new Date(row.updated_at).getTime();
  if (!Number.isFinite(updatedMs)) return true;
  const todayUtc = now.toISOString().slice(0, 10);
  if (row.metric_date && String(row.metric_date).slice(0, 10) !== todayUtc) return true;
  return now.getTime() - updatedMs > maxAgeMs;
}

/** Returns the freshest rollup row it can: a refreshed one, or the old one if the refresh fails. */
export async function loadFreshRollup(opsDb: any, now: Date = new Date()): Promise<any | null> {
  const { data: latest } = await opsDb
    .from('platform_daily_metrics')
    .select('*')
    .order('metric_date', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!isRollupStale(latest, now)) return latest;

  const { data: refreshed, error } = await opsDb.rpc('refresh_platform_daily_metrics');
  if (error) {
    console.error('[admin-overview] metrics rollup refresh failed:', error.message);
    return latest || null;
  }
  const row = Array.isArray(refreshed) ? refreshed[0] || null : refreshed || null;
  return row || latest || null;
}
