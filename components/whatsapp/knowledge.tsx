"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BookOpen, ClipboardPaste, CloudUpload, FileText, HelpCircle, Loader2, Trash2 } from "lucide-react";
import { Button, Callout, Card, EmptyState, Field, Input, StatCard, Tabs, Textarea, cx, fmtDate, toast } from "@/components/saas/ui";
import { confirmDialog } from "@/components/platform/dialogs";
import { FaqPanel } from "@/components/saas/knowledge-base";
import { usePersistentState } from "@/lib/saas/store";
import { DEFAULT_KB, formatBytes, type KnowledgeBase as KB } from "@/lib/saas/channels";

/**
 * What the WhatsApp AI may say: real documents (text read from PDF, Word, text, Markdown or CSV and
 * stored on the server), FAQ answers and a company brief. Each reply sends only the passages that
 * match the customer's message once the knowledge base is bigger than a few pages, the same way the
 * email Reply Agent keeps token use down.
 */
type Doc = { id: string; filename: string; size_bytes: number; chars: number; preview: string; created_at: string };
type Tab = "docs" | "faqs" | "brief";

export function WhatsAppKnowledge({ accent }: { accent: string }) {
    const [kb, patch] = usePersistentState<KB>("whatsapp.kb", DEFAULT_KB);
    const [tab, setTab] = useState<Tab>("docs");
    const [docs, setDocs] = useState<Doc[] | null>(null);
    const [note, setNote] = useState("");

    const load = useCallback(async () => {
        const res = await fetch("/api/whatsapp/knowledge", { cache: "no-store" });
        const j = await res.json().catch(() => ({}));
        setDocs(j.files ?? []);
        setNote(j.configured === false ? j.message : "");
    }, []);
    useEffect(() => void load().catch(() => setDocs([])), [load]);

    const chars = (docs ?? []).reduce((a, d) => a + d.chars, 0) + kb.companyBrief.length + kb.faqs.reduce((a, f) => a + f.question.length + f.answer.length, 0);
    return (
        <div className="space-y-5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <StatCard label="Documents" value={docs?.length ?? "…"} hint="PDF, Word, text, Markdown, CSV" icon={FileText} accent={accent} />
                <StatCard label="FAQ answers" value={kb.faqs.length} hint="Used word for word" icon={HelpCircle} accent="#F59E0B" />
                <StatCard
                    label="Knowledge size"
                    value={`${Math.round(chars / 1000)}k characters`}
                    hint={chars > 6500 ? "Each reply uses only the matching passages" : "Small enough to send whole"}
                    icon={BookOpen}
                    accent="#14B8A6"
                />
            </div>
            <Tabs
                value={tab}
                onChange={setTab}
                tabs={[
                    { value: "docs", label: "Documents", icon: FileText },
                    { value: "faqs", label: "FAQs", icon: HelpCircle },
                    { value: "brief", label: "Company brief", icon: BookOpen },
                ]}
            />
            {tab === "docs" && <Documents docs={docs} note={note} accent={accent} onChange={load} />}
            {tab === "faqs" && <FaqPanel kb={kb} patch={patch} />}
            {tab === "brief" && (
                <Card title="Company brief" description="Who you are, what you sell, who you sell to and what you never promise. Always the first thing the AI reads." icon={BookOpen} accent={accent}>
                    <Textarea
                        rows={10}
                        value={kb.companyBrief}
                        placeholder={"Company: ScalePods\nWhat we do: AI outreach across email, WhatsApp and voice.\nIdeal customer: B2B teams with 5 to 200 sales reps.\nPricing summary: ...\nThings we never promise: ..."}
                        onChange={(e) => patch({ companyBrief: e.target.value })}
                    />
                    <p className="sp-hint">{kb.companyBrief.length.toLocaleString("en-US")} characters · saved automatically</p>
                </Card>
            )}
        </div>
    );
}

