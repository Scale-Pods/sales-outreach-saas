"use client";

import { useRef, useState, type ReactElement, type ReactNode } from "react";
import * as P from "@radix-ui/react-popover";
import * as T from "@radix-ui/react-tooltip";
import { Info } from "lucide-react";

const BUBBLE = "z-[1000] max-w-[250px] rounded-lg border px-3 py-2 text-[12px] leading-[17px] text-fg shadow-xl animate-in fade-in-0 zoom-in-95 duration-100";
const SURFACE = { background: "rgb(var(--surface))", borderColor: "var(--line-strong)" };

/**
 * A small "i" that explains a setting in a sentence or two, on hover, with the keyboard, or with a tap.
 * Not a <button>, so it still explains while the settings around it are locked.
 */
export function Hint({ label, children }: { /** what it explains, for screen readers */ label: string; children: ReactNode }) {
    const [open, setOpen] = useState(false);
    const byTap = useRef(false);
    return (
        <P.Root open={open} onOpenChange={setOpen}>
            <P.Anchor asChild>
                <span
                    role="button"
                    tabIndex={0}
                    aria-label={`About ${label}`}
                    aria-expanded={open}
                    className="inline-flex h-6 w-6 shrink-0 cursor-help items-center justify-center rounded-full text-fg-3 outline-none transition-colors hover:text-fg focus-visible:text-fg focus-visible:ring-2 focus-visible:ring-emerald-500/50"
                    onPointerDown={(e) => (byTap.current = e.pointerType !== "mouse")}
                    onPointerEnter={(e) => e.pointerType === "mouse" && setOpen(true)}
                    onPointerLeave={(e) => e.pointerType === "mouse" && setOpen(false)}
                    onClick={(e) => (e.preventDefault(), e.stopPropagation(), setOpen((o) => (byTap.current ? !o : true)))}
                    onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") (e.preventDefault(), setOpen((o) => !o));
                    }}
                    onBlur={() => setOpen(false)}
                >
                    <Info size={14} />
                </span>
            </P.Anchor>
            <P.Portal>
                <P.Content role="note" side="top" sideOffset={4} collisionPadding={12} className={BUBBLE} style={SURFACE} onOpenAutoFocus={(e) => e.preventDefault()} onCloseAutoFocus={(e) => e.preventDefault()}>
                    {children}
                </P.Content>
            </P.Portal>
        </P.Root>
    );
}

/** The name of an icon button on hover, in the app's own look instead of the browser's. */
export function Tip({ text, children }: { text: string; children: ReactElement }) {
    return (
        <T.Provider delayDuration={250}>
            <T.Root>
                <T.Trigger asChild>{children}</T.Trigger>
                <T.Portal>
                    <T.Content sideOffset={5} collisionPadding={8} className={BUBBLE} style={SURFACE}>
                        {text}
                    </T.Content>
                </T.Portal>
            </T.Root>
        </T.Provider>
    );
}

/** The same "i" beside a heading, a column name or a figure, without making that line any taller. */
export function InfoDot({ label, children }: { label: string; children: ReactNode }) {
    return (
        <span className="-my-1.5 inline-flex align-middle font-normal normal-case tracking-normal">
            <Hint label={label}>{children}</Hint>
        </span>
    );
}
