/**
 * Best-effort client crash reporter for Next.js ErrorBoundary components.
 * Strips token-like substrings before transmitting to `/api/email/telemetry/client-error`.
 */
export function reportClientError(
  error: (Error & { digest?: string }) | undefined,
  options: { boundary: string; errorCode: string }
): void {
  if (typeof window === "undefined") return;
  try {
    const rawMsg = error?.message || `${options.boundary} render failure`;
    const sanitizedMessage = redact(rawMsg).slice(0, 800);

    void fetch("/api/email/telemetry/client-error", {
      method: "POST",
      keepalive: true, // still delivered when the page reloads right after (stale build recovery)
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: sanitizedMessage || "Unexpected client error",
        route: window.location.pathname.slice(0, 300),
        errorCode: options.errorCode,
        correlationId: error?.digest ? String(error.digest).slice(0, 100) : undefined,
        boundary: options.boundary,
        // the stack is what tells "i is not a function" apart from a real bug: keep the top of it
        stack: error?.stack ? redact(String(error.stack)).slice(0, 1500) : undefined,
        staleBuild: isStaleBuildError(error),
        buildId: buildId(),
      }),
    }).catch(() => {});
  } catch {
    // Non-blocking telemetry failure must never crash recovery UI
  }
}

function redact(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED]")
    .replace(/\b(sk|rk|rzp)_(live|test)_[A-Za-z0-9]+/gi, "[REDACTED_KEY]");
}

function buildId(): string | undefined {
  try {
    const id = (window as any).__NEXT_DATA__?.buildId;
    return typeof id === "string" ? id.slice(0, 60) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A tab still running the previous deploy asks for code that no longer exists. Turbopack reports it as
 * "Failed to load chunk", webpack as ChunkLoadError, and a half-old, half-new page shows up as minified
 * "x is not a function". A fresh page load fixes all of them.
 */
const STALE_BUILD = /Failed to load chunk|Loading chunk|ChunkLoadError|Loading CSS chunk|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|^[a-zA-Z_$][\w$]{0,2} is not a function$/i;

export function isStaleBuildError(error: { message?: string; name?: string } | null | undefined): boolean {
  if (!error) return false;
  return STALE_BUILD.test(String(error.message || "")) || String(error.name || "") === "ChunkLoadError";
}

const RELOAD_KEY = "sp_stale_build_reload";

/**
 * Reloads the page once to pick up the new deploy. Returns true when a reload was started. If the same
 * page already reloaded in the last minute it doesn't loop: the error screen shows instead.
 */
export function reloadOnceForStaleBuild(error: { message?: string; name?: string } | null | undefined): boolean {
  if (typeof window === "undefined" || !isStaleBuildError(error)) return false;
  try {
    const path = window.location.pathname;
    const last = JSON.parse(window.sessionStorage.getItem(RELOAD_KEY) || "null") as { path?: string; at?: number } | null;
    if (last && last.path === path && typeof last.at === "number" && Date.now() - last.at < 60_000) return false;
    window.sessionStorage.setItem(RELOAD_KEY, JSON.stringify({ path, at: Date.now() }));
  } catch {
    // no sessionStorage: we can't remember that we already reloaded, so don't risk a loop
    return false;
  }
  window.location.reload();
  return true;
}
