"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, FileUp, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { Badge, Button, Callout, ChoiceCard, Field, Input, Modal, Select, Stepper, toast } from "@/components/saas/ui";

type FieldDef = { key: string; label: string; description: string };
type Req = {
    required: boolean;
    country: string;
    type: string;
    endUser: string;
    regulationSid?: string;
    regulationName?: string;
    endUserFields?: FieldDef[];
    documents?: { requirement: string; name: string; description: string; accepted: { type: string; name: string; fields: FieldDef[]; isAddress: boolean }[] }[];
    needsAddress?: boolean;
};
export type Bundle = { sid: string; name: string; status: string; regulationSid: string; validUntil: string | null; created: string };
export type TwAddress = { sid: string; name: string; street: string; city: string; region: string; postalCode: string; country: string };

const STATUS: Record<string, { tone: "slate" | "amber" | "blue" | "green" | "red"; label: string }> = {
    draft: { tone: "slate", label: "Draft (not submitted)" },
    "pending-review": { tone: "amber", label: "Submitted · waiting for Twilio" },
    "in-review": { tone: "blue", label: "Twilio is reviewing" },
    "twilio-approved": { tone: "green", label: "Approved" },
    "twilio-rejected": { tone: "red", label: "Rejected" },
    "provisionally-approved": { tone: "green", label: "Provisionally approved" },
};
export const bundleStatus = (s: string) => STATUS[s] ?? { tone: "slate" as const, label: s };

const prettyLabel = (f: FieldDef) => f.label.replace(/\b\w/g, (c) => c.toUpperCase());

/**
 * Twilio regulatory compliance in four steps — who the number is for, the address, the documents,
 * review & submit — creating the end-user, address, supporting documents and bundle on the customer's
 * own Twilio account and submitting it for review. Approval usually takes 1–3 business days.
 */
