import { getPublicLinkBase, isProductionRuntime } from './app-url';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { sendMail } from '@/lib/platform/mailer';
import { EMAIL_ERROR_EMAILS } from '@/lib/platform/recipients';
import { logger } from '@/lib/email/logger';

export type EngineHealthStatus = 'ok' | 'degraded' | 'down';

export const HEALTH_OK_MAX_AGE_SECONDS = 5 * 60;
export const HEALTH_DEGRADED_MAX_AGE_SECONDS = 15 * 60;
const DEAD_MANS_SWITCH_LOCK_KEY = 'scalepods_dead_mans_switch_alert';
const DEAD_MANS_SWITCH_COOLDOWN_SEC = 3600;

/**
 * Lock TTL for the global send tick. It must outlive the longest possible run
 * (the platform kills the function at maxDuration), otherwise a slow tick's lock
 * expires mid-run and a second tick starts dispatching the same leads.
 */
export function computeTickLockTtlSeconds(maxDurationSec: number = 300): number {
  const safeMax = Number.isFinite(maxDurationSec) && maxDurationSec > 0 ? Math.ceil(maxDurationSec) : 300;
  return safeMax + 15;
}

export function computeTickBudgetMs(
  rawEnvBudget: string | undefined = process.env.EMAIL_TICK_BUDGET_MS,
  maxDurationSec: number = 300
): number {
  const maxAllowed = Math.max(5_000, Math.floor(maxDurationSec * 1000 * 0.8));
  const parsed = Number(rawEnvBudget || 45_000);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return Math.min(45_000, maxAllowed);
  }
  return Math.max(5_000, Math.min(Math.floor(parsed), maxAllowed));
}

export function deriveSchedulerCallerId(headers: Headers): string {
  const ua = (headers.get('user-agent') || '').toLowerCase();
  if (ua.includes('scalepods-cloudflare-email-scheduler')) {
    return 'cloudflare-email-scheduler';
  }
  if (ua.includes('scalepods-cloudflare-cron')) {
    return 'cloudflare-legacy-pinger';
  }
  if (ua.includes('scalepods-supabase-email-scheduler') || ua.startsWith('pg_net')) {
    return 'supabase-pg-cron';
  }
  if (ua.includes('vercel-cron') || headers.get('x-vercel-cron')) {
    return 'vercel-cron';
  }
  const explicit = (headers.get('x-scheduler-id') || '').toLowerCase().trim();
  if (explicit === 'email-worker-daemon') {
    return 'email-worker-daemon';
  }
  return 'manual-sync';
}

export function getProductionEnvAudit(): {
  missing_required: string[];
  url_warnings: Array<{ name: string; issue: string }>;
  billing_warnings: Array<{ name: string; issue: string }>;
} {
  const missing: string[] = [];
  const hasAny = (...names: string[]) =>
    names.some((n) => Boolean((process.env[n] || '').trim()));

  if (!hasAny('SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL')) missing.push('SUPABASE_URL');
  if (!hasAny('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY')) {
    missing.push('SUPABASE_SERVICE_ROLE_KEY');
  }
  if (!hasAny('ENCRYPTION_KEY')) missing.push('ENCRYPTION_KEY');
  if (!hasAny('CRON_SECRET')) missing.push('CRON_SECRET');
  if (!hasAny('UNSUBSCRIBE_TOKEN_SECRET', 'UNSUBSCRIBE_SECRET', 'NEXTAUTH_SECRET')) {
    missing.push('UNSUBSCRIBE_TOKEN_SECRET');
  }

  const urlVars = [
    'APP_PUBLIC_URL',
    'NEXT_PUBLIC_APP_URL',
    'NEXTAUTH_URL',
    'SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_URL',
    'GOOGLE_REDIRECT_URI',
  ];
  const urlWarnings: Array<{ name: string; issue: string }> = [];
  for (const name of urlVars) {
    const val = (process.env[name] || '').trim().toLowerCase();
    if (!val) continue;
    if (val.includes('vercel.app')) urlWarnings.push({ name, issue: 'contains vercel.app' });
    else if (val.includes('localhost') || val.includes('127.0.0.1')) {
      urlWarnings.push({ name, issue: 'contains localhost' });
    } else if (val.includes('trycloudflare.com')) {
      urlWarnings.push({ name, issue: 'contains trycloudflare.com' });
    }
  }

  const linkBase = getPublicLinkBase();
  if (!linkBase.reachable) {
    urlWarnings.push({
      name: 'APP_PUBLIC_URL',
      issue: isProductionRuntime()
        ? `${linkBase.problem} Sending is stopped until this is fixed.`
        : linkBase.problem || 'not a public address',
    });
  }

  // Billing does not stop sending, so these are warnings, not required settings.
  // Without the webhook secret Razorpay's calls are all refused, and Razorpay
  // switches the webhook off after a day of failures.
  const billingWarnings: Array<{ name: string; issue: string }> = [];
  if (hasAny('RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET')) {
    if (!hasAny('RAZORPAY_WEBHOOK_SECRET')) {
      billingWarnings.push({
        name: 'RAZORPAY_WEBHOOK_SECRET',
        issue: 'missing: every Razorpay webhook call is refused',
      });
    }
    if (!hasAny('RAZORPAY_KEY_ID')) billingWarnings.push({ name: 'RAZORPAY_KEY_ID', issue: 'missing' });
    if (!hasAny('RAZORPAY_KEY_SECRET')) billingWarnings.push({ name: 'RAZORPAY_KEY_SECRET', issue: 'missing' });
  }

  return { missing_required: missing, url_warnings: urlWarnings, billing_warnings: billingWarnings };
}

