"use client";

import { Pager, usePaged } from "@/components/ui/pager";

import { confirmDialog } from "@/components/platform/dialogs";
import { useCallback, useEffect, useRef, useState } from "react";
import { BookOpen, ChevronDown, FileText, Globe, HelpCircle, Loader2, Plus, RefreshCw, Search, Trash2, Upload, X } from "lucide-react";
import { Badge, Button, Callout, Card, Field, Input, NumberInput, Textarea, fmtDate, toast } from "@/components/saas/ui";
import { useVoicePlan } from "@/lib/platform/use-voice-plan";
import { PlanLock } from "./plan-lock";
import { api } from "@/lib/voice/agents/client";

const ACCENT = "#8B5CF6";
type Source = { id: string; agent_id: string | null; kind: "website" | "file" | "faq" | "text"; title: string; url: string | null; status: "queued" | "crawling" | "ready" | "error"; pages: number; chunks: number; chars: number; error: string | null; created_at: string };

const ICON = { website: Globe, file: FileText, faq: HelpCircle, text: BookOpen };
const TONE = { queued: "slate", crawling: "amber", ready: "green", error: "red" } as const;

/**
 * Knowledge base of one agent, saved in Supabase (voice_kb_sources + voice_kb_chunks).
 * Websites are crawled by the app (lib/voice/engine/knowledge-crawler.ts); during a call the agent's
 * search_knowledge_base tool searches these chunks (/api/voice/engine/knowledge-search -> Postgres full-text search).
 */
