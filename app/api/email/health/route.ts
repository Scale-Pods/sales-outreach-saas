import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { logger } from '@/lib/email/logger';
import { getSystemMailStatus, getSystemMailerHealthMetrics } from '@/lib/platform/mailer';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Unauthenticated deep healthcheck endpoint for uptime monitors & load balancers.
 * Verifies DB connectivity, latency, and required env presence (boolean flags only; zero secrets).
 */
export async function GET(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const startedAt = Date.now();

  let dbConnected = false;
  let dbLatencyMs: number | null = null;
  let workerLastSeenAt: string | null = null;

  const envChecks = {
    supabase_url: Boolean((process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '').trim()),
    supabase_service_key: Boolean(
      (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '').trim()
    ),
    encryption_key: Boolean((process.env.ENCRYPTION_KEY || '').trim()),
    unsubscribe_secret: Boolean(
      (
        process.env.UNSUBSCRIBE_TOKEN_SECRET ||
        process.env.UNSUBSCRIBE_SECRET ||
        process.env.NEXTAUTH_SECRET ||
        ''
      ).trim()
    ),
    cron_secret: Boolean((process.env.CRON_SECRET || '').trim()),
    system_mail_provider: getSystemMailStatus().provider,
    razorpay_configured: Boolean(
      (process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || '').trim() &&
        (process.env.RAZORPAY_KEY_SECRET || '').trim() &&
        (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim()
    ),
  };

  try {
    const dbStart = Date.now();
    const admin = createAdminClient();
    const { error: pingErr } = await admin.from('workspaces').select('id').limit(1);
    dbLatencyMs = Date.now() - dbStart;
    dbConnected = !pingErr;

    if (dbConnected) {
      const { data: sysHb } = await admin
        .from('system_heartbeats')
        .select('last_seen_at')
        .order('last_seen_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (sysHb?.last_seen_at) {
        workerLastSeenAt = sysHb.last_seen_at;
      } else {
        const { data: workerHb } = await admin
          .from('worker_heartbeats')
          .select('last_finished_at, updated_at')
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        workerLastSeenAt = workerHb?.last_finished_at || workerHb?.updated_at || null;
      }
    }
  } catch {
    dbConnected = false;
  }

  const coreHealthy =
    dbConnected && envChecks.supabase_url && envChecks.supabase_service_key && envChecks.encryption_key;
  const status = coreHealthy ? 'ok' : 'degraded';

  if (!coreHealthy) {
    logger.error({
      service: 'health',
      action: 'healthcheck_degraded',
      correlation_id: correlationId,
      duration_ms: Date.now() - startedAt,
      db_connected: dbConnected,
      env_checks: envChecks,
    });
  }

  const mailerMetrics = await getSystemMailerHealthMetrics().catch(() => ({
    active_provider: getSystemMailStatus().provider,
    last_failover_at: null,
    failures_24h: 0,
  }));

  return NextResponse.json(
    {
      status,
      correlation_id: correlationId,
      db: dbConnected ? 'connected' : 'disconnected',
      db_latency_ms: dbLatencyMs,
      worker_last_seen_at: workerLastSeenAt,
      mailer: mailerMetrics,
      checks: {
        database: dbConnected,
        env: envChecks,
      },
      uptime_seconds: Math.floor(process.uptime()),
    },
    {
      status: coreHealthy ? 200 : 503,
      headers: { 'x-correlation-id': correlationId },
    }
  );
}
