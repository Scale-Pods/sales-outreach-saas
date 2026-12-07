"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { ArrowRight, Bot, CheckCircle2, LifeBuoy, Loader2, MessageCircleQuestion, Send, Ticket, X } from "lucide-react";
import { Button, Field, Input, Select, Tabs, Textarea, toast } from "@/components/saas/ui";
import { useGuideStep } from "@/lib/voice/setup/guide-bus";

type Msg = { role: "user" | "assistant"; content: string; note?: string };

/** Open the help panel from anywhere: window.dispatchEvent(new CustomEvent("sp:open-help", { detail: { tab, subject, message } })) */
export function openHelp(detail: { tab?: "chat" | "ticket"; subject?: string; message?: string; category?: string; priority?: string } = {}) {
    window.dispatchEvent(new CustomEvent("sp:open-help", { detail }));
}

const STARTERS = ["My campaign is live but no calls are going out", "How do I get a UK phone number?", "Why can't I tick the card step?", "How do I change the lead stages?"];

/**
 * Help on every page: an AI assistant that knows the app and your setup (and can take you to the right
 * page), plus "Contact support", which opens a ticket for the developer team. Nothing is kept in the browser.
 */
export function HelpCenter() {
    const router = useRouter();
    const pathname = usePathname();
    const guideStep = useGuideStep();
    const [open, setOpen] = useState(false);
    const [mounted, setMounted] = useState(false);
    useEffect(() => setMounted(true), []);
    const [tab, setTab] = useState<"chat" | "ticket">("chat");
    const [msgs, setMsgs] = useState<Msg[]>([]);
    const [draft, setDraft] = useState("");
    const [thinking, setThinking] = useState(false);
    const [ticket, setTicket] = useState({ subject: "", message: "", category: "setup", priority: "normal" });
    const [sending, setSending] = useState(false);
    const [sent, setSent] = useState<{ number: number; emailed: boolean } | null>(null);
    const endRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const on = (e: Event) => {
            const d = ((e as CustomEvent).detail ?? {}) as { tab?: "chat" | "ticket"; subject?: string; message?: string; category?: string; priority?: string };
            setOpen(true);
            setTab(d.tab ?? "chat");
            if (d.subject || d.message || d.category || d.priority)
                setTicket((t) => ({ ...t, subject: d.subject ?? t.subject, message: d.message ?? t.message, category: d.category ?? t.category, priority: d.priority ?? t.priority }));
            setSent(null);
        };
        window.addEventListener("sp:open-help", on);
        return () => window.removeEventListener("sp:open-help", on);
    }, []);
    useEffect(() => endRef.current?.scrollIntoView({ behavior: "smooth" }), [msgs, thinking]);

    const ask = async (text: string) => {
        const q = text.trim();
        if (!q || thinking) return;
        const next: Msg[] = [...msgs, { role: "user", content: q }];
        setMsgs(next);
        setDraft("");
        setThinking(true);
        try {
            const res = await fetch("/api/help/chat", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ messages: next.map(({ role, content }) => ({ role, content })), page: pathname + (typeof window !== "undefined" ? window.location.hash : ""), guideStep }),
            });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(d.error || "The assistant is unavailable");
            const notes: string[] = [];
            for (const a of d.actions ?? []) {
                if (a.type === "navigate") {
                    notes.push(`→ ${a.why || `Opened ${a.path}`}`);
                    const [path, hash] = String(a.path).split("#");
                    if (path === pathname && hash) window.location.hash = hash;
                    else router.push(a.path);
                }
                if (a.type === "ticket") notes.push(`🎫 Ticket #${a.number} sent to our team${a.emailed ? "" : " (visible to them in the admin panel)"}. Replies appear under Help & support.`);
            }
            setMsgs((m) => [...m, { role: "assistant", content: d.reply, note: notes.join("\n") || undefined }]);
        } catch (e) {
            setMsgs((m) => [...m, { role: "assistant", content: `${(e as Error).message}. You can still reach a person under “Contact support”.` }]);
        } finally {
            setThinking(false);
        }
    };

    const sendTicket = async () => {
        setSending(true);
        try {
            const res = await fetch("/api/support/tickets", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ ...ticket, source: guideStep ? "guide" : "help_page", page: pathname + window.location.hash, guideStep }),
            });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(d.error || "Could not send the ticket");
            setSent({ number: d.number, emailed: d.emailed });
            setTicket({ subject: "", message: "", category: "setup", priority: "normal" });
        } catch (e) {
            toast("Ticket not sent", { description: (e as Error).message, tone: "error" });
        } finally {
            setSending(false);
        }
    };

    // rendered on <body> so it always sits above the setup guide's grey-out
    if (!mounted) return null;
    return createPortal(
        <>
            {!open && (
                <button
                    type="button"
                    onClick={() => setOpen(true)}
                    data-guide-allow
                    className="fixed bottom-5 right-5 z-[250] flex h-12 items-center gap-2 rounded-full px-4 text-[13px] font-semibold text-white shadow-2xl transition-transform hover:scale-[1.03]"
                    style={{ background: "linear-gradient(135deg,#8B5CF6,#3B82F6)", boxShadow: "0 12px 30px rgba(99,102,241,0.45)" }}
                    aria-label="Open help"
                >
                    <MessageCircleQuestion size={18} /> Help
                </button>
            )}
            {open && (
                <div className="fixed bottom-4 left-4 right-4 z-[320] flex max-h-[min(640px,calc(100dvh-100px))] flex-col overflow-hidden rounded-2xl sm:left-auto sm:right-5 sm:w-[400px]" style={{ background: "rgba(13,15,23,0.98)", boxShadow: "0 30px 70px rgba(0,0,0,0.6), inset 0 0 0 1px rgba(129,140,248,0.3)" }} role="dialog" aria-label="Help">
                    <div className="flex items-center gap-2.5 border-b px-4 py-3" style={{ borderColor: "var(--line)" }}>
                        <span className="flex h-8 w-8 items-center justify-center rounded-full" style={{ background: "linear-gradient(135deg,#8B5CF6,#3B82F6)" }}>
                            <LifeBuoy size={15} className="text-white" />
                        </span>
                        <div className="flex-1 leading-tight">
                            <p className="text-[13px] font-semibold text-white">Help</p>
                            <p className="text-[11px] text-white/45">Ask anything, or reach our team</p>
                        </div>
                        <button type="button" onClick={() => setOpen(false)} className="flex h-7 w-7 items-center justify-center rounded-md text-white/50 hover:bg-white/[0.06] hover:text-white" aria-label="Close help">
                            <X size={15} />
                        </button>
                    </div>
                    <div className="px-3 pt-3">
                        <Tabs value={tab} onChange={setTab} tabs={[{ value: "chat", label: "Ask the assistant", icon: Bot }, { value: "ticket", label: "Contact support", icon: Ticket }]} />
                    </div>

                    {tab === "chat" ? (
                        <>
                            <div className="sp-scroll min-h-[220px] flex-1 space-y-3 overflow-y-auto px-4 py-3">
                                {msgs.length === 0 && (
                                    <div className="space-y-2">
                                        <p className="text-[12.5px] leading-relaxed text-white/70">Hi! I know every page of ScalePods and I can see your setup. Ask me what to do next or why something isn&apos;t working. I can also take you to the right page.</p>
                                        {STARTERS.map((s) => (
                                            <button key={s} type="button" onClick={() => ask(s)} className="glass-inset flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[12.5px] text-white/80 hover:bg-white/[0.05]">
                                                {s} <ArrowRight size={13} className="shrink-0 text-white/35" />
                                            </button>
                                        ))}
                                    </div>
                                )}
                                {msgs.map((m, i) => (
                                    <div key={i} className={m.role === "user" ? "flex justify-end" : ""}>
                                        <div className={m.role === "user" ? "max-w-[85%] rounded-2xl rounded-br-sm px-3.5 py-2 text-[13px] text-white" : "max-w-[92%] rounded-2xl rounded-tl-sm px-3.5 py-2.5 text-[13px] leading-relaxed text-white/85"} style={m.role === "user" ? { background: "linear-gradient(135deg,#7C3AED,#4F46E5)" } : { background: "rgba(139,92,246,0.10)", border: "1px solid rgba(139,92,246,0.2)" }}>
                                            <p className="whitespace-pre-wrap">{m.content}</p>
                                            {m.note && <p className="mt-2 whitespace-pre-wrap border-t pt-2 text-[11.5px] text-[#C4B5FD]" style={{ borderColor: "rgba(139,92,246,0.25)" }}>{m.note}</p>}
                                        </div>
                                    </div>
                                ))}
                                {thinking && (
                                    <p className="flex items-center gap-2 text-[12px] text-white/45">
                                        <Loader2 size={13} className="animate-spin" /> Looking into it…
                                    </p>
                                )}
                                <div ref={endRef} />
                            </div>
                            <div className="border-t p-3" style={{ borderColor: "var(--line)" }}>
                                <div className="flex gap-2">
                                    <Input value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && (e.preventDefault(), ask(draft))} placeholder="Type your question…" />
                                    <Button variant="primary" icon={Send} disabled={!draft.trim() || thinking} onClick={() => ask(draft)} aria-label="Send" />
                                </div>
                                <button type="button" onClick={() => setTab("ticket")} className="mt-2 text-[11.5px] text-white/45 hover:text-white/80">
                                    Prefer a person? Contact support →
                                </button>
                            </div>
                        </>
                    ) : (
                        <div className="sp-scroll flex-1 space-y-3 overflow-y-auto px-4 py-3">
                            {sent ? (
                                <div className="space-y-3 py-6 text-center">
                                    <CheckCircle2 size={34} className="mx-auto text-[#34D399]" />
                                    <p className="text-[15px] font-semibold text-white">Ticket #{sent.number} sent</p>
                                    <p className="text-[12.5px] leading-relaxed text-white/60">Our developer team has your message and your current setup details{sent.emailed ? " by e-mail" : ""}. Replies show up under Help &amp; support.</p>
                                    <div className="flex justify-center gap-2">
                                        <Button size="sm" variant="secondary" onClick={() => router.push("/dashboard/support")}>
                                            See my tickets
                                        </Button>
                                        <Button size="sm" variant="ghost" onClick={() => setSent(null)}>
                                            New ticket
                                        </Button>
                                    </div>
                                </div>
                            ) : (
                                <>
                                    <p className="text-[12px] leading-relaxed text-white/55">We attach the page you&apos;re on and your setup state (never your keys), so you don&apos;t have to explain the details.</p>
                                    <Field label="Subject">
                                        <Input value={ticket.subject} onChange={(e) => setTicket((t) => ({ ...t, subject: e.target.value }))} placeholder="e.g. Calls are not going out" />
                                    </Field>
                                    <div className="grid grid-cols-2 gap-2">
                                        <Field label="Topic">
                                            <Select
                                                value={ticket.category}
                                                onChange={(e) => setTicket((t) => ({ ...t, category: e.target.value }))}
                                                options={[
                                                    { value: "setup", label: "Setup" },
                                                    { value: "vapi", label: "Vapi" },
                                                    { value: "twilio", label: "Twilio" },
                                                    { value: "phone_numbers", label: "Phone numbers" },
                                                    { value: "agent", label: "Agent" },
                                                    { value: "campaign", label: "Campaign" },
                                                    { value: "calls", label: "Calls / analysis" },
                                                    { value: "billing", label: "Billing" },
                                                    { value: "bug", label: "Something is broken" },
                                                    { value: "other", label: "Other" },
                                                ]}
                                            />
                                        </Field>
                                        <Field label="Urgency">
                                            <Select value={ticket.priority} onChange={(e) => setTicket((t) => ({ ...t, priority: e.target.value }))} options={[{ value: "low", label: "Low" }, { value: "normal", label: "Normal" }, { value: "high", label: "High" }, { value: "urgent", label: "Urgent: calls are down" }]} />
                                        </Field>
                                    </div>
                                    <Field label="What happened?">
                                        <Textarea rows={5} value={ticket.message} onChange={(e) => setTicket((t) => ({ ...t, message: e.target.value }))} placeholder="What you tried, what you expected and what you saw instead." />
                                    </Field>
                                    <Button className="w-full" variant="primary" icon={Send} loading={sending} disabled={!ticket.subject.trim() || !ticket.message.trim()} onClick={sendTicket}>
                                        Send to support
                                    </Button>
                                </>
                            )}
                        </div>
                    )}
                </div>
            )}
        </>,
        document.body,
    );
}
