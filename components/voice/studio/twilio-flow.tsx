"use client";

import { MaqsamRates } from "@/components/voice/costs/maqsam-rates";
import { confirmDialog } from "@/components/platform/dialogs";
import { useEffect, useState } from "react";
import { AlertTriangle, ArrowRight, Check, Download, Globe2, LifeBuoy, Phone, PhoneCall, RefreshCw, Search, ShoppingCart, Trash2, ShieldCheck } from "lucide-react";
import { openHelp } from "@/components/support/open-help";
import { Badge, Button, Callout, Card, EmptyState, Field, Input, Modal, SecretInput, Select, Toggle, toast } from "@/components/saas/ui";
import { useVoiceApi } from "@/lib/voice/vapi/client";
import { TwilioCapacity } from "./twilio-capacity";
import type { VapiNumber } from "@/lib/voice/vapi/client";
import type { VoiceAgent } from "@/lib/voice/agents/templates";
import { ComplianceBundles, ComplianceWizard, bundleStatus } from "./compliance-wizard";
import type { Bundle, TwAddress } from "./compliance-wizard";
import { TwilioOwnedNumbers, numbersChanged, useNumbersChanged } from "./twilio-numbers";
import { MaqsamConnect } from "./maqsam-setup";

const ACCENT = "#8B5CF6";

export type TwilioStatus = { type: string; friendlyName: string; numbers: { sid: string; number: string; friendlyName: string }[] };

