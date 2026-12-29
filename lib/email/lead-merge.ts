import { queryInChunks } from './chunked-supabase';
import { isMissingColumnError, LEAD_LOCATION_COLUMNS, stripLeadLocationColumns } from './lead-timezone';

/** Lead columns an import may set. */
export const IMPORT_SCALAR_FIELDS = [
  'first_name',
  'last_name',
  'company',
  'phone',
  'job_title',
  'website',
] as const;

const IMPORT_JSON_FIELDS = ['custom_fields', 'custom_variables'] as const;

function isBlank(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
}

function plainObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * Combines an imported row with the lead already stored under that email.
 * A filled cell in the file updates the lead; an empty cell leaves the stored
 * value alone. Custom fields are merged key by key the same way.
 */
export function mergeImportedLead<T extends Record<string, any>>(
  existing: Record<string, any> | null | undefined,
  incoming: T
): T {
  if (!existing) return incoming;
  const merged: Record<string, any> = { ...incoming };
  for (const field of [...IMPORT_SCALAR_FIELDS, ...LEAD_LOCATION_COLUMNS]) {
    if (isBlank(incoming[field]) && !isBlank(existing[field])) merged[field] = existing[field];
  }
  // The readable number goes with the phone it came from.
  if (isBlank(incoming.phone) && !isBlank(existing.phone_e164)) merged.phone_e164 = existing.phone_e164;
  // A timezone someone set by hand stays unless the import gives one explicitly.
  if (existing.timezone_source === 'manual' && !isBlank(existing.timezone) && incoming.timezone_source !== 'explicit') {
    merged.timezone = existing.timezone;
    merged.timezone_source = 'manual';
  }
  // Nor does one worked out from a phone number replace one that came from their city or country.
  if (incoming.timezone_source === 'phone' && !isBlank(existing.timezone) && existing.timezone_source !== 'phone') {
    merged.timezone = existing.timezone;
    merged.timezone_source = existing.timezone_source ?? null;
  }
  for (const field of IMPORT_JSON_FIELDS) {
    const kept = { ...plainObject(existing[field]) };
    for (const [k, v] of Object.entries(plainObject(incoming[field]))) {
      if (!isBlank(v)) kept[k] = v;
    }
    merged[field] = kept;
  }
  return merged as T;
}

/**
 * Loads the stored leads for these emails and returns the rows merged with them,
 * ready for an upsert on (workspace_id, email).
 */
export async function mergeWithStoredLeads<T extends { email: string } & Record<string, any>>(
  supabase: any,
  workspaceId: string,
  rows: T[]
): Promise<T[]> {
  if (rows.length === 0) return rows;
  const baseColumns = ['email', ...IMPORT_SCALAR_FIELDS, ...IMPORT_JSON_FIELDS];
  // Only read and written when the import has a number read in full (needs migration 078).
  const withE164 = rows.some((r) => r.phone_e164);
  const load = (columns: string) =>
    queryInChunks(
      rows.map((r) => r.email),
      async (chunk) => {
        const { data, error } = await supabase
          .from('leads')
          .select(columns)
          .eq('workspace_id', workspaceId)
          .in('email', chunk);
        if (error) throw Object.assign(new Error(error.message), { code: error.code });
        return (data || []) as Array<Record<string, any>>;
      },
      { chunkSize: 200, concurrency: 4 }
    );
  // A database without migration 078 (then without 064 either) merges on the columns it has.
  const attempts: Array<{ columns: string[]; keep: (r: T[]) => T[] }> = [
    ...(withE164 ? [{ columns: [...baseColumns, 'phone_e164', ...LEAD_LOCATION_COLUMNS], keep: (r: T[]) => r }] : []),
    { columns: [...baseColumns, ...LEAD_LOCATION_COLUMNS], keep: withE164 ? withoutE164 : (r: T[]) => r },
    { columns: baseColumns, keep: (r: T[]) => withoutE164(stripLeadLocationColumns(r)) },
  ];
  let stored: Array<Record<string, any>> = [];
  for (const [i, { columns, keep }] of attempts.entries()) {
    try {
      stored = await load(columns.join(', '));
      rows = keep(rows);
      break;
    } catch (err) {
      if (!isMissingColumnError(err) || i === attempts.length - 1) throw err;
    }
  }
  const byEmail = new Map(stored.map((r) => [String(r.email).toLowerCase(), r]));
  return rows.map((r) => mergeImportedLead(byEmail.get(r.email.toLowerCase()), r));
}

/** Drops phone_e164 from rows, for databases that don't have it yet (the trigger of 078 fills it later). */
function withoutE164<T extends Record<string, any>>(rows: T[]): T[] {
  return rows.map(({ phone_e164: _drop, ...rest }) => rest as unknown as T);
}

/**
 * Upserts lead rows on (workspace_id, email). If the database doesn't have the
 * 064 location columns yet, writes the rows again without them.
 */
export async function upsertLeadRows(supabase: any, rows: Array<Record<string, any>>): Promise<void> {
  if (rows.length === 0) return;
  // every row of one write has the same columns, or the missing ones would be set to null
  if (rows.some((r) => 'phone_e164' in r)) rows = rows.map((r) => ({ ...r, phone_e164: r.phone_e164 ?? null }));
  let error: any = null;
  for (const attempt of [rows, ...(rows.some((r) => 'phone_e164' in r) ? [withoutE164(rows)] : []), withoutE164(stripLeadLocationColumns(rows))]) {
    ({ error } = await supabase.from('leads').upsert(attempt, { onConflict: 'workspace_id,email', ignoreDuplicates: false }));
    if (!error || !isMissingColumnError(error)) break;
  }
  if (error) throw new Error(error.message);
}
