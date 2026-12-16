import { queryInChunks } from './chunked-supabase';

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
  for (const field of IMPORT_SCALAR_FIELDS) {
    if (isBlank(incoming[field]) && !isBlank(existing[field])) merged[field] = existing[field];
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
  const columns = ['email', ...IMPORT_SCALAR_FIELDS, ...IMPORT_JSON_FIELDS].join(', ');
  const stored = await queryInChunks(
    rows.map((r) => r.email),
    async (chunk) => {
      const { data, error } = await supabase
        .from('leads')
        .select(columns)
        .eq('workspace_id', workspaceId)
        .in('email', chunk);
      if (error) throw new Error(error.message);
      return (data || []) as Array<Record<string, any>>;
    },
    { chunkSize: 200, concurrency: 4 }
  );
  const byEmail = new Map(stored.map((r) => [String(r.email).toLowerCase(), r]));
  return rows.map((r) => mergeImportedLead(byEmail.get(r.email.toLowerCase()), r));
}
