"use client";

import { useEffect, useState } from "react";
import { Search, ShoppingCart } from "lucide-react";
import { Button, Callout, Field, Input, Select, toast } from "@/components/saas/ui";
import { Pager, usePaged } from "@/components/ui/pager";
import { confirmDialog } from "@/components/platform/dialogs";

type Country = { iso: string; name: string; rental?: string | null };
type Found = { number: string; display: string; type: string; monthlyRate: string; setupRate: string; monthlyInr?: number | null; city?: string };
type Provider = { id: string; name: string; kind: "plivo" | "vobiz" | "other" };

/** Cities and states Plivo's search understands (the same lists the HR app offers). Other countries take any text. */
const REGIONS: Record<string, string[]> = {
    IN: ["Bangalore", "Mumbai", "Delhi", "Chennai", "Hyderabad", "Pune", "Kolkata"],
    US: ["California", "New York", "Texas", "Florida", "Illinois", "Washington", "Georgia", "Arizona", "Colorado", "Nevada", "North Carolina", "Michigan", "Ohio", "Pennsylvania"],
};
/** Dialnexa's own rupee rental for the country (its price list, read live); the dollar conversion is only a fallback estimate. */
const rentalLabel = (n: Found, catalog: string | null | undefined) =>
    catalog && Number(catalog) > 0 ? `${inr(Number(catalog))} a month` : n.monthlyInr ? `about ${inr(n.monthlyInr)} a month (estimate)` : n.monthlyRate ? `list rate ${n.monthlyRate} a month` : "monthly rate shown by Dialnexa at purchase";
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const TYPES = [
    { value: "any", label: "Any type (recommended)" },
    { value: "mobile", label: "Mobile" },
    { value: "local", label: "Local (landline)" },
    { value: "tollfree", label: "Toll-free" },
];

async function call<T>(url: string, init?: RequestInit): Promise<T> {
    const r = await fetch(url, { cache: "no-store", ...init });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d?.error || `Request failed (${r.status})`);
    return d as T;
}

