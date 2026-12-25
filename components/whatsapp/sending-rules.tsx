"use client";

import { useEffect, useState } from "react";
import { Card, ToggleRow, toast } from "@/components/saas/ui";
import type { SendingRules } from "@/lib/whatsapp/opt-in";

/** The two rules that protect the number: only message people who agreed, and ease off on a poor rating. */
export function SendingRulesCard() {
    const [rules, setRules] = useState<SendingRules | null>(null);
    useEffect(() => {
        fetch("/api/whatsapp/sending-rules", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then(setRules)
            .catch(() => undefined);
    }, []);
    if (!rules) return null;
    const save = async (next: SendingRules) => {
        const before = rules;
        setRules(next);
        const res = await fetch("/api/whatsapp/sending-rules", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) }).catch(() => null);
        if (res?.ok) return toast("Saved");
        setRules(before);
        const j = await res?.json().catch(() => ({}));
        toast("Couldn't save", { description: j?.error || "Try again.", tone: "error" });
    };
    return (
        <Card title="Sending rules" description="They protect your number from being limited by WhatsApp.">
            <div className="space-y-3">
                <ToggleRow
                    title="Only start campaigns for people who agreed to messages"
                    description="WhatsApp asks for this. A campaign won't start until there is a record of how each person agreed. Turn it off only if you keep that record somewhere else."
                    checked={rules.requireOptIn}
                    onChange={(requireOptIn) => save({ ...rules, requireOptIn })}
                />
                <ToggleRow
                    title="Ease off when WhatsApp rates a number poorly"
                    description="Campaigns send half as much while a number's rating is medium, and wait while it is low. They carry on by themselves when it recovers."
                    checked={rules.protectRating}
                    onChange={(protectRating) => save({ ...rules, protectRating })}
                />
            </div>
        </Card>
    );
}