export function ComplianceWizard({ open, onClose, country, type, countryName, onSubmitted }: { open: boolean; onClose: () => void; country: string; type: string; countryName: string; onSubmitted: () => void }) {
    const [step, setStep] = useState(0);
    const [endUserType, setEndUserType] = useState<"business" | "individual">("business");
    const [req, setReq] = useState<Req | null>(null);
    const [loading, setLoading] = useState(false);
    const [endUser, setEndUser] = useState<Record<string, string>>({});
    const [addresses, setAddresses] = useState<TwAddress[]>([]);
    const [addressSid, setAddressSid] = useState("");
    const [address, setAddress] = useState({ customerName: "", street: "", city: "", region: "", postalCode: "", country });
    const [docs, setDocs] = useState<Record<string, { type: string; attributes: Record<string, string>; file: File | null }>>({});
    const [email, setEmail] = useState("");
    const [name, setName] = useState("");
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<{ ok: boolean; status: string; problems: string[]; bundleSid: string } | null>(null);

    useEffect(() => {
        if (!open) return;
        setStep(0);
        setResult(null);
        setName(`${countryName} ${type === "TollFree" ? "toll-free" : type.toLowerCase()} number`);
        fetch("/api/voice/twilio/compliance?action=addresses")
            .then((r) => r.json())
            .then((d) => setAddresses(d.addresses ?? []))
            .catch(() => undefined);
    }, [open, countryName, type]);

    const loadReq = async () => {
        setLoading(true);
        try {
            const r = await fetch(`/api/voice/twilio/compliance?action=requirements&country=${country}&type=${type}&endUser=${endUserType}`);
            const d = await r.json();
            if (!r.ok) throw new Error(d.error || "Could not load the requirements");
            setReq(d);
            const init: typeof docs = {};
            for (const g of d.documents ?? []) init[g.requirement] = { type: g.accepted[0]?.type ?? "", attributes: {}, file: null };
            setDocs(init);
            if (d.required) setStep(1);
        } catch (e) {
            toast("Couldn't load requirements", { description: (e as Error).message, tone: "error" });
        } finally {
            setLoading(false);
        }
    };

    const visibleFields = (fs: FieldDef[]) => fs.filter((f) => f.key !== "address_sids");
    const missingEndUser = visibleFields(req?.endUserFields ?? []).filter((f) => !["comments", "is_subassigned", "business_registration_identifier", "business_website"].includes(f.key) && !endUser[f.key]?.trim());
    const addrOk = !!addressSid || !!(address.customerName && address.street && address.city && address.postalCode);
    const docsMissing = (req?.documents ?? []).filter((g) => {
        const d = docs[g.requirement];
        const acc = g.accepted.find((a) => a.type === d?.type);
        if (!acc) return true;
        const needsFile = !acc.isAddress && visibleFields(acc.fields).length + (acc.fields.length === 0 ? 1 : 0) > 0 && !/business_address/.test(acc.type);
        return needsFile && !d.file;
    });

    const submit = async () => {
        if (!req?.regulationSid) return;
        setBusy(true);
        try {
            const fd = new FormData();
            const documents = (req.documents ?? []).map((g, i) => {
                const d = docs[g.requirement];
                const acc = g.accepted.find((a) => a.type === d.type);
                const key = `file_${i}`;
                if (d.file) fd.set(key, d.file);
                return { type: d.type, name: acc?.name ?? d.type, attributes: d.attributes, fileKey: d.file ? key : null, isAddress: !!acc?.isAddress };
            });
            fd.set(
                "payload",
                JSON.stringify({ country, type, endUserType, regulationSid: req.regulationSid, friendlyName: name, email, endUser, address: addressSid ? null : address, addressSid: addressSid || null, documents }),
            );
            const r = await fetch("/api/voice/twilio/compliance", { method: "POST", body: fd });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error || "Submission failed");
            setResult(d);
            setStep(4);
            if (d.ok) onSubmitted();
        } catch (e) {
            toast("Not submitted", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    const steps = ["Who it's for", "Details", "Address", "Documents", "Submit"];

    return (
        <Modal
            open={open}
            onClose={onClose}
            width={760}
            title={`Compliance for a ${countryName} number`}
            description="Twilio requires these details before it sells numbers in this country. Everything is created on your own Twilio account and sent to Twilio for review (usually 1–3 business days)."
            footer={
                step === 4 ? (
                    <Button variant="primary" onClick={onClose}>
                        Close
                    </Button>
                ) : (
                    <>
                        <Button variant="ghost" disabled={step === 0} onClick={() => setStep((s) => s - 1)}>
                            Back
                        </Button>
                        {step === 0 && (
                            <Button variant="primary" loading={loading} onClick={loadReq}>
                                See what {countryName} needs
                            </Button>
                        )}
                        {step === 1 && (
                            <Button variant="primary" disabled={missingEndUser.length > 0} onClick={() => setStep(2)}>
                                Continue
                            </Button>
                        )}
                        {step === 2 && (
                            <Button variant="primary" disabled={!addrOk} onClick={() => setStep(3)}>
                                Continue
                            </Button>
                        )}
                        {step === 3 && (
                            <Button variant="primary" icon={ShieldCheck} loading={busy} disabled={docsMissing.length > 0 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)} onClick={submit}>
                                Submit to Twilio
                            </Button>
                        )}
                    </>
                )
            }
        >
            <div className="mb-4">
                <Stepper steps={steps} current={step} />
            </div>
            <div className="max-h-[55vh] space-y-4 overflow-y-auto pr-1">
                {step === 0 && (
                    <>
                        <p className="text-[13px] text-white/70">Is the {countryName} number for a registered business or for a person?</p>
                        <div className="grid gap-3 sm:grid-cols-2">
                            <ChoiceCard accent="#60A5FA" selected={endUserType === "business"} onClick={() => setEndUserType("business")}>
                                <p className="text-[13.5px] font-semibold text-white">Business</p>
                                <p className="mt-1 text-[12px] text-white/50">A registered company (most common).</p>
                            </ChoiceCard>
                            <ChoiceCard accent="#A78BFA" selected={endUserType === "individual"} onClick={() => setEndUserType("individual")}>
                                <p className="text-[13.5px] font-semibold text-white">Individual</p>
                                <p className="mt-1 text-[12px] text-white/50">A sole trader or private person.</p>
                            </ChoiceCard>
                        </div>
                        {req && !req.required && (
                            <Callout tone="green" icon={CheckCircle2}>
                                Good news: Twilio doesn&apos;t need any documents for this number type in {countryName}. Close this and buy the number directly.
                            </Callout>
                        )}
                    </>
                )}

                {step === 1 && req && (
                    <>
                        <Callout tone="slate">{req.regulationName}: details about the {endUserType === "business" ? "business" : "person"} the number belongs to.</Callout>
                        <div className="grid gap-3 sm:grid-cols-2">
                            {visibleFields(req.endUserFields ?? []).map((f) => (
                                <Field key={f.key} label={prettyLabel(f)} hint={f.description || undefined}>
                                    <Input value={endUser[f.key] ?? ""} onChange={(e) => setEndUser((s) => ({ ...s, [f.key]: e.target.value }))} />
                                </Field>
                            ))}
                        </div>
                    </>
                )}

                {step === 2 && (
                    <>
                        {addresses.length > 0 && (
                            <Field label="Use an address already on your Twilio account">
                                <Select value={addressSid} onChange={(e) => setAddressSid(e.target.value)} options={[{ value: "", label: "— Enter a new address —" }, ...addresses.map((a) => ({ value: a.sid, label: `${a.name} · ${a.street}, ${a.city} ${a.postalCode} (${a.country})` }))]} />
                            </Field>
                        )}
                        {!addressSid && (
                            <div className="grid gap-3 sm:grid-cols-2">
                                <Field label="Business / person name" className="sm:col-span-2">
                                    <Input value={address.customerName} onChange={(e) => setAddress((a) => ({ ...a, customerName: e.target.value }))} />
                                </Field>
                                <Field label="Street and number" className="sm:col-span-2">
                                    <Input value={address.street} onChange={(e) => setAddress((a) => ({ ...a, street: e.target.value }))} />
                                </Field>
                                <Field label="City">
                                    <Input value={address.city} onChange={(e) => setAddress((a) => ({ ...a, city: e.target.value }))} />
                                </Field>
                                <Field label="Region / county / state">
                                    <Input value={address.region} onChange={(e) => setAddress((a) => ({ ...a, region: e.target.value }))} />
                                </Field>
                                <Field label="Postcode">
                                    <Input value={address.postalCode} onChange={(e) => setAddress((a) => ({ ...a, postalCode: e.target.value }))} />
                                </Field>
                                <Field label="Country code" hint="Two letters, e.g. GB">
                                    <Input value={address.country} maxLength={2} onChange={(e) => setAddress((a) => ({ ...a, country: e.target.value.toUpperCase() }))} />
                                </Field>
                            </div>
                        )}
                        <Callout tone="slate">{country === "GB" ? "For UK numbers the address must be in the UK." : "Many countries require a local address; Twilio tells you in the review if it can't be used."}</Callout>
                    </>
                )}

                {step === 3 && req && (
                    <>
                        {(req.documents ?? []).length === 0 && <Callout tone="green">No documents needed, just your details and address.</Callout>}
                        {(req.documents ?? []).map((g) => {
                            const d = docs[g.requirement];
                            const acc = g.accepted.find((a) => a.type === d?.type) ?? g.accepted[0];
                            const autoOnly = /business_address/.test(acc?.type ?? "") || acc?.isAddress;
                            return (
                                <div key={g.requirement} className="glass-inset space-y-3 rounded-xl p-3.5">
                                    <div>
                                        <p className="text-[13px] font-semibold text-white">{g.name}</p>
                                        {g.description && <p className="mt-0.5 text-[11.5px] text-white/50">{g.description}</p>}
                                    </div>
                                    {g.accepted.length > 1 && (
                                        <Field label="Document you'll provide">
                                            <Select value={d?.type ?? ""} onChange={(e) => setDocs((s) => ({ ...s, [g.requirement]: { type: e.target.value, attributes: {}, file: null } }))} options={g.accepted.map((a) => ({ value: a.type, label: a.name }))} />
                                        </Field>
                                    )}
                                    {autoOnly ? (
                                        <p className="flex items-center gap-1.5 text-[12px] text-[#6EE7B7]">
                                            <CheckCircle2 size={13} /> Uses the address from the previous step automatically.
                                        </p>
                                    ) : (
                                        <>
                                            {visibleFields(acc?.fields ?? []).length > 0 && (
                                                <div className="grid gap-3 sm:grid-cols-2">
                                                    {visibleFields(acc.fields).map((f) => (
                                                        <Field key={f.key} label={`${prettyLabel(f)} (as written on the document)`} hint={f.description || undefined}>
                                                            <Input value={d?.attributes[f.key] ?? ""} onChange={(e) => setDocs((s) => ({ ...s, [g.requirement]: { ...s[g.requirement], attributes: { ...s[g.requirement].attributes, [f.key]: e.target.value } } }))} />
                                                        </Field>
                                                    ))}
                                                </div>
                                            )}
                                            <label className="glass flex cursor-pointer items-center gap-3 rounded-xl px-3.5 py-3 text-[12.5px] text-white/75 hover:bg-white/[0.04]">
                                                <FileUp size={16} className="text-[#A78BFA]" />
                                                <span className="flex-1 truncate">{d?.file ? d.file.name : "Upload the document (PDF, JPG or PNG, max 5 MB)"}</span>
                                                {d?.file ? <Badge tone="green">Ready</Badge> : <Badge tone="amber">Required</Badge>}
                                                <input
                                                    type="file"
                                                    hidden
                                                    accept=".pdf,.jpg,.jpeg,.png"
                                                    onChange={(e) => {
                                                        const f = e.target.files?.[0] ?? null;
                                                        if (f && f.size > 5_000_000) return toast("File too large", { description: "Max 5 MB.", tone: "error" });
                                                        setDocs((s) => ({ ...s, [g.requirement]: { ...s[g.requirement], file: f } }));
                                                    }}
                                                />
                                            </label>
                                        </>
                                    )}
                                </div>
                            );
                        })}
                        <div className="grid gap-3 sm:grid-cols-2">
                            <Field label="Name for this bundle">
                                <Input value={name} onChange={(e) => setName(e.target.value)} />
                            </Field>
                            <Field label="E-mail for Twilio's review updates">
                                <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" />
                            </Field>
                        </div>
                    </>
                )}

                {step === 4 && result && (
                    <div className="space-y-3">
                        {result.ok ? (
                            <Callout tone="green" icon={CheckCircle2} title="Submitted to Twilio">
                                Twilio is reviewing your bundle (usually 1–3 business days) and e-mails {email} when it&apos;s done. Its status shows under “Compliance bundles”; once it says <b>Approved</b>, buy the number and pick this bundle.
                            </Callout>
                        ) : (
                            <Callout tone="amber" icon={AlertTriangle} title="Twilio needs a few more things">
                                <ul className="mt-1 list-disc space-y-1 pl-4">
                                    {result.problems.map((p) => (
                                        <li key={p}>{p}</li>
                                    ))}
                                </ul>
                                <p className="mt-2">The bundle is saved as a draft. Go back, fix the items above and submit again.</p>
                            </Callout>
                        )}
                        {!result.ok && (
                            <Button variant="secondary" onClick={() => setStep(1)}>
                                Fix and resubmit
                            </Button>
                        )}
                    </div>
                )}
            </div>
        </Modal>
    );
}

/** The account's bundles with their Twilio review status. */
export function ComplianceBundles({ refreshKey = 0 }: { refreshKey?: number }) {
    const [bundles, setBundles] = useState<Bundle[] | null>(null);
    const [loading, setLoading] = useState(false);
    const load = () => {
        setLoading(true);
        fetch("/api/voice/twilio/compliance?action=bundles")
            .then((r) => r.json())
            .then((d) => setBundles(d.bundles ?? []))
            .catch(() => setBundles([]))
            .finally(() => setLoading(false));
    };
    useEffect(load, [refreshKey]);
    if (bundles && bundles.length === 0) return null;
    return (
        <div className="glass-inset rounded-xl p-3.5">
            <div className="mb-2 flex items-center justify-between">
                <p className="text-[12.5px] font-semibold text-white">Compliance bundles</p>
                <button type="button" onClick={load} className="flex items-center gap-1 text-[11.5px] text-white/50 hover:text-white">
                    {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Refresh
                </button>
            </div>
            <div className="space-y-1.5">
                {(bundles ?? []).map((b) => {
                    const st = bundleStatus(b.status);
                    return (
                        <div key={b.sid} className="flex items-center justify-between gap-2 text-[12px]">
                            <span className="min-w-0 truncate text-white/80">{b.name}</span>
                            <Badge tone={st.tone}>{st.label}</Badge>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
