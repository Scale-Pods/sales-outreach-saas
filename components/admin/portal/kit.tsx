"use client";

import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { toast } from "@/components/saas/ui";
import { Pager, usePaged } from "@/components/ui/pager";
import { InfoDot } from "@/components/whatsapp/hint";

export const ACCENT = "rgb(var(--brand))";

/** JSON fetch for the developer portal APIs (throws the server's error message). */
export async function api<T = any>(url: string, init?: RequestInit): Promise<T> {
    const r = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    return d as T;
}

/** Loads a portal API and gives { data, error, loading, reload }. */
export function useAdminData<T>(url: string | null) {
    const [data, setData] = useState<T | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const reload = useCallback(async () => {
        if (!url) return;
        setLoading(true);
        try {
            setData(await api<T>(url));
            setError(null);
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setLoading(false);
        }
    }, [url]);
    useEffect(() => {
        reload();
    }, [reload]);
    return { data, error, loading, reload };
}

/** Runs a portal action with a toast for the result. Returns true when it worked. */
export async function runAction(url: string, body: unknown, done?: string, method = "POST") {
    try {
        const r = await api<{ message?: string }>(url, { method, body: JSON.stringify(body) });
        toast(r.message || done || "Done");
        return true;
    } catch (e) {
        toast("Could not do that", { description: (e as Error).message, tone: "error" });
        return false;
    }
}

/** Opens the customer app as that workspace (all pages show its data), optionally on a given page. */
export async function enterWorkspace(w: { id: string; name: string }, path = "/dashboard") {
    try {
        await api("/api/admin/impersonate", { method: "POST", body: JSON.stringify({ workspaceId: w.id }) });
        toast(`Entering ${w.name}`, { description: "You now see this client's workspace. Use the pink banner to come back." });
        window.location.href = path;
    } catch (e) {
        toast("Could not enter the workspace", { description: (e as Error).message, tone: "error" });
    }
}

/** Portal table. Long lists are split into pages; `resetKey` (a search or filter) goes back to page 1. */
export function Table({ head, children, min = 860, empty, pageSize = 15, resetKey, info }: { head: string[]; children: ReactNode; min?: number; empty?: string; pageSize?: number; resetKey?: unknown; /** column name → what it means, shown on hover */ info?: Record<string, string> }) {
    const all = (Array.isArray(children) ? children : [children]).filter(Boolean);
    const { rows, pager } = usePaged(all, pageSize, resetKey);
    return (
        <div className="glass overflow-x-auto rounded-2xl">
            <table className="w-full text-left text-[12.5px]" style={{ minWidth: min }}>
                <thead>
                    <tr className="text-[11px] " style={{ color: "var(--text-3)" }}>
                        {head.map((h, i) => (
                            <th key={i} className="px-4 py-3 font-semibold">
                                <span className="inline-flex items-center gap-0.5">
                                    {h}
                                    {info?.[h] && <InfoDot label={h}>{info[h]}</InfoDot>}
                                </span>
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {rows}
                    {all.length === 0 && (
                        <tr>
                            <td colSpan={head.length} className="px-4 py-6 text-center text-[12.5px]" style={{ color: "var(--text-3)" }}>
                                {empty ?? "Nothing here yet."}
                            </td>
                        </tr>
                    )}
                </tbody>
            </table>
            {/* stays in view when a wide table is scrolled sideways */}
            {all.length > pageSize && <Pager {...pager} className="sticky left-0 border-t border-line px-4 pb-3" />}
        </div>
    );
}

export function Row({ cells, onClick }: { cells: ReactNode[]; onClick?: () => void }) {
    return (
        <tr className={`border-t ${onClick ? "cursor-pointer hover:bg-tint/[0.03]" : ""}`} style={{ borderColor: "var(--line)" }} onClick={onClick}>
            {cells.map((c, i) => (
                <td key={i} className="px-4 py-2.5 align-top text-[12px]" style={{ color: "var(--text-2)" }}>
                    {c}
                </td>
            ))}
        </tr>
    );
}

export function Mono({ v }: { v?: string | null }) {
    return <span className="break-all font-mono text-[10.5px]" style={{ color: "var(--text-3)" }}>{v || "—"}</span>;
}

export function Err({ v }: { v?: string | null }) {
    return v ? <span className="text-[11.5px] text-danger">{v}</span> : null;
}

export function Section({ title, action, children, info }: { title: string; action?: ReactNode; children: ReactNode; info?: string }) {
    return (
        <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
                <p className="text-[12px] font-medium " style={{ color: "var(--text-3)" }}>
                    {title}
                    {info && <InfoDot label={title}>{info}</InfoDot>}
                </p>
                {action}
            </div>
            {children}
        </div>
    );
}

export function Loading() {
    return (
        <p className="py-16 text-center text-[13px]" style={{ color: "var(--text-3)" }}>
            Loading…
        </p>
    );
}

/** Small inline text button used inside table rows. */
export function LinkBtn({ children, onClick, tone = "pink", title }: { children: ReactNode; onClick: () => void; tone?: "pink" | "red"; title?: string }) {
    return (
        <button
            type="button"
            title={title}
            onClick={(e) => {
                e.stopPropagation();
                onClick();
            }}
            className={`mr-2 whitespace-nowrap text-[11.5px] font-semibold hover:underline ${tone === "red" ? "text-danger" : "text-brand"}`}
        >
            {children}
        </button>
    );
}

export const STATUS_TONE: Record<string, "green" | "amber" | "red" | "slate" | "violet" | "blue"> = {
    live: "green", ready: "green", connected: "green", completed: "green", done: "green", active: "green", ok: "green", resolved: "green",
    draft: "slate", paused: "amber", queued: "blue", crawling: "blue", scheduled: "blue", pending: "blue", open: "amber", in_progress: "violet",
    dialing: "violet", ringing: "violet", waiting: "violet", waiting_customer: "violet",
    error: "red", failed: "red", needs_reconnect: "red", disconnected: "red", cancelled: "slate", skipped: "slate", no_answer: "slate", busy: "slate", voicemail: "slate",
};
