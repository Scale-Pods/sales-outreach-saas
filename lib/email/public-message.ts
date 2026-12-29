/**
 * Keeps backend details out of what people see. Our own plain sentences pass through; anything that
 * names database tables, storage, keys, hosts or an AI provider's raw answer becomes the fallback.
 */
const INTERNAL_DETAIL =
  /relation\s|column\s|constraint|violates|duplicate key|syntax error|permission denied|row-level security|schema cache|invalid input syntax|PGRST|supabase|postgres|\bJWT\b|ECONN|ENOTFOUND|ETIMEDOUT|fetch failed|API_KEY|request failed:|\bbucket\b|\n\s*at |[{}]\s*"|https?:\/\//i;

export function publicMessage(err: unknown, fallback: string): string {
  const message = typeof err === 'string' ? err : (err as { message?: unknown } | null | undefined)?.message;
  if (typeof message !== 'string' || !message.trim() || INTERNAL_DETAIL.test(message)) return fallback;
  return message.slice(0, 300);
}