function Documents({ docs, note, accent, onChange }: { docs: Doc[] | null; note: string; accent: string; onChange: () => Promise<void> }) {
    const [busy, setBusy] = useState<"" | "upload" | "paste" | string>("");
    const [over, setOver] = useState(false);
    const [paste, setPaste] = useState({ open: false, title: "", text: "" });
    const input = useRef<HTMLInputElement>(null);

    const send = async (body: FormData | string, kind: "upload" | "paste") => {
        setBusy(kind);
        try {
            const res = await fetch("/api/whatsapp/knowledge", typeof body === "string" ? { method: "POST", headers: { "Content-Type": "application/json" }, body } : { method: "POST", body });
            const j = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
            toast(j.truncated ? "Added, but only the first 120,000 characters were kept" : "Added to the knowledge base");
            if (kind === "paste") setPaste({ open: false, title: "", text: "" });
            await onChange();
        } catch (e: any) {
            toast("Couldn't add it", { description: e.message, tone: "error" });
        } finally {
            setBusy("");
        }
    };
    const upload = async (files: FileList | null) => {
        for (const f of Array.from(files ?? [])) {
            const fd = new FormData();
            fd.append("file", f);
            await send(fd, "upload");
        }
    };
    const remove = async (d: Doc) => {
        if (!(await confirmDialog({ title: `Remove ${d.filename}?`, description: "The AI stops using it right away.", confirmLabel: "Remove", danger: true }))) return;
        setBusy(d.id);
        await fetch(`/api/whatsapp/knowledge?id=${encodeURIComponent(d.id)}`, { method: "DELETE" }).catch(() => undefined);
        await onChange();
        setBusy("");
    };

    return (
        <Card
            title="Documents"
            description="Price lists, product sheets, case studies and policies. The AI quotes only what's in here and the FAQs."
            icon={FileText}
            accent={accent}
            actions={
                <Button size="sm" variant="ghost" icon={ClipboardPaste} onClick={() => setPaste((p) => ({ ...p, open: !p.open }))}>
                    Paste text
                </Button>
            }
        >
            {note && (
                <Callout tone="amber" title="One step left">
                    {note}
                </Callout>
            )}
            {paste.open && (
                <div className="glass-inset mb-4 space-y-2 rounded-xl p-3">
                    <Field label="Title">
                        <Input value={paste.title} maxLength={120} placeholder="Pricing notes" onChange={(e) => setPaste((p) => ({ ...p, title: e.target.value }))} />
                    </Field>
                    <Textarea rows={6} value={paste.text} placeholder="Paste text the AI may use" onChange={(e) => setPaste((p) => ({ ...p, text: e.target.value }))} />
                    <div className="flex justify-end">
                        <Button size="sm" variant="primary" loading={busy === "paste"} disabled={!paste.text.trim()} onClick={() => send(JSON.stringify({ filename: paste.title || "Pasted notes", content: paste.text }), "paste")}>
                            Add text
                        </Button>
                    </div>
                </div>
            )}
            <div
                role="button"
                tabIndex={0}
                onClick={() => !busy && input.current?.click()}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && !busy && input.current?.click()}
                onDragOver={(e) => {
                    e.preventDefault();
                    setOver(true);
                }}
                onDragLeave={() => setOver(false)}
                onDrop={(e) => {
                    e.preventDefault();
                    setOver(false);
                    if (!busy) void upload(e.dataTransfer.files);
                }}
                className={cx("flex cursor-pointer flex-col items-center gap-1.5 rounded-xl border border-dashed px-4 py-6 text-center transition-colors", over ? "border-brand bg-brand/5" : "hover:bg-tint/[0.03]")}
                style={over ? undefined : { borderColor: "var(--line)" }}
            >
                {busy === "upload" ? <Loader2 size={20} className="animate-spin text-fg-3" /> : <CloudUpload size={20} className="text-fg-3" />}
                <p className="text-[13px] font-medium text-fg">{busy === "upload" ? "Reading the file…" : "Drag files here, or click to choose"}</p>
                <p className="text-[11.5px] text-fg-3">PDF, Word (.docx), .txt, .md or .csv, up to 2 MB each, 10 documents</p>
                <input ref={input} type="file" multiple accept=".pdf,.docx,.txt,.md,.csv" className="hidden" onChange={(e) => void upload(e.target.files)} />
            </div>
            <div className="mt-4 space-y-2">
                {docs === null ? (
                    <p className="text-[13px] text-fg-3">Loading…</p>
                ) : docs.length === 0 ? (
                    <EmptyState icon={FileText} title="No documents yet" description="Add the facts you want the AI to answer from." />
                ) : (
                    docs.map((d) => (
                        <div key={d.id} className="glass-inset flex items-start gap-3 rounded-xl p-3">
                            <FileText size={16} className="mt-0.5 shrink-0 text-fg-3" />
                            <div className="min-w-0 flex-1">
                                <p className="truncate text-[13px] font-medium text-fg">{d.filename}</p>
                                <p className="text-[11.5px] text-fg-3">
                                    {formatBytes(d.size_bytes)} · {d.chars.toLocaleString("en-US")} characters read · added {fmtDate(d.created_at)}
                                </p>
                                {d.preview && <p className="mt-1 line-clamp-2 text-[12px] text-fg-2">{d.preview}</p>}
                            </div>
                            <Button size="sm" variant="ghost" icon={Trash2} loading={busy === d.id} onClick={() => remove(d)} aria-label={`Remove ${d.filename}`} />
                        </div>
                    ))
                )}
            </div>
        </Card>
    );
}
