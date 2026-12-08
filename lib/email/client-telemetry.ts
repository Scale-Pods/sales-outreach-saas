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
    const sanitizedMessage = rawMsg
      .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED]")
      .replace(/\b(sk|rk|rzp)_(live|test)_[A-Za-z0-9]+/gi, "[REDACTED_KEY]")
      .slice(0, 800);

    void fetch("/api/email/telemetry/client-error", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: sanitizedMessage || "Unexpected client error",
        route: window.location.pathname.slice(0, 300),
        errorCode: options.errorCode,
        correlationId: error?.digest ? String(error.digest).slice(0, 100) : undefined,
        boundary: options.boundary,
      }),
    }).catch(() => {});
  } catch {
    // Non-blocking telemetry failure must never crash recovery UI
  }
}
