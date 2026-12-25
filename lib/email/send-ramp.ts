/** Gradual ramp-up of a mailbox's daily sends. Safe to use in the browser and on the server. */

/** A newly connected inbox starts low and climbs each day; it can be turned off in the inbox's settings. */
export function newInboxRampDefaults(nowIso: string = new Date().toISOString()) {
  return { slow_ramp_enabled: true, slow_ramp_started_at: nowIso };
}

/** Today's sending limit for an inbox, taking the ramp-up into account. */
export function computeEffectiveDailyLimit(
  account: {
    daily_send_limit?: number | null;
    slow_ramp_enabled?: boolean | null;
    slow_ramp_start_limit?: number | null;
    slow_ramp_increment?: number | null;
    slow_ramp_started_at?: string | null;
    created_at?: string | null;
  },
  nowTs: number = Date.now()
): number {
  const baseLimit = Math.max(1, Number(account.daily_send_limit ?? 30));
  if (!account.slow_ramp_enabled) {
    return baseLimit;
  }

  const startLimit = Math.max(1, Number(account.slow_ramp_start_limit ?? 5));
  const increment = Math.max(1, Number(account.slow_ramp_increment ?? 2));
  const startIso = account.slow_ramp_started_at || account.created_at;
  const startTs = startIso ? new Date(startIso).getTime() : nowTs;
  const daysSinceStart = Math.max(0, Math.floor((nowTs - startTs) / 86400_000));

  return Math.min(baseLimit, startLimit + daysSinceStart * increment);
}
