'use client';

interface CacheEntry {
  data: any;
  expiresAt: number;
}

const responseCache = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, { promise: Promise<any>; startedAt: number }>();
/** With no caching asked for, only callers this close together share one request. */
const SHARE_UNCACHED_MS = 2_000;

/**
 * Deduplicates concurrent identical GET fetches and serves fresh cached JSON
 * within `ttlMs` so tab switching does not re-fetch workspace/billing metadata.
 */
export async function cachedFetchJson<T = any>(
  url: string,
  options: {
    ttlMs?: number;
    signal?: AbortSignal;
    force?: boolean;
  } = {}
): Promise<T> {
  const ttlMs = options.ttlMs ?? 30_000;
  const now = Date.now();

  if (!options.force) {
    const cached = responseCache.get(url);
    if (cached && cached.expiresAt > now) {
      return cached.data as T;
    }

    const running = inFlightRequests.get(url);
    const existing = running && (ttlMs > 0 || now - running.startedAt < SHARE_UNCACHED_MS) ? running.promise : null;
    if (existing) {
      if (options.signal) {
        if (options.signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        return await new Promise<T>((resolve, reject) => {
          const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
          options.signal!.addEventListener('abort', onAbort, { once: true });
          existing.then(
            (val) => {
              options.signal!.removeEventListener('abort', onAbort);
              resolve(val as T);
            },
            (err) => {
              options.signal!.removeEventListener('abort', onAbort);
              reject(err);
            }
          );
        });
      }
      return (await existing) as T;
    }
  }

  const reqPromise = (async () => {
    const res = await fetch(url, { signal: options.signal });
    const data = await res.json();
    if (res.ok && data?.success !== false && ttlMs > 0) {
      responseCache.set(url, {
        data,
        expiresAt: Date.now() + ttlMs,
      });
    }
    return data;
  })();

  if (!options.signal) {
    inFlightRequests.set(url, { promise: reqPromise, startedAt: now });
  }

  try {
    return (await reqPromise) as T;
  } finally {
    if (inFlightRequests.get(url)?.promise === reqPromise) inFlightRequests.delete(url);
  }
}

export function invalidateClientCache(urlPrefix?: string): void {
  if (!urlPrefix) {
    responseCache.clear();
    return;
  }
  for (const key of Array.from(responseCache.keys())) {
    if (key.startsWith(urlPrefix)) {
      responseCache.delete(key);
    }
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('scalepods:data-mutated', () => {
    invalidateClientCache();
  });
}
