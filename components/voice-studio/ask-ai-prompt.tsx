"use client";

import { useState } from "react";
import { Loader2, Sparkles, Undo2, Wand2 } from "lucide-react";
import { Button, Textarea, toast } from "@/components/saas/ui";
import { api } from "@/lib/voice/agents-client";

const IDEAS = [
    "Write a complete prompt from my knowledge base",
    "Make it shorter and more natural on the phone",
    "Add objection handling for price and “send me an email”",
    "Use my variables to personalise the opening",
    "Focus on booking a meeting",
];

/**
 * "Ask AI" box above the system prompt. The server reads the agent's basics, current prompt,
 * variables, tools and knowledge base from the workspace, writes a new prompt and it is put
 * straight into the System prompt field (autosaved). Undo puts the previous prompt back.
 */
export function AskAiPrompt({ agentId, current, kbReady, onApply }: { agentId: string; current: string; kbReady: number; onApply: (prompt: string) => void }) {
    const [instruction, setInstruction] = useState("");
    const [busy, setBusy] = useState(false);
    const [last, setLast] = useState<{ previous: string; summary: string; truncated: boolean } | null>(null);

    const run = async () => {
        setBusy(true);
        try {
            const r = await api<{ systemPrompt: string; summary: string; knowledge: { sources: number; truncated: boolean } }>(`/api/voice/agents/${agentId}/improve-prompt`, {
                method: "POST",
                body: JSON.stringify({ instruction }),
            });
            setLast({ previous: current, summary: r.summary, truncated: r.knowledge.truncated });
            onApply(r.systemPrompt);
            setInstruction("");
            toast("Prompt updated", { description: "The new prompt is in the System prompt field and saved. Press Deploy to make it live." });
        } catch (e) {
            toast("AI could not update the prompt", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="glass-inset rounded-xl p-3.5">
            <div className="flex items-start gap-2.5">
                <Wand2 size={16} className="mt-0.5 shrink-0" style={{ color: "#C4B5FD" }} />
                <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold text-white">Ask AI to write or update the prompt</p>
                    <p className="mt-0.5 text-[12px] leading-relaxed" style={{ color: "var(--text-3)" }}>
                        Say what you want. The AI reads your basics, the current prompt, your variables, tools and knowledge base, then puts the new prompt in the field below.
                    </p>
                </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
                {IDEAS.map((t) => (
                    <button key={t} type="button" onClick={() => setInstruction(t)} className="rounded-full border px-2.5 py-1 text-[11.5px] transition-colors hover:bg-white/[0.05]" style={{ borderColor: "var(--line)", color: "var(--text-2)" }}>
                        {t}
                    </button>
                ))}
            </div>
            <Textarea
                className="mt-2.5"
                rows={3}
                value={instruction}
                maxLength={4000}
                placeholder="e.g. We sell solar panels to homeowners. Qualify roof type and monthly bill, handle “too expensive”, and book a free survey."
                onChange={(e) => setInstruction(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && instruction.trim().length >= 3 && !busy && kbReady > 0 && run()}
            />
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11.5px]" style={{ color: kbReady ? "var(--text-3)" : "#FCD34D" }}>
                    {kbReady ? `Uses ${kbReady} knowledge source${kbReady === 1 ? "" : "s"} · replaces the prompt below (you can undo)` : "Add a knowledge source below first, so the AI knows your business."}
                </p>
                <div className="flex gap-2">
                    {last && (
                        <Button variant="ghost" size="sm" icon={Undo2} disabled={busy} onClick={() => (onApply(last.previous), setLast(null), toast("Previous prompt restored"))}>
                            Undo
                        </Button>
                    )}
                    <Button variant="primary" size="sm" icon={busy ? Loader2 : Sparkles} loading={busy} disabled={instruction.trim().length < 3 || kbReady === 0} onClick={run}>
                        {busy ? "Writing…" : "Update prompt"}
                    </Button>
                </div>
            </div>
            {last?.summary && (
                <div className="mt-3 rounded-lg border px-3 py-2.5 text-[12px] leading-relaxed" style={{ borderColor: "rgba(167,139,250,0.35)", color: "var(--text-2)" }}>
                    <p className="mb-1 font-semibold text-white">What changed</p>
                    <p className="whitespace-pre-line">{last.summary}</p>
                    {last.truncated && <p className="mt-1.5" style={{ color: "var(--text-3)" }}>Your knowledge base is very large, so the AI read the FAQs, texts and documents first and part of the website.</p>}
                </div>
            )}
        </div>
    );
}
