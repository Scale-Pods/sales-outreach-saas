"use client";

import { useEffect, useState } from "react";
import { Card, ToggleRow, toast } from "@/components/saas/ui";
import { WhatsAppGoodPractice } from "@/components/whatsapp/good-practice";
import type { SendingRules } from "@/lib/whatsapp/opt-in";

/** The rule that protects the number (ease off on a poor rating), with advice that never blocks a send. */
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
        <Card panel title="Sending rules" description="They protect your number from being limited by WhatsApp.">
            <div className="space-y-3">
                <ToggleRow
                    title="Ease off when WhatsApp rates a number poorly"
                    description="Campaigns send half as much while a number's rating is medium, and wait while it is low. They carry on by themselves when it recovers."
                    checked={rules.protectRating}
                    onChange={(protectRating) => save({ ...rules, protectRating })}
                />
                <WhatsAppGoodPractice />
            </div>
        </Card>
    );
}
