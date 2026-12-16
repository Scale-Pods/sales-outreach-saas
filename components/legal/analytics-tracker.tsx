"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { CONSENT_CHANGED, cookieChoice } from "@/components/legal/cookie-consent";
import { cleanLabel } from "@/lib/analytics/shared";
import { pageScroller } from "@/lib/analytics/scroller";

type Event_ = Record<string, unknown> & { at: number };

const queue: Event_[] = [];
/** Names this tab's visit when no cookie is allowed. Held in memory only. */
let tab = "";
let referred = false;

function flush() {
    while (queue.length) {
        const now = Date.now();
        const events = queue.splice(0, 40).map(({ at, ...e }) => ({ ...e, ago: now - at }));
        const device = window.innerWidth < 640 ? "mobile" : window.innerWidth < 1024 ? "tablet" : "desktop";
        tab ||= crypto.randomUUID?.() ?? "";
        const body = JSON.stringify({ tab, device, vw: window.innerWidth, vh: window.innerHeight, events });
        if (!navigator.sendBeacon?.("/api/analytics/collect", body)) {
            void fetch("/api/analytics/collect", { method: "POST", body, keepalive: true }).catch(() => undefined);
        }
    }
}

const push = (e: Record<string, unknown>) => {
    queue.push({ ...e, at: Date.now() });
    if (queue.length >= 20) flush();
};

const INTERACTIVE = "[data-track],a,button,input,select,textarea,label,summary,[role=button],[role=tab],[role=menuitem],[role=option],[role=switch],[role=checkbox]";

/** A short name for what was clicked. Typed values are never read; text inside tables and private blocks is skipped. */
function describe(target: Element) {
    const el = target.closest(INTERACTIVE);
    if (!el) return { element: target.tagName.toLowerCase(), interactive: false };
    const tag = el.getAttribute("role") || el.tagName.toLowerCase();
    let name = el.getAttribute("data-track") || "";
    if (!name && !el.closest("table,[data-private]")) {
        if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) name = el.getAttribute("aria-label") || el.getAttribute("name") || el.getAttribute("type") || "";
        else {
            const text = (el.textContent || "").replace(/\s+/g, " ").trim();
            // long text is usually a person's or a message's content, not a button name
            name = el.getAttribute("aria-label") || (text.length <= 32 ? text : "");
        }
    }
    name = cleanLabel(name);
    return { element: name ? `${tag}: ${name}` : tag, interactive: true };
}

/** Records page views, clicks and scroll depth once the banner is answered; the server decides what may identify. */
export function AnalyticsTracker() {
    const path = usePathname();
    const [allowed, setAllowed] = useState(false);
    const active = allowed && !path.startsWith("/admin");

    useEffect(() => {
        const read = () => setAllowed(!!cookieChoice());
        if (window.self === window.top) read();
        window.addEventListener(CONSENT_CHANGED, read);
        return () => window.removeEventListener(CONSENT_CHANGED, read);
    }, []);

    useEffect(() => {
        if (!active) return;
        let shownSince = document.visibilityState === "visible" ? Date.now() : 0;
        let visible = 0;
        let deepest = 0;
        let recent: { t: number; x: number; y: number }[] = [];

        let referrer: string | undefined;
        try {
            const host = document.referrer ? new URL(document.referrer).hostname : "";
            if (host && host !== location.hostname && !referred) {
                referrer = host;
                referred = true;
            }
        } catch {
            /* unreadable address */
        }
        push({ type: "pageview", path, referrer });
        const first = window.setTimeout(flush, 800);
        const timer = window.setInterval(flush, 5000);

        const measure = () => {
            const s = pageScroller(document);
            if (s.height > 0) deepest = Math.max(deepest, Math.min(100, ((s.top + s.view) / s.height) * 100));
        };
        const measured = window.setTimeout(measure, 1200);

        const onClick = (e: MouseEvent) => {
            const target = e.target instanceof Element ? e.target : null;
            if (!target || !e.isTrusted || target.closest("[data-no-track]")) return;
            const s = pageScroller(document);
            const point = { path, x: (e.clientX / window.innerWidth) * 1000, y: e.clientY + s.top, pageH: s.height };
            const what = describe(target);
            push({ type: "click", ...point, ...what });
            const now = Date.now();
            recent = [...recent.filter((c) => now - c.t < 1000 && Math.hypot(c.x - e.clientX, c.y - e.clientY) < 30), { t: now, x: e.clientX, y: e.clientY }];
            if (recent.length === 3) push({ type: "rage", ...point, ...what });
        };

        const leave = () => {
            if (shownSince) visible += Date.now() - shownSince;
            shownSince = 0;
            if (visible < 250) return;
            push({ type: "leave", path, duration: visible, scroll: deepest });
            visible = 0;
        };
        const onVisibility = () => {
            if (document.visibilityState === "hidden") {
                leave();
                flush();
            } else shownSince = Date.now();
        };
        const onHide = () => {
            leave();
            flush();
        };

        document.addEventListener("click", onClick, true);
        document.addEventListener("scroll", measure, { capture: true, passive: true });
        document.addEventListener("visibilitychange", onVisibility);
        window.addEventListener("pagehide", onHide);
        return () => {
            window.clearTimeout(first);
            window.clearTimeout(measured);
            window.clearInterval(timer);
            document.removeEventListener("click", onClick, true);
            document.removeEventListener("scroll", measure, { capture: true });
            document.removeEventListener("visibilitychange", onVisibility);
            window.removeEventListener("pagehide", onHide);
            leave();
            flush();
        };
    }, [active, path]);

    return null;
}
