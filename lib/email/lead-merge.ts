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
  // A timezone someone set by hand stays unless the import gives one explicitly.
  if (existing.timezone_source === 'manual' && !isBlank(existing.timezone) && incoming.timezone_source !== 'explicit') {
    merged.timezone = existing.timezone;
    merged.timezone_source = 'manual';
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
  let withLocation = true;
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
  let stored: Array<Record<string, any>>;
  try {
    stored = await load([...baseColumns, ...LEAD_LOCATION_COLUMNS].join(', '));
  } catch (err) {
    // Database without migration 064 yet: merge on the old columns only.
    if (!isMissingColumnError(err)) throw err;
    withLocation = false;
    stored = await load(baseColumns.join(', '));
  }
  if (!withLocation) rows = stripLeadLocationColumns(rows);
  const byEmail = new Map(stored.map((r) => [String(r.email).toLowerCase(), r]));
  return rows.map((r) => mergeImportedLead(byEmail.get(r.email.toLowerCase()), r));
}

/**
 * Upserts lead rows on (workspace_id, email). If the database doesn't have the
 * 064 location columns yet, writes the rows again without them.
 */
export async function upsertLeadRows(supabase: any, rows: Array<Record<string, any>>): Promise<void> {
  if (rows.length === 0) return;
  let { error } = await supabase.from('leads').upsert(rows, {
    onConflict: 'workspace_id,email',
    ignoreDuplicates: false,
  });
  if (error && isMissingColumnError(error)) {
    ({ error } = await supabase.from('leads').upsert(stripLeadLocationColumns(rows), {
      onConflict: 'workspace_id,email',
      ignoreDuplicates: false,
    }));
  }
  if (error) throw new Error(error.message);
}
