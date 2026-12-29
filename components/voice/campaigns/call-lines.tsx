"use client";

import { useEffect, useState } from "react";
import { TwilioCapacity } from "@/components/voice/studio/twilio-capacity";
import { useVoiceProfile } from "@/lib/voice/use-profile";
import { STACKS } from "@/lib/voice/stack";
import { ExternalLink, PhoneCall } from "lucide-react";
import { Button, Checkbox, Modal, NumberStepper, toast } from "@/components/saas/ui";

type Lines = { lines: number; vapi: { limit: number; at: string } | null; max: number; planSetsLimit?: boolean };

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
    const { stack } = useVoiceProfile();
    const dialnexa = stack === "dialnexa";
    const provider = STACKS[stack].voice;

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
            <button type="button" onClick={() => setOpen(true)} className="mt-1.5 inline-flex items-center gap-1.5 text-[12px] font-semibold text-brand hover:underline">
                <PhoneCall size={12} /> Get more call lines
            </button>
            <Modal
                open={open}
                onClose={() => setOpen(false)}
                title="Call lines"
                description="One line is one call at a time. Every campaign in your workspace shares them."
                footer={
                    <>
                        <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
                        <Button variant="primary" loading={saving} disabled={!info || want === info.lines || (!dialnexa && want > info.lines && !confirmed)} onClick={apply}>
                            Use {want} lines
                        </Button>
                    </>
                }
            >
                <div className="space-y-4 text-[13px] text-fg-2">
                    <div className="flex flex-wrap gap-x-8 gap-y-1">
                        <p>In use here: <b className="text-fg">{info?.lines ?? "…"}</b></p>
                        {!dialnexa && <p>Your Vapi account allows: <b className="text-fg">{info?.vapi?.limit ?? "not reported yet"}</b></p>}
                    </div>
                    {stack === "twilio_vapi" && <TwilioCapacity />}
                    <div>
                        <p className="mb-1.5 font-medium text-fg">1. How many calls at the same time?</p>
                        <NumberStepper className="w-44" min={1} max={info?.max ?? 50} value={want} onChange={setWant} />
                    </div>
                    {dialnexa ? (
                        <div className="rounded-xl border border-line p-3">
                            <p className="font-medium text-fg">Your plan allows up to {info?.max ?? "…"} calls at the same time on Dialnexa.</p>
                            <p className="mt-1">Dialnexa does not sell call lines, so there is nothing to buy there. Choose how many calls to run at once, up to your plan's limit. Start low and raise it while you watch your balance. Each call is paid from your Dialnexa wallet. If Dialnexa turns calls away for being too many, we lower this number for you, and if the balance runs low your campaigns pause until you add more.</p>
                            <Button className="mt-2" variant="secondary" size="sm" icon={ExternalLink} onClick={() => window.open("https://app.dialnexa.com", "_blank", "noopener")}>
                                Open Dialnexa
                            </Button>
                        </div>
                    ) : (
                        <>
                            <div>
                                <p className="mb-1.5 font-medium text-fg">2. Buy the lines on Vapi</p>
                                {extra > 0 ? (
                                    <p>
                                        In Vapi, open Billing &amp; Payment, then Packages, Add-ons, <b className="text-fg">Concurrent call lines</b>. Add <b className="text-fg">{extra}</b> and confirm. About ${extra * PRICE_PER_LINE} a month, paid to Vapi; Vapi shows the exact charge first.
                                        {want <= 10 && extra * PRICE_PER_LINE > 29 && " Vapi’s Core package ($29 a month) includes 10 lines, which costs less."}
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
                                    <Checkbox checked={confirmed} onChange={setConfirmed} label={`My ${provider} account has ${want} call lines`} description="We check this against Vapi on your next calls and lower it again if the lines are not there." />
                                </div>
                            )}
                        </>
                    )}
                </div>
            </Modal>
        </>
    );
}
