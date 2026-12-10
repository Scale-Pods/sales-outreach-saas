"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Input, Modal, Toaster, toast } from "@/components/saas/ui";

/**
 * In-app replacements for the browser's confirm / prompt boxes and form warning bubbles.
 * <AppDialogs /> is mounted once in the root layout; call confirmDialog() / promptDialog() anywhere.
 */
type Ask = {
    title: string;
    description?: string;
    confirmLabel?: string;
    cancelLabel?: string;
    danger?: boolean;
    /** set = ask for a line of text */
    input?: { initial?: string; placeholder?: string };
};
type Request = Ask & { done: (value: string | boolean | null) => void };

const EVT = "sp:dialog";
const open = (a: Ask) => new Promise<string | boolean | null>((done) => window.dispatchEvent(new CustomEvent<Request>(EVT, { detail: { ...a, done } })));

/** true = confirmed; false = cancelled or closed. */
export const confirmDialog = async (a: Omit<Ask, "input">) => (await open(a)) === true;
/** The typed text, or null when cancelled. */
export const promptDialog = async (a: Omit<Ask, "input"> & { initial?: string; placeholder?: string }) => {
    const r = await open({ ...a, input: { initial: a.initial, placeholder: a.placeholder } });
    return typeof r === "string" ? r : null;
};

export function AppDialogs() {
    const [req, setReq] = useState<Request | null>(null);
    const [text, setText] = useState("");
    const current = useRef<Request | null>(null);

    const close = (value: string | boolean | null) => {
        current.current?.done(value);
        current.current = null;
        setReq(null);
    };

    useEffect(() => {
        const on = (e: Event) => {
            const next = (e as CustomEvent<Request>).detail;
            current.current?.done(null);
            current.current = next;
            setText(next.input?.initial ?? "");
            setReq(next);
        };
        // required / type=email fields: show a toast instead of the browser's bubble
        const onInvalid = (e: Event) => {
            const el = e.target as HTMLInputElement;
            e.preventDefault();
            const name = el.labels?.[0]?.textContent?.trim() || el.getAttribute("aria-label") || el.placeholder || el.name || "This field";
            toast("Check the form", { description: `${name.slice(0, 60)}: ${el.validationMessage}`, tone: "warning" });
            el.focus();
        };
        window.addEventListener(EVT, on);
        document.addEventListener("invalid", onInvalid, true);
        return () => {
            window.removeEventListener(EVT, on);
            document.removeEventListener("invalid", onInvalid, true);
        };
    }, []);

    return (
        <>
            <Toaster />
            <Modal
                open={!!req}
                onClose={() => close(null)}
                title={req?.title}
                description={req?.description}
                width={440}
                footer={
                    <div className="flex justify-end gap-2">
                        <Button variant="ghost" onClick={() => close(null)}>
                            {req?.cancelLabel ?? "Cancel"}
                        </Button>
                        <Button variant={req?.danger ? "danger" : "primary"} disabled={!!req?.input && !text.trim()} onClick={() => close(req?.input ? text.trim() : true)}>
                            {req?.confirmLabel ?? "Confirm"}
                        </Button>
                    </div>
                }
            >
                {req?.input && <Input autoFocus value={text} placeholder={req.input.placeholder} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && text.trim() && close(text.trim())} />}
            </Modal>
        </>
    );
}
