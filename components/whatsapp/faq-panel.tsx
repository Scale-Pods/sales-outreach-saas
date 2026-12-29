"use client";

import { useState } from "react";
import { HelpCircle, Plus, Trash2 } from "lucide-react";
import { Button, Card, EmptyState, Field, Input, Textarea, toast } from "@/components/saas/ui";
import { uid } from "@/lib/saas/store";
import type { PanelProps } from "@/components/saas/knowledge-base";

/** The WhatsApp screen's list of questions and answers. */
export function WhatsAppFaqPanel({ kb, patch }: PanelProps) {
    const [q, setQ] = useState("");
    const [a, setA] = useState("");
    const add = () => {
        if (!q.trim() || !a.trim()) return;
        patch({ faqs: [{ id: uid("faq"), question: q.trim(), answer: a.trim() }, ...kb.faqs] });
        setQ("");
        setA("");
        toast("Added");
    };
    return (
        <div className="space-y-5">
            <Card panel title="Add a question and its answer" description="When a customer asks this, the AI uses your answer word for word. Good for prices, policies and opening hours.">
                <div className="space-y-3">
                    <Field label="Question">
                        <Input value={q} placeholder="Do you offer a free trial?" onChange={(e) => setQ(e.target.value)} />
                    </Field>
                    <Field label="Answer">
                        <Textarea rows={3} value={a} placeholder="Yes — every plan includes a 14-day free trial, no card required." onChange={(e) => setA(e.target.value)} />
                    </Field>
                    <div className="flex justify-end">
                        <Button variant="primary" icon={Plus} onClick={add} disabled={!q.trim() || !a.trim()}>
                            Add
                        </Button>
                    </div>
                </div>
            </Card>
            {kb.faqs.length === 0 ? (
                <div className="sp-panel p-4">
                    <EmptyState flat icon={HelpCircle} title="No questions yet" description="Add the questions customers ask most often." />
                </div>
            ) : (
                <Card panel>
                    <div className="-mt-2 divide-y divide-tint/[0.08]">
                        {kb.faqs.map((f) => (
                            <div key={f.id} className="flex items-start gap-3 py-3">
                                <div className="min-w-0 flex-1">
                                    <p className="text-[13px] font-semibold text-fg">{f.question}</p>
                                    <p className="mt-1 whitespace-pre-wrap text-[12.5px] leading-relaxed text-fg-2">{f.answer}</p>
                                </div>
                                <Button variant="ghost" size="sm" icon={Trash2} aria-label="Remove question" onClick={() => patch({ faqs: kb.faqs.filter((x) => x.id !== f.id) })} />
                            </div>
                        ))}
                    </div>
                </Card>
            )}
        </div>
    );
}
