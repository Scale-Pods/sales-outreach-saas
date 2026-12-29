"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";

/**
 * Workspace settings store — backed by Supabase (public.workspace_settings via /api/workspace/settings).
 *
 * Nothing is kept in the browser: settings load from the server when the app opens, and every change
 * is saved straight back (debounced per key). All workspace members see the same settings.
 * Secrets never go through here — keys are saved with useCredentials() into Supabase Vault.
 */
type Status = "loading" | "ready" | "error";
let cache: Record<string, unknown> = {};
let status: Status = "loading";
let loadError: string | null = null;
let loading: Promise<void> | null = null;
const timers: Record<string, ReturnType<typeof setTimeout>> = {};

const emit = (key: string, source?: string) => window.dispatchEvent(new CustomEvent("sp:setting", { detail: { key, source } }));
const emitStatus = () => window.dispatchEvent(new CustomEvent("sp:settings-status", { detail: { status, error: loadError } }));

async function put(key: string, value: unknown) {
    const res = await fetch("/api/workspace/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, value }) });
    if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        loadError = d.error || `Could not save settings (${res.status})`;
        emitStatus();
    }
}

/** Earlier versions kept settings in localStorage. Move this workspace's copies to Supabase once, then clear the browser. */
async function migrateBrowserCopies(server: Record<string, unknown>) {
    let ls: Storage;
    try {
        ls = window.localStorage;
    } catch {
        return;
    }
    const ws = document.cookie.match(/(?:^|;\s*)sp_ws=([^;]+)/)?.[1];
    const mine = ws ? `sp:${decodeURIComponent(ws)}:` : null;
    const keys = Object.keys(ls);
    for (const k of keys) {
        try {
            if (mine && k.startsWith(mine)) {
                const key = k.slice(mine.length);
                const raw = ls.getItem(k);
                if (raw && key !== "credentials" && !(key in server) && /^[a-z0-9_.-]{1,64}$/.test(key)) {
                    const value = JSON.parse(raw);
                    cache[key] = value;
                    await put(key, value);
                }
                if (key === "credentials" && raw) await migrateCredentials(JSON.parse(raw));
            }
        } catch {
            /* skip unreadable entries */
        }
    }
    // nothing of any login stays in the browser
    for (const k of keys) {
        if (k.startsWith("sp:") || k.startsWith("sp_") || k === "insights_session_id" || k.startsWith("bot_") || k.startsWith("botControlState:") || k.startsWith("scalepods")) {
            try {
                ls.removeItem(k);
            } catch {
                /* ignore */
            }
        }
    }
    document.cookie = "sp_ws=; Max-Age=0; path=/";
}

async function migrateCredentials(store: { records?: Record<string, { values?: Record<string, string>; account?: string }> }) {
    for (const [provider, rec] of Object.entries(store?.records ?? {})) {
        if (provider === "vapi" || provider === "twilio") continue; // already saved on the server
        const values = rec?.values ?? {};
        if (!Object.values(values).some(Boolean) && !rec?.account) continue;
        await fetch("/api/workspace/credentials", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider, values, account: rec?.account }) }).catch(() => undefined);
    }
}

function loadAll(): Promise<void> {
    if (!loading) {
        loading = (async () => {
            try {
                const res = await fetch("/api/workspace/settings", { cache: "no-store" });
                const d = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(d.error || `Could not load settings (${res.status})`);
                cache = { ...(d.settings ?? {}) };
                status = "ready";
                await migrateBrowserCopies(cache);
            } catch (e) {
                status = "error";
                loadError = (e as Error).message;
            }
            emitStatus();
            for (const k of Object.keys(cache)) emit(k);
        })();
    }
    return loading;
}

export function settingsStatus() {
    return { status, error: loadError };
}

export function readSetting<T>(key: string, fallback: T): T {
    const v = cache[key];
    if (v === undefined || v === null) return fallback;
    if (Array.isArray(fallback)) return v as T;
    return typeof v === "object" ? ({ ...fallback, ...(v as object) } as T) : fallback;
}

export function writeSetting<T>(key: string, value: T, source?: string) {
    cache[key] = value;
    emit(key, source);
    clearTimeout(timers[key]);
    timers[key] = setTimeout(() => void put(key, value), 400);
}

/** Object-shaped persisted state. Returns [value, patch, replace, hydrated]. */
export function usePersistentState<T extends object>(key: string, initial: T) {
    const source = useId();
    const initialRef = useRef(initial);
    const valueRef = useRef<T>(initial);
    const [value, setValue] = useState<T>(initial);
    const [hydrated, setHydrated] = useState(false);

    useEffect(() => {
        let live = true;
        const load = () => {
            const v = readSetting(key, initialRef.current);
            valueRef.current = v;
            setValue(v);
        };
        loadAll().then(() => {
            if (!live) return;
            load();
            setHydrated(true);
        });
        const onChange = (e: Event) => {
            const d = (e as CustomEvent).detail;
            if (d?.key === key && d?.source !== source) load();
        };
        window.addEventListener("sp:setting", onChange);
        return () => {
            live = false;
            window.removeEventListener("sp:setting", onChange);
        };
    }, [key, source]);

    const replace = useCallback(
        (next: T) => {
            valueRef.current = next;
            setValue(next);
            writeSetting(key, next, source);
        },
        [key, source],
    );

    const patch = useCallback(
        (partial: Partial<T> | ((prev: T) => Partial<T>)) => {
            const p = typeof partial === "function" ? partial(valueRef.current) : partial;
            const next = { ...valueRef.current, ...p };
            valueRef.current = next;
            setValue(next);
            writeSetting(key, next, source);
        },
        [key, source],
    );

    return [value, patch, replace, hydrated] as const;
}

export function uid(prefix = "id") {
    return `${prefix}_${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-3)}`;
}

/**
 * Editable draft over a persisted setting: edits stay local until `save()`.
 * Returns { draft, set, save, reset, dirty, hydrated }.
 */
export function useDraft<T extends object>(key: string, initial: T) {
    const [stored, , replace, hydrated] = usePersistentState<T>(key, initial);
    const [draft, setDraft] = useState<T>(initial);
    const [dirty, setDirty] = useState(false);

    useEffect(() => {
        if (hydrated && !dirty) setDraft(stored);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hydrated, stored]);

    const set = useCallback((partial: Partial<T>) => {
        setDraft((d) => ({ ...d, ...partial }));
        setDirty(true);
    }, []);

    const save = useCallback(() => {
        replace(draft);
        setDirty(false);
    }, [draft, replace]);

    /** Saves these fields now and leaves the other unsaved edits unsaved. */
    const saveOnly = useCallback(
        (partial: Partial<T>) => {
            setDraft((d) => ({ ...d, ...partial }));
            replace({ ...stored, ...partial });
        },
        [stored, replace],
    );

    const reset = useCallback(() => {
        setDraft(stored);
        setDirty(false);
    }, [stored]);

    return { draft, set, save, saveOnly, reset, dirty, hydrated };
}