export function KnowledgePanel({ agentId, deployedAt, onReady, onSignature }: { agentId: string; deployedAt?: string | null; onReady?: (ready: number) => void; onSignature?: (sig: string) => void }) {
    const [howOpen, setHowOpen] = useState(false);
    const [sources, setSources] = useState<Source[] | null>(null);
    const plan = useVoicePlan(sources?.length);
    const max = plan?.limits.knowledgeSources ?? -1;
    const isFull = (k: "website" | "faq" | "file" | "text") => max >= 0 && (plan?.usage.knowledgeByKind?.[k] ?? 0) >= max;
    const [mode, setMode] = useState<"website" | "faq" | "text" | "file" | null>(null);
    const [busy, setBusy] = useState(false);
    const [url, setUrl] = useState("");
    const [maxPages, setMaxPages] = useState(10);
    const [faqs, setFaqs] = useState([{ q: "", a: "" }]);
    const [text, setText] = useState({ title: "", text: "" });
    const [question, setQuestion] = useState("");
    type Hit = { title: string; url: string | null; snippet: string; score: number };
    const [answer, setAnswer] = useState<{ q: string; hits: number; text: string; terms?: string; items?: Hit[] } | null>(null);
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
            const r = (await api("/api/voice/kb/search", { method: "POST", body: JSON.stringify({ agentId, q: question }) })) as { hits?: number; text?: string; terms?: string; items?: Hit[] };
            setAnswer({ q: question, hits: r.hits ?? 0, text: r.text ?? "", terms: r.terms, items: r.items });
        } catch (e) {
            toast("Search failed", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    const ready = (sources ?? []).filter((s) => s.status === "ready");
    const { rows: shownSources, pager } = usePaged(sources ?? [], 8);
    useEffect(() => {
        if (!sources) return;
        const ready = sources.filter((s) => s.status === "ready");
        onReady?.(ready.length);
        // which sources are ready: when this changes, the prompt may need updating
        onSignature?.(ready.map((s) => s.id).sort().join(","));
    }, [sources, onReady, onSignature]);
    // the search tool is attached to the live agent at deploy time, only if knowledge was ready then
    const needsRedeploy = !!deployedAt && ready.length > 0 && ready.every((s) => new Date(s.created_at) > new Date(deployedAt));

    return (
        <Card
            title="Knowledge base (required)"
            description="Facts the agent looks up live during a call: your website, FAQs, documents and notes. Add at least one; add as many as you need. Saved to your workspace in the database, nothing is kept in the browser."
            icon={BookOpen}
            accent={ACCENT}
            actions={<Badge tone={ready.length ? "green" : "slate"}>{ready.length} ready · {ready.reduce((n, s) => n + s.chunks, 0)} passages</Badge>}
        >
            <div className="glass-inset mb-3 rounded-xl">
                <button type="button" onClick={() => setHowOpen((v) => !v)} className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left">
                    <span className="text-[12.5px] font-semibold text-fg">How the agent uses this knowledge</span>
                    <ChevronDown size={15} className={`shrink-0 text-fg-3 transition-transform ${howOpen ? "rotate-180" : ""}`} />
                </button>
                {howOpen && (
                    <div className="space-y-2 border-t px-3.5 pb-3.5 pt-3 text-[12.5px] leading-relaxed" style={{ borderColor: "var(--line)", color: "var(--text-2)" }}>
                        <p>
                            <b className="text-fg">All four go to the same place.</b> Whatever you add (website, FAQs, a document or pasted text) is split into short passages and saved in your workspace for this agent only. Nothing goes into the prompt, so it can be as long as you like.
                        </p>
                        <p>
                            <b className="text-fg">During a call</b>, when a lead asks a factual question (“How much is it?”, “Do you work in Dubai?”, “What&apos;s your refund policy?”), the agent says “One moment, let me check that”, searches these passages and answers in its own words from the best matches. If nothing matches, it says it will check with the team instead of guessing.
                        </p>
                        <ul className="list-disc space-y-1 pl-5">
                            <li><b className="text-fg">Website</b>: your public pages (services, about, pricing). Use ↻ to read it again after you change the site.</li>
                            <li><b className="text-fg">FAQs</b>: the exact answers you want given to common questions and objections. Best for short, precise facts.</li>
                            <li><b className="text-fg">Document</b>: brochures, price lists, product sheets, policies (PDF, TXT, MD, CSV).</li>
                            <li><b className="text-fg">Paste text</b>: anything not on your site, like current offers, internal pricing or delivery times.</li>
                        </ul>
                        <p>
                            How to behave on the call (tone, steps, what to ask) belongs in the <b className="text-fg">system prompt</b> above. Facts the lead might ask about belong here. Use <i>Test it</i> below to see exactly what the agent would receive.
                        </p>
                    </div>
                )}
            </div>

            {needsRedeploy && (
                <div className="mb-3"><Callout tone="amber" title="Deploy the agent again to switch this on">
                    The agent went live before it had any knowledge, so it doesn&apos;t search yet. Press Deploy in the last step once. After that, anything you add here is used straight away.
                </Callout></div>
            )}

            {max >= 0 && (
                <div className="mb-3">
                    <PlanLock>The {plan!.limits.name} plan includes {max} of each type: website, FAQs, document and pasted text. Upgrade to add more.</PlanLock>
                </div>
            )}
            <div className="grid gap-2 sm:grid-cols-4">
                {(
                    [
                        { k: "website", icon: Globe, t: "Crawl a website", d: "Reads your site's pages" },
                        { k: "faq", icon: HelpCircle, t: "Add FAQs", d: "Exact answers to common questions" },
                        { k: "file", icon: Upload, t: "Upload a document", d: "Brochures, price lists · PDF, TXT, MD, CSV" },
                        { k: "text", icon: FileText, t: "Paste text", d: "Offers, pricing, policies" },
                    ] as const
                ).map((o) => (
                    <button
                        key={o.k}
                        type="button"
                        disabled={isFull(o.k)}
                        onClick={() => (o.k === "file" ? fileRef.current?.click() : setMode(mode === o.k ? null : o.k))}
                        className="glass-inset flex items-start gap-2.5 rounded-xl p-3 text-left transition-colors hover:bg-tint/[0.04] disabled:cursor-not-allowed disabled:opacity-50"
                        style={mode === o.k ? { borderColor: `${ACCENT}AA` } : undefined}
                    >
                        <o.icon size={16} style={{ color: "rgb(var(--violet))" }} className="mt-0.5 shrink-0" />
                        <span>
                            <span className="block text-[13px] font-semibold text-fg">{o.t}</span>
                            <span className="block text-[11.5px]" style={{ color: "var(--text-3)" }}>{o.d}</span>
                        </span>
                    </button>
                ))}
                <input ref={fileRef} type="file" hidden accept=".pdf,.txt,.md,.csv,.json,.html,.htm" onChange={(e) => (onFile(e.target.files?.[0]), (e.target.value = ""))} />
            </div>

            {mode === "website" && !isFull("website") && (
                <div className="glass-inset mt-3 rounded-xl p-3.5">
                    <div className="grid gap-3 md:grid-cols-[1fr_150px_auto] md:items-end">
                        <Field label="Website">
                            <Input value={url} placeholder="https://yourcompany.com" onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && url.trim() && !busy && add({ kind: "website", url, maxPages }, () => setUrl(""))} />
                        </Field>
                        <Field label="Max pages">
                            <NumberInput min={1} max={50} value={maxPages} onChange={setMaxPages} aria-label="Max pages" />
                        </Field>
                        <Button variant="primary" icon={Globe} loading={busy} disabled={!url.trim()} onClick={() => add({ kind: "website", url, maxPages }, () => setUrl(""))} className="h-10">
                            Crawl
                        </Button>
                    </div>
                    <p className="sp-hint">We start from this page and follow links on the same site, up to {maxPages} page{maxPages === 1 ? "" : "s"} (1–50). Usually done in under a minute.</p>
                </div>
            )}
            {mode === "faq" && !isFull("faq") && (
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
            {mode === "text" && !isFull("text") && (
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
                    <Callout tone="amber" title="Add at least one source to continue">Crawl your website, add FAQs, upload a document or paste text. The agent searches it during calls, and Ask AI uses it to write your prompt.</Callout>
                ) : (
                    shownSources.map((s) => {
                        const Icon = ICON[s.kind];
                        return (
                            <div key={s.id} className="glass-inset flex items-center gap-3 rounded-xl px-3.5 py-2.5">
                                <Icon size={15} style={{ color: "rgb(var(--violet))" }} className="shrink-0" />
                                <div className="min-w-0 flex-1">
                                    <p className="truncate text-[13px] font-medium text-fg">{s.url || s.title}</p>
                                    <p className="truncate text-[11.5px]" style={{ color: s.error ? "rgb(var(--danger))" : "var(--text-3)" }}>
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
                                        if (!(await confirmDialog({ title: "Delete this source?", description: "It is removed from the knowledge base.", confirmLabel: "Delete source", danger: true }))) return;
                                        await api(`/api/voice/kb?id=${s.id}`, { method: "DELETE" }).catch((e) => toast("Delete failed", { description: e.message, tone: "error" }));
                                        load();
                                    }}
                                />
                            </div>
                        );
                    })
                )}
                <Pager {...pager} />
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
                        <div className="mt-2 space-y-2">
                            {!answer.hits ? (
                                <Callout tone="amber" title="Nothing in the knowledge base answers this">
                                    On a call the agent would say it will check with the team. If a lead could ask this, add the answer under <b>Add FAQs</b> (or put it on a page you crawl), then test again.
                                </Callout>
                            ) : (
                                <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
                                    {answer.hits} passage{answer.hits === 1 ? "" : "s"} found, best first. This is what the agent works from.
                                    {answer.terms ? ` Searched for: ${[...answer.terms.matchAll(/'([^']+)'/g)].map((m) => m[1]).join(", ")}.` : ""}
                                </p>
                            )}
                            {answer.items?.map((h, i) => (
                                <div key={i} className="glass-inset rounded-xl p-3">
                                    <div className="flex items-center gap-2">
                                        <Badge tone={i === 0 ? "green" : "slate"}>{i === 0 ? "Best match" : `#${i + 1}`}</Badge>
                                        <p className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-fg">{h.title}</p>
                                        {h.url && (
                                            <a href={h.url} target="_blank" rel="noreferrer" className="shrink-0 text-[11.5px] font-semibold text-violet2 hover:underline">
                                                Open page
                                            </a>
                                        )}
                                    </div>
                                    <p className="mt-1.5 text-[12.5px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                                        <Highlighted text={h.snippet} />
                                    </p>
                                </div>
                            ))}
                            {answer.hits > 0 && !answer.items && (
                                <pre className="glass-inset max-h-56 overflow-auto whitespace-pre-wrap rounded-xl p-3 text-[12px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                                    {answer.text}
                                </pre>
                            )}
                        </div>
                    )}
                </div>
            )}
        </Card>
    );
}

/** Shows a search snippet with the matching words marked (the database wraps them in <<…>>). */
function Highlighted({ text }: { text: string }) {
    return (
        <>
            {text.split(/(<<[^>]*>>)/g).map((p, i) =>
                p.startsWith("<<") ? (
                    <mark key={i} className="rounded px-0.5 font-semibold text-fg" style={{ background: "rgba(139,92,246,0.28)" }}>
                        {p.slice(2, -2)}
                    </mark>
                ) : (
                    <span key={i}>{p}</span>
                ),
            )}
        </>
    );
}
