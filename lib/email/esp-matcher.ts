import dns from 'dns/promises';
import { createAdminClient } from './supabase/admin';

export type EspProvider = 'google' | 'microsoft' | 'other';

const MX_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const DNS_TIMEOUT_MS = 2500;

/**
 * Classifies MX hostnames into canonical ESP providers.
 */
export function classifyMxRecords(mxHosts: string[]): EspProvider {
  const hosts = (mxHosts || []).map((h) => String(h || '').toLowerCase().trim());
  for (const host of hosts) {
    if (
      host.includes('aspmx.l.google.com') ||
      host.endsWith('.google.com') ||
      host === 'google.com' ||
      host.endsWith('.googlemail.com') ||
      host === 'googlemail.com'
    ) {
      return 'google';
    }
    if (
      host.includes('mail.protection.outlook.com') ||
      host.includes('protection.outlook.com') ||
      host.endsWith('.outlook.com') ||
      host === 'outlook.com'
    ) {
      return 'microsoft';
    }
  }
  return 'other';
}

/**
 * Resolves a recipient domain's ESP provider with a 7-day cached lookup in `domain_mx_cache`
 * and a 2.5s DNS timeout guard.
 */
export async function resolveDomainEsp(
  rawDomain: string,
  adminClient?: ReturnType<typeof createAdminClient>
): Promise<EspProvider> {
  const domain = String(rawDomain || '').toLowerCase().trim();
  if (!domain || !domain.includes('.')) return 'other';

  const admin = adminClient || createAdminClient();
  const nowTs = Date.now();

  try {
    const { data: cached } = await admin
      .from('domain_mx_cache')
      .select('esp_provider, checked_at')
      .eq('domain', domain)
      .maybeSingle();

    if (cached?.checked_at) {
      const checkedTs = new Date(cached.checked_at).getTime();
      if (nowTs - checkedTs < MX_CACHE_TTL_MS && ['google', 'microsoft', 'other'].includes(cached.esp_provider)) {
        return cached.esp_provider as EspProvider;
      }
    }
  } catch {
    // Fall through to live DNS lookup
  }

  let provider: EspProvider = 'other';
  try {
    const mxRecords = await Promise.race([
      dns.resolveMx(domain),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('DNS MX resolution timeout')), DNS_TIMEOUT_MS)
      ),
    ]);
    const hosts = Array.isArray(mxRecords) ? mxRecords.map((r) => r.exchange) : [];
    provider = classifyMxRecords(hosts);
  } catch {
    provider = 'other';
  }

  try {
    await admin.from('domain_mx_cache').upsert({
      domain,
      esp_provider: provider,
      checked_at: new Date().toISOString(),
    });
  } catch {
    // Non-fatal cache write
  }

  return provider;
}

/**
 * Computes effective daily sending limit for an inbox taking Slow Ramp into account.
 */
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

/**
 * Computes randomized wait interval in milliseconds between sends on the same inbox.
 */
export function getRequiredJitterWaitMs(
  minDelaySeconds: number,
  maxDelayJitterSeconds: number,
  randomFn: () => number = Math.random
): number {
  const minMs = Math.max(0, Number(minDelaySeconds || 0)) * 1000;
  const jitterMs = Math.max(0, Number(maxDelayJitterSeconds || 0)) * 1000;
  return minMs + Math.floor(randomFn() * (jitterMs + 1));
}

/**
 * Checks whether an inbox has waited long enough since its last dispatch,
 * accounting for min_delay_seconds + optional randomized jitter + min_wait_minutes.
 */
export function isAccountPastJitterCooldown(
  account: {
    last_dispatched_at?: string | null;
    last_sent_at?: string | null;
    min_wait_minutes?: number | null;
  },
  campaign: {
    min_delay_seconds?: number | null;
    max_delay_jitter_seconds?: number | null;
    max_delay_seconds?: number | null;
  },
  nowTs: number = Date.now(),
  randomFn: () => number = Math.random
): boolean {
  const lastIso = account.last_dispatched_at || account.last_sent_at;
  if (!lastIso) return true;

  const lastTs = new Date(lastIso).getTime();
  const minDelaySec = Math.max(0, Number(campaign.min_delay_seconds ?? 60));
  const maxJitterSec =
    campaign.max_delay_jitter_seconds !== undefined && campaign.max_delay_jitter_seconds !== null
      ? Math.max(0, Number(campaign.max_delay_jitter_seconds))
      : Math.max(0, Number(campaign.max_delay_seconds ?? 180) - minDelaySec);

  const jitterWaitMs = getRequiredJitterWaitMs(minDelaySec, maxJitterSec, randomFn);
  const minWaitMs = Math.max(0, Number(account.min_wait_minutes ?? 1)) * 60_000;

  return nowTs - lastTs >= Math.max(jitterWaitMs, minWaitMs);
}

