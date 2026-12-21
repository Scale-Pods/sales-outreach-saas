"use client";

import { useEffect, useMemo, useState } from "react";
import { Download, LifeBuoy, Search } from "lucide-react";
import { Button, Card, Input } from "@/components/saas/ui";
import { openHelp } from "@/components/support/open-help";
import { Pager, usePaged } from "@/components/ui/pager";
import { AED_PER_USD, MAQSAM_CONNECT_USD } from "@/lib/voice/maqsam/rates-shared";

type Line = { country: string; prefix: string; rate: number; min: number; max: number; prefixes: number };
type Rates = { currency: "USD" | "AED"; unit: string; source: string; updatedAt: string; countries: Line[] };

const money = (n: number, cur: string) => (cur === "AED" ? `AED ${n.toFixed(n < 1 ? 4 : 2)}` : `$${n.toFixed(n < 1 ? 4 : 2)}`);

/** What Maqsam charges per minute to call each country. The sheet is kept up to date by the ScalePods team. */
export function MaqsamRates({ title = "Maqsam calling rates", compact = false }: { title?: string; compact?: boolean }) {
    const [d, setD] = useState<Rates | null>(null);
    const [error, setError] = useState("");
    const [q, setQ] = useState("");
    useEffect(() => {
        fetch("/api/voice/maqsam/rates", { cache: "no-store" })
            .then(async (r) => {
                const j = await r.json().catch(() => ({}));
                if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
                setD(j);
            })
            .catch((e) => setError((e as Error).message));
    }, []);
    const rows = useMemo(() => {
        const s = q.trim().toLowerCase().replace(/^\+/, "");
        return (d?.countries ?? []).filter((c) => !s || c.country.toLowerCase().includes(s) || c.prefix.startsWith(s));
    }, [d, q]);
    const paged = usePaged(rows, compact ? 6 : 10, q);
    const other = d?.currency === "AED" ? "USD" : "AED";
    const conv = (n: number) => (d?.currency === "AED" ? n / AED_PER_USD : n * AED_PER_USD);

    return (
        <Card title={title} description="Per minute, by country you call. Cheaper ranges exist for some numbers inside a country, so a range is shown where it applies." icon={Search} accent="#60A5FA">
            {error ? (
                <p className="text-[13px] text-fg-3">Could not load the rates: {error}</p>
            ) : !d ? (
                <p className="py-4 text-center text-[13px] text-fg-3">Loading rates…</p>
            ) : (
                <div className="space-y-3">
                    <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a country or a dial code, e.g. India or 971" aria-label="Search rates" />
                    <div className="overflow-x-auto rounded-xl border border-line">
                        <table className="w-full min-w-[480px] text-left text-[12.5px]">
                            <thead className="bg-tint/[0.04] text-fg-2">
                                <tr>
                                    {["Country", "Dial code", `Rate (${d.currency})`, "Total with $0.02", "Range"].map((h) => (
                                        <th key={h} className="px-3 py-2 font-medium">
                                            {h}
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {paged.rows.map((c) => (
                                    <tr key={c.country}>
                                        <td className="px-3 py-2 text-fg">{c.country}</td>
                                        <td className="px-3 py-2 tabular-nums">+{c.prefix}</td>
                                        <td className="px-3 py-2 font-medium tabular-nums text-fg">{money(c.rate, d.currency)}</td>
                                        <td className="px-3 py-2 font-medium tabular-nums text-fg">{`$${((d.currency === "AED" ? c.rate / AED_PER_USD : c.rate) + MAQSAM_CONNECT_USD).toFixed(4)}`}</td>
                                        <td className="px-3 py-2 tabular-nums text-fg-3">{c.prefixes > 1 && c.min !== c.max ? `${money(c.min, d.currency)} to ${money(c.max, d.currency)}` : "—"}</td>
                                    </tr>
                                ))}
                                {!rows.length && (
                                    <tr>
                                        <td colSpan={5} className="px-3 py-4 text-center text-fg-3">
                                            No country matches.
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                    {rows.length > paged.pager.pageSize && <Pager {...paged.pager} />}
                    <p className="text-[11.5px] text-fg-3">
                        Source: {d.source}, updated {new Date(d.updatedAt).toLocaleDateString()}. Rates are {d.unit} in {d.currency}. Maqsam bills you directly, so your invoice is the final word.
                    </p>
                    <p className="text-[12px] text-fg-3">
                        On top of the rate, Maqsam charges $0.02 per minute for connecting your number to the voice agent. Maqsam keeps it, and it is already in the Total column.
                    </p>
                    <div className="flex flex-wrap gap-2">
                        <a href="/guides/maqsam-rates-billing-plan.pdf" download>
                            <Button size="sm" variant="secondary" icon={Download}>Download the full rate list (PDF)</Button>
                        </a>
                        <Button size="sm" variant="ghost" icon={LifeBuoy} onClick={() => openHelp({ tab: "ticket", subject: "Maqsam rates and number: help me choose", category: "phone_numbers", message: "I would like help with Maqsam rates and getting a number. Please contact me to talk it through.\n" })}>
                            Prefer we handle it? Open a support ticket
                        </Button>
                    </div>
                </div>
            )}
        </Card>
    );
}