export function computeHealthStatus(
  lastSeenAtIso: string | null | undefined,
  now: Date = new Date()
): { status: EngineHealthStatus; heartbeatAgeSeconds: number | null } {
  if (!lastSeenAtIso) {
    return { status: 'down', heartbeatAgeSeconds: null };
  }
  const ms = new Date(lastSeenAtIso).getTime();
  if (!Number.isFinite(ms)) {
    return { status: 'down', heartbeatAgeSeconds: null };
  }
  const ageSeconds = Math.max(0, Math.floor((now.getTime() - ms) / 1000));
  if (ageSeconds < HEALTH_OK_MAX_AGE_SECONDS) {
    return { status: 'ok', heartbeatAgeSeconds: ageSeconds };
  }
  if (ageSeconds < HEALTH_DEGRADED_MAX_AGE_SECONDS) {
    return { status: 'degraded', heartbeatAgeSeconds: ageSeconds };
  }
  return { status: 'down', heartbeatAgeSeconds: ageSeconds };
}

export function detectMultipleSchedulers(
  recentInstances: Array<{ id: string; seen_at: string }> | null | undefined,
  now: Date = new Date()
): string[] {
  if (!Array.isArray(recentInstances)) return [];
  const cutoffMs = now.getTime() - 2 * 60_000;
  const activeIds = new Set<string>();
  for (const entry of recentInstances) {
    if (!entry?.id || !entry?.seen_at) continue;
    const ms = new Date(entry.seen_at).getTime();
    if (Number.isFinite(ms) && ms >= cutoffMs) {
      activeIds.add(entry.id);
    }
  }
  return Array.from(activeIds);
}

/**
 * Every scheduler a tick can come from. Running more than one at once is safe:
 * the tick takes a global lock, so a second caller gets `already_running` and
 * does nothing. A Supabase pg_cron primary with a Cloudflare backup is the
 * intended production setup, so it must not make the engine look unhealthy.
 */
export const KNOWN_SCHEDULER_IDS = [
  'supabase-pg-cron',
  'cloudflare-email-scheduler',
  'cloudflare-legacy-pinger',
  'vercel-cron',
  'email-worker-daemon',
  'manual-sync',
] as const;

export function describeSchedulers(activeIds: string[]): {
  active: string[];
  unknown: string[];
  overlap_safe: boolean;
} {
  const known = new Set<string>(KNOWN_SCHEDULER_IDS);
  // reply_sync heartbeats record deployment ids (dpl_...), which are the app itself.
  const unknown = activeIds.filter((id) => !known.has(id) && !id.startsWith('dpl_'));
  return { active: activeIds, unknown, overlap_safe: true };
}

/**
 * The engine's status comes from how fresh the heartbeat is. Several schedulers
 * calling the tick no longer lowers it, because the global tick lock makes that safe.
 */
export function engineStatusFromHeartbeat(
  baseStatus: EngineHealthStatus,
  _activeSchedulers: string[]
): EngineHealthStatus {
  return baseStatus;
}

export async function maybeSendDeadMansSwitchAlert(
  params: {
    status: EngineHealthStatus;
    lastSeenAt: string | null;
    heartbeatAgeSeconds: number | null;
  },
  deps?: {
    acquireLock?: () => Promise<boolean>;
    sendAlert?: (payload: { subject: string; text: string; html: string }) => Promise<boolean>;
    alertTo?: string;
  }
): Promise<{ alerted: boolean; reason?: string }> {
  if (params.status !== 'down') {
    return { alerted: false, reason: 'not_down' };
  }

  const alertTo = (deps?.alertTo ?? EMAIL_ERROR_EMAILS.join(',')).trim();
  if (!alertTo) {
    return { alerted: false, reason: 'no_ops_alert_email' };
  }

  let lockAcquired = false;
  if (deps?.acquireLock) {
    lockAcquired = await deps.acquireLock();
  } else {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc('try_acquire_worker_lock', {
      p_lock_key: DEAD_MANS_SWITCH_LOCK_KEY,
      p_ttl_seconds: DEAD_MANS_SWITCH_COOLDOWN_SEC,
    });
    if (error) {
      return { alerted: false, reason: 'lock_error' };
    }
    lockAcquired = Boolean(data);
  }

  if (!lockAcquired) {
    return { alerted: false, reason: 'cooldown_active' };
  }

  const { subject, text, html } = buildHeartbeatDownAlert(params.lastSeenAt, params.heartbeatAgeSeconds);

  const ok = deps?.sendAlert
    ? await deps.sendAlert({ subject, text, html })
    : await sendMail({ purpose: 'alert', to: alertTo, subject, text, html }).catch((err) => {
        logger.error({
          service: 'email_health',
          action: 'dead_mans_switch_send_failed',
          error: err instanceof Error ? err.message : String(err),
        });
        return false;
      });

  return { alerted: ok, reason: ok ? 'sent' : 'send_failed' };
}