/**
 * Selects the best available inbox for Step 1 using ESP matching (with graceful fallback),
 * per-domain velocity cap, slow ramp limits, and jitter cooldown.
 */
export function selectBestInboxForLead<
  T extends {
    id: string;
    email: string;
    esp_type?: string | null;
    is_active?: boolean | null;
    status?: string | null;
    connection_status?: string | null;
    daily_send_limit?: number | null;
    emails_sent_today?: number | null;
    slow_ramp_enabled?: boolean | null;
    slow_ramp_start_limit?: number | null;
    slow_ramp_increment?: number | null;
    slow_ramp_started_at?: string | null;
    created_at?: string | null;
    last_dispatched_at?: string | null;
    last_sent_at?: string | null;
    min_wait_minutes?: number | null;
  },
>(params: {
  assignedAccounts: T[];
  targetEsp: EspProvider;
  espMatchingEnabled: boolean;
  campaign: {
    min_delay_seconds?: number | null;
    max_delay_jitter_seconds?: number | null;
    max_delay_seconds?: number | null;
  };
  skipCooldownCheck?: boolean;
  nowTs?: number;
  domainDailyCapMultiplier?: number;
}): T | null {
  const nowTs = params.nowTs ?? Date.now();

  // Compute domain-level daily sent & domain-level effective capacity
  const domainSentMap = new Map<string, number>();
  const domainCapMap = new Map<string, number>();
  for (const acc of params.assignedAccounts) {
    const domain = String(acc.email || '').split('@')[1]?.toLowerCase() || '';
    if (!domain) continue;
    domainSentMap.set(domain, (domainSentMap.get(domain) || 0) + (acc.emails_sent_today || 0));
    domainCapMap.set(domain, (domainCapMap.get(domain) || 0) + computeEffectiveDailyLimit(acc, nowTs));
  }

  const candidates = params.assignedAccounts.filter((acc) => {
    if (!acc.is_active) return false;
    if (acc.status && !['connected', 'active'].includes(acc.status)) return false;
    if (acc.connection_status && acc.connection_status !== 'connected') return false;

    const effectiveCap = computeEffectiveDailyLimit(acc, nowTs);
    if ((acc.emails_sent_today || 0) >= effectiveCap) return false;

    // Per-domain velocity safety guard
    const domain = String(acc.email || '').split('@')[1]?.toLowerCase() || '';
    if (domain) {
      const domSent = domainSentMap.get(domain) || 0;
      const domCap = domainCapMap.get(domain) || effectiveCap;
      if (domSent >= domCap) return false;
    }

    if (!params.skipCooldownCheck && !isAccountPastJitterCooldown(acc, params.campaign, nowTs)) {
      return false;
    }
    return true;
  });

  if (candidates.length === 0) return null;

  let pool = candidates;
  if (params.espMatchingEnabled && params.targetEsp) {
    const matched = candidates.filter((acc) => (acc.esp_type || 'other') === params.targetEsp);
    if (matched.length > 0) {
      pool = matched;
    }
  }

  pool.sort((a, b) => {
    const timeA = a.last_dispatched_at || a.last_sent_at ? new Date(a.last_dispatched_at || a.last_sent_at!).getTime() : 0;
    const timeB = b.last_dispatched_at || b.last_sent_at ? new Date(b.last_dispatched_at || b.last_sent_at!).getTime() : 0;
    return timeA - timeB;
  });

  return pool[0] || null;
}

/**
 * Determines effective tracking and plaintext behavior for a sequence touch.
 */
export function resolveTouchTrackingFlags(params: {
  stepOrder: number;
  stepTextOnly?: boolean | null;
  campaignTextOnlyFirstTouch?: boolean | null;
  campaignTrackOpens?: boolean | null;
  campaignTrackClicks?: boolean | null;
}): {
  isPlaintext: boolean;
  applyOpenTracking: boolean;
  applyClickTracking: boolean;
} {
  const isPlaintext =
    Boolean(params.stepTextOnly) ||
    (params.stepOrder === 1 && Boolean(params.campaignTextOnlyFirstTouch));

  return {
    isPlaintext,
    applyOpenTracking: !isPlaintext && params.campaignTrackOpens !== false,
    applyClickTracking: !isPlaintext && params.campaignTrackClicks === true,
  };
}
