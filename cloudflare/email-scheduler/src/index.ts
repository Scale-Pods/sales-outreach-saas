export interface Env {
  APP_BASE_URL: string;
  CRON_SECRET: string;
  ALLOWED_APP_HOSTS: string;
}

export interface TickAttemptResult {
  ok: boolean;
  refused?: boolean;
  reason?: string;
  status?: number;
  durationMs: number;
  bodyPreview?: string;
}

const DISALLOWED_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\.\d+\.\d+\.\d+$/,
  /^0\.0\.0\.0$/,
  /^\[::1\]$/,
  /^::1$/,
  /\.trycloudflare\.com$/i,
  /\.ngrok(-free)?\.app$/i,
  /\.ngrok\.io$/i,
  /\.loca\.lt$/i,
];

/**
 * Validates APP_BASE_URL against:
 * 1) HTTPS scheme requirement
 * 2) Local/tunnel host denylist
 * 3) Explicit ALLOWED_APP_HOSTS allowlist (comma-separated; empty = refuse everything)
 */
export function validateProductionBaseUrl(
  rawUrl: string,
  allowedHostsRaw: string = ''
): { ok: true; baseUrl: string } | { ok: false; reason: string } {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    return { ok: false, reason: 'APP_BASE_URL is empty' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'APP_BASE_URL is not a valid URL' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: `APP_BASE_URL must use https:// (got ${parsed.protocol})` };
  }

  const host = parsed.hostname.toLowerCase();
  if (DISALLOWED_HOST_PATTERNS.some((re) => re.test(host))) {
    return { ok: false, reason: `APP_BASE_URL host "${host}" is a local/tunnel host` };
  }

  const allowedHosts = (allowedHostsRaw || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);

  if (allowedHosts.length === 0) {
    return { ok: false, reason: 'ALLOWED_APP_HOSTS is empty (refusing all hosts by default)' };
  }

  if (!allowedHosts.includes(host)) {
    return {
      ok: false,
      reason: `APP_BASE_URL host "${host}" is not in ALLOWED_APP_HOSTS`,
    };
  }

  return { ok: true, baseUrl: `${parsed.protocol}//${parsed.host}` };
}

export async function runScheduledTick(
  env: Partial<Env>,
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = 55_000
): Promise<TickAttemptResult> {
  const started = Date.now();
  const check = validateProductionBaseUrl(env.APP_BASE_URL || '', env.ALLOWED_APP_HOSTS || '');
  if (!check.ok) {
    console.error(`[email-scheduler] Refusing to run: ${check.reason}`);
    return { ok: false, refused: true, reason: check.reason, durationMs: Date.now() - started };
  }

  const secret = (env.CRON_SECRET || '').trim();
  if (!secret) {
    console.error('[email-scheduler] Refusing to run: CRON_SECRET is missing');
    return { ok: false, refused: true, reason: 'CRON_SECRET is missing', durationMs: Date.now() - started };
  }

  const targetUrl = `${check.baseUrl}/api/email/cron/tick`;
  try {
    const res = await fetchImpl(targetUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
        'User-Agent': 'ScalePods-Cloudflare-Email-Scheduler/1.0',
      },
      body: '{}',
      signal: AbortSignal.timeout(timeoutMs),
    });

    const text = await res.text().catch(() => '');
    const durationMs = Date.now() - started;
    const preview = text.slice(0, 300);

    if (!res.ok) {
      console.error(
        `[email-scheduler] Non-2xx response status=${res.status} duration_ms=${durationMs} body=${preview}`
      );
      return { ok: false, status: res.status, durationMs, bodyPreview: preview };
    }

    console.log(`[email-scheduler] status=${res.status} duration_ms=${durationMs} body=${preview}`);
    return { ok: true, status: res.status, durationMs, bodyPreview: preview };
  } catch (err) {
    const durationMs = Date.now() - started;
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[email-scheduler] Request failed/timed out after ${durationMs}ms: ${msg}`);
    return { ok: false, reason: msg, durationMs };
  }
}

export default {
  async fetch(): Promise<Response> {
    return new Response('Not Found', { status: 404 });
  },

  async scheduled(
    _event: unknown,
    env: Env,
    ctx: { waitUntil(promise: Promise<unknown>): void }
  ): Promise<void> {
    ctx.waitUntil(runScheduledTick(env));
  },
};
