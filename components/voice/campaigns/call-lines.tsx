"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useVoicePlan } from "@/lib/platform/use-voice-plan";
import { ExternalLink, PhoneCall } from "lucide-react";
import { Button, Checkbox, Modal, NumberStepper, toast } from "@/components/saas/ui";

type Lines = { lines: number; vapi: { limit: number; at: string } | null; max: number };

const VAPI_BILLING = "https://dashboard.vapi.ai/org/billing";
// Vapi's list price per extra line; the exact charge is shown on Vapi before paying
const PRICE_PER_LINE = 10;

/** "Get more call lines": choose here, pay on Vapi (it has no purchase API), apply here. */
export function CallLines({ onChanged }: { onChanged: () => void }) {
    const [open, setOpen] = useState(false);
    const [info, setInfo] = useState<Lines | null>(null);
    const [want, setWant] = useState(4);
    const [confirmed, setConfirmed] = useState(false);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (!open) return;
        setConfirmed(false);
        fetch("/api/voice/concurrency", { cache: "no-store" })
            .then(async (r) => {
                const d = await r.json();
                if (!r.ok) throw new Error(d.error);
                setInfo(d);
                setWant(d.lines);
            })
            .catch((e) => toast("Could not read your call lines", { description: e.message, tone: "error" }));
    }, [open]);

    const plan = useVoicePlan();
    const locked = !!plan && plan.limits.linesAtOnce <= 1;

    const have = info?.vapi?.limit ?? info?.lines ?? 4;
    const extra = Math.max(0, want - have);

    const apply = async () => {
        setSaving(true);
        try {
            const r = await fetch("/api/voice/concurrency", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lines: want, confirmed }) });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error || "Not saved");
            toast(`Calling ${d.lines} people at a time`);
            onChanged();
            setOpen(false);
        } catch (e) {
            toast("Not saved", { description: (e as Error).message, tone: "error" });
        } finally {
            setSaving(false);
        }
    };

    return (
        <>
            <button type="button" disabled={locked} onClick={() => setOpen(true)} className="mt-1.5 inline-flex items-center gap-1.5 text-[12px] font-semibold text-brand hover:underline disabled:cursor-not-allowed disabled:text-fg-3 disabled:no-underline">
                <PhoneCall size={12} /> Get more call lines
            </button>
            {locked && (
                <span className="mt-1 block text-[11.5px] text-fg-3">
                    On the Basic plan and above. <Link href="/dashboard/billing" className="font-semibold text-brand hover:underline">Upgrade</Link>
                </span>
            )}
            <Modal
                open={open}
                onClose={() => setOpen(false)}
                title="Call lines"
                description="One line is one call at a time. Every campaign in your workspace shares them."
                footer={
                    <>
                        <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
                        <Button variant="primary" loading={saving} disabled={!info || want === info.lines || (want > info.lines && !confirmed)} onClick={apply}>
                            Use {want} lines
                        </Button>
                    </>
                }
            >
                <div className="space-y-4 text-[13px] text-fg-2">
                    <div className="flex flex-wrap gap-x-8 gap-y-1">
                        <p>In use here: <b className="text-fg">{info?.lines ?? "…"}</b></p>
                        <p>Your Vapi account allows: <b className="text-fg">{info?.vapi?.limit ?? "not reported yet"}</b></p>
                    </div>
                    <div>
                        <p className="mb-1.5 font-medium text-fg">1. How many calls at the same time?</p>
                        <NumberStepper className="w-44" min={1} max={info?.max ?? 50} value={want} onChange={setWant} />
                    </div>
                    <div>
                        <p className="mb-1.5 font-medium text-fg">2. Buy the lines on Vapi</p>
                        {extra > 0 ? (
                            <p>
                                Open Billing &amp; Add-Ons, find <b className="text-fg">Reserved concurrency (call lines)</b>, add <b className="text-fg">{extra}</b> and confirm. About ${extra * PRICE_PER_LINE} a month; Vapi shows the exact charge first.
                            </p>
                        ) : (
                            <p>Your account already covers this number. Nothing to buy.</p>
                        )}
                        <Button className="mt-2" variant="secondary" size="sm" icon={ExternalLink} onClick={() => window.open(VAPI_BILLING, "_blank", "noopener")}>
                            Open Vapi billing
                        </Button>
                    </div>
                    {info && want > info.lines && (
                        <div>
                            <p className="mb-1.5 font-medium text-fg">3. Apply</p>
                            <Checkbox checked={confirmed} onChange={setConfirmed} label={`My Vapi account has ${want} call lines`} description="We check this against Vapi on your next calls and lower it again if the lines are not there." />
                        </div>
                    )}
                </div>
            </Modal>
        </>
    );
}
