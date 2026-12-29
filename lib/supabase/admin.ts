/**
 * Server-side Supabase access with the service-role key (never sent to the browser).
 * REST (PostgREST), RPC and the Auth admin API, using plain fetch.
 */
const URL_ = () => (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const KEY = () => process.env.SUPABASE_SERVICE_ROLE_KEY || "";

export const supabaseConfigured = () => !!(URL_() && KEY());

export class SupabaseError extends Error {
    constructor(public status: number, message: string, public code?: string) {
        super(message);
    }
}

function headers(extra: Record<string, string> = {}) {
    return { apikey: KEY(), Authorization: `Bearer ${KEY()}`, "Content-Type": "application/json", ...extra };
}

async function call<T>(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<T> {
    if (!supabaseConfigured()) throw new SupabaseError(503, "Supabase is not configured on the server (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).");
    const res = await fetch(`${URL_()}${path}`, {
        method: init.method ?? "GET",
        headers: headers(init.headers),
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        cache: "no-store",
        signal: AbortSignal.timeout(20_000),
    }).catch(() => {
        throw new SupabaseError(502, "Could not reach Supabase.");
    });
    const text = await res.text();
    let data: any = null;
    try {
        data = text ? JSON.parse(text) : null;
    } catch {
        data = { message: text.slice(0, 300) };
    }
    if (!res.ok) {
        const msg = data?.message || data?.msg || data?.error_description || data?.error || `Supabase HTTP ${res.status}`;
        throw new SupabaseError(res.status, String(msg), data?.code || data?.error_code);
    }
    return data as T;
}

/** PostgREST: db("leads?workspace_id=eq.x&select=*") */
export const db = {
    get: <T = any[]>(q: string) => call<T>(`/rest/v1/${q}`),
    insert: <T = any[]>(table: string, rows: unknown, opts: { upsert?: string; ignoreDuplicates?: boolean } = {}) =>
        call<T>(`/rest/v1/${table}${opts.upsert ? `?on_conflict=${opts.upsert}` : ""}`, {
            method: "POST",
            body: rows,
            headers: {
                Prefer: [
                    "return=representation",
                    opts.upsert ? (opts.ignoreDuplicates ? "resolution=ignore-duplicates" : "resolution=merge-duplicates") : "",
                ].filter(Boolean).join(","),
            },
        }),
    update: <T = any[]>(q: string, patch: unknown) => call<T>(`/rest/v1/${q}`, { method: "PATCH", body: patch, headers: { Prefer: "return=representation" } }),
    remove: (q: string) => call(`/rest/v1/${q}`, { method: "DELETE" }),
    rpc: <T = any>(fn: string, args: Record<string, unknown> = {}) => call<T>(`/rest/v1/rpc/${fn}`, { method: "POST", body: args }),
    /** Exact row count for a filter, without downloading rows: db.count("messages?workspace_id=eq.x&direction=eq.inbound") */
    count: async (q: string): Promise<number> => {
        if (!supabaseConfigured()) throw new SupabaseError(503, "Supabase is not configured on the server (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).");
        const sep = q.includes("?") ? "&" : "?";
        const res = await fetch(`${URL_()}/rest/v1/${q}${q.includes("select=") ? "" : `${sep}select=id`}`, {
            method: "HEAD",
            headers: headers({ Prefer: "count=exact", Range: "0-0" }),
            cache: "no-store",
            signal: AbortSignal.timeout(20_000),
        }).catch(() => {
            throw new SupabaseError(502, "Could not reach Supabase.");
        });
        if (!res.ok && res.status !== 206) throw new SupabaseError(res.status, `Supabase HTTP ${res.status} counting ${q.split("?")[0]}`);
        const total = res.headers.get("content-range")?.split("/")[1];
        return total && total !== "*" ? Number(total) : 0;
    },
};

/** Supabase Storage (private buckets; files are served through short-lived signed URLs). */
export const storage = {
    upload: async (bucket: string, path: string, bytes: ArrayBuffer, contentType: string) => {
        if (!supabaseConfigured()) throw new SupabaseError(503, "Supabase is not configured on the server.");
        const res = await fetch(`${URL_()}/storage/v1/object/${bucket}/${path}`, {
            method: "POST",
            headers: { apikey: KEY(), Authorization: `Bearer ${KEY()}`, "Content-Type": contentType, "x-upsert": "true" },
            body: bytes,
            signal: AbortSignal.timeout(60_000),
        });
        if (!res.ok) throw new SupabaseError(res.status, `Storage upload failed: ${(await res.text()).slice(0, 200)}`);
    },
    /** A one-time URL the browser can PUT one file to, so big files skip the server's request size limit. */
    signedUploadUrl: async (bucket: string, path: string) => {
        const r = await call<{ url: string }>(`/storage/v1/object/upload/sign/${bucket}/${path}`, { method: "POST", body: {} });
        return `${URL_()}/storage/v1${r.url}`;
    },
    download: async (bucket: string, path: string): Promise<{ bytes: ArrayBuffer; contentType: string }> => {
        if (!supabaseConfigured()) throw new SupabaseError(503, "Supabase is not configured on the server.");
        const res = await fetch(`${URL_()}/storage/v1/object/${bucket}/${path}`, {
            headers: { apikey: KEY(), Authorization: `Bearer ${KEY()}` },
            cache: "no-store",
            signal: AbortSignal.timeout(60_000),
        });
        if (!res.ok) throw new SupabaseError(res.status, `Storage download failed: HTTP ${res.status}`);
        return { bytes: await res.arrayBuffer(), contentType: res.headers.get("content-type") || "application/octet-stream" };
    },
    signedUrl: async (bucket: string, path: string, expiresIn = 3600) => {
        const r = await call<{ signedURL: string }>(`/storage/v1/object/sign/${bucket}/${path}`, { method: "POST", body: { expiresIn } });
        return `${URL_()}/storage/v1${r.signedURL}`;
    },
    /** Deletes every file under a folder (one level of sub-folders is enough for our layout). */
    removeFolder: async (bucket: string, prefix: string) => {
        const names: string[] = [];
        for (let offset = 0; offset < 20000; offset += 1000) {
            const r = await call<{ name: string }[]>(`/storage/v1/object/list/${bucket}`, { method: "POST", body: { prefix, limit: 1000, offset } });
            names.push(...r.map((f) => `${prefix}/${f.name}`));
            if (r.length < 1000) break;
        }
        for (let i = 0; i < names.length; i += 500) await call(`/storage/v1/object/${bucket}`, { method: "DELETE", body: { prefixes: names.slice(i, i + 500) } });
        return names.length;
    },
};

/** Supabase Auth */
export const auth = {
    /** Creates a user. Pass confirmed:false when the address still has to be proven by email. */
    createUser: (email: string, password: string, name: string, opts: { confirmed?: boolean; company?: string } = {}) =>
        call<{ id: string; email: string }>("/auth/v1/admin/users", {
            method: "POST",
            // every account created here is new, so it starts the voice guide once
            body: { email, password, email_confirm: opts.confirmed ?? true, user_metadata: { name, ...(opts.company ? { company: opts.company } : {}), voice_guide: { status: "active", stepId: "welcome" } } },
        }),
    /** Admin update of one user (password, email_confirm, user_metadata). */
    updateUser: (userId: string, body: Record<string, unknown>) => call(`/auth/v1/admin/users/${userId}`, { method: "PUT", body }),
    /** Password sign-in; returns the user on success. */
    signIn: async (email: string, password: string) => {
        const r = await call<{ user: { id: string; email: string; user_metadata?: { name?: string } } }>("/auth/v1/token?grant_type=password", {
            method: "POST",
            body: { email, password },
        });
        return r.user;
    },
    listUsers: async () => {
        const all: { id: string; email: string; created_at: string; last_sign_in_at?: string | null; user_metadata?: { name?: string } }[] = [];
        for (let page = 1; page <= 50; page++) {
            const r = await call<{ users: typeof all }>(`/auth/v1/admin/users?page=${page}&per_page=200`);
            all.push(...(r.users ?? []));
            if (!r.users || r.users.length < 200) break;
        }
        return all;
    },
    deleteUser: (userId: string) => call(`/auth/v1/admin/users/${userId}`, { method: "DELETE" }),
    getUser: (userId: string) =>
        call<{ id: string; email: string; created_at: string; email_confirmed_at?: string | null; user_metadata?: Record<string, unknown>; app_metadata?: Record<string, unknown> }>(`/auth/v1/admin/users/${userId}`),
    /** Merges keys into user_metadata (reads first so other keys such as `name` are kept). */
    patchMetadata: async (userId: string, patch: Record<string, unknown>) => {
        const u = await call<{ user_metadata?: Record<string, unknown> }>(`/auth/v1/admin/users/${userId}`);
        return call(`/auth/v1/admin/users/${userId}`, { method: "PUT", body: { user_metadata: { ...(u.user_metadata ?? {}), ...patch } } });
    },
    updatePassword: (userId: string, password: string) => call(`/auth/v1/admin/users/${userId}`, { method: "PUT", body: { password } }),
    findUserByEmail: async (email: string) => {
        // The admin list endpoint has no email filter on every version; page through (fine for small tenants lists).
        for (let page = 1; page <= 20; page++) {
            const r = await call<{ users: { id: string; email: string }[] }>(`/auth/v1/admin/users?page=${page}&per_page=200`);
            const hit = r.users?.find((u) => u.email?.toLowerCase() === email.toLowerCase());
            if (hit) return hit;
            if (!r.users || r.users.length < 200) return null;
        }
        return null;
    },
};

const enc = encodeURIComponent;
export const eq = (v: string) => `eq.${enc(v)}`;

/** The user's workspace (first one they belong to); creates one when missing. */
export async function ensureWorkspace(userId: string, name: string): Promise<string> {
    const member = await db.get<{ workspace_id: string }[]>(`workspace_members?user_id=${eq(userId)}&select=workspace_id&order=created_at.asc&limit=1`);
    if (member[0]) {
        // workspaces created by the signup trigger still need their voice settings row (the scheduler only dials workspaces that have one)
        await db.insert("workspace_voice_settings", { workspace_id: member[0].workspace_id }, { upsert: "workspace_id", ignoreDuplicates: true }).catch(() => undefined);
        return member[0].workspace_id;
    }
    const owned = await db.get<{ id: string }[]>(`workspaces?owner_id=${eq(userId)}&select=id&order=created_at.asc&limit=1`);
    let wsId = owned[0]?.id;
    if (!wsId) {
        const [ws] = await db.insert<{ id: string }[]>("workspaces", { name: name.slice(0, 80) || "My workspace", owner_id: userId });
        wsId = ws.id;
    }
    await db.insert("workspace_members", { workspace_id: wsId, user_id: userId, role: "owner" }, { upsert: "workspace_id,user_id", ignoreDuplicates: true });
    await db.insert("workspace_voice_settings", { workspace_id: wsId }, { upsert: "workspace_id", ignoreDuplicates: true });
    return wsId;
}
