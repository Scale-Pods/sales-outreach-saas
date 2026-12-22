"use client";

import { useEffect, useState } from "react";
import { Plus, RotateCcw, Save, Trash2, Wallet } from "lucide-react";
import { Button, Card, Field, Input, toast } from "@/components/saas/ui";
import { Loading, api, runAction, useAdminData } from "./kit";
import { inrRate, type DialnexaRates } from "@/lib/voice/dialnexa/rates-shared";

/** Developer portal: the two rupee figures of Dialnexa's plan. Customers on Dialnexa see them when buying a number and in every cost screen. */
export function DialnexaRatesAdmin() {
    const { data, error, loading, reload } = useAdminData<{ rates: DialnexaRates }>("/api/admin/dialnexa-rates");
    const [rent, setRent] = useState("");
    const [perMin, setPerMin] = useState("");
    const [byCountry, setByCountry] = useState<{ iso: string; rent: string }[]>([]);
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        if (!data) return;
        setRent(String(data.rates.numberRentInr));
        setPerMin(String(data.rates.perMinuteInr));
        setByCountry(Object.entries(data.rates.rentByCountry ?? {}).map(([iso, n]) => ({ iso, rent: String(n) })));
    }, [data]);

    const map = Object.fromEntries(byCountry.filter((c) => c.iso.trim()).map((c) => [c.iso.trim().toUpperCase(), Number(c.rent)]));
    const same = JSON.stringify(map) === JSON.stringify(data?.rates.rentByCountry ?? {});
    const changed = !!data && (Number(rent) !== data.rates.numberRentInr || Number(perMin) !== data.rates.perMinuteInr || !same);
    const ok = Number(rent) > 0 && Number(perMin) > 0 && byCountry.every((c) => /^[A-Za-z]{2}$/.test(c.iso.trim()) && Number(c.rent) > 0);

    async function save() {
        setBusy(true);
        const done = await runAction("/api/admin/dialnexa-rates", { numberRentInr: Number(rent), rentByCountry: map, perMinuteInr: Number(perMin), source: "Set in the developer portal" }, "Rates saved. Customers see them now.", "PUT");
        setBusy(false);
        if (done) reload();
    }
    async function useBuiltIn() {
        setBusy(true);
        try {
            await api("/api/admin/dialnexa-rates", { method: "DELETE" });
            toast("Back to the built-in rates");
            reload();
        } catch (e) {
            toast("Could not switch back", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(false);
        }
    }

    if (loading && !data) return <Loading />;
    return (
        <div className="space-y-5">
            <Card title="Dialnexa rates" description="Dialnexa gives no pricing to other apps, so these two figures are set here. They show when a customer buys a number, in the cost estimate, in the agent's cost card and in the Dialnexa panel." icon={Wallet} accent="#60A5FA">
                {error && <p className="mb-3 text-[13px] text-red-500">{error}</p>}
                <div className="grid max-w-xl grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field label="Calling (₹ a minute)" hint="One minute of a call: agent, voice and phone line.">
                        <Input type="number" inputMode="decimal" min={0} step="0.01" value={perMin} onChange={(e) => setPerMin(e.target.value)} />
                    </Field>
                    <Field label="Rent for any other country (₹ a month)" hint="Used for a country that is not listed below.">
                        <Input type="number" inputMode="decimal" min={0} step="0.01" value={rent} onChange={(e) => setRent(e.target.value)} />
                    </Field>
                </div>
                <div className="mt-4 max-w-xl space-y-2">
                    <p className="text-[12.5px] font-medium text-fg">Phone number rent by country (₹ a month)</p>
                    {byCountry.map((c, i) => (
                        <div key={i} className="flex items-center gap-2">
                            <Input className="w-24 uppercase" maxLength={2} value={c.iso} placeholder="IN" aria-label="Country code" onChange={(e) => setByCountry((l) => l.map((x, j) => (j === i ? { ...x, iso: e.target.value } : x)))} />
                            <Input type="number" inputMode="decimal" min={0} step="0.01" value={c.rent} aria-label="Rent a month" onChange={(e) => setByCountry((l) => l.map((x, j) => (j === i ? { ...x, rent: e.target.value } : x)))} />
                            <Button variant="ghost" size="sm" icon={Trash2} aria-label="Remove" onClick={() => setByCountry((l) => l.filter((_, j) => j !== i))} />
                        </div>
                    ))}
                    <Button variant="secondary" size="sm" icon={Plus} onClick={() => setByCountry((l) => [...l, { iso: "", rent: "" }])}>
                        Add a country
                    </Button>
                    <p className="text-[12px] text-fg-3">Two-letter country codes, such as IN for India and US for the United States.</p>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Button icon={Save} loading={busy} disabled={!changed || !ok} onClick={save}>
                        Save for customers
                    </Button>
                    <Button variant="ghost" size="sm" icon={RotateCcw} loading={busy} onClick={useBuiltIn}>
                        Go back to the built-in rates
                    </Button>
                </div>
                {data && (
                    <p className="mt-3 text-[12.5px] text-fg-3">
                        Live now: calling {inrRate(data.rates.perMinuteInr)} a minute; number rent {Object.entries(data.rates.rentByCountry ?? {}).map(([k, n]) => `${k} ${inrRate(n)}`).join(", ") || "none set"}, other countries {inrRate(data.rates.numberRentInr)}. {data.rates.source}, saved {new Date(data.rates.updatedAt).toLocaleDateString()}.
                    </p>
                )}
            </Card>
        </div>
    );
}
