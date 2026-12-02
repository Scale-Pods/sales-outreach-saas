"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BookOpen, FileText, Globe, HelpCircle, Loader2, Plus, RefreshCw, Search, Trash2, Upload, X } from "lucide-react";
import { Badge, Button, Callout, Card, Field, Input, Textarea, fmtDate, toast } from "@/components/saas/ui";
import { api } from "@/lib/voice/agents-client";

const ACCENT = "#A78BFA";
type Source = { id: string; agent_id: string | null; kind: "website" | "file" | "faq" | "text"; title: string; url: string | null; status: "queued" | "crawling" | "ready" | "error"; pages: number; chunks: number; chars: number; error: string | null; created_at: string };

const ICON = { website: Globe, file: FileText, faq: HelpCircle, text: BookOpen };
const TONE = { queued: "slate", crawling: "amber", ready: "green", error: "red" } as const;

/**
 * Knowledge base of one agent, saved in Supabase (voice_kb_sources + voice_kb_chunks).
 * Websites are crawled by the n8n "Knowledge base" workflow; during a call the agent's
 * search_knowledge_base tool searches these chunks (n8n webhook -> Postgres full-text search).
 */
export function KnowledgePanel({ agentId }: { agentId: string }) {
    const [sources, setSources] = useState<Source[] | null>(null);
    const [mode, setMode] = useState<"website" | "faq" | "text" | "file" | null>(null);
    const [busy, setBusy] = useState(false);
    const [url, setUrl] = useState("");
    const [maxPages, setMaxPages] = useState(10);
    const [faqs, setFaqs] = useState([{ q: "", a: "" }]);
    const [text, setText] = useState({ title: "", text: "" });
    const [question, setQuestion] = useState("");
    const [answer, setAnswer] = useState<{ hits: number; text: string } | null>(null);
    const fileRef = useRef<HTMLInputElement>(null);

    const load = useCallback(async () => {
        try {
            setSources((await api<{ sources: Source[] }>(`/api/voice/kb?agentId=${agentId}`)).sources);
        } catch (e) {
            toast("Could not load the knowledge base", { description: (e as Error).message, tone: "error" });
            setSources([]);
        }
    }, [agentId]);
    useEffect(() => {
        load();
    }, [load]);
    // poll while a website is being crawled
    useEffect(() => {
        if (!sources?.some((s) => s.status === "queued" || s.status === "crawling")) return;
        const t = setInterval(load, 4000);
        return () => clearInterval(t);
    }, [sources, load]);

    const add = async (body: Record<string, unknown>, done: () => void) => {
        setBusy(true);
        try {
            const r = await api<{ source: Source; crawler?: string }>("/api/voice/kb", { method: "POST", body: JSON.stringify({ agentId, ...body }) });
            toast(body.kind === "website" ? "Crawling started" : "Added to the knowledge base", {
                description: body.kind === "website" ? `${r.source.url} — pages are read in the background (usually under a minute).` : `${r.source.chunks} passages saved.`,
            });
            done();
            setMode(null);
            load();
        } catch (e) {
            toast("Could not add", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    const onFile = async (f?: File) => {
        if (!f) return;
        if (f.size > 10_000_000) return toast("File too large (max 10 MB)", { tone: "error" });
        if (/\.pdf$/i.test(f.name)) {
            const buf = new Uint8Array(await f.arrayBuffer());
            let bin = "";
            for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
            return add({ kind: "file", title: f.name, base64: btoa(bin) }, () => undefined);
        }
        if (!/\.(txt|md|csv|json|html?)$/i.test(f.name)) return toast("Upload a PDF, TXT, MD, CSV or HTML file", { description: "For Word files: File → Save as → PDF.", tone: "error" });
        add({ kind: "file", title: f.name, text: await f.text() }, () => undefined);
    };

    const test = async () => {
        setBusy(true);
        try {
            setAnswer(await api("/api/voice/kb/search", { method: "POST", body: JSON.stringify({ agentId, q: question }) }));
        } catch (e) {
            toast("Search failed", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    const ready = (sources ?? []).filter((s) => s.status === "ready");

    return (
        <Card
            title="Knowledge base"
            description="Facts the agent looks up live during a call: your website, FAQs and documents. Saved to your workspace in the database — nothing is kept in the browser."
            icon={BookOpen}
            accent={ACCENT}
            actions={<Badge tone={ready.length ? "green" : "slate"}>{ready.length} ready · {ready.reduce((n, s) => n + s.chunks, 0)} passages</Badge>}
        >
            <div className="grid gap-2 sm:grid-cols-4">
                {(
                    [
                        { k: "website", icon: Globe, t: "Crawl a website", d: "Reads your site's pages" },
                        { k: "faq", icon: HelpCircle, t: "Add FAQs", d: "Question + answer pairs" },
                        { k: "file", icon: Upload, t: "Upload a document", d: "PDF, TXT, MD, CSV" },
                        { k: "text", icon: FileText, t: "Paste text", d: "Pricing, policies, scripts" },
                    ] as const
                ).map((o) => (
                    <button
                        key={o.k}
                        type="button"
                        onClick={() => (o.k === "file" ? fileRef.current?.click() : setMode(mode === o.k ? null : o.k))}
                        className="glass-inset flex items-start gap-2.5 rounded-xl p-3 text-left transition-colors hover:bg-white/[0.04]"
                        style={mode === o.k ? { borderColor: `${ACCENT}AA` } : undefined}
                    >
                        <o.icon size={16} style={{ color: "#C4B5FD" }} className="mt-0.5 shrink-0" />
                        <span>
                            <span className="block text-[13px] font-semibold text-white">{o.t}</span>
                            <span className="block text-[11.5px]" style={{ color: "var(--text-3)" }}>{o.d}</span>
                        </span>
                    </button>
                ))}
                <input ref={fileRef} type="file" hidden accept=".pdf,.txt,.md,.csv,.json,.html,.htm" onChange={(e) => (onFile(e.target.files?.[0]), (e.target.value = ""))} />
            </div>

            {mode === "website" && (
                <div className="glass-inset mt-3 grid gap-3 rounded-xl p-3.5 md:grid-cols-[1fr_140px_auto] md:items-end">
                    <Field label="Website" hint="We follow links on the same site, starting from this page.">
                        <Input value={url} placeholder="https://yourcompany.com" onChange={(e) => setUrl(e.target.value)} />
                    </Field>
                    <Field label="Max pages">
                        <Input type="number" min={1} max={50} value={maxPages} onChange={(e) => setMaxPages(Number(e.target.value))} />
                    </Field>
                    <Button variant="primary" icon={Globe} loading={busy} disabled={!url.trim()} onClick={() => add({ kind: "website", url, maxPages }, () => setUrl(""))}>
                        Crawl
                    </Button>
                </div>
            )}
            {mode === "faq" && (
                <div className="glass-inset mt-3 space-y-2 rounded-xl p-3.5">
                    {faqs.map((x, i) => (
                        <div key={i} className="grid gap-2 md:grid-cols-[1fr_1.4fr_auto]">
                            <Input value={x.q} placeholder="Question — e.g. How much does it cost?" onChange={(e) => setFaqs((f) => f.map((y, j) => (j === i ? { ...y, q: e.target.value } : y)))} />
                            <Input value={x.a} placeholder="Answer" onChange={(e) => setFaqs((f) => f.map((y, j) => (j === i ? { ...y, a: e.target.value } : y)))} />
                            <Button variant="ghost" size="sm" icon={X} aria-label="Remove" disabled={faqs.length === 1} onClick={() => setFaqs((f) => f.filter((_, j) => j !== i))} />
                        </div>
                    ))}
                    <div className="flex justify-between">
                        <Button variant="ghost" size="sm" icon={Plus} onClick={() => setFaqs((f) => [...f, { q: "", a: "" }])}>
                            Another question
                        </Button>
                        <Button variant="primary" size="sm" loading={busy} disabled={!faqs.some((x) => x.q && x.a)} onClick={() => add({ kind: "faq", items: faqs }, () => setFaqs([{ q: "", a: "" }]))}>
                            Save FAQs
                        </Button>
                    </div>
                </div>
            )}
            {mode === "text" && (
                <div className="glass-inset mt-3 space-y-2 rounded-xl p-3.5">
                    <Input value={text.title} placeholder="Title — e.g. Pricing 2026" onChange={(e) => setText((t) => ({ ...t, title: e.target.value }))} />
                    <Textarea rows={6} value={text.text} placeholder="Paste the text…" onChange={(e) => setText((t) => ({ ...t, text: e.target.value }))} />
                    <div className="flex justify-end">
                        <Button variant="primary" size="sm" loading={busy} disabled={text.text.trim().length < 20} onClick={() => add({ kind: "text", ...text }, () => setText({ title: "", text: "" }))}>
                            Save text
                        </Button>
                    </div>
                </div>
            )}

            <div className="mt-4 space-y-2">
                {sources === null ? (
                    <p className="py-4 text-center text-[13px]" style={{ color: "var(--text-3)" }}>Loading…</p>
                ) : sources.length === 0 ? (
                    <Callout tone="slate">Nothing yet. Without a knowledge base the agent only knows what is in its prompt.</Callout>
                ) : (
                    sources.map((s) => {
                        const Icon = ICON[s.kind];
                        return (
                            <div key={s.id} className="glass-inset flex items-center gap-3 rounded-xl px-3.5 py-2.5">
                                <Icon size={15} style={{ color: "#C4B5FD" }} className="shrink-0" />
                                <div className="min-w-0 flex-1">
                                    <p className="truncate text-[13px] font-medium text-white">{s.url || s.title}</p>
                                    <p className="truncate text-[11.5px]" style={{ color: s.error ? "#FCA5A5" : "var(--text-3)" }}>
                                        {s.error ?? `${s.kind === "website" ? `${s.pages} pages · ` : ""}${s.chunks} passages · ${Math.round(s.chars / 1000)}k characters · ${fmtDate(s.created_at, true)}${s.agent_id ? "" : " · whole workspace"}`}
                                    </p>
                                </div>
                                <Badge tone={TONE[s.status]} dot>
                                    {s.status === "crawling" ? (
                                        <span className="inline-flex items-center gap-1">
                                            <Loader2 size={11} className="animate-spin" /> reading
                                        </span>
                                    ) : (
                                        s.status
                                    )}
                                </Badge>
                                {s.kind === "website" && s.status !== "crawling" && (
                                    <Button variant="ghost" size="sm" icon={RefreshCw} aria-label="Crawl again" onClick={() => api("/api/voice/kb", { method: "POST", body: JSON.stringify({ recrawl: s.id }) }).then(load)} />
                                )}
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    icon={Trash2}
                                    aria-label="Delete"
                                    onClick={async () => {
                                        if (!window.confirm("Delete this source from the knowledge base?")) return;
                                        await api(`/api/voice/kb?id=${s.id}`, { method: "DELETE" }).catch((e) => toast("Delete failed", { description: e.message, tone: "error" }));
                                        load();
                                    }}
                                />
                            </div>
                        );
                    })
                )}
            </div>

            {ready.length > 0 && (
                <div className="mt-4 border-t pt-4" style={{ borderColor: "var(--line)" }}>
                    <p className="sp-eyebrow mb-2">Test it — ask what a lead might ask</p>
                    <div className="flex gap-2">
                        <Input className="min-w-0 flex-1" value={question} placeholder="e.g. What are your prices?" onChange={(e) => setQuestion(e.target.value)} onKeyDown={(e) => e.key === "Enter" && question && test()} />
                        <Button variant="secondary" icon={Search} loading={busy} disabled={!question.trim()} onClick={test}>
                            Search
                        </Button>
                    </div>
                    {answer && (
                        <pre className="glass-inset mt-2 max-h-56 overflow-auto whitespace-pre-wrap rounded-xl p-3 text-[12px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                            {answer.hits ? `${answer.hits} match${answer.hits === 1 ? "" : "es"} — this is what the agent receives:\n\n` : ""}
                            {answer.text}
                        </pre>
                    )}
                </div>
            )}
        </Card>
    );
}