/** Step: paste Account SID + Auth Token, verify against Twilio, store. */
export function TwilioConnect({ onVerified }: { onVerified?: (s: TwilioStatus) => void }) {
    const api = useVoiceApi();
    const [sid, setSid] = useState("");
    const [token, setToken] = useState("");
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState<TwilioStatus | null>(null);

    const verify = async (creds?: { accountSid: string; authToken: string }) => {
        setBusy(true);
        try {
            const s = await api.twilioCall<TwilioStatus>("verify", {}, creds);
            setStatus(s);
            onVerified?.(s);
            if (creds) {
                await api.connect("twilio", creds, s.friendlyName);
                toast("Twilio connected", { description: `${s.friendlyName} · ${s.type} account` });
            }
        } catch (e) {
            toast("Twilio verification failed", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    useEffect(() => {
        if (api.twilioConnected && !status) verify();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [api.twilioConnected]);
    useNumbersChanged(() => {
        if (api.twilioConnected) verify();
    });

    return (
        <div className="space-y-4">
            {!api.twilioConnected ? (
                <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end">
                    <Field label="Account SID">
                        <Input mono value={sid} placeholder="AC…" onChange={(e) => setSid(e.target.value.trim())} />
                    </Field>
                    <Field label="Auth Token">
                        <SecretInput value={token} onChange={(v) => setToken(v.trim())} placeholder="Click the eye icon in Twilio to reveal" />
                    </Field>
                    <Button variant="primary" icon={Check} loading={busy} disabled={!sid || !token} onClick={() => verify({ accountSid: sid, authToken: token })}>
                        Verify & connect
                    </Button>
                </div>
            ) : (
                <div className="glass-inset flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3">
                    <div className="flex items-center gap-3">
                        <Badge tone="green" dot>
                            Twilio connected
                        </Badge>
                        <span className="text-[12.5px]" style={{ color: "var(--text-2)" }}>
                            {status ? `${status.friendlyName} · ${status.type} account · ${status.numbers.length} voice number${status.numbers.length === 1 ? "" : "s"}` : "Checking…"}
                        </span>
                    </div>
                    <Button size="sm" variant="ghost" icon={RefreshCw} loading={busy} onClick={() => verify()}>
                        Re-check
                    </Button>
                </div>
            )}
            {status?.type === "Trial" && (
                <Callout tone="amber" title="This is a Twilio trial account">
                    Trial accounts can only call numbers you have verified in Twilio, and callers hear a trial message first. Upgrade in the Twilio Console (add a card and balance) before calling real leads.
                </Callout>
            )}
        </div>
    );
}

type FoundNumber = { number: string; friendlyName: string; locality: string; addressRequired: boolean; addressRequirement: string; beta: boolean };
const TYPE_LABEL: Record<string, string> = { Local: "Local", Mobile: "Mobile", TollFree: "Toll-free" };
const REQ_TEXT: Record<string, string> = {
    any: "Needs an address on your Twilio account (any country)",
    local: "Needs a local address in this country",
    foreign: "Needs an address outside this country",
};

/** Search and buy a voice number in any country Twilio sells in (Local / Mobile / Toll-free). */
export function TwilioBuy({ onBought }: { onBought: (number: string) => void }) {
    const api = useVoiceApi();
    const [countries, setCountries] = useState<{ code: string; name: string; types: string[] }[]>([]);
    const [country, setCountry] = useState("US");
    const [type, setType] = useState("Local");
    const [areaCode, setAreaCode] = useState("");
    const [results, setResults] = useState<FoundNumber[] | null>(null);
    const [busy, setBusy] = useState(false);
    const [confirm, setConfirm] = useState<FoundNumber | null>(null);
    const [addressSid, setAddressSid] = useState("");
    const [bundleSid, setBundleSid] = useState("");
    const [wizard, setWizard] = useState(false);
    const [bundleRefresh, setBundleRefresh] = useState(0);
    const [bundles, setBundles] = useState<Bundle[]>([]);
    const [addresses, setAddresses] = useState<TwAddress[]>([]);
    // when a number needs compliance, offer the account's approved bundles and addresses
    useEffect(() => {
        if (!confirm?.addressRequired) return;
        fetch("/api/voice/twilio/compliance?action=bundles").then((r) => r.json()).then((d) => setBundles(d.bundles ?? [])).catch(() => undefined);
        fetch("/api/voice/twilio/compliance?action=addresses").then((r) => r.json()).then((d) => setAddresses(d.addresses ?? [])).catch(() => undefined);
    }, [confirm, bundleRefresh]);
    const approved = bundles.filter((b) => /approved/.test(b.status));

    useEffect(() => {
        api.twilioCall<{ countries: { code: string; name: string; types: string[] }[] }>("countries")
            .then((r) => setCountries(r.countries))
            .catch(() => setCountries([{ code: "US", name: "United States", types: ["Local", "TollFree"] }]));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    const types = countries.find((c) => c.code === country)?.types ?? ["Local"];
    useEffect(() => {
        if (!types.includes(type)) setType(types[0] ?? "Local");
        setResults(null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [country]);

    const search = async () => {
        setBusy(true);
        try {
            const r = await api.twilioCall<{ numbers: FoundNumber[] }>("search", { country, type, ...(areaCode ? { areaCode } : {}) });
            setResults(r.numbers);
        } catch (e) {
            toast("Search failed", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    const buy = async (n: FoundNumber) => {
        setBusy(true);
        try {
            const r = await api.twilioCall<{ number: string }>("buy", { phoneNumber: n.number, country, type, ...(addressSid ? { addressSid } : {}), ...(bundleSid ? { bundleSid } : {}) });
            toast("Number purchased", { description: `${r.number} is yours. Next: connect it to Vapi.` });
            setConfirm(null);
            setResults(null);
            onBought(r.number);
            numbersChanged();
        } catch (e) {
            toast("Purchase failed", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    const countryName = countries.find((c) => c.code === country)?.name ?? country;

    return (
        <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
                <Field label="Country">
                    <Select value={country} onChange={(e) => setCountry(e.target.value)} options={(countries.length ? countries : [{ code: "US", name: "United States", types: [] }]).map((c) => ({ value: c.code, label: `${c.name} (${c.code})` }))} />
                </Field>
                <Field label="Number type">
                    <Select value={type} onChange={(e) => setType(e.target.value)} options={types.map((t) => ({ value: t, label: TYPE_LABEL[t] ?? t }))} />
                </Field>
                <Field label={country === "US" || country === "CA" ? "Area code (optional)" : "Digits it contains (optional)"}>
                    <Input value={areaCode} maxLength={6} placeholder={country === "US" ? "e.g. 415" : "e.g. 20"} onChange={(e) => setAreaCode(e.target.value.replace(/\D/g, ""))} onKeyDown={(e) => e.key === "Enter" && search()} />
                </Field>
                <Button variant="primary" icon={Search} loading={busy && !confirm} onClick={search}>
                    Search
                </Button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2.5" style={{ background: "rgba(56,189,248,0.10)", border: "1px solid rgba(56,189,248,0.45)", boxShadow: "0 0 18px rgba(56,189,248,0.10)" }}>
                <p className="text-[12.5px] text-fg">
                    <b className="text-success">Want us to get the number for you?</b> Our team can buy it and handle the documents with you.
                </p>
                <Button
                    size="sm"
                    variant="primary"
                    icon={LifeBuoy}
                    onClick={() =>
                        openHelp({
                            tab: "ticket",
                            category: "phone_numbers",
                            subject: `Please help me buy a phone number in ${countryName}`,
                            message: `Country: ${countryName}\nNumber type: ${type}\nBusiness or individual:\nAnything else we should know:`,
                        })
                    }
                >
                    Ask ScalePods to help
                </Button>
            </div>
            {country !== "US" && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2.5" style={{ background: "rgba(96,165,250,0.08)", border: "1px solid rgba(96,165,250,0.25)" }}>
                    <p className="text-[12px] text-fg-2">Numbers in {countryName} may need your business details, address and documents (a Twilio “bundle”).</p>
                    <Button size="sm" variant="secondary" icon={ShieldCheck} onClick={() => setWizard(true)}>
                        Start compliance for {countryName}
                    </Button>
                </div>
            )}
            <ComplianceBundles refreshKey={bundleRefresh} />
            {results && results.length === 0 && <Callout tone="amber">No {TYPE_LABEL[type]?.toLowerCase()} voice numbers available in {countryName} for that search. Try another type or remove the digits.</Callout>}
            {results && results.length > 0 && (
                <div className="glass-inset grid max-h-80 gap-px overflow-y-auto rounded-xl sp-scroll sm:grid-cols-2">
                    {results.map((n) => (
                        <div key={n.number} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                            <div className="min-w-0">
                                <p className="font-mono text-[13px] font-semibold text-fg">{n.friendlyName}</p>
                                <p className="truncate text-[11.5px]" style={{ color: "var(--text-3)" }}>
                                    {n.locality || countryName}
                                </p>
                                {n.addressRequired && <p className="text-[11px] text-warning">{REQ_TEXT[n.addressRequirement] ?? "Address required"}</p>}
                            </div>
                            <Button size="sm" variant="secondary" icon={ShoppingCart} onClick={() => setConfirm(n)}>
                                Buy
                            </Button>
                        </div>
                    ))}
                </div>
            )}
            <Modal
                open={!!confirm}
                onClose={() => setConfirm(null)}
                width={500}
                title={`Buy ${confirm?.friendlyName ?? ""}?`}
                description={`A ${TYPE_LABEL[type]?.toLowerCase() ?? ""} number in ${countryName}, bought on YOUR Twilio account. Twilio charges a monthly rental plus per-minute usage to your Twilio balance.`}
                footer={
                    <>
                        <Button variant="ghost" onClick={() => setConfirm(null)}>
                            Cancel
                        </Button>
                        <Button variant="primary" icon={ShoppingCart} loading={busy} onClick={() => confirm && buy(confirm)}>
                            Confirm purchase
                        </Button>
                    </>
                }
            >
                <div className="space-y-3">
                    {confirm?.addressRequired && (
                        <>
                            <Callout tone="amber" icon={AlertTriangle} title="This number needs compliance">
                                {REQ_TEXT[confirm.addressRequirement] ?? "Twilio needs your address"}. Pick an approved bundle and address below.{" "}
                                {approved.length === 0 && "You don't have an approved bundle yet: start the compliance steps, and buy once Twilio approves it (1–3 business days)."}
                            </Callout>
                            <div className="grid gap-3 sm:grid-cols-2">
                                <Field label="Approved bundle">
                                    <Select
                                        value={bundleSid}
                                        onChange={(e) => setBundleSid(e.target.value)}
                                        options={[{ value: "", label: approved.length ? "Choose a bundle" : "No approved bundle yet" }, ...bundles.map((b) => ({ value: b.sid, label: `${b.name} · ${bundleStatus(b.status).label}` }))]}
                                    />
                                </Field>
                                <Field label="Address">
                                    <Select value={addressSid} onChange={(e) => setAddressSid(e.target.value)} options={[{ value: "", label: addresses.length ? "Choose an address" : "No address yet" }, ...addresses.map((a) => ({ value: a.sid, label: `${a.street}, ${a.city} (${a.country})` }))]} />
                                </Field>
                            </div>
                            <Button variant="secondary" icon={ShieldCheck} onClick={() => setWizard(true)}>
                                Start compliance for {countryName}
                            </Button>
                        </>
                    )}
                    <Callout tone="slate">Purchases aren&apos;t refunded. To stop paying later, press <b>Release</b> next to the number under <b>Your Twilio numbers</b>.</Callout>
                </div>
            </Modal>
            <TwilioOwnedNumbers />
            <ComplianceWizard open={wizard} onClose={() => (setWizard(false), setBundleRefresh((n) => n + 1))} country={country} type={type} countryName={countryName} onSubmitted={() => setBundleRefresh((n) => n + 1)} />
        </div>
    );
}

/** Imports one of the tenant's Twilio numbers into Vapi and optionally attaches an agent. */
type GeoCountry = { code: string; name: string; enabled: boolean | null; error?: string };
const GEO_DEFAULT = ["IN", "US", "GB", "AE", "CA", "AU"];
const GEO_MORE = [
    ["SG", "Singapore"], ["SA", "Saudi Arabia"], ["QA", "Qatar"], ["KW", "Kuwait"], ["OM", "Oman"], ["BH", "Bahrain"], ["DE", "Germany"], ["FR", "France"],
    ["NL", "Netherlands"], ["IE", "Ireland"], ["ES", "Spain"], ["IT", "Italy"], ["ZA", "South Africa"], ["NZ", "New Zealand"], ["MY", "Malaysia"], ["PH", "Philippines"],
    ["ID", "Indonesia"], ["NG", "Nigeria"], ["KE", "Kenya"], ["BR", "Brazil"], ["MX", "Mexico"], ["JP", "Japan"],
];

/**
 * Twilio Voice Geo Permissions without leaving ScalePods: Twilio blocks calls to countries that
 * aren't switched on (calls fail with "permission to call this country" errors). Only regular
 * numbers are enabled; premium-rate and toll-fraud ranges always stay off.
 */
export function TwilioGeo() {
    const api = useVoiceApi();
    const [codes, setCodes] = useState<string[]>(GEO_DEFAULT);
    const [list, setList] = useState<GeoCountry[] | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [add, setAdd] = useState("");
    const load = async (c = codes) => {
        try {
            setList((await api.twilioCall<{ countries: GeoCountry[] }>("geo", { countries: c.join(",") })).countries);
        } catch (e) {
            setList([]);
            toast("Couldn't read your calling countries", { description: (e as Error).message, tone: "error" });
        }
    };
    useEffect(() => {
        load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    const set = async (code: string, enabled: boolean) => {
        setBusy(code);
        try {
            const r = await api.twilioCall<{ enabled: boolean }>("geo-set", { country: code, enabled: String(enabled) });
            setList((l) => (l ?? []).map((x) => (x.code === code ? { ...x, enabled: r.enabled, error: undefined } : x)));
            toast(r.enabled ? "Calling turned on" : "Calling turned off", { description: `${list?.find((x) => x.code === code)?.name ?? code}: regular numbers ${r.enabled ? "can" : "can't"} be called now.` });
        } catch (e) {
            toast("Couldn't change this country", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(null);
        }
    };
    const addCountry = (code: string) => {
        if (!code || codes.includes(code)) return;
        const next = [...codes, code];
        setCodes(next);
        setAdd("");
        load(next);
    };
    return (
        <div className="glass-inset rounded-xl p-3.5">
            <p className="mb-3 text-[12px] leading-relaxed" style={{ color: "var(--text-3)" }}>
                Twilio only lets you call countries that are switched on. Turn on every country your leads are in, right here. Premium-rate and high-fraud numbers always stay blocked.
            </p>
            {list === null ? (
                <p className="py-2 text-[12.5px]" style={{ color: "var(--text-3)" }}>Checking your Twilio account…</p>
            ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                    {list.map((c) => (
                        <div key={c.code} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2" style={{ borderColor: "var(--line)" }}>
                            <div className="min-w-0">
                                <p className="truncate text-[13px] font-medium text-fg">{c.name}</p>
                                <p className="truncate text-[11px]" style={{ color: c.error ? "rgb(var(--danger))" : c.enabled ? "rgb(var(--success))" : "var(--text-3)" }}>
                                    {c.error ? c.error : c.enabled ? "Calls allowed" : "Blocked: turn on to call"}
                                </p>
                            </div>
                            {c.enabled !== null && (busy === c.code ? <RefreshCw size={14} className="animate-spin" style={{ color: "var(--text-3)" }} /> : <Toggle size="sm" checked={!!c.enabled} onChange={(v) => set(c.code, v)} label={`Allow calls to ${c.name}`} />)}
                        </div>
                    ))}
                </div>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2">
                <Select
                    value={add}
                    onChange={(e) => addCountry(e.target.value)}
                    options={[{ value: "", label: "Add another country…" }, ...GEO_MORE.filter(([c]) => !codes.includes(c)).map(([value, label]) => ({ value, label }))]}
                />
                <Button size="sm" variant="ghost" icon={RefreshCw} onClick={() => load()}>
                    Refresh
                </Button>
            </div>
        </div>
    );
}

export function TwilioImport({ agents, twilioNumbers, onImported }: { agents: VoiceAgent[]; twilioNumbers: string[]; onImported: () => void }) {
    const api = useVoiceApi();
    const deployed = agents.filter((a) => a.externalId);
    const [number, setNumber] = useState("");
    const [agentId, setAgentId] = useState("");
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        if (!number && twilioNumbers[0]) setNumber(twilioNumbers[0]);
    }, [twilioNumbers, number]);

    const run = async () => {
        setBusy(true);
        try {
            const a = deployed.find((x) => x.id === agentId);
            await api.importTwilioNumber(number, a?.externalId, a ? `${a.name}` : "ScalePods line");
            toast("Number connected to Vapi", { description: a ? `${number} → ${a.name}` : number });
            onImported();
        } catch (e) {
            toast("Import failed", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end">
            <Field label="Twilio number">
                {twilioNumbers.length ? (
                    <Select value={number} onChange={(e) => setNumber(e.target.value)} options={twilioNumbers} />
                ) : (
                    <Input mono value={number} placeholder="+14155550123" onChange={(e) => setNumber(e.target.value)} />
                )}
            </Field>
            <Field label="Agent that answers / calls from it">
                <Select value={agentId} onChange={(e) => setAgentId(e.target.value)} options={[{ value: "", label: deployed.length ? "Assign later" : "Deploy an agent first (optional)" }, ...deployed.map((a) => ({ value: a.id, label: a.name }))]} />
            </Field>
            <Button variant="primary" icon={Download} loading={busy} disabled={!number || !api.vapiConnected || !api.twilioConnected} onClick={run}>
                Import into Vapi
            </Button>
        </div>
    );
}

/** Phone numbers tab — Vapi is the source of truth. */
export function VapiNumbersPanel({ agents }: { agents: VoiceAgent[] }) {
    const api = useVoiceApi();
    const [numbers, setNumbers] = useState<VapiNumber[] | null>(null);
    const [twilioNums, setTwilioNums] = useState<string[]>([]);
    const [loading, setLoading] = useState(false);
    const byExternal = new Map(agents.filter((a) => a.externalId).map((a) => [a.externalId!, a]));

    const load = async () => {
        if (!api.vapiConnected) return;
        setLoading(true);
        try {
            setNumbers((await api.listNumbers()).numbers);
        } catch (e) {
            toast("Could not load numbers", { description: (e as Error).message, tone: "error" });
        } finally {
            setLoading(false);
        }
    };
    useEffect(() => {
        load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [api.vapiConnected]);
    useNumbersChanged(load);

    const dialnexa = api.stack === "dialnexa";
    const maqsam = api.stack === "maqsam_vapi";
    const account = dialnexa ? "Dialnexa" : "Vapi";

    if (!api.vapiConnected) {
        return <EmptyState icon={PhoneCall} title={`Connect ${account} first`} description={`Phone numbers live in your ${account} account. Connect it on the Setup tab, then come back here.`} />;
    }

    const imported = new Set((numbers ?? []).map((n) => n.number));

    return (
        <div className="space-y-5">
            <Card
                title={`Numbers in your ${account} account`}
                description="Assign the agent that answers inbound calls and places outbound calls on each number."
                icon={Phone}
                accent={ACCENT}
                actions={
                    <Button size="sm" variant="ghost" icon={RefreshCw} loading={loading} onClick={load}>
                        Refresh
                    </Button>
                }
            >
                {numbers === null ? (
                    <p className="py-6 text-center text-[13px]" style={{ color: "var(--text-3)" }}>Loading…</p>
                ) : numbers.length === 0 ? (
                    <EmptyState icon={PhoneCall} title="No numbers yet" description={dialnexa ? "Buy a number in Dialnexa, then press Refresh." : maqsam ? "Connect your Maqsam line below." : "Connect Twilio below and import a number."} />
                ) : (
                    <div className="glass-inset overflow-x-auto rounded-xl">
                        <table className="w-full min-w-[640px] text-left">
                            <thead>
                                <tr className="text-[11px] font-medium " style={{ color: "var(--text-3)" }}>
                                    <th className="px-4 py-3 font-semibold">Number</th>
                                    <th className="px-4 py-3 font-semibold">Provider</th>
                                    <th className="px-4 py-3 font-semibold">Assigned agent</th>
                                    <th className="px-4 py-3 text-right font-semibold" />
                                </tr>
                            </thead>
                            <tbody>
                                {numbers.map((n) => (
                                    <tr key={n.id} className="border-t" style={{ borderColor: "var(--line)" }}>
                                        <td className="px-4 py-3">
                                            <p className="font-mono text-[13.5px] font-semibold text-fg">{n.number}</p>
                                            {n.name && <p className="text-[11.5px]" style={{ color: "var(--text-3)" }}>{n.name}</p>}
                                        </td>
                                        <td className="px-4 py-3">
                                            <Badge tone="slate">{n.provider}</Badge>
                                        </td>
                                        <td className="px-4 py-3">
                                            <Select
                                                className="max-w-[260px]"
                                                value={n.assistantId ?? ""}
                                                onChange={async (e) => {
                                                    try {
                                                        await api.assignNumber(n.id, e.target.value || null);
                                                        toast("Assignment saved");
                                                        load();
                                                    } catch (err) {
                                                        toast("Could not assign", { description: (err as Error).message, tone: "error" });
                                                    }
                                                }}
                                                options={[
                                                    { value: "", label: "Unassigned" },
                                                    ...agents.filter((a) => a.externalId).map((a) => ({ value: a.externalId!, label: a.name })),
                                                    ...(n.assistantId && !byExternal.has(n.assistantId) ? [{ value: n.assistantId, label: "Assistant created in Vapi" }] : []),
                                                ]}
                                            />
                                        </td>
                                        <td className="px-4 py-3 text-right">
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                icon={Trash2}
                                                aria-label={dialnexa ? "Unlink the agent" : `Remove from Vapi`}
                                                onClick={async () => {
                                                    if (!(await confirmDialog({
                                                        title: dialnexa ? `Unlink the agent from ${n.number}?` : `Remove ${n.number} from Vapi?`,
                                                        description: dialnexa ? "The number stays in your Dialnexa account." : maqsam ? "It stays in your Maqsam account. Connect the line again to use it." : "It stays in your Twilio account and keeps billing there. To stop paying, use Release under Your Twilio numbers below.",
                                                        confirmLabel: dialnexa ? "Unlink" : "Remove",
                                                        danger: true,
                                                    }))) return;
                                                    try {
                                                        await api.removeNumber(n.id);
                                                        load();
                                                    } catch (err) {
                                                        toast("Could not remove", { description: (err as Error).message, tone: "error" });
                                                    }
                                                }}
                                            />
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </Card>

            {maqsam && (
                <Card title="Maqsam" description="Your UAE line, connected to Vapi over a SIP trunk." icon={PhoneCall} accent="#3B82F6">
                    <MaqsamConnect />
                </Card>
            )}
            {maqsam && <MaqsamRates compact />}

            {api.stack === "twilio_vapi" && (
            <Card title="Twilio" description="Connect your Twilio account, buy a number in any country if you need one, then import it into Vapi." icon={PhoneCall} accent="#F22F46">
                <div className="space-y-5">
                    <TwilioConnect onVerified={(s) => setTwilioNums(s.numbers.map((n) => n.number))} />
                    {api.twilioConnected && (
                        <>
                            <TwilioCapacity />
                            <div>
                                <p className="sp-eyebrow mb-2 flex items-center gap-1.5">
                                    <Globe2 size={11} /> Countries you can call
                                </p>
                                <TwilioGeo />
                            </div>
                            <div>
                                <p className="sp-eyebrow mb-2">Buy a number (any country)</p>
                                <TwilioBuy onBought={(n) => setTwilioNums((p) => [n, ...p])} />
                            </div>
                            <div>
                                <p className="sp-eyebrow mb-2 flex items-center gap-1.5">
                                    Import into Vapi <ArrowRight size={11} />
                                </p>
                                <TwilioImport agents={agents} twilioNumbers={twilioNums.filter((n) => !imported.has(n))} onImported={load} />
                            </div>
                        </>
                    )}
                </div>
            </Card>
            )}
        </div>
    );
}
