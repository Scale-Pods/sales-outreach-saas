/**
 * The few database calls the stop rules need, over either of the app's two clients (the email engine
 * uses the Supabase client, WhatsApp the REST helper), so both ask exactly the same questions.
 */
import { db } from "@/lib/supabase/admin";
import { escapeLikePattern } from "@/lib/email/postgrest-filter";

export type Filter = [column: string, op: "eq" | "neq" | "in" | "is_null" | "gte" | "ilike", value?: unknown];
export type SelectOptions = { order?: { column: string; ascending: boolean }; limit?: number };

export interface Store {
    select<T = any>(table: string, columns: string, filters: Filter[], opts?: SelectOptions): Promise<T[]>;
    update<T = { id: string }>(table: string, patch: Record<string, unknown>, filters: Filter[]): Promise<T[]>;
    /** Adds rows; with onConflict, a row that is already there is left as it is. */
    insert(table: string, rows: Record<string, unknown>[], onConflict?: string): Promise<void>;
}

/** The database isn't there yet for this: the script that adds it hasn't been run. */
export function isNotSetUp(e: unknown, name: string): boolean {
    const err = e as { message?: string; code?: string } | null;
    const text = `${err?.code ?? ""} ${err?.message ?? ""}`;
    return text.includes(name) && /PGRST20[45]|42P01|42703|does not exist|could not find|schema cache/i.test(text);
}

const quoted = (v: unknown) => `"${String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

function query(filters: Filter[]): string {
    return filters
        .map(([column, op, value]) => {
            if (op === "is_null") return `${column}=is.null`;
            if (op === "in") return `${column}=in.(${(value as unknown[]).map((v) => encodeURIComponent(quoted(v))).join(",")})`;
            if (op === "ilike") return `${column}=ilike.${encodeURIComponent(escapeLikePattern(String(value)))}`;
            return `${column}=${op}.${encodeURIComponent(String(value))}`;
        })
        .join("&");
}

export const restStore: Store = {
    select: (table, columns, filters, opts = {}) =>
        db.get(
            `${table}?${query(filters)}&select=${columns}${opts.order ? `&order=${opts.order.column}.${opts.order.ascending ? "asc" : "desc"}` : ""}${opts.limit ? `&limit=${opts.limit}` : ""}`,
        ),
    update: (table, patch, filters) => db.update(`${table}?${query(filters)}`, patch),
    insert: async (table, rows, onConflict) => {
        if (rows.length) await db.insert(table, rows, onConflict ? { upsert: onConflict, ignoreDuplicates: true } : {});
    },
};

function filtered(builder: any, filters: Filter[]) {
    let q = builder;
    for (const [column, op, value] of filters) {
        if (op === "is_null") q = q.is(column, null);
        else if (op === "in") q = q.in(column, value as unknown[]);
        else if (op === "ilike") q = q.ilike(column, escapeLikePattern(String(value)));
        else q = q[op](column, value);
    }
    return q;
}

async function result<T>(q: PromiseLike<{ data: any; error: any }>): Promise<T[]> {
    const { data, error } = await q;
    if (error) throw Object.assign(new Error(String(error.message || error)), { code: error.code });
    return (data ?? []) as T[];
}

export function clientStore(supabase: any): Store {
    return {
        select: (table, columns, filters, opts = {}) => {
            let q = filtered(supabase.from(table).select(columns), filters);
            if (opts.order) q = q.order(opts.order.column, { ascending: opts.order.ascending });
            if (opts.limit) q = q.limit(opts.limit);
            return result(q);
        },
        update: (table, patch, filters) => result(filtered(supabase.from(table).update(patch), filters).select("id")),
        insert: async (table, rows, onConflict) => {
            if (!rows.length) return;
            await result(onConflict ? supabase.from(table).upsert(rows, { onConflict, ignoreDuplicates: true }) : supabase.from(table).insert(rows));
        },
    };
}
