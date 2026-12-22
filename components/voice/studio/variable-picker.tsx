"use client";

import { useRef, useState } from "react";
import { Braces, ChevronDown, Plus, Redo2, Undo2 } from "lucide-react";
import { cx } from "@/components/saas/ui";
import { AGENT_VARIABLES, LEAD_VARIABLES } from "@/lib/voice/agents/agent";

/**
 * Textarea with a {{variable}} toolbar. Agent variables ({{agent_name}}, {{business_name}}) are
 * fixed per agent; lead variables are filled from each lead's CSV row when a call is placed.
 * Users can also add their own (e.g. {{product}}, {{city}}) — those become CSV columns.
 */
export function VariableTextarea({
    value,
    onChange: onChangeValue,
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
    // Undo and redo for this text: typing, inserted variables and anything else that changed it. The browser's own undo
    // does not see a variable that was inserted with a button, so this keeps its own steps (Ctrl+Z / Ctrl+Y work too).
    const past = useRef<string[]>([]);
    const future = useRef<string[]>([]);
    const lastTyped = useRef(0);
    const [, bump] = useState(0);
    const onChange = (v: string, typing = false) => {
        if (v === value) return;
        const now = Date.now();
        // a run of typing counts as one step
        if (!(typing && now - lastTyped.current < 800 && past.current.length)) past.current = [...past.current.slice(-49), value];
        lastTyped.current = typing ? now : 0;
        future.current = [];
        onChangeValue(v);
        bump((n) => n + 1);
    };
    const undo = () => {
        const prev = past.current.pop();
        if (prev === undefined) return;
        future.current.push(value);
        lastTyped.current = 0;
        onChangeValue(prev);
        bump((n) => n + 1);
    };
    const redo = () => {
        const next = future.current.pop();
        if (next === undefined) return;
        past.current.push(value);
        lastTyped.current = 0;
        onChangeValue(next);
        bump((n) => n + 1);
    };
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
                color: tone === "violet" ? "rgb(var(--violet))" : tone === "teal" ? "rgb(var(--success))" : "rgb(var(--warning))",
                background: tone === "violet" ? "rgba(167,139,250,0.12)" : tone === "teal" ? "rgba(45,212,191,0.10)" : "rgba(245,158,11,0.12)",
                border: "1px solid rgb(var(--tint) / 0.08)",
            }}
        >
            <Plus size={11} />
            {label}
        </button>
    );
    const customVars = extra.filter((v) => !AGENT_VARIABLES.some((a) => a.key === v) && !LEAD_VARIABLES.some((l) => l.key === v));
    return (
        <div className="space-y-2">
            <textarea ref={ref} className={cx("sp-input", mono && "mono")} rows={rows} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value, true)}
                onKeyDown={(e) => {
                    const k = e.key.toLowerCase();
                    if ((e.ctrlKey || e.metaKey) && k === "z" && !e.shiftKey) (e.preventDefault(), undo());
                    else if ((e.ctrlKey || e.metaKey) && (k === "y" || (k === "z" && e.shiftKey))) (e.preventDefault(), redo());
                }} />
            <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium " style={{ color: "var(--text-3)" }}>
                    <Braces size={12} /> Insert
                </span>
                <button type="button" title="Undo (Ctrl+Z)" disabled={!past.current.length} onClick={undo} className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-semibold text-fg-2 hover:text-fg disabled:opacity-40" style={{ border: "1px solid rgb(var(--tint) / 0.1)" }}>
                    <Undo2 size={12} /> Undo
                </button>
                <button type="button" title="Redo (Ctrl+Y)" disabled={!future.current.length} onClick={redo} className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-semibold text-fg-2 hover:text-fg disabled:opacity-40" style={{ border: "1px solid rgb(var(--tint) / 0.1)" }}>
                    <Redo2 size={12} /> Redo
                </button>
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
                        className="h-7 w-[120px] rounded-full bg-tint/[0.04] px-2.5 text-[11.5px] text-fg outline-none"
                        style={{ border: "1px solid rgb(var(--tint) / 0.1)" }}
                    />
                    {custom && chip(custom, `{{${custom}}}`, "amber")}
                </span>
            </div>
        </div>
    );
}

/** Legend explaining the two kinds of variables. */
export function VariableLegend({ vars }: { vars: string[] }) {
    const [open, setOpen] = useState(false);
    const agentVars = vars.filter((v) => AGENT_VARIABLES.some((a) => a.key === v));
    const leadVars = vars.filter((v) => !AGENT_VARIABLES.some((a) => a.key === v));
    const ownVars = leadVars.filter((v) => !LEAD_VARIABLES.some((l) => l.key === v));
    return (
        <div className="glass-inset rounded-xl px-3.5 py-3 text-[12px] leading-relaxed" style={{ color: "var(--text-2)" }}>
            <p>
                <b style={{ color: "rgb(var(--violet))" }}>Purple</b> = fixed for this agent (filled from <i>Agent&apos;s name</i> and <i>Your company</i> above).{" "}
                <b style={{ color: "rgb(var(--success))" }}>Teal / amber</b> = filled from each lead&apos;s row in your CSV when the call is placed.
            </p>
            {vars.length > 0 && (
                <p className="mt-1.5">
                    Used now: {agentVars.map((v) => <code key={v} className="mr-1 text-violet2">{`{{${v}}}`}</code>)}
                    {leadVars.map((v) => <code key={v} className="mr-1 text-success">{`{{${v}}}`}</code>)}
                </p>
            )}
            <button type="button" onClick={() => setOpen((v) => !v)} className="mt-2 inline-flex items-center gap-1 text-[12px] font-semibold text-brand hover:text-fg">
                <ChevronDown size={13} className={open ? "rotate-180 transition-transform" : "transition-transform"} /> How variables work (and what happens when you add one)
            </button>
            {open && (
                <ol className="mt-2 list-decimal space-y-1.5 pl-5">
                    <li>
                        <b className="text-fg">Your text is a template and is never rewritten.</b> Each <code>{"{{variable}}"}</code> is a blank that gets filled for every call. <i>“Hi {"{{first_name}}"}, I&apos;m calling from {"{{business_name}}"}”</i> becomes <i>“Hi Jane, I&apos;m calling from ScalePods”</i> for one lead and <i>“Hi Ravi…”</i> for the next.
                    </li>
                    <li>
                        <b className="text-fg">Adding your own variable</b> (type a name in “own variable…” and press Enter, e.g. <code>{"{{city}}"}</code> or <code>{"{{product}}"}</code>) adds a matching column to the leads template of every campaign that uses this agent.
                        {ownVars.length > 0 && <> Yours now: {ownVars.map((v) => <code key={v} className="mr-1 text-warning">{v}</code>)}.</>}
                    </li>
                    <li>
                        <b className="text-fg">When a call is placed</b>, ScalePods sends that lead&apos;s row to the agent and every blank is filled with the lead&apos;s value. The agent also knows the values while it talks, so it can use them in answers.
                    </li>
                    <li>
                        <b className="text-fg">Empty cell = the blank is left out.</b> Write sentences that still sound right without it, or fill the column for every lead. When uploading, you&apos;ll see a warning for any variable no column was matched to.
                    </li>
                    <li>
                        <b className="text-fg">After adding a variable:</b> download the template again so it has the new column. Leads already uploaded keep the details they came with, so for them this blank stays empty. Add new variables before you upload leads. Then press <b className="text-fg">Deploy</b> in the last step: changes here save to your workspace right away, but the live agent only updates when you deploy.
                    </li>
                </ol>
            )}
        </div>
    );
}
