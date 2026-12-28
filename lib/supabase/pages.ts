/** Server only: reading more rows than one request returns (Supabase stops at 1,000). */
import { db } from "./admin";

export const PAGE = 1000;

/**
 * Every row of a query that has a fixed order, up to `max` pages. `more`: rows were left unread.
 * The query must not carry its own limit or offset.
 */
export async function pages<T>(query: string, max = 50): Promise<{ rows: T[]; more: boolean }> {
    const rows: T[] = [];
    for (let i = 0; i < max; i++) {
        const next = await db.get<T[]>(`${query}&limit=${PAGE}&offset=${i * PAGE}`);
        rows.push(...next);
        if (next.length < PAGE) return { rows, more: false };
    }
    return { rows, more: true };
}
