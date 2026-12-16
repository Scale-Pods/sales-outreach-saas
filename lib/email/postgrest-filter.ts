/**
 * Helpers for building PostgREST `.or()` filter strings from user input.
 *
 * `.or()` takes a raw filter string, so a search like `Smith, John` or `acme (uk)`
 * split into extra conditions or broke the query, and `%` / `_` acted as LIKE
 * wildcards. Values are double-quoted (PostgREST reserves `,` `.` `:` `(` `)`
 * only outside quotes), and LIKE metacharacters are escaped.
 */

/** Quote a literal value for use inside a PostgREST filter string. */
export function quotePostgrestValue(value: string): string {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Escape LIKE/ILIKE metacharacters so the term matches literally. */
export function escapeLikePattern(term: string): string {
  return String(term).replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Quoted `%term%` pattern for `col.ilike.<pattern>` inside `.or()`. */
export function ilikeContains(term: string): string {
  return quotePostgrestValue(`%${escapeLikePattern(term)}%`);
}

/** Quoted exact (case-insensitive) pattern for `col.ilike.<pattern>`. */
export function ilikeExact(term: string): string {
  return quotePostgrestValue(escapeLikePattern(term));
}

/** `a.ilike."%t%",b.ilike."%t%"` across columns; empty string when term is blank. */
export function orIlikeContains(columns: string[], term: string, maxLength = 200): string {
  const t = String(term || '').trim().slice(0, maxLength);
  if (!t) return '';
  const pattern = ilikeContains(t);
  return columns.map((c) => `${c}.ilike.${pattern}`).join(',');
}
