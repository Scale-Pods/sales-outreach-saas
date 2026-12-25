"use client";

import { useRef, useState } from "react";
import { BookOpen, CloudUpload, FileText, Globe, HelpCircle, Loader2, Plus, RefreshCw, Settings2, Trash2 } from "lucide-react";
import { Badge, Button, Card, EmptyState, Field, Input, Select, Slider, StatCard, Tabs, Textarea, ToggleRow, cx, toast, fmtDate } from "./ui";
import { usePersistentState, uid } from "@/lib/saas/store";
import { DEFAULT_KB, formatBytes } from "@/lib/saas/channels";
import type { Channel, KnowledgeBase as KB } from "@/lib/saas/channels";

type KbTab = "docs" | "sites" | "faqs" | "brief" | "settings";
const ACCEPT = ".pdf,.doc,.docx,.txt,.md,.csv,.xlsx,.pptx,.json,.html";

export function KnowledgeBase({ channel, accent }: { channel: Channel; accent: string }) {
    const [kb, patch] = usePersistentState<KB>(`${channel}.kb`, DEFAULT_KB);
    const [tab, setTab] = useState<KbTab>("docs");

    const totalChunks = kb.docs.reduce((a, d) => a + d.chunks, 0) + kb.sites.reduce((a, s) => a + s.pages * 6, 0) + kb.faqs.length;
    const totalSize = kb.docs.reduce((a, d) => a + d.size, 0);

    return (
        <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label="Documents" value={kb.docs.length} hint={formatBytes(totalSize)} icon={FileText} accent={accent} />
                <StatCard label="Websites" value={kb.sites.length} hint={`${kb.sites.reduce((a, s) => a + s.pages, 0)} pages crawled`} icon={Globe} accent="#6366F1" />
                <StatCard label="FAQ pairs" value={kb.faqs.length} hint="Exact-answer overrides" icon={HelpCircle} accent="#F59E0B" />
                <StatCard label="Indexed chunks" value={totalChunks.toLocaleString("en-US")} hint={kb.embeddingModel} icon={BookOpen} accent="#14B8A6" />
            </div>

            <Tabs
                value={tab}
                onChange={setTab}
                tabs={[
                    { value: "docs", label: "Documents", icon: FileText },
                    { value: "sites", label: "Websites", icon: Globe },
                    { value: "faqs", label: "FAQs", icon: HelpCircle },
                    { value: "brief", label: "Company brief", icon: BookOpen },
                    { value: "settings", label: "Retrieval", icon: Settings2 },
                ]}
            />

            {tab === "docs" && <DocsPanel kb={kb} patch={patch} accent={accent} />}
            {tab === "sites" && <SitesPanel kb={kb} patch={patch} />}
            {tab === "faqs" && <FaqPanel kb={kb} patch={patch} />}
            {tab === "brief" && (
                <Card title="Company brief" description="Always included in the AI context — who you are, what you sell, who you sell to and how you differ." icon={BookOpen} accent={accent}>
                    <Textarea
                        rows={10}
                        value={kb.companyBrief}
                        placeholder={"Company: ScalePods\nWhat we do: AI-powered outreach across email, WhatsApp and voice.\nIdeal customer: B2B teams with 5–200 sales reps.\nKey differentiators: ...\nPricing summary: ...\nThings we never promise: ..."}
                        onChange={(e) => patch({ companyBrief: e.target.value })}
                    />
                    <p className="sp-hint">{kb.companyBrief.length.toLocaleString("en-US")} characters · saved automatically</p>
                </Card>
            )}
            {tab === "settings" && (
                <Card title="Retrieval settings" description="Controls how the knowledge base is chunked and searched when the AI writes a reply." icon={Settings2} accent={accent}>
                    <div className="grid gap-5 md:grid-cols-2">
                        <Field label="Embedding model">
                            <Select
                                value={kb.embeddingModel}
                                onChange={(e) => patch({ embeddingModel: e.target.value })}
                                options={["text-embedding-3-small", "text-embedding-3-large", "voyage-3", "cohere-embed-v3"]}
                            />
                        </Field>
                        <Field label="Chunk size (tokens)">
                            <Slider value={kb.chunkSize} min={200} max={2000} step={100} onChange={(v) => patch({ chunkSize: v })} />
                        </Field>
                        <Field label="Results per query (top-k)">
                            <Slider value={kb.topK} min={1} max={15} onChange={(v) => patch({ topK: v })} />
                        </Field>
                    </div>
                    <div className="mt-4 border-t" style={{ borderColor: "var(--line)" }}>
                        <ToggleRow
                            title="Strict grounding"
                            description="The AI only answers from the knowledge base and hands off to a human when the answer isn't found."
                            checked={kb.strictGrounding}
                            onChange={(v) => patch({ strictGrounding: v })}
                        />
                    </div>
                </Card>
            )}
        </div>
    );
}

