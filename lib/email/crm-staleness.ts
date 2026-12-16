/** How the CRM decides a deal has gone quiet. Kept in one place so the board and its help text agree. */
export const STALE_AFTER_DAYS = 7;
const DAY_MS = 86_400_000;

export function dealIdleDays(deal: { updated_at?: string | null; created_at?: string | null }, now = Date.now()): number {
  const ts = new Date(deal.updated_at || deal.created_at || now).getTime();
  if (!Number.isFinite(ts)) return 0;
  return Math.max(0, Math.floor((now - ts) / DAY_MS));
}

export function isDealStale(deal: { stage?: string | null; updated_at?: string | null; created_at?: string | null }, now = Date.now()): boolean {
  if (deal.stage === 'won' || deal.stage === 'lost') return false;
  return dealIdleDays(deal, now) >= STALE_AFTER_DAYS;
}

export function staleExplanation(days: number): string {
  return `Nothing has happened on this deal for ${days} days. An open deal is marked stale after ${STALE_AFTER_DAYS} days with no stage change, value or note edit, or task added or completed. Any of those resets the count.`;
}

/** Parses an optional due date from a request body. undefined = not sent, null = clear, 'invalid' = reject. */
export function parseDueAt(value: unknown): string | null | undefined | 'invalid' {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > 40) return 'invalid';
  const ms = new Date(value).getTime();
  if (!Number.isFinite(ms)) return 'invalid';
  const year = new Date(ms).getUTCFullYear();
  if (year < 2000 || year > 2100) return 'invalid';
  return new Date(ms).toISOString();
}
