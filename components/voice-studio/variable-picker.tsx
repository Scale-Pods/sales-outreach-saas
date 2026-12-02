"use client";

import { useRef, useState } from "react";
import { Braces, Plus } from "lucide-react";
import { cx } from "@/components/saas/ui";
import { AGENT_VARIABLES, LEAD_VARIABLES } from "@/lib/voice/agent";

/**
 * Textarea with a {{variable}} toolbar. Agent variables ({{agent_name}}, {{business_name}}) are
 * fixed per agent; lead variables are filled from each lead's CSV row when a call is placed.
 * Users can also add their own (e.g. {{product}}, {{city}}) — those become CSV columns.
 */
export function VariableTextarea({
    value,
    onChange,
    rows = 3,
    placeholder,
    extra = [],
    mono,
}: {
    value: string;
    onChange: (v: string) => void;
    rows?: number;
    placeholder?: string;
    extra?: string[];
    mono?: boolean;
}) {
    const ref = useRef<HTMLTextAreaElement>(null);
    const [custom, setCustom] = useState("");
    const insert = (key: string) => {
        const el = ref.current;
        const token = `{{${key}}}`;
        if (!el) return onChange(value + token);
        const start = el.selectionStart ?? value.length;
        const end = el.selectionEnd ?? value.length;
        const next = value.slice(0, start) + token + value.slice(end);
        onChange(next);
        requestAnimationFrame(() => {
            el.focus();
            el.setSelectionRange(start + token.length, start + token.length);
        });
    };
    const chip = (key: string, label: string, tone: "violet" | "teal" | "amber") => (
        <button
            key={key}
            type="button"
            title={`Insert {{${key}}}`}
            onClick={() => insert(key)}
            className={cx("inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-semibold transition-colors hover:brightness-125")}
            style={{
                color: tone === "violet" ? "#C4B5FD" : tone === "teal" ? "#5EEAD4" : "#FCD34D",
                background: tone === "violet" ? "rgba(167,139,250,0.12)" : tone === "teal" ? "rgba(45,212,191,0.10)" : "rgba(245,158,11,0.12)",
                border: "1px solid rgba(255,255,255,0.08)",
            }}
        >
            <Plus size={11} />
            {label}
        </button>
    );
    const customVars = extra.filter((v) => !AGENT_VARIABLES.some((a) => a.key === v) && !LEAD_VARIABLES.some((l) => l.key === v));
    return (
        <div className="space-y-2">
            <textarea ref={ref} className={cx("sp-input", mono && "mono")} rows={rows} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
            <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-[0.08em]" style={{ color: "var(--text-3)" }}>
                    <Braces size={12} /> Insert
                </span>
                {AGENT_VARIABLES.map((v) => chip(v.key, v.label, "violet"))}
                {LEAD_VARIABLES.map((v) => chip(v.key, v.label, "teal"))}
                {customVars.map((v) => chip(v, v, "amber"))}
                <span className="inline-flex items-center gap-1">
                    <input
                        value={custom}
                        onChange={(e) => setCustom(e.target.value.replace(/[^a-zA-Z0-9_]/g, "_").toLowerCase().slice(0, 30))}
                        onKeyDown={(e) => {
                            if (e.key === "Enter" && custom) {
                                e.preventDefault();
                                insert(custom);
                                setCustom("");
                            }
                        }}
                        placeholder="own variable…"
                        className="h-7 w-[120px] rounded-full bg-white/[0.04] px-2.5 text-[11.5px] text-white outline-none"
                        style={{ border: "1px solid rgba(255,255,255,0.10)" }}
                    />
                    {custom && chip(custom, `{{${custom}}}`, "amber")}
                </span>
            </div>
        </div>
    );
}

/** Legend explaining the two kinds of variables. */
export function VariableLegend({ vars }: { vars: string[] }) {
    const agentVars = vars.filter((v) => AGENT_VARIABLES.some((a) => a.key === v));
    const leadVars = vars.filter((v) => !AGENT_VARIABLES.some((a) => a.key === v));
    return (
        <div className="glass-inset rounded-xl px-3.5 py-3 text-[12px] leading-relaxed" style={{ color: "var(--text-2)" }}>
            <p>
                <b style={{ color: "#C4B5FD" }}>Purple</b> = fixed for this agent (filled from <i>Agent&apos;s name</i> and <i>Your company</i> above).{" "}
                <b style={{ color: "#5EEAD4" }}>Teal / amber</b> = filled from each lead&apos;s row in your CSV when the call is placed.
            </p>
            {vars.length > 0 && (
                <p className="mt-1.5">
                    Used now: {agentVars.map((v) => <code key={v} className="mr-1 text-[#C4B5FD]">{`{{${v}}}`}</code>)}
                    {leadVars.map((v) => <code key={v} className="mr-1 text-[#5EEAD4]">{`{{${v}}}`}</code>)}
                </p>
            )}
        </div>
    );
}
