"use client";

import { useState } from "react";
import { lessonLine, type Lesson } from "@/lib/agents/reply-lessons";

/**
 * Under a test reply: rewrite it or say what to change, try again, and keep it for real chats.
 */
export type Kept = "saved" | "added" | "full" | "failed";

const SAID: Record<Kept, string> = {
    saved: "Saved. Real chats follow this from the next message.",
    added: "Added to your instructions. Press Save to use it in real chats.",
    full: "Your instructions are full. Shorten them, then try again.",
    failed: "That didn't save. Try again.",
};

export function ChangeReply({ asked, reply, busy, onTry, onKeep }: { asked: string; reply: string; busy: boolean; onTry: (lesson: Lesson) => void; onKeep: (lesson: Lesson) => Kept | Promise<Kept> }) {
    const [open, setOpen] = useState(false);
    const [answer, setAnswer] = useState(reply);
    const [note, setNote] = useState("");
    const [said, setSaid] = useState<Kept | null>(null);
    const [saving, setSaving] = useState(false);
    const edited = answer.trim() && answer.trim() !== reply.trim() ? answer : undefined;
    const lesson: Lesson = { asked, answer: edited, note };
    const changed = Boolean(lessonLine(lesson));

    if (!open) {
        return (
            <div className="flex justify-end">
                <button type="button" onClick={() => setOpen(true)} className="text-[12px] font-medium text-brand hover:underline">
                    Change this reply
                </button>
            </div>
        );
    }

    const keep = async () => {
        setSaving(true);
        try {
            setSaid(await onKeep(lesson));
        } catch {
            setSaid("failed");
        } finally {
            setSaving(false);
        }
    };
    const field = "w-full rounded-lg border border-tint/[0.12] bg-transparent px-3 py-2 text-[13px] text-fg outline-none placeholder:text-fg-3 focus:border-brand";
    const button = "rounded-lg px-3 py-1.5 text-[12px] font-medium disabled:opacity-40";

    return (
        <div className="space-y-2 rounded-lg bg-tint/[0.04] p-3">
            <label className="block text-[12px] text-fg-3">
                Edit the reply
                <textarea rows={3} maxLength={600} value={answer} onChange={(e) => { setAnswer(e.target.value); setSaid(null); }} className={`${field} mt-1 resize-y`} />
            </label>
            <label className="block text-[12px] text-fg-3">
                Or say what to change
                <input maxLength={300} value={note} onChange={(e) => { setNote(e.target.value); setSaid(null); }} placeholder="Shorter, and offer a call" className={`${field} mt-1`} />
            </label>
            <div className="flex flex-wrap items-center gap-2">
                <button type="button" disabled={!changed || busy} onClick={() => onTry(lesson)} className={`${button} border border-tint/[0.14] text-fg`}>
                    Try again
                </button>
                <button type="button" disabled={!changed || busy || saving || said === "saved" || said === "added"} onClick={keep} className={`${button} bg-brand-solid text-white`}>
                    {saving ? "Saving…" : "Use from now on"}
                </button>
                <button type="button" onClick={() => setOpen(false)} className={`${button} text-fg-3`}>
                    Close
                </button>
            </div>
            <p className="text-[11px] text-fg-3" aria-live="polite">
                {said ? SAID[said] : "Try again uses AI credits. Use from now on writes it into your instructions, where you can edit or remove it."}
            </p>
        </div>
    );
}
