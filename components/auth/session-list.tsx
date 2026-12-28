"use client";

import { useCallback, useEffect, useState } from "react";
import { Laptop, Loader2, LogOut, Smartphone } from "lucide-react";

type Session = { id: string; created_at: string; last_seen_at: string; user_agent: string | null; ip: string | null; current: boolean };

/** "Chrome on Windows" from a browser's user agent. */
export function deviceName(ua: string | null): string {
    const u = ua || "";
    const browser = /Edg\//.test(u) ? "Edge" : /OPR\//.test(u) ? "Opera" : /Firefox\//.test(u) ? "Firefox" : /Chrome\//.test(u) ? "Chrome" : /Safari\//.test(u) ? "Safari" : "A browser";
    const system = /iPhone|iPad/.test(u) ? "iPhone or iPad" : /Android/.test(u) ? "Android" : /Windows/.test(u) ? "Windows" : /Mac OS X/.test(u) ? "Mac" : /Linux/.test(u) ? "Linux" : "an unknown device";
    return `${browser} on ${system}`;
}

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const BUTTON = "px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors inline-flex items-center gap-1.5 disabled:opacity-50";

/** Signed-in devices with sign out for one, for all the others, or for all of them. */
export function SessionList() {
    const [state, setState] = useState<{ available: boolean; sessions: Session[] } | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [note, setNote] = useState<string | null>(null);

    const load = useCallback(async () => {
        try {
            const res = await fetch("/api/auth/sessions", { cache: "no-store" });
            const json = await res.json();
            if (!res.ok) throw new Error(json.error || "Could not load your devices");
            setState(json);
        } catch (e) {
            setError((e as Error).message);
        }
    }, []);
    useEffect(() => {
        load();
    }, [load]);

    const run = async (key: string, body: Record<string, string>, done: string) => {
        try {
            setBusy(key);
            setError(null);
            setNote(null);
            const res = await fetch("/api/auth/sessions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
            const json = await res.json();
            if (!res.ok) throw new Error(json.error || "Sign out failed");
            if (json.signedOutHere) {
                window.location.href = "/";
                return;
            }
            setNote(done);
            await load();
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setBusy(null);
        }
    };

    /** Before the device list is set up, signing out everywhere still works the old way. */
    const oldSignOutAll = async () => {
        setBusy("all");
        const res = await fetch("/api/email/auth/signout-all", { method: "POST" }).catch(() => null);
        if (res?.ok) window.location.href = "/";
        else {
            setError("Sign out failed");
            setBusy(null);
        }
    };

    const others = state?.sessions.filter((s) => !s.current).length ?? 0;

    return (
        <div className="rounded-lg border border-line bg-surface-2 p-4 space-y-3">
            <div>
                <div className="text-xs font-semibold text-fg">Active Sessions</div>
                <div className="text-[11px] text-fg-3">Devices signed in to your account. Changing your password signs them all out.</div>
            </div>
            {error && <div className="text-[11px] text-danger">{error}</div>}
            {note && <div className="text-[11px] text-success">{note}</div>}
            {!state && !error && (
                <div className="flex items-center gap-2 text-[11px] text-fg-3">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading devices
                </div>
            )}
            {state?.available && (
                <ul className="space-y-1.5 max-h-56 overflow-y-auto">
                    {state.sessions.map((s) => {
                        const Icon = /iPhone|iPad|Android/.test(s.user_agent || "") ? Smartphone : Laptop;
                        return (
                            <li key={s.id} className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-surface border border-line">
                                <div className="flex items-center gap-2.5 min-w-0">
                                    <Icon className="w-4 h-4 text-fg-3 shrink-0" />
                                    <div className="min-w-0">
                                        <div className="text-xs text-fg truncate">
                                            {deviceName(s.user_agent)}
                                            {s.current && <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-success/10 text-success">This device</span>}
                                        </div>
                                        <div className="text-[11px] text-fg-3 truncate">
                                            Last active {when(s.last_seen_at)}
                                            {s.ip ? ` · ${s.ip}` : ""}
                                        </div>
                                    </div>
                                </div>
                                <button type="button" disabled={busy !== null} onClick={() => run(s.id, { action: "one", id: s.id }, "Signed that device out.")} className="text-[11px] text-danger shrink-0 disabled:opacity-50">
                                    {busy === s.id ? "Signing out" : "Sign out"}
                                </button>
                            </li>
                        );
                    })}
                    {state.sessions.every((s) => !s.current) && <li className="text-[11px] text-fg-3 px-1">This device signed in before the list was added, so it isn&apos;t shown.</li>}
                </ul>
            )}
            <div className="flex flex-wrap gap-2">
                {state?.available && (
                    <button type="button" disabled={busy !== null} onClick={() => run("others", { action: "others" }, "Signed out every other device.")} className={`${BUTTON} bg-surface border-line text-fg hover:bg-surface-3`}>
                        {busy === "others" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LogOut className="w-3.5 h-3.5" />}
                        Log out other devices{others ? ` (${others})` : ""}
                    </button>
                )}
                {state && (
                    <button type="button" disabled={busy !== null} onClick={() => (state.available ? run("all", { action: "all" }, "") : oldSignOutAll())} className={`${BUTTON} bg-danger/10 border-transparent text-danger hover:bg-danger/20`}>
                        {busy === "all" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LogOut className="w-3.5 h-3.5" />}
                        Log out all devices
                    </button>
                )}
            </div>
        </div>
    );
}
