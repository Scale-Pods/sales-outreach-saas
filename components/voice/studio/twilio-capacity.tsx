"use client";

import { useCallback, useEffect, useState } from "react";
import { ExternalLink, RefreshCw } from "lucide-react";
import { Button } from "@/components/saas/ui";

type Live = { inProgress: number; ringing: number; queued: number };

/** What Twilio limits (it publishes no cap per number) and what is running on the account now. */
export function TwilioCapacity() {
    const [live, setLive] = useState<Live | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        setBusy(true);
        try {
            const r = await fetch("/api/voice/twilio", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "capacity" }) });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error || "Could not read Twilio");
            setLive(d);
            setError(null);
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setBusy(false);
        }
    }, []);
    useEffect(() => {
        load();
    }, [load]);

    return (
        <div className="glass-inset rounded-xl p-3.5 text-[12.5px] text-fg-2">
            <div className="flex items-center justify-between gap-2">
                <p className="text-[13px] font-semibold text-fg">Twilio calling capacity</p>
                <Button size="sm" variant="ghost" icon={RefreshCw} loading={busy} onClick={load}>
                    Refresh
                </Button>
            </div>
            {error ? (
                <p className="mt-1 text-fg-3">{error}</p>
            ) : (
                <p className="mt-1">
                    Right now: <b className="text-fg">{live?.inProgress ?? "…"}</b> talking, <b className="text-fg">{live?.ringing ?? "…"}</b> ringing, <b className="text-fg">{live?.queued ?? "…"}</b> waiting to start.
                </p>
            )}
            <ul className="mt-2 list-disc space-y-1 pl-4">
                <li>Twilio publishes no limit on simultaneous calls per phone number.</li>
                <li>It starts 1 new call per second by default. With an approved Business Profile you can raise this to 5 in the Twilio Console.</li>
            </ul>
            <a className="mt-2 inline-flex items-center gap-1 font-semibold text-brand hover:underline" href="https://console.twilio.com/us1/develop/voice/settings/general" target="_blank" rel="noopener noreferrer">
                Twilio voice settings <ExternalLink size={12} />
            </a>
        </div>
    );
}
