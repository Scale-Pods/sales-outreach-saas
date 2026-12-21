"use client";

import { useState } from "react";
import { Send, Sparkles } from "lucide-react";
import { Button, Textarea, toast } from "@/components/saas/ui";

/**
 * Reply to one WhatsApp contact from the Messages page. "Write with AI" fills the box with a reply from
 * the workspace's AI settings; nothing goes out until the person presses Send.
 */
export function WhatsAppReplyBox({ to, onSent }: { to: string; onSent?: () => void }) {
    const [text, setText] = useState("");
    const [busy, setBusy] = useState<"ai" | "send" | null>(null);

    const call = async (url: string, body: unknown) => {
        const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
        return j;
    };

    const draft = async () => {
        setBusy("ai");
        try {
            const j = await call("/api/whatsapp/ai-draft", { to });
            setText(j.text || "");
        } catch (e: any) {
            toast("Couldn't write a reply", { description: e.message, tone: "error" });
        } finally {
            setBusy(null);
        }
    };

    const send = async () => {
        if (!text.trim()) return;
        setBusy("send");
        try {
            await call("/api/whatsapp/send", { to, text: text.trim() });
            setText("");
            toast("Reply sent");
            onSent?.();
        } catch (e: any) {
            toast("Not sent", { description: e.message, tone: "error" });
        } finally {
            setBusy(null);
        }
    };

    return (
        <div className="ml-10 mt-2 space-y-2">
            <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder={`Reply to ${to}`} maxLength={4096} />
            <div className="flex gap-2">
                <Button size="sm" variant="ghost" icon={Sparkles} loading={busy === "ai"} disabled={!!busy} onClick={draft}>
                    Write with AI
                </Button>
                <Button size="sm" variant="primary" icon={Send} loading={busy === "send"} disabled={!!busy || !text.trim()} onClick={send}>
                    Send
                </Button>
            </div>
        </div>
    );
}