/** Search and buy a number in the customer's own Dialnexa account, without leaving ScalePods. */
export function DialnexaNumbers({ kycConfirmed, onBought }: { kycConfirmed: boolean; onBought: () => void }) {
    const [countries, setCountries] = useState<Country[] | null>(null);
    const [country, setCountry] = useState("IN");
    const [type, setType] = useState("any");
    const [region, setRegion] = useState("");
    const [providers, setProviders] = useState<Provider[]>([]);
    const [providerKind, setProviderKind] = useState<"plivo" | "vobiz">("plivo");
    const [vobizNumber, setVobizNumber] = useState("");
    const [found, setFound] = useState<Found[] | null>(null);
    const pagedFound = usePaged(found ?? [], 8, found);
    const [note, setNote] = useState<string | null>(null);
    const [searching, setSearching] = useState(false);
    const [buying, setBuying] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        call<{ countries: Country[]; providers?: Provider[]; probe?: { rows: number; fields: string[] } }>("/api/voice/dialnexa/numbers/search")
            .then((d) => {
                setCountries(d.countries);
                setProviders(d.providers ?? []);
                if (d.countries.length && !d.countries.some((c) => c.iso === country)) setCountry(d.countries[0].iso);
                if (!d.countries.length) setError(`Dialnexa did not list any country for numbers (${d.probe?.rows ?? 0} rows${d.probe?.fields.length ? `, fields: ${d.probe.fields.join(", ")}` : ""}). India is selected, so you can still search. If buying fails, ask ScalePods for help.`);
            })
            .catch((e) => setError((e as Error).message));
    }, []);

    const search = async () => {
        setSearching(true);
        setError(null);
        try {
            const q = new URLSearchParams({ country, type });
            if (region.trim()) q.set("region", region.trim());
            const d = await call<{ numbers: Found[]; message: string | null }>(`/api/voice/dialnexa/numbers/search?${q}`);
            setFound(d.numbers);
            setNote(d.message);
            if (d.numbers.length && d.message) toast(d.message);
        } catch (e) {
            setFound(null);
            setError((e as Error).message);
        } finally {
            setSearching(false);
        }
    };

    const buy = async (n: Found) => {
        const ok = await confirmDialog({
            title: `Buy ${n.display}?`,
            description: `Dialnexa charges your Dialnexa wallet for this number and bills the rental every month. List rate: ${rentalLabel(n, countries?.find((c) => c.iso === country)?.rental)}${n.setupRate && Number(n.setupRate) > 0 ? `, ${n.setupRate} to set up` : ""}. The amount charged is the rental rate in your Dialnexa billing plan, in rupees, so check it in Dialnexa if it matters. You can release it in Dialnexa.`,
            confirmLabel: "Buy number",
        });
        if (!ok) return;
        setBuying(n.number);
        setError(null);
        try {
            const d = await call<{ number: string; status: string; already: boolean }>("/api/voice/dialnexa/numbers/buy", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ phoneNumber: n.number, countryISO: providerKind === "vobiz" ? "IN" : country, providerId: providerKind === "vobiz" ? providers.find((x) => x.kind === "vobiz")?.id : undefined }),
            });
            toast(d.already ? "You already own this number" : d.status === "pending" ? `${d.number} bought, Dialnexa is activating it` : `${d.number} bought`);
            setFound((list) => list?.filter((x) => x.number !== n.number) ?? null);
            onBought();
        } catch (e) {
            setError((e as Error).message);
            toast("Could not buy the number", { description: (e as Error).message, tone: "error" });
        } finally {
            setBuying(null);
        }
    };

    return (
        <div className="space-y-3 border-t border-tint/10 pt-4">
            <p className="text-[13px] font-semibold text-fg">Buy a new number here</p>
            <p className="text-[12px] leading-relaxed text-fg-3">
                Dialnexa sells numbers in India and in other countries
                {countries && countries.length > 1 ? ` (${countries.length} to choose from)` : ""}, all from your Dialnexa wallet. You do not need Twilio or any other phone account.
            </p>
            {country === "IN" && !kycConfirmed && <Callout tone="amber">Indian numbers can only be bought once your KYC is approved. If you have not finished KYC yet, do that first (step 3). We will tell you if it is still pending.</Callout>}
            {country !== "IN" && <Callout tone="blue">Numbers outside India can need their own checks, such as a business address. If Dialnexa asks for something, the message appears here. Calls are billed from the same Dialnexa wallet.</Callout>}
            {country === "IN" && providers.some((x) => x.kind === "vobiz") && (
                <div className="flex flex-wrap gap-2" role="group" aria-label="Number provider">
                    <Button size="sm" variant={providerKind === "plivo" ? "primary" : "secondary"} onClick={() => { setProviderKind("plivo"); setFound(null); }}>Plivo numbers (search here)</Button>
                    <Button size="sm" variant={providerKind === "vobiz" ? "primary" : "secondary"} onClick={() => { setProviderKind("vobiz"); setFound(null); }}>Vobiz numbers (India)</Button>
                </div>
            )}
            {providerKind === "vobiz" && country === "IN" ? (
                <div className="space-y-2">
                    <Callout tone="blue">Vobiz is a separate Indian provider with its own verification (Dialnexa, Workspace settings, Telephony, KYC). Its numbers are listed in your Dialnexa dashboard and are not part of the Plivo search. Open the Vobiz list there, pick a number, and paste it here to buy it from your wallet.</Callout>
                    <Field label="Vobiz number">
                        <Input value={vobizNumber} onChange={(e) => setVobizNumber(e.target.value)} placeholder="e.g. 918012345678" maxLength={20} />
                    </Field>
                    <Button size="sm" variant="primary" icon={ShoppingCart} loading={!!buying} disabled={!!buying || vobizNumber.replace(/\D/g, "").length < 8} onClick={() => { const d = vobizNumber.replace(/\D/g, ""); void buy({ number: d, display: `+${d}`, type: "vobiz", monthlyRate: "", setupRate: "" }); }}>Buy Vobiz number</Button>
                </div>
            ) : (<>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Field label="Country">
                    <Select
                        value={country}
                        onChange={(e) => {
                            setCountry(e.target.value);
                            setType("any");
                            setFound(null);
                        }}
                        options={(countries?.length ? countries : [{ iso: "IN", name: "India" }]).map((c) => ({ value: c.iso, label: c.name }))}
                    />
                </Field>
                <Field label="Type">
                    <Select value={type} onChange={(e) => setType(e.target.value)} options={TYPES} />
                </Field>
                <Field label={REGIONS[country] ? "City or state" : "City (optional)"}>
                    {REGIONS[country] ? (
                        <Select value={region} onChange={(e) => setRegion(e.target.value)} options={[{ value: "", label: "Any" }, ...REGIONS[country].map((r) => ({ value: r, label: r }))]} />
                    ) : (
                        <Input value={region} onChange={(e) => setRegion(e.target.value)} placeholder="e.g. Sydney" maxLength={60} onKeyDown={(e) => e.key === "Enter" && !searching && search()} />
                    )}
                </Field>
            </div>
            <Callout tone="blue" title="What Dialnexa charges">
                {countries?.find((c) => c.iso === country)?.rental ? `Dialnexa's reference rental for a number in ${countries.find((c) => c.iso === country)?.name} is about ${countries.find((c) => c.iso === country)?.rental} a month. ` : `Dialnexa lists no reference rental for ${countries?.find((c) => c.iso === country)?.name ?? "this country"}: each number below shows its own list rate when the search gives one. `}
                The amount actually charged is the rental rate in your Dialnexa billing plan (in rupees), taken from your wallet. Each number below shows its list rate. Calls are billed per minute by Dialnexa from the same wallet, and the exact cost of every call shows in Costs after the call. Dialnexa publishes no per-minute rate through its API, so ScalePods cannot quote one before you call. See your Dialnexa plan for it.
            </Callout>
            <Button variant="secondary" icon={Search} loading={searching} onClick={search}>
                Search numbers
            </Button>
            </>)}

            {error && <Callout tone={found || searching ? "red" : "amber"}>{error}</Callout>}

            {found && found.length === 0 && <p className="text-[13px] text-fg-3">{note}</p>}
            {found && found.length > 0 && (
                <div className="space-y-2">
                    <ul className="max-h-72 divide-y divide-tint/10 overflow-auto rounded-xl border border-tint/10">
                        {pagedFound.rows.map((n) => (
                            <li key={n.number} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                                <div className="min-w-0">
                                    <p className="mono text-[13.5px] font-medium text-fg">{n.display}</p>
                                    <p className="text-[12px] text-fg-3">
                                        {n.type} · {rentalLabel(n, countries?.find((c) => c.iso === country)?.rental)}{n.city ? ` · ${n.city}` : ""}{n.setupRate && Number(n.setupRate) > 0 ? ` · ${n.setupRate} setup` : ""}
                                    </p>
                                </div>
                                <Button size="sm" variant="primary" icon={ShoppingCart} loading={buying === n.number} disabled={!!buying} onClick={() => buy(n)}>
                                    Buy
                                </Button>
                            </li>
                        ))}
                    </ul>
                    <Pager {...pagedFound.pager} />
                    {note && <p className="text-[12px] text-fg-3">{note}</p>}
                    <p className="text-[12px] leading-relaxed text-fg-3">These are Dialnexa&apos;s list rates. Your wallet is charged in rupees at your Dialnexa plan&apos;s rate, and the exact amount shows on your Dialnexa billing page.</p>
                </div>
            )}
        </div>
    );
}
