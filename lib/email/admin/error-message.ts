/**
 * A readable message for anything a handler can throw. Razorpay's SDK and Supabase reject with plain
 * objects, not Errors, which used to surface as "Admin handler failed" or "[object Object]".
 */
export function describeError(err: unknown, fallback = 'Something went wrong'): string {
  if (!err) return fallback;
  if (typeof err === 'string') return err.slice(0, 500) || fallback;
  if (err instanceof Error && err.message) return err.message.slice(0, 500);
  if (typeof err === 'object') {
    const e = err as Record<string, any>;
    // Razorpay: { statusCode, error: { code, description, reason, field } }
    const rzp = e.error && typeof e.error === 'object' ? e.error : null;
    if (rzp && (rzp.description || rzp.code)) {
      const parts = [rzp.description || rzp.code, rzp.field ? `(field: ${rzp.field})` : '', e.statusCode ? `[HTTP ${e.statusCode}]` : ''];
      return `Razorpay: ${parts.filter(Boolean).join(' ')}`.slice(0, 500);
    }
    // PostgREST / Supabase: { message, details, hint, code }
    if (typeof e.message === 'string' && e.message) {
      const extra = [e.details, e.hint, e.code ? `code ${e.code}` : ''].filter((x) => typeof x === 'string' && x);
      return [e.message, ...extra].join(' · ').slice(0, 500);
    }
    if (typeof e.error === 'string' && e.error) return e.error.slice(0, 500);
    try {
      const json = JSON.stringify(err);
      if (json && json !== '{}') return json.slice(0, 500);
    } catch {
      // circular
    }
  }
  return fallback;
}
