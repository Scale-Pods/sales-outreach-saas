"use client";

import { useEffect, useRef, useState } from "react";
import { WifiOff } from "lucide-react";
import { toast } from "@/components/saas/ui";
import { friendlyHttpError } from "@/lib/platform/errors";

/**
 * App-wide error notifications for the dashboard (mounted once in app/dashboard/layout.tsx):
 *  - offline / back online (banner + notification)
 *  - our API answers 401 (session expired) → notification, then back to sign-in
 *  - 429 (too many requests), 502/503/504 (service down / timeout), network failure → notification
 * Each kind shows at most once every 15 s. Ordinary 4xx/500 answers are left to the screen that
 * asked, which already shows its own message in context. The email channel (/api/email/*) has its
 * own session handling, so it only gets the network / service notifications here.
 */
const QUIET_MS = 15_000;

export function NetworkGuard() {
    const [offline, setOffline] = useState(false);
    const last = useRef<Record<string, number>>({});
    const redirecting = useRef(false);

    useEffect(() => {
        const once = (key: string, fn: () => void) => {
            const now = Date.now();
            if (now - (last.current[key] ?? 0) < QUIET_MS) return;
            last.current[key] = now;
            fn();
        };
        const notify = (status: number, message?: string | null) => {
            const f = friendlyHttpError(status, message);
            once(`s${status >= 500 ? "5xx" : status}`, () => toast(f.title, { description: f.description, tone: f.tone }));
        };

        const onOffline = () => {
            setOffline(true);
            once("offline", () => toast("You're offline", { description: "Changes can't be saved until the connection is back.", tone: "warning" }));
        };
        const onOnline = () => {
            setOffline(false);
            toast("Back online", { description: "Everything is connected again.", tone: "success" });
        };
        setOffline(typeof navigator !== "undefined" && navigator.onLine === false);
        window.addEventListener("offline", onOffline);
        window.addEventListener("online", onOnline);

        const original = window.fetch;
        const wrapped: typeof window.fetch = async (input, init) => {
            const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
            const ours = url.startsWith("/api/") || url.startsWith(`${window.location.origin}/api/`);
            const email = ours && url.includes("/api/email/");
            const background = init?.method === undefined || init.method === "GET";
            // voice and workspace calls ask for "soft" errors: the server answers 200 and names the real status in a header
            const soft = ours && (typeof input === "string" || input instanceof URL) && /\/api\/(voice|workspace)\//.test(url);
            let res: Response;
            try {
                res = await original(input, soft ? { ...init, headers: { ...(init?.headers instanceof Headers ? Object.fromEntries(init.headers.entries()) : (init?.headers as Record<string, string> | undefined)), "x-sp-soft": "1" } } : init);
                const real = soft ? Number(res.headers.get("x-sp-status")) : 0;
                if (real >= 400 && real <= 599) {
                    const headers = new Headers(res.headers);
                    headers.delete("x-sp-status");
                    res = new Response(await res.arrayBuffer(), { status: real, statusText: res.statusText, headers });
                }
            } catch (e) {
                if (ours && !(e instanceof DOMException && e.name === "AbortError")) {
                    if (navigator.onLine === false) onOffline();
                    else notify(0);
                }
                throw e;
            }
            if (!ours) return res;
            const status = res.status;
            if (status === 401 && !email && !url.includes("/api/auth/") && !redirecting.current) {
                redirecting.current = true;
                notify(401);
                setTimeout(() => window.location.assign("/"), 2200);
            } else if (status === 429 || status === 502 || status === 503 || status === 504) {
                // background refreshes (GET) stay quiet for 503 "not configured" answers the page explains itself
                const msg = await res.clone().json().then((j) => (typeof j?.error === "string" ? j.error : null)).catch(() => null);
                if (!(status === 503 && background && msg)) notify(status, msg);
            }
            return res;
        };
        window.fetch = wrapped;
        // a promise nobody caught (a lookup that failed in the background) must not print a red error for the user.
        // The last few are kept on window.__spErrors for developers.
        const onRejection = (ev: PromiseRejectionEvent) => {
            ev.preventDefault();
            const w = window as unknown as { __spErrors?: string[] };
            (w.__spErrors ??= []).push(String((ev.reason as Error)?.message ?? ev.reason).slice(0, 300));
            if (w.__spErrors.length > 20) w.__spErrors.shift();
        };
        window.addEventListener("unhandledrejection", onRejection);

        return () => {
            window.removeEventListener("offline", onOffline);
            window.removeEventListener("online", onOnline);
            window.removeEventListener("unhandledrejection", onRejection);
            if (window.fetch === wrapped) window.fetch = original;
        };
    }, []);

    if (!offline) return null;
    return (
        <div role="status" className="fixed inset-x-0 top-0 z-[700] flex items-center justify-center gap-2 px-4 py-2 text-[12.5px] font-medium text-[#1F1300]" style={{ background: "#D97706" }}>
            <WifiOff size={14} /> You're offline. Changes can't be saved until your connection is back.
        </div>
    );
}
