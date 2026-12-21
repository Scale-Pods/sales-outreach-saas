"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Trash2 } from "lucide-react";
import { Button, Callout, Field, Input, Modal, toast } from "@/components/saas/ui";
import { Pager, usePaged } from "@/components/ui/pager";
import { useVoiceApi } from "@/lib/voice/vapi/client";

type Owned = { sid: string; number: string; friendlyName: string };
type Usage = { number: string; inVapi: boolean; activeCampaigns: string[]; agents: string[] };

/** Tells every list of numbers on the page to reload (after a purchase or a release). */
export const numbersChanged = () => {
    window.dispatchEvent(new Event("sp:numbers-changed"));
    window.dispatchEvent(new Event("sp:server-creds")); // the setup guide re-checks its progress
};
export function useNumbersChanged(reload: () => void) {
    useEffect(() => {
        window.addEventListener("sp:numbers-changed", reload);
        return () => window.removeEventListener("sp:numbers-changed", reload);
    });
}

/** The numbers on the tenant's Twilio account, each with a guarded "Release" action. */
export function TwilioOwnedNumbers() {
    const api = useVoiceApi();
    const [numbers, setNumbers] = useState<Owned[]>([]);
    const [target, setTarget] = useState<Owned | null>(null);
    const [usage, setUsage] = useState<Usage | null>(null);
    const [typed, setTyped] = useState("");
    const [busy, setBusy] = useState(false);

    const load = useCallback(() => {
        api.twilioCall<{ numbers: Owned[] }>("verify")
            .then((r) => setNumbers(r.numbers ?? []))
            .catch(() => undefined);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    useEffect(load, [load]);
    useNumbersChanged(load);

    const close = () => {
        setTarget(null);
        setUsage(null);
        setTyped("");
    };
    const ask = async (n: Owned) => {
        setTarget(n);
        try {
            setUsage(await api.twilioCall<Usage>("usage", { numberSid: n.sid }));
        } catch (e) {
            toast("Couldn't check this number", { description: (e as Error).message, tone: "error" });
            close();
        }
    };
    const release = async () => {
        if (!target) return;
        setBusy(true);
        try {
            const r = await api.twilioCall<{ number: string; warnings: string[] }>("release", { numberSid: target.sid, confirm: typed });
            toast("Number released", { description: `${r.number} is no longer on your Twilio account.` });
            r.warnings.forEach((w) => toast("One thing to check", { description: w, tone: "warning" }));
            close();
            numbersChanged();
        } catch (e) {
            toast("Couldn't release the number", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    const pagedNums = usePaged(numbers, 6);
    if (!numbers.length) return null;
    const blocked = !!usage?.activeCampaigns.length;
    const last4 = target?.number.slice(-4) ?? "";

    return (
        <div>
            <p className="mb-2 text-[12.5px] font-semibold text-fg">Your Twilio numbers</p>
            <ul className="glass-inset divide-y divide-line rounded-xl">
                {pagedNums.rows.map((n) => (
                    <li key={n.sid} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                        <div className="min-w-0">
                            <p className="font-mono text-[13px] font-semibold text-fg">{n.number}</p>
                            {n.friendlyName && n.friendlyName !== n.number && <p className="truncate text-[11.5px] text-fg-3">{n.friendlyName}</p>}
                        </div>
                        <Button size="sm" variant="ghost" icon={Trash2} onClick={() => ask(n)}>
                            Release
                        </Button>
                    </li>
                ))}
            </ul>
            <Pager {...pagedNums.pager} />

            <Modal
                open={!!target}
                onClose={close}
                width={500}
                title={`Release ${target?.number ?? ""}?`}
                description="This gives the number back to Twilio so you stop paying its monthly rental."
                footer={
                    <>
                        <Button variant="ghost" onClick={close}>
                            Keep number
                        </Button>
                        <Button variant="danger" icon={Trash2} loading={busy} disabled={!usage || blocked || typed !== last4} onClick={release}>
                            Release number
                        </Button>
                    </>
                }
            >
                {!usage ? (
                    <p className="py-2 text-[13px] text-fg-3">Checking where this number is used…</p>
                ) : blocked ? (
                    <Callout tone="amber" icon={AlertTriangle} title="This number is in use by a live campaign">
                        Pause these campaigns first, or move them to another number: <b>{usage.activeCampaigns.join(", ")}</b>.
                    </Callout>
                ) : (
                    <div className="space-y-3">
                        <ul className="list-disc space-y-1.5 pl-5 text-[13px] leading-relaxed text-fg-2">
                            <li>It cannot be undone here, and you may not get the same number back.</li>
                            <li>Calls to this number stop reaching your agent.</li>
                            {usage.inVapi && <li>It is also removed from your Vapi account.</li>}
                            {usage.agents.length > 0 && <li>These agents will have no number: {usage.agents.join(", ")}.</li>}
                            <li>Twilio does not normally refund rental already charged.</li>
                        </ul>
                        <Field label={`Type ${last4} (the last 4 digits) to confirm`}>
                            <Input mono value={typed} maxLength={4} inputMode="numeric" onChange={(e) => setTyped(e.target.value.replace(/\D/g, ""))} />
                        </Field>
                    </div>
                )}
            </Modal>
        </div>
    );
}
