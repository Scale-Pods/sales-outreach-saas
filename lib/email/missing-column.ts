/**
 * True when a write or read failed because the database doesn't have a column yet (a migration
 * that hasn't run). Postgres itself answers 42703, but Supabase's API answers PGRST204 when a
 * write names an unknown column, before Postgres sees it. Checking only one of the two made
 * fallbacks for older databases never run.
 */
export function isMissingColumn(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false;
  const code = String(error.code || '');
  return code === '42703' || code === 'PGRST204';
}

/** Missing column, or a value an older CHECK constraint doesn't allow yet (23514). */
export function isOlderSchemaError(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  return isMissingColumn(error) || String(error?.code || '') === '23514';
}
