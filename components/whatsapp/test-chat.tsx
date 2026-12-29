"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RotateCcw, Send } from "lucide-react";
import { Button, Field, Input, Select, cx, toast } from "@/components/saas/ui";
import type { AiConfig } from "@/lib/saas/channels";
import { CreditCoin } from "@/components/platform/credit-coin";
import { TypingDots } from "@/components/platform/typing-dots";

/**
 * Chat with your own AI before customers do: write as the customer, pick one of your leads if you like,
 * and see what the AI would answer and why. Nothing is sent to anyone.
 */
type Lead = { id: string; first_name: string | null; last_name: string | null; company: string | null };
type Info = { credits_left: number | null; limits: { person: number; replies: number; test: number } };
type Result = { outcome: string; note: string; reply: string | null; holding: string | null; rule: string | null; sources: string[]; lead: string; credits: number; saved: boolean; tests_left: number; credits_left: number | null };
type Line = { from: "customer" | "business"; text: string } | { from: "note"; result: Result };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json" } });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
    return json as T;
}

const leadName = (l: Lead) => [[l.first_name, l.last_name].filter(Boolean).join(" "), l.company].filter(Boolean).join(", ") || "Lead";
const credits = (n: number) => `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })} credit${n === 1 ? "" : "s"}`;

export function TestChat({ config }: { config: AiConfig }) {
    const [lines, setLines] = useState<Line[]>([]);
    const [text, setText] = useState("");
    const [leads, setLeads] = useState<Lead[]>([]);
    const [leadId, setLeadId] = useState("");
    const [attachment, setAttachment] = useState("");
    const [info, setInfo] = useState<Info | null>(null);
    const [busy, setBusy] = useState(false);
    const list = useRef<HTMLDivElement>(null);
    // "Start over" while an answer is on its way: that answer belongs to the old chat
    const round = useRef(0);

    useEffect(() => {
        api<{ leads: Lead[] }>("/api/whatsapp/campaigns/sample-leads")
            .then((d) => setLeads(d.leads))
            .catch(() => undefined);
        api<Info>("/api/whatsapp/ai-test")
            .then(setInfo)
            .catch(() => undefined);
    }, []);
    useEffect(() => {
        list.current?.scrollTo({ top: list.current.scrollHeight });
    }, [lines]);

    const restart = useCallback(() => {
        round.current++;
        setLines([]);
        setBusy(false);
    }, []);

    const send = async () => {
        const message = attachment === "voice note" ? "Sent a voice note" : text.trim();
        if (!message || busy) return;
        const at = round.current;
        const next: Line[] = [...lines, { from: "customer", text: message }];
        setLines(next);
        setText("");
        setBusy(true);
        try {
            const messages = next.flatMap((l) => (l.from === "note" ? [] : [{ from: l.from, text: l.text }])).slice(-12);
            const result = await api<Result>("/api/whatsapp/ai-test", { method: "POST", body: JSON.stringify({ messages, lead_id: leadId || null, config, attachment: attachment || null }) });
            if (round.current !== at) return;
            setLines([...next, ...(result.reply ? [{ from: "business" as const, text: result.reply }] : []), { from: "note", result }]);
            setInfo((i) => (i ? { ...i, credits_left: result.credits_left } : i));
            setAttachment("");
        } catch (e: any) {
            if (round.current !== at) return;
            setLines(lines);
            setText(message);
            toast("The test didn't run", { description: e.message, tone: "error" });
        } finally {
            if (round.current === at) setBusy(false);
        }
    };

    return (
        <div className="sp-block">
            <div className="flex flex-wrap items-end justify-between gap-3 pb-4">
                <div>
                    <h3 className="text-[14px] font-semibold text-fg">Test your AI</h3>
                    <p className="mt-0.5 text-[12.5px] text-fg-3">Write as a customer and see how it answers. Nothing is sent, and it uses the settings on this page.</p>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                    <Field label="Pretend to be" className="w-[240px]">
                        <Select
                            value={leadId}
                            onChange={(e) => {
                                setLeadId(e.target.value);
                                restart();
                            }}
                            options={[{ value: "", label: "Someone new" }, ...leads.map((l) => ({ value: l.id, label: leadName(l) }))]}
                        />
                    </Field>
                    <Button variant="ghost" size="sm" icon={RotateCcw} disabled={!lines.length} onClick={restart}>
                        Start over
                    </Button>
                </div>
            </div>
            <div ref={list} className="max-h-[420px] min-h-[140px] space-y-2 overflow-y-auto border-t border-tint/[0.08] py-4" aria-live="polite">
                {!lines.length && <p className="py-8 text-center text-[12.5px] text-fg-3">Try “How much does it cost?” or “Can we talk tomorrow?”</p>}
                {lines.map((l, i) =>
                    l.from === "note" ? (
                        <div key={i} className="text-[12px] leading-relaxed text-fg-3">
                            <p>
                                {l.result.rule ? `Rule “${l.result.rule}”. ` : ""}
                                {l.result.note}
                                {l.result.credits > 0 && (
                                    <>
                                        {" "}
                                        <CreditCoin size={12} /> Used {credits(l.result.credits)}.
                                    </>
                                )}
                            </p>
                            {l.result.holding && <p>Meanwhile they get: “{l.result.holding}”</p>}
                            {(l.result.sources.length > 0 || l.result.lead) && (
                                <details>
                                    <summary className="cursor-pointer underline">What the AI read</summary>
                                    {l.result.sources.length > 0 && <p>Your knowledge: {l.result.sources.join(", ")}</p>}
                                    {l.result.lead && <p className="whitespace-pre-line">About the lead:{"\n"}{l.result.lead}</p>}
                                </details>
                            )}
                        </div>
                    ) : (
                        <p
                            key={i}
                            className={cx("w-fit max-w-[80%] whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-[13px] text-fg", l.from === "customer" ? "bg-tint/[0.07]" : "ml-auto bg-emerald-500/15")}
                        >
                            {l.text}
                        </p>
                    ),
                )}
                {busy && <TypingDots label="The AI is writing" className="ml-auto bg-emerald-500/15" />}
            </div>
            {lines.some((l) => l.from === "note" && !l.result.saved) && (
                <p className="border-t border-tint/[0.08] py-2.5 text-[12px] text-amber-500">These settings were never saved, so real chats get no AI reply yet. Save to switch them on.</p>
            )}
            <div className="flex gap-2 border-t border-tint/[0.08] py-3">
                <Select
                    aria-label="Send as"
                    className="!w-[130px] shrink-0"
                    value={attachment}
                    onChange={(e) => setAttachment(e.target.value)}
                    options={[{ value: "", label: "Text" }, { value: "photo", label: "With a photo" }, { value: "file", label: "With a file" }, { value: "voice note", label: "Voice note" }]}
                />
                <Input
                    className="min-w-0 flex-1"
                    value={attachment === "voice note" ? "" : text}
                    disabled={attachment === "voice note"}
                    maxLength={1000}
                    placeholder={attachment === "voice note" ? "A voice note has no words" : "Write as the customer"}
                    aria-label="Write as the customer"
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && void send()}
                />
                <Button variant="primary" icon={Send} loading={busy} disabled={busy || (!text.trim() && attachment !== "voice note")} onClick={send}>
                    Send
                </Button>
            </div>
            {info && (
                <p className="border-t border-tint/[0.08] py-3 text-[11.5px] text-fg-3">
                    {info.credits_left !== null ? `${credits(info.credits_left)} left. ` : ""}
                    Test replies use credits like real ones, up to {info.limits.test} a day. To keep costs under control, the AI writes at most {info.limits.person} replies per person and {info.limits.replies} by itself each day.
                </p>
            )}
        </div>
    );
}