export type PanelProps = { kb: KB; patch: (p: Partial<KB> | ((prev: KB) => Partial<KB>)) => void };

function DocsPanel({ kb, patch, accent }: PanelProps & { accent: string }) {
    const inputRef = useRef<HTMLInputElement>(null);
    const [drag, setDrag] = useState(false);

    const addFiles = (files: FileList | null) => {
        if (!files?.length) return;
        const added = Array.from(files).map((f) => ({
            id: uid("doc"),
            name: f.name,
            size: f.size,
            type: f.name.split(".").pop()?.toUpperCase() ?? "FILE",
            status: "processing" as const,
            chunks: 0,
            addedAt: new Date().toISOString(),
        }));
        patch((prev) => ({ docs: [...added, ...prev.docs] }));
        toast(`${added.length} file${added.length > 1 ? "s" : ""} uploaded`, { description: "Indexing into the knowledge base…", tone: "info" });
        setTimeout(() => {
            patch((prev) => ({
                docs: prev.docs.map((d) => (added.some((a) => a.id === d.id) ? { ...d, status: "indexed", chunks: Math.max(3, Math.round(d.size / 1800)) } : d)),
            }));
        }, 1600);
    };

    return (
        <div className="space-y-4">
            <div
                onDragOver={(e) => {
                    e.preventDefault();
                    setDrag(true);
                }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => {
                    e.preventDefault();
                    setDrag(false);
                    addFiles(e.dataTransfer.files);
                }}
                onClick={() => inputRef.current?.click()}
                className={cx("glass flex cursor-pointer flex-col items-center justify-center rounded-2xl px-6 py-10 text-center transition-colors")}
                style={{ borderStyle: "dashed", borderColor: drag ? accent : "rgb(var(--tint) / 0.14)", background: drag ? `${accent}12` : undefined }}
            >
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl" style={{ color: accent, background: `${accent}1A`, border: `1px solid ${accent}40` }}>
                    <CloudUpload size={22} />
                </span>
                <p className="mt-3 text-[14px] font-semibold text-fg">Drop files here or click to upload</p>
                <p className="mt-1 text-[12px]" style={{ color: "var(--text-3)" }}>
                    PDF, DOCX, TXT, MD, CSV, XLSX, PPTX · up to 25 MB each
                </p>
                <input ref={inputRef} type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => addFiles(e.target.files)} />
            </div>

            {kb.docs.length === 0 ? (
                <EmptyState icon={FileText} title="No documents yet" description="Upload sales decks, product sheets, pricing, case studies and policies. The AI uses them to answer replies accurately." />
            ) : (
                <div className="glass overflow-hidden rounded-2xl">
                    {kb.docs.map((d, i) => (
                        <div key={d.id} className={cx("flex items-center gap-3 px-4 py-3", i > 0 && "border-t")} style={{ borderColor: "var(--line)" }}>
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[9.5px] font-bold" style={{ color: accent, background: `${accent}14`, border: `1px solid ${accent}30` }}>
                                {d.type.slice(0, 4)}
                            </span>
                            <div className="min-w-0 flex-1">
                                <p className="truncate text-[13px] font-medium text-fg">{d.name}</p>
                                <p className="text-[11.5px]" style={{ color: "var(--text-3)" }}>
                                    {formatBytes(d.size)} · {d.status === "indexed" ? `${d.chunks} chunks` : "processing"} · {fmtDate(d.addedAt)}
                                </p>
                            </div>
                            {d.status === "processing" ? (
                                <Badge tone="amber">
                                    <Loader2 size={11} className="animate-spin" /> Indexing
                                </Badge>
                            ) : (
                                <Badge tone="green" dot>
                                    Indexed
                                </Badge>
                            )}
                            <Button variant="ghost" size="sm" icon={Trash2} aria-label={`Remove ${d.name}`} onClick={() => patch({ docs: kb.docs.filter((x) => x.id !== d.id) })} />
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

function SitesPanel({ kb, patch }: PanelProps) {
    const [url, setUrl] = useState("");
    const [depth, setDepth] = useState("2");

    const add = () => {
        const clean = url.trim();
        if (!/^https?:\/\/.+\..+/.test(clean)) {
            toast("Enter a full URL", { description: "Example: https://yourcompany.com/pricing", tone: "error" });
            return;
        }
        const site = { id: uid("site"), url: clean, depth: Number(depth), pages: 0, status: "crawling" as const, addedAt: new Date().toISOString() };
        patch((prev) => ({ sites: [site, ...prev.sites] }));
        setUrl("");
        setTimeout(() => patch((prev) => ({ sites: prev.sites.map((s) => (s.id === site.id ? { ...s, status: "indexed", pages: 4 + site.depth * 7 } : s)) })), 1800);
    };

    return (
        <div className="space-y-4">
            <Card title="Crawl a website" description="We'll fetch the pages, strip navigation and add the content to the knowledge base." icon={Globe} accent="#6366F1">
                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px_auto] sm:items-end">
                    <Field label="Website URL">
                        <Input value={url} placeholder="https://yourcompany.com" onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
                    </Field>
                    <Field label="Crawl depth">
                        <Select
                            value={depth}
                            onChange={(e) => setDepth(e.target.value)}
                            options={[
                                { value: "0", label: "Single page" },
                                { value: "1", label: "1 level" },
                                { value: "2", label: "2 levels" },
                                { value: "3", label: "3 levels" },
                            ]}
                        />
                    </Field>
                    <Button variant="primary" icon={Plus} onClick={add}>
                        Add
                    </Button>
                </div>
            </Card>
            {kb.sites.length === 0 ? (
                <EmptyState icon={Globe} title="No websites added" description="Add your homepage, pricing page, docs or help center." />
            ) : (
                <div className="glass overflow-hidden rounded-2xl">
                    {kb.sites.map((s, i) => (
                        <div key={s.id} className={cx("flex items-center gap-3 px-4 py-3", i > 0 && "border-t")} style={{ borderColor: "var(--line)" }}>
                            <Globe size={16} className="shrink-0" style={{ color: "rgb(var(--brand))" }} />
                            <div className="min-w-0 flex-1">
                                <p className="truncate text-[13px] font-medium text-fg">{s.url}</p>
                                <p className="text-[11.5px]" style={{ color: "var(--text-3)" }}>
                                    Depth {s.depth} · {s.status === "indexed" ? `${s.pages} pages` : "crawling…"}
                                </p>
                            </div>
                            {s.status === "crawling" ? <Badge tone="amber"><Loader2 size={11} className="animate-spin" /> Crawling</Badge> : <Badge tone="green" dot>Indexed</Badge>}
                            <Button variant="ghost" size="sm" icon={RefreshCw} aria-label="Re-crawl" onClick={() => toast("Re-crawl queued", { tone: "info" })} />
                            <Button variant="ghost" size="sm" icon={Trash2} aria-label="Remove" onClick={() => patch({ sites: kb.sites.filter((x) => x.id !== s.id) })} />
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

export function FaqPanel({ kb, patch }: PanelProps) {
    const [q, setQ] = useState("");
    const [a, setA] = useState("");
    const add = () => {
        if (!q.trim() || !a.trim()) return;
        patch({ faqs: [{ id: uid("faq"), question: q.trim(), answer: a.trim() }, ...kb.faqs] });
        setQ("");
        setA("");
        toast("FAQ added");
    };
    return (
        <div className="space-y-4">
            <Card title="Add a FAQ" description="FAQ answers are used word-for-word when a question matches — perfect for pricing, policies and hours." icon={HelpCircle} accent="#F59E0B">
                <div className="space-y-3">
                    <Field label="Question">
                        <Input value={q} placeholder="Do you offer a free trial?" onChange={(e) => setQ(e.target.value)} />
                    </Field>
                    <Field label="Answer">
                        <Textarea rows={3} value={a} placeholder="Yes — every plan includes a 14-day free trial, no card required." onChange={(e) => setA(e.target.value)} />
                    </Field>
                    <div className="flex justify-end">
                        <Button variant="primary" icon={Plus} onClick={add} disabled={!q.trim() || !a.trim()}>
                            Add FAQ
                        </Button>
                    </div>
                </div>
            </Card>
            {kb.faqs.length === 0 ? (
                <EmptyState icon={HelpCircle} title="No FAQs yet" description="Add the questions prospects ask most often." />
            ) : (
                <div className="grid gap-3">
                    {kb.faqs.map((f) => (
                        <div key={f.id} className="glass flex items-start gap-3 rounded-2xl p-4">
                            <HelpCircle size={16} className="mt-0.5 shrink-0" style={{ color: "rgb(var(--warning))" }} />
                            <div className="min-w-0 flex-1">
                                <p className="text-[13px] font-semibold text-fg">{f.question}</p>
                                <p className="mt-1 whitespace-pre-wrap text-[12.5px] leading-relaxed" style={{ color: "var(--text-2)" }}>{f.answer}</p>
                            </div>
                            <Button variant="ghost" size="sm" icon={Trash2} aria-label="Remove FAQ" onClick={() => patch({ faqs: kb.faqs.filter((x) => x.id !== f.id) })} />
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
