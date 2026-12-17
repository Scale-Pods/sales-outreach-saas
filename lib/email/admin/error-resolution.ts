/**
 * Marking error events as resolved from the admin Errors & Bugs tab.
 *
 * ops.error_events has no resolved column, so the mark lives in the row's metadata
 * (resolved_at, resolved_by, resolved_note). Reopening removes those keys. Every call goes
 * through withAdminAction, so the audit log keeps who resolved what and when.
 */

type Db = { from: (table: string) => any };

export interface ErrorEventLike {
  id: string;
  metadata?: Record<string, unknown> | null;
}

export function isResolvedError(ev: ErrorEventLike | null | undefined): boolean {
  const m = ev?.metadata;
  return !!(m && typeof m === 'object' && typeof (m as any).resolved_at === 'string' && (m as any).resolved_at);
}

export function resolvedMetadata(
  metadata: Record<string, unknown> | null | undefined,
  resolved: boolean,
  by: string,
  nowIso: string,
  note?: string
): Record<string, unknown> {
  const base: Record<string, unknown> = { ...(metadata && typeof metadata === 'object' ? metadata : {}) };
  delete base.resolved_at;
  delete base.resolved_by;
  delete base.resolved_note;
  if (!resolved) return base;
  base.resolved_at = nowIso;
  base.resolved_by = by;
  if (note && note.trim()) base.resolved_note = note.trim().slice(0, 300);
  return base;
}

export interface ErrorResolutionResult {
  changed: string[];
  unchanged: string[];
  missing: string[];
}

export async function setErrorsResolved(
  opsDb: Db,
  workspaceId: string,
  ids: string[],
  resolved: boolean,
  by: string,
  opts: { now?: Date; note?: string } = {}
): Promise<ErrorResolutionResult> {
  const nowIso = (opts.now ?? new Date()).toISOString();
  const unique = Array.from(new Set(ids)).slice(0, 200);
  const { data, error } = await opsDb
    .from('error_events')
    .select('id, metadata')
    .eq('workspace_id', workspaceId)
    .in('id', unique);
  if (error) throw new Error(error.message || 'Could not load the error events');
  const rows = (data || []) as ErrorEventLike[];
  const found = new Set(rows.map((r) => r.id));
  const out: ErrorResolutionResult = { changed: [], unchanged: [], missing: unique.filter((id) => !found.has(id)) };

  for (const row of rows) {
    if (isResolvedError(row) === resolved) {
      out.unchanged.push(row.id);
      continue;
    }
    const { error: upErr } = await opsDb
      .from('error_events')
      .update({ metadata: resolvedMetadata(row.metadata, resolved, by, nowIso, opts.note) })
      .eq('id', row.id)
      .eq('workspace_id', workspaceId);
    if (upErr) throw new Error(upErr.message || 'Could not update an error event');
    out.changed.push(row.id);
  }
  return out;
}
