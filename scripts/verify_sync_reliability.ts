import assert from 'node:assert/strict';
import {
  computeInitialSyncWindowStart,
  computeSyncBackoffUntil,
  isInboundMessageBacklog,
  isQuietTestAccount,
  parseBackfillCursor,
  prioritizeInitialBatch,
  selectFairAccountsForSync,
} from '../lib/email/supabase-reply-sync';
import {
  computeHealthStatus,
  computeTickBudgetMs,
  deriveSchedulerCallerId,
  detectMultipleSchedulers,
  describeSchedulers,
  engineStatusFromHeartbeat,
  getProductionEnvAudit,
  maybeSendDeadMansSwitchAlert,
} from '../lib/email/health';
import { isAuthorizedCronRequest } from '../lib/email/cron-auth';
import { runScheduledTick, validateProductionBaseUrl } from '../cloudflare/email-scheduler/src/index';

async function main() {
  const now = new Date('2026-12-14T12:00:00.000Z');

  // 1. Fairness order & backoff filtering
  const accounts = [
    { id: 'recent', last_synced_at: '2026-12-14T11:55:00.000Z', sync_backoff_until: null },
    { id: 'backed_off', last_synced_at: null, sync_backoff_until: '2026-12-14T12:10:00.000Z' },
    { id: 'never_synced', last_synced_at: null, sync_backoff_until: null },
    { id: 'oldest', last_synced_at: '2026-12-14T10:00:00.000Z', sync_backoff_until: null },
  ];
  const fair = selectFairAccountsForSync(accounts, { now, maxAccounts: 2 });
  assert.deepEqual(
    fair.map((a) => a.id),
    ['never_synced', 'oldest'],
    'Must skip backed-off accounts and sort null/oldest first with maxAccounts cap'
  );
  const forced = selectFairAccountsForSync(accounts, { now, ignoreBackoff: true });
  assert.equal(forced.length, 4, 'ignoreBackoff=true must include backed-off accounts');

  // 2. Exponential backoff curve (1m, 2m, 4m, capped at 60m)
  const b1 = new Date(computeSyncBackoffUntil(1, now)).getTime() - now.getTime();
  const b3 = new Date(computeSyncBackoffUntil(3, now)).getTime() - now.getTime();
  const b10 = new Date(computeSyncBackoffUntil(10, now)).getTime() - now.getTime();
  assert.equal(b1, 60_000);
  assert.equal(b3, 4 * 60_000);
  assert.equal(b10, 60 * 60_000);

  // 3. Catch-up backlog guard (>24h -> backlog, <=24h -> fresh)
  assert.equal(isInboundMessageBacklog('2026-12-13T11:59:00.000Z', 24, now), true);
  assert.equal(isInboundMessageBacklog('2026-12-13T12:01:00.000Z', 24, now), false);
  assert.equal(isInboundMessageBacklog('2026-12-14T11:58:00.000Z', 24, now), false);

  // 4. Heartbeat status thresholds (<5m ok, <15m degraded, >=15m/null down)
  assert.equal(computeHealthStatus('2026-12-14T11:57:00.000Z', now).status, 'ok');
  assert.equal(computeHealthStatus('2026-12-14T11:50:00.000Z', now).status, 'degraded');
  assert.equal(computeHealthStatus('2026-12-14T11:40:00.000Z', now).status, 'down');
  assert.equal(computeHealthStatus(null, now).status, 'down');

  // 4b. Dead-man's switch alert rate-limiting (1 per hour when down, 0 when ok)
  let alertsSent = 0;
  let lockAvailable = true;
  const staleAlert1 = await maybeSendDeadMansSwitchAlert(
    { status: 'down', lastSeenAt: '2026-12-12T07:23:27Z', heartbeatAgeSeconds: 180000 },
    {
      alertTo: 'ops@example.com',
      acquireLock: async () => {
        if (!lockAvailable) return false;
        lockAvailable = false;
        return true;
      },
      sendAlert: async () => {
        alertsSent++;
        return true;
      },
    }
  );
  assert.equal(staleAlert1.alerted, true);
  assert.equal(alertsSent, 1);

  const staleAlert2 = await maybeSendDeadMansSwitchAlert(
    { status: 'down', lastSeenAt: '2026-12-12T07:23:27Z', heartbeatAgeSeconds: 180000 },
    {
      alertTo: 'ops@example.com',
      acquireLock: async () => false,
      sendAlert: async () => {
        alertsSent++;
        return true;
      },
    }
  );
  assert.equal(staleAlert2.alerted, false);
  assert.equal(staleAlert2.reason, 'cooldown_active');
  assert.equal(alertsSent, 1);

  const freshAlert = await maybeSendDeadMansSwitchAlert(
    { status: 'ok', lastSeenAt: now.toISOString(), heartbeatAgeSeconds: 10 },
    {
      alertTo: 'ops@example.com',
      acquireLock: async () => true,
      sendAlert: async () => {
        alertsSent++;
        return true;
      },
    }
  );
  assert.equal(freshAlert.alerted, false);
  assert.equal(alertsSent, 1);

  // 4c. Never-synced initial window (7 days) & quiet ethereal.email test accounts
  const initWindow = computeInitialSyncWindowStart(null, 7, now);
  assert.equal(now.getTime() - initWindow.getTime(), 7 * 24 * 3600 * 1000);
  assert.equal(isQuietTestAccount({ email: 'user@ethereal.email' }), true);
  assert.equal(isQuietTestAccount({ imap_host: 'imap.ethereal.email' }), true);
  assert.equal(isQuietTestAccount({ email: 'rep@scalepods.co', imap_host: 'imap.gmail.com' }), false);

  // 4d. Multiple schedulers safeguard (caller-based, deploy-overlap safe)
  const cfId1 = deriveSchedulerCallerId(
    new Headers({ 'user-agent': 'ScalePods-Cloudflare-Email-Scheduler/1.0' })
  );
  const cfId2 = deriveSchedulerCallerId(
    new Headers({ 'user-agent': 'ScalePods-Cloudflare-Email-Scheduler/1.0' })
  );
  const legacyId = deriveSchedulerCallerId(
    new Headers({ 'user-agent': 'ScalePods-Cloudflare-Cron/1.0' })
  );
  const vercelId = deriveSchedulerCallerId(new Headers({ 'user-agent': 'vercel-cron/1.0' }));
  assert.equal(cfId1, 'cloudflare-email-scheduler');
  assert.equal(legacyId, 'cloudflare-legacy-pinger');
  assert.equal(vercelId, 'vercel-cron');
  const pgCronId = deriveSchedulerCallerId(
    new Headers({ 'user-agent': 'ScalePods-Supabase-Email-Scheduler/1.0' })
  );
  assert.equal(pgCronId, 'supabase-pg-cron');

  // Same caller across deploy overlap -> only 1 distinct ID (no multiple_schedulers)
  assert.equal(
    detectMultipleSchedulers(
      [
        { id: cfId1, seen_at: '2026-12-14T11:59:30.000Z' },
        { id: cfId2, seen_at: '2026-12-14T11:59:00.000Z' },
      ],
      now
    ).length,
    1
  );
  // Legacy + new worker within 2m -> 2 distinct IDs -> multiple_schedulers
  assert.equal(
    detectMultipleSchedulers(
      [
        { id: cfId1, seen_at: '2026-12-14T11:59:30.000Z' },
        { id: legacyId, seen_at: '2026-12-14T11:59:00.000Z' },
      ],
      now
    ).length,
    2
  );
  assert.equal(
    detectMultipleSchedulers(
      [
        { id: cfId1, seen_at: '2026-12-14T11:59:30.000Z' },
        { id: legacyId, seen_at: '2026-12-14T11:50:00.000Z' },
      ],
      now
    ).length,
    1
  );

  // Supabase pg_net's default agent also counts as the Supabase scheduler.
  assert.equal(
    deriveSchedulerCallerId(new Headers({ 'user-agent': 'pg_net/0.10.0' })),
    'supabase-pg-cron'
  );
  // Supabase primary + Cloudflare backup within 2m: both listed, engine stays ok.
  const primaryAndBackup = detectMultipleSchedulers(
    [
      { id: pgCronId, seen_at: '2026-12-14T11:59:30.000Z' },
      { id: legacyId, seen_at: '2026-12-14T11:59:10.000Z' },
    ],
    now
  );
  assert.equal(primaryAndBackup.length, 2);
  assert.equal(engineStatusFromHeartbeat('ok', primaryAndBackup), 'ok');
  assert.equal(engineStatusFromHeartbeat('degraded', primaryAndBackup), 'degraded');
  assert.equal(engineStatusFromHeartbeat('down', primaryAndBackup), 'down');
  const described = describeSchedulers(primaryAndBackup);
  assert.deepEqual(described.unknown, []);
  assert.equal(described.overlap_safe, true);
  assert.deepEqual(describeSchedulers(['dpl_abc', 'mystery-bot']).unknown, ['mystery-bot']);

  // 4e. Tick budget clamping (never > 80% of maxDuration)
  assert.equal(computeTickBudgetMs(undefined, 300), 45_000);
  assert.equal(computeTickBudgetMs('500000', 300), 240_000);
  assert.equal(computeTickBudgetMs('30000', 300), 30_000);

  // 4f. Initial backfill cursors (Gmail & IMAP) + sent-thread prioritization
  const gmailCur = parseBackfillCursor('backfill:1700000000:1699400000:987654');
  assert.deepEqual(gmailCur, {
    kind: 'gmail',
    beforeEpochSec: 1700000000,
    afterEpochSec: 1699400000,
    targetHistoryId: '987654',
  });
  const imapCur = parseBackfillCursor('imap_backfill:75:1699400000');
  assert.deepEqual(imapCur, { kind: 'imap', nextEndSeq: 75, minEpochSec: 1699400000 });

  const sentSet = new Set(['t-sent-1', 't-sent-2']);
  const batch = Array.from({ length: 30 }, (_, i) => ({
    id: `m-${i}`,
    threadId: i === 28 ? 't-sent-1' : i === 29 ? 't-sent-2' : `t-other-${i}`,
  }));
  const prioritized = prioritizeInitialBatch(batch, sentSet, 25);
  assert.equal(prioritized.selected.length, 25);
  assert.equal(prioritized.hasMore, true);
  assert.equal(prioritized.selected[0].threadId, 't-sent-1');
  assert.equal(prioritized.selected[1].threadId, 't-sent-2');

  // 4g. Env audit flags vercel.app/localhost/trycloudflare.com without leaking values
  const prevAppUrl = process.env.APP_PUBLIC_URL;
  process.env.APP_PUBLIC_URL = 'https://preview-abc.vercel.app';
  const envAudit = getProductionEnvAudit();
  assert.ok(envAudit.url_warnings.some((w) => w.name === 'APP_PUBLIC_URL' && w.issue.includes('vercel.app')));
  process.env.APP_PUBLIC_URL = prevAppUrl;

  // 4e. Cron auth 401 cases (including different-length secrets)
  const prevSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'super_secret_token_value';
  assert.equal(isAuthorizedCronRequest({ headers: new Headers({ authorization: 'Bearer short' }) } as any), false);
  assert.equal(isAuthorizedCronRequest({ headers: new Headers({}) } as any), false);
  assert.equal(
    isAuthorizedCronRequest({ headers: new Headers({ authorization: 'Bearer super_secret_token_value' }) } as any),
    true
  );
  process.env.CRON_SECRET = prevSecret;

  // 5. Cloudflare Worker URL validation (explicit ALLOWED_APP_HOSTS allowlist) & stubbed fetch cases
  assert.equal(validateProductionBaseUrl('https://sales.scalepods.tech', '').ok, false);
  assert.equal(validateProductionBaseUrl('http://localhost:3000', 'localhost').ok, false);
  assert.equal(validateProductionBaseUrl('https://abc.trycloudflare.com', 'abc.trycloudflare.com').ok, false);
  assert.equal(
    validateProductionBaseUrl('https://sales-git-feat-scale.vercel.app', 'sales.scalepods.tech').ok,
    false
  );
  assert.equal(
    validateProductionBaseUrl('https://other.example.com', 'sales.scalepods.tech').ok,
    false
  );
  assert.equal(
    validateProductionBaseUrl('https://sales.scalepods.tech/', 'sales.scalepods.tech').ok,
    true
  );

  const okRes = await runScheduledTick(
    {
      APP_BASE_URL: 'https://sales.scalepods.tech',
      ALLOWED_APP_HOSTS: 'sales.scalepods.tech',
      CRON_SECRET: 'test-secret',
    },
    (async (url: any, init: any) => {
      assert.equal(String(url), 'https://sales.scalepods.tech/api/email/cron/tick');
      assert.equal(init.method, 'POST');
      assert.equal(init.headers.Authorization, 'Bearer test-secret');
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as any
  );
  assert.equal(okRes.ok, true);
  assert.equal(okRes.status, 200);

  const auth401 = await runScheduledTick(
    {
      APP_BASE_URL: 'https://sales.scalepods.tech',
      ALLOWED_APP_HOSTS: 'sales.scalepods.tech',
      CRON_SECRET: 'wrong',
    },
    (async () => new Response('Unauthorized', { status: 401 })) as any
  );
  assert.equal(auth401.ok, false);
  assert.equal(auth401.status, 401);

  const err500 = await runScheduledTick(
    {
      APP_BASE_URL: 'https://sales.scalepods.tech',
      ALLOWED_APP_HOSTS: 'sales.scalepods.tech',
      CRON_SECRET: 'test-secret',
    },
    (async () => new Response('Internal Error', { status: 500 })) as any
  );
  assert.equal(err500.ok, false);
  assert.equal(err500.status, 500);

  const timedOut = await runScheduledTick(
    {
      APP_BASE_URL: 'https://sales.scalepods.tech',
      ALLOWED_APP_HOSTS: 'sales.scalepods.tech',
      CRON_SECRET: 'test-secret',
    },
    (async () => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    }) as any
  );
  assert.equal(timedOut.ok, false);
  assert.ok(timedOut.reason?.includes('aborted'));

  const refusedLocal = await runScheduledTick(
    {
      APP_BASE_URL: 'http://localhost:3000',
      ALLOWED_APP_HOSTS: 'sales.scalepods.tech',
      CRON_SECRET: 'test-secret',
    },
    (async () => {
      throw new Error('fetch should not be called for localhost');
    }) as any
  );
  assert.equal(refusedLocal.ok, false);
  assert.equal(refusedLocal.refused, true);

  console.log('ALL_SYNC_RELIABILITY_TESTS_PASS');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
