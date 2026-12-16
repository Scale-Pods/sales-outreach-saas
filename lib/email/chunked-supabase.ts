import { mapWithConcurrency } from './decision-engine';

export const DEFAULT_IN_CHUNK_SIZE = 200;
export const DEFAULT_INSERT_CHUNK_SIZE = 500;
export const DEFAULT_CHUNK_CONCURRENCY = 4;

/**
 * Splits an array into bounded slices so PostgREST URL filters (.in)
 * and JSON bodies never trigger 414 URI Too Long or statement limits.
 */
export function chunkArray<T>(items: T[], chunkSize: number): T[][] {
  const safeSize = Math.max(1, Math.floor(chunkSize));
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    out.push(items.slice(i, i + safeSize));
  }
  return out;
}

/**
 * Runs a chunked lookup callback (chunk size <= 200, concurrency <= 4) and flattens results.
 */
export async function queryInChunks<TItem, TRow>(
  items: TItem[],
  fetcher: (chunk: TItem[]) => Promise<TRow[]>,
  options?: { chunkSize?: number; concurrency?: number }
): Promise<TRow[]> {
  if (!items || items.length === 0) return [];
  const chunks = chunkArray(items, options?.chunkSize ?? DEFAULT_IN_CHUNK_SIZE);
  const perChunkResults = await mapWithConcurrency(
    chunks,
    options?.concurrency ?? DEFAULT_CHUNK_CONCURRENCY,
    fetcher
  );
  return perChunkResults.flat();
}

/**
 * Runs a chunked write/upsert callback (chunk size 500, concurrency 2).
 */
export async function writeInChunks<TRow, TOut = void>(
  rows: TRow[],
  writer: (chunk: TRow[]) => Promise<TOut>,
  options?: { chunkSize?: number; concurrency?: number }
): Promise<TOut[]> {
  if (!rows || rows.length === 0) return [];
  const chunks = chunkArray(rows, options?.chunkSize ?? DEFAULT_INSERT_CHUNK_SIZE);
  return mapWithConcurrency(chunks, options?.concurrency ?? 2, writer);
}

/**
 * Read every row of a PostgREST query in pages. A single select is capped by the
 * project's max-rows setting (1,000 by default) and silently returns a partial
 * result, so reports built on one select are wrong for large workspaces.
 *
 * `makeQuery` must return a fresh builder each call; it is ordered by `orderColumn`
 * so pages are stable. Stops at `maxRows` and reports `truncated` when it does.
 */
export async function fetchAllRows<TRow = any>(
  makeQuery: () => any,
  options: { pageSize?: number; maxRows?: number; orderColumn?: string | null } = {}
): Promise<{ rows: TRow[]; truncated: boolean; error: any | null }> {
  const pageSize = Math.max(1, options.pageSize ?? 1000);
  const maxRows = Math.max(pageSize, options.maxRows ?? 100_000);
  // null: the caller's builder already sets a stable order (it must end in a unique column).
  const orderColumn = options.orderColumn === undefined ? 'id' : options.orderColumn;
  const rows: TRow[] = [];
  for (let from = 0; from < maxRows; from += pageSize) {
    const to = Math.min(from + pageSize, maxRows) - 1;
    const base = orderColumn ? makeQuery().order(orderColumn, { ascending: true }) : makeQuery();
    const { data, error } = await base.range(from, to);
    if (error) return { rows, truncated: false, error };
    const page = (data || []) as TRow[];
    rows.push(...page);
    if (page.length < to - from + 1) return { rows, truncated: false, error: null };
  }
  return { rows, truncated: true, error: null };
}
