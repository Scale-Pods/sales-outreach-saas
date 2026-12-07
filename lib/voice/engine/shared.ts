import { db } from "@/lib/supabase/admin";
import { sendMail } from "@/lib/platform/mailer";
import { engineAlertEmail } from "./config";

/** Runs fn over items with at most `limit` running at the same time. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
    const out: R[] = new Array(items.length);
    let next = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (next < items.length) {
            const i = next++;
            out[i] = await fn(items[i], i);
        }
    });
    await Promise.all(workers);
    return out;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** HTTP call that never throws (like n8n's "never error"): returns status 0 on a network error. */
export async function httpJson(url: string, init: { method?: string; headers?: Record<string, string>; body?: unknown; timeoutMs?: number } = {}) {
    try {
        const r = await fetch(url, {
            method: init.method ?? "GET",
            headers: { ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}), ...(init.headers ?? {}) },
            body: init.body === undefined ? undefined : JSON.stringify(init.body),
            signal: AbortSignal.timeout(init.timeoutMs ?? 20_000),
            cache: "no-store",
        });
        const text = await r.text();
        let body: any = null;
        try {
            body = text ? JSON.parse(text) : null;
        } catch {
            body = text;
        }
        return { status: r.status, ok: r.ok, body, error: null as string | null };
    } catch (e) {
        return { status: 0, ok: false, body: null as any, error: (e as Error).message };
    }
}

export type RunLog = {
    workspace_id: string | null;
    workflow: "scheduler" | "sentiment" | "live_fetcher" | "kb";
    event: string;
    status?: "ok" | "warning" | "error";
    call_id?: string | null;
    attempt_id?: string | null;
    campaign_id?: string | null;
    summary?: string | null;
    details?: Record<string, unknown>;
};

/** Activity log shown in the app (Automation runs). Best effort: never breaks a call. */
export async function logRun(row: RunLog) {
    await db.insert("voice_workflow_runs", { status: "ok", details: {}, ...row }).catch(() => undefined);
}

const lastAlert = new Map<string, number>();
/** Logs an engine error and e-mails the dev team (at most once per 15 minutes per place). */
export async function reportEngineError(where: string, err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[voice engine] ${where}:`, message);
    const now = Date.now();
    if (now - (lastAlert.get(where) ?? 0) < 15 * 60_000) return;
    lastAlert.set(where, now);
    await sendMail({
        to: engineAlertEmail(),
        subject: `🚨 Voice engine error – ${where}`,
        fromName: "ScalePods Voice Engine",
        html: `<div style="font-family:Arial,Helvetica,sans-serif;background:#F5F7FA;padding:24px"><div style="max-width:600px;margin:0 auto;background:#0F2742;border-radius:14px;padding:28px;color:#E5E7EB"><p style="margin:0 0 10px;font-size:18px;font-weight:bold;color:#fff">⚠️ Voice engine error</p><p style="margin:0 0 6px"><b>Where:</b> ${esc(where)}</p><p style="margin:0 0 6px"><b>When:</b> ${new Date().toISOString()}</p><pre style="white-space:pre-wrap;background:#0B1C2D;border-radius:10px;padding:12px;font-size:13px">${esc(message)}</pre><p style="margin:12px 0 0;font-size:12px;color:#9CA3AF">Same errors are grouped for 15 minutes. Server logs have the full details.</p></div></div>`,
    }).catch(() => undefined);
}

export const esc = (s: unknown) =>
    String(s ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
