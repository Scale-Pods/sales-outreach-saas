import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { logger } from '@/lib/email/logger';

interface RateLimitBucket {
  timestamps: number[];
}

const GLOBAL_BUCKETS_KEY = '__scalepods_rate_limit_buckets__';

function getBucketsMap(): Map<string, RateLimitBucket> {
  const g = globalThis as any;
  if (!g[GLOBAL_BUCKETS_KEY]) {
    g[GLOBAL_BUCKETS_KEY] = new Map<string, RateLimitBucket>();
  }
  return g[GLOBAL_BUCKETS_KEY];
}

export interface RateLimitOptions {
  namespace: string;
  limit: number;
  windowMs: number;
  userId?: string | null;
  request?: NextRequest;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * The client IP to rate limit on. Headers set by the hosting edge come first: on Vercel,
 * x-vercel-forwarded-for and x-real-ip are written by the platform and can't be set by the
 * caller, while the first x-forwarded-for entry is whatever the client sent.
 */
export function clientIpForRateLimit(headers: Headers): string {
  const vercel = headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim();
  if (vercel) return vercel;
  const realIp = headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  return headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
}

function getClientIpHash(request?: NextRequest): string {
  if (!request) return 'unknown';
  const rawIp = clientIpForRateLimit(request.headers);
  return crypto.createHash('sha256').update(rawIp).digest('hex').slice(0, 16);
}

/**
 * In-memory sliding window rate limiter keyed by user_id or hashed IP.
 * Returns HTTP 429 + Retry-After header when exceeded.
 */
export function checkRateLimit(opts: RateLimitOptions): RateLimitResult {
  const now = Date.now();
  const windowStart = now - opts.windowMs;
  const actorKey = opts.userId ? `u:${opts.userId}` : `ip:${getClientIpHash(opts.request)}`;
  const key = `${opts.namespace}:${actorKey}`;

  const buckets = getBucketsMap();

  // Opportunistic prune to keep memory bounded
  if (buckets.size > 5000) {
    for (const [k, b] of Array.from(buckets.entries())) {
      if (b.timestamps.length === 0 || b.timestamps[b.timestamps.length - 1] < windowStart) {
        buckets.delete(k);
      }
    }
  }

  const bucket = buckets.get(key) || { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((ts) => ts > windowStart);

  if (bucket.timestamps.length >= opts.limit) {
    const oldestInWindow = bucket.timestamps[0] || now;
    const retryAfterMs = Math.max(1000, oldestInWindow + opts.windowMs - now);
    const retryAfterSeconds = Math.ceil(retryAfterMs / 1000);
    buckets.set(key, bucket);
    return {
      allowed: false,
      limit: opts.limit,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  bucket.timestamps.push(now);
  buckets.set(key, bucket);

  return {
    allowed: true,
    limit: opts.limit,
    remaining: Math.max(0, opts.limit - bucket.timestamps.length),
    retryAfterSeconds: 0,
  };
}

/**
 * Convenience helper returning a formatted NextResponse 429 if rate-limited, or null if allowed.
 */
export function enforceRateLimit(opts: RateLimitOptions): NextResponse | null {
  const res = checkRateLimit(opts);
  if (res.allowed) return null;

  return formatRateLimitResponse(res);
}

function formatRateLimitResponse(res: RateLimitResult): NextResponse {
  return NextResponse.json(
    {
      success: false,
      code: 'RATE_LIMITED',
      error: `Rate limit exceeded. Please retry in ${res.retryAfterSeconds}s.`,
      retry_after_seconds: res.retryAfterSeconds,
    },
    {
      status: 429,
      headers: {
        'Retry-After': String(res.retryAfterSeconds),
        'X-RateLimit-Limit': String(res.limit),
        'X-RateLimit-Remaining': String(res.remaining),
      },
    }
  );
}

/**
 * Persistent Postgres-backed rate limiter via atomic `check_rate_limit` RPC.
 * Falls back cleanly to in-memory sliding window if Postgres is temporarily unreachable.
 */
export async function checkPersistentRateLimit(
  opts: RateLimitOptions
): Promise<RateLimitResult> {
  const windowSeconds = Math.max(1, Math.ceil(opts.windowMs / 1000));
  const actorKey = opts.userId ? `u:${opts.userId}` : `ip:${getClientIpHash(opts.request)}`;
  const bucketKey = `${opts.namespace}:${actorKey}`;

  try {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc('check_rate_limit', {
      p_bucket_key: bucketKey,
      p_max_hits: opts.limit,
      p_window_seconds: windowSeconds,
    });

    const row = Array.isArray(data) ? data[0] : data;
    if (!error && row && typeof row.allowed === 'boolean') {
      const hitCount = Number(row.hit_count || 1);
      return {
        allowed: row.allowed,
        limit: opts.limit,
        remaining: Math.max(0, opts.limit - hitCount),
        retryAfterSeconds: Number(row.retry_after_seconds || 0),
      };
    }

    if (error) {
      logger.warn({
        service: 'rate-limit',
        action: 'rpc_fallback',
        error_code: error.code || 'RPC_ERROR',
        namespace: opts.namespace,
      });
    }
  } catch (err: any) {
    logger.warn({
      service: 'rate-limit',
      action: 'rpc_exception_fallback',
      namespace: opts.namespace,
      error: err?.message || 'unknown',
    });
  }

  return checkRateLimit(opts);
}

/**
 * Persistent serverless rate limit gate returning HTTP 429 + `Retry-After` if exceeded.
 */
export async function enforcePersistentRateLimit(
  opts: RateLimitOptions
): Promise<NextResponse | null> {
  const res = await checkPersistentRateLimit(opts);
  if (res.allowed) return null;
  return formatRateLimitResponse(res);
}