/** The "heartbeat is down" alert e-mail (also used by the admin sample-email sender). */
export function buildHeartbeatDownAlert(
  lastSeenAt: string | null,
  heartbeatAgeSeconds: number | null
): { subject: string; text: string; html: string } {
  const lastSeenText = lastSeenAt || 'never';
  const ageMins = heartbeatAgeSeconds !== null ? `${Math.round(heartbeatAgeSeconds / 60)}m` : 'unknown';
  const subject = '[ScalePods Alert] Email cron heartbeat is DOWN';
  const text = `Automatic email sync & dispatch heartbeat is stale (${ageMins} since last run; last_seen_at=${lastSeenText}). Check the Supabase pg_cron job scalepods-email-tick (primary), the Cloudflare worker backup and /api/email/health.`;
  const html = `<p><strong>ScalePods Email Engine Alert</strong></p><p>The automatic email sync &amp; dispatch heartbeat is <strong>DOWN</strong>.</p><ul><li>Last seen: <code>${lastSeenText}</code></li><li>Age: <code>${ageMins}</code></li></ul><p>Check the Supabase pg_cron job <code>scalepods-email-tick</code> (primary), the Cloudflare worker backup and Vercel logs.</p>`;
  return { subject, text, html };
}

export async function getEmailEngineHealth(options: {
  includeDetails?: boolean;
  triggerDeadMansSwitch?: boolean;
} = {}) {
  const admin = createAdminClient();
  const { data: rows } = await admin
    .schema('ops')
    .from('worker_heartbeats')
    .select('worker_name, status, last_seen_at, metadata')
    .in('worker_name', ['cron_tick', 'reply_sync']);

  const cronRow = (rows || []).find((r: any) => r.worker_name === 'cron_tick');
  const syncRow = (rows || []).find((r: any) => r.worker_name === 'reply_sync');
  const primary = cronRow || syncRow || null;

  const { status: baseStatus, heartbeatAgeSeconds } = computeHealthStatus(primary?.last_seen_at);
  const activeSchedulers = detectMultipleSchedulers((primary?.metadata as any)?.recent_instances);
  const schedulers = describeSchedulers(activeSchedulers);
  if (schedulers.unknown.length > 0) {
    logger.info({
      service: 'email_health',
      action: 'unknown_scheduler_seen',
      scheduler_ids: schedulers.unknown,
    });
  }
  const status: EngineHealthStatus = engineStatusFromHeartbeat(baseStatus, activeSchedulers);

  if (options.triggerDeadMansSwitch) {
    await maybeSendDeadMansSwitchAlert({
      status,
      lastSeenAt: primary?.last_seen_at || null,
      heartbeatAgeSeconds,
    }).catch(() => {});
  }

  if (!options.includeDetails) {
    return {
      ok: status === 'ok',
      status,
      heartbeat_age_seconds: heartbeatAgeSeconds,
    };
  }

  // Counted in the database: reading the rows stopped at 1,000 accounts.
  const staleCutoffIso = new Date(Date.now() - 15 * 60_000).toISOString();
  const { count: staleCount } = await admin
    .from('email_accounts')
    .select('id', { count: 'exact', head: true })
    .eq('is_active', true)
    .or(`last_synced_at.is.null,last_synced_at.lt.${staleCutoffIso}`);
  const staleAccounts = staleCount || 0;
  const { count: activeCount } = await admin
    .from('email_accounts')
    .select('id', { count: 'exact', head: true })
    .eq('is_active', true);

  return {
    ok: status === 'ok',
    status,
    heartbeat_age_seconds: heartbeatAgeSeconds,
    details: {
      build:
        process.env.VERCEL_GIT_COMMIT_SHA ||
        process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA ||
        process.env.GIT_COMMIT_SHA ||
        null,
      worker_name: primary?.worker_name || 'cron_tick',
      worker_status: primary?.status || 'unknown',
      last_seen_at: primary?.last_seen_at || null,
      metadata: primary?.metadata || null,
      active_accounts: activeCount || 0,
      stale_accounts: staleAccounts,
      active_schedulers: activeSchedulers,
      schedulers,
      env_audit: getProductionEnvAudit(),
    },
  };
}
