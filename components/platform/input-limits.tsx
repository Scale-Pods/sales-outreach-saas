"use client";

/**
 * Keeps every box a sensible size without showing a counter: a box that has no maxLength of its own gets
 * one when it is first used, and pasting more than fits says so instead of silently cutting the text.
 * The server checks the same things again (lib/validation/limits.ts). The voice screens are left as they were.
 */
import { useEffect } from "react";
import { toast } from "@/components/saas/ui";
import { MAX } from "@/lib/validation/limits";

type Box = HTMLInputElement | HTMLTextAreaElement;
const TEXT_TYPES = new Set(["text", "search", "email", "url", "tel", "password", ""]);

const outOfScope = () => /^\/(dashboard\/voice|dashboard\/admin|admin)(\/|$)/.test(window.location.pathname);

function limitFor(el: Box): number | null {
    if (el instanceof HTMLTextAreaElement) return MAX.message;
    const type = (el.getAttribute("type") || "").toLowerCase();
    if (!TEXT_TYPES.has(type)) return null;
    if (type === "email") return el.multiple ? MAX.emailList : MAX.email;
    if (type === "url") return MAX.url;
    if (type === "tel") return MAX.phone;
    if (type === "search") return MAX.search;
    if (type === "password") return MAX.secret;
    // a plain box: go by what it says it is for
    const hint = [el.name, el.id, el.placeholder, el.getAttribute("aria-label")].join(" ").toLowerCase();
    if (/url|link|https|token|secret|key|sheet|webhook/.test(hint)) return MAX.secret;
    if (/\bcc\b|bcc|recipient|addresses|emails|domains|keyword/.test(hint)) return MAX.emailList;
    if (/subject/.test(hint)) return MAX.subject;
    if (/search/.test(hint)) return MAX.search;
    if (/name|title/.test(hint)) return MAX.name;
    return MAX.url;
}

const asBox = (t: EventTarget | null): Box | null => (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement ? t : null);

export function InputLimits() {
    useEffect(() => {
        let last = 0;
        const warn = (max: number) => {
            if (Date.now() - last < 3000) return;
            last = Date.now();
            toast("That's too long for this box", { description: `It holds up to ${max.toLocaleString("en-US")} characters.`, tone: "error" });
        };
        const apply = (e: Event) => {
            const el = asBox(e.target);
            if (!el || el.maxLength >= 0 || el.readOnly || outOfScope()) return;
            const max = limitFor(el);
            // text that is already longer (saved earlier) stays editable
            if (max && el.value.length <= max) el.maxLength = max;
        };
        // the browser cuts what doesn't fit: say so
        const paste = (e: ClipboardEvent) => {
            const el = asBox(e.target);
            if (!el || el.maxLength < 0 || outOfScope()) return;
            const added = e.clipboardData?.getData("text").length ?? 0;
            const selected = (el.selectionEnd ?? 0) - (el.selectionStart ?? 0);
            if (el.value.length - selected + added > el.maxLength) warn(el.maxLength);
        };
        const typing = (e: Event) => {
            const el = asBox(e.target);
            if (!el || el.maxLength < 0 || outOfScope() || (e as InputEvent).inputType !== "insertText") return;
            if (el.value.length >= el.maxLength && el.selectionStart === el.selectionEnd) warn(el.maxLength);
        };
        document.addEventListener("focusin", apply, true);
        document.addEventListener("paste", paste, true);
        document.addEventListener("beforeinput", typing, true);
        return () => {
            document.removeEventListener("focusin", apply, true);
            document.removeEventListener("paste", paste, true);
            document.removeEventListener("beforeinput", typing, true);
        };
    }, []);
    return null;
}
