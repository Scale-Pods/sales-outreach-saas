"use client";

import { useEffect, useState } from "react";
import { LifeBuoy, Send } from "lucide-react";
import { Badge, Button, Callout, CopyField, Field, Input, Select, Textarea, toast } from "@/components/saas/ui";
import { confirmDialog } from "@/components/platform/dialogs";
import { useVoiceApi } from "@/lib/voice/vapi/client";
import { GCC } from "@/lib/voice/stack";
import { openHelp } from "@/components/support/open-help";
import { ProviderHelp } from "./provider-help";

type Saved = { phoneNumber?: string; sipServer?: string; sipPort?: number; protocol?: string; username?: string; inboundAddress?: string | null; apiVerified?: boolean };
type Sent = { at: string; ref: string; company: string; city: string };

const REQUEST_EMPTY = { company: "", licenceNumber: "", authority: "", contactName: "", contactPhone: "", contactEmail: "", country: "AE", city: "Dubai", cityOther: "", numberType: "any", direction: "both", notes: "" };
const NUMBER_TYPES = [
    { value: "any", label: "Any (we choose)" },
    { value: "landline", label: "Landline" },
    { value: "mobile", label: "Mobile" },
    { value: "toll-free", label: "Toll-free" },
];
const DIRECTIONS = [
    { value: "both", label: "Outbound and inbound" },
    { value: "outbound", label: "Outbound only" },
    { value: "inbound", label: "Inbound only" },
];

/**
 * Gets the workspace's Maqsam line into its Vapi account. The normal way is a request: the ScalePods team gets the
 * number from Maqsam (which needs the company's trade licence in that country) and connects it. Customers never enter SIP details.
 */
export function MaqsamConnect() {
    const api = useVoiceApi();
        const [saved, setSaved] = useState<Saved | null>(null);
    const [sent, setSent] = useState<Sent | null | undefined>(undefined);
    const [r, setR] = useState(REQUEST_EMPTY);
    const [sending, setSending] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);
    const setReq = (k: keyof typeof REQUEST_EMPTY) => (e: { target: { value: string } }) => setR((p) => ({ ...p, [k]: e.target.value }));
    const connected = api.twilioConnected;
    const gcc = GCC.find((g) => g.value === r.country) ?? GCC[0];

    useEffect(() => {
        fetch("/api/voice/credentials", { cache: "no-store" })
            .then((res) => (res.ok ? res.json() : null))
            .then((d) => setSaved(d?.credentials?.maqsam?.public_meta ?? null))
            .catch(() => undefined);
    }, [connected]);

    useEffect(() => {
        fetch("/api/voice/maqsam/request", { cache: "no-store" })
            .then((res) => (res.ok ? res.json() : null))
            .then((d) => setSent(d?.request ?? null))
            .catch(() => setSent(null));
    }, []);

    const sendRequest = async () => {
        setSending(true);
        setFormError(null);
        try {
            const res = await fetch("/api/voice/maqsam/request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...r, city: r.city === "Other" ? r.cityOther : r.city }) });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(d?.error || `Request failed (${res.status})`);
            setSent(d.request);
            toast("Request sent", { description: "We will e-mail you for a copy of your trade licence." });
        } catch (e) {
            setFormError((e as Error).message);
        } finally {
            setSending(false);
        }
    };

    const disconnect = async () => {
        if (!(await confirmDialog({ title: "Disconnect Maqsam?", description: "The SIP trunk and the number are removed from your Vapi account. Campaigns using the number stop calling. Your Maqsam account is not changed.", confirmLabel: "Disconnect", danger: true }))) return;
        try {
            await api.disconnect("maqsam");
            setSaved(null);
        } catch (e) {
            toast("Could not disconnect", { description: (e as Error).message, tone: "error" });
        }
    };

    if (connected) {
        return (
            <div className="glass-inset space-y-3 rounded-xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <Badge tone="green" dot>
                        Maqsam line connected{saved?.phoneNumber ? ` · ${saved.phoneNumber}` : ""}
                    </Badge>
                    <div className="flex gap-2">
                        <Button size="sm" variant="ghost" onClick={disconnect}>
                            Disconnect
                        </Button>
                    </div>
                </div>
                {saved?.inboundAddress ? (
                    <CopyField label="For incoming calls, ask Maqsam to send your number to this address" value={saved.inboundAddress} />
                ) : (
                    <p className="text-[12.5px] text-fg-3">Calling out is set up. For incoming calls, Maqsam has to send calls to your Vapi account. Ask us if you need incoming calls and we will arrange it.</p>
                )}
                <p className="text-[12.5px] text-fg-3">Choose this number in your agent, deploy, and make one test call to confirm the line works end to end.</p>
                <ProviderHelp provider="Maqsam" step="Line connected" category="phone_numbers" />
            </div>
        );
    }

    return (
        <div className="space-y-4">
            {sent === undefined ? (
                <p className="text-[13px] text-fg-3">Loading…</p>
            ) : sent ? (
                <div className="glass-inset space-y-3 rounded-xl p-4">
                    <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="blue" dot>
                            Request sent
                        </Badge>
                        <span className="text-[12.5px] text-fg-3">
                            Ticket {sent.ref} · {new Date(sent.at).toLocaleDateString()} · {sent.company}
                        </span>
                    </div>
                    <p className="text-[13px] font-semibold text-fg">What happens now</p>
                    <ol className="list-decimal space-y-1.5 pl-5 text-[13px] leading-relaxed text-fg-2">
                        <li>We e-mail you for a copy of your trade licence for the country you chose (a PDF or a photo). Check your spam folder too. Maqsam needs it to verify your company.</li>
                        <li>We get your number from Maqsam and ask them to switch on the line for Vapi.</li>
                        <li>We connect the number to your Vapi account ourselves. This card turns green on its own when it is done.</li>
                    </ol>
                    <p className="text-[12.5px] text-fg-3">You do not need to wait. Connect your AI key and build your agent now. The test call and your campaigns need the number.</p>
                    <Button
                        size="sm"
                        variant="secondary"
                        icon={LifeBuoy}
                        onClick={() => openHelp({ tab: "ticket", subject: `Maqsam number request ${sent.ref}: update`, category: "phone_numbers", message: `About my Maqsam number request ${sent.ref}:\n` })}
                    >
                        Message us about this request
                    </Button>
                </div>
            ) : (
                <div className="space-y-4">
                    <div className="space-y-1">
                        <p className="text-[13px] font-semibold text-fg">Get my Maqsam number</p>
                        <p className="text-[12.5px] leading-relaxed text-fg-2">
                            Maqsam sells numbers in the UAE, Saudi Arabia, Qatar, Kuwait, Bahrain and Oman. It asks for your company&apos;s trade licence in that country before it gives out a number, and it has to switch on the line for Vapi. So we do this part for you. Fill this in once. We then e-mail you for a copy of the licence, get the number, and connect it to your Vapi account. You do not enter SIP details or share a Vapi password.
                        </p>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Field label="Company legal name" required hint="As written on the trade licence">
                            <Input value={r.company} onChange={setReq("company")} maxLength={120} autoComplete="organization" />
                        </Field>
                        <Field label="Trade licence number" required>
                            <Input value={r.licenceNumber} onChange={setReq("licenceNumber")} maxLength={60} />
                        </Field>
                        <Field label="Issued by" required hint={`For example ${gcc.authority}`}>
                            <Input value={r.authority} onChange={setReq("authority")} maxLength={80} />
                        </Field>
                        <Field label="Contact person" required hint="Maqsam may need to reach them">
                            <Input value={r.contactName} onChange={setReq("contactName")} maxLength={80} autoComplete="name" />
                        </Field>
                        <Field label="Contact phone" required hint="With the country code">
                            <Input value={r.contactPhone} onChange={setReq("contactPhone")} placeholder={gcc.example} inputMode="tel" autoComplete="tel" />
                        </Field>
                        <Field label="Contact e-mail" required hint="We write to this address for your licence and updates">
                            <Input type="email" value={r.contactEmail} onChange={setReq("contactEmail")} maxLength={120} autoComplete="email" />
                        </Field>
                        <Field label="Country for the number" required>
                            <Select value={r.country} onChange={(e) => setR((p) => ({ ...p, country: e.target.value, city: GCC.find((g) => g.value === e.target.value)?.cities[0] ?? "Other", cityOther: "" }))} options={GCC.map((g) => ({ value: g.value, label: g.label }))} aria-label="Country" />
                        </Field>
                        <Field label="City for the number">
                            <Select value={r.city} onChange={setReq("city")} options={[...gcc.cities, "Other"]} aria-label="City" />
                        </Field>
                        {r.city === "Other" && (
                            <Field label="Which city?" required>
                                <Input value={r.cityOther} onChange={setReq("cityOther")} maxLength={60} placeholder="Another city in this country" />
                            </Field>
                        )}
                        <Field label="Number type">
                            <Select value={r.numberType} onChange={setReq("numberType")} options={NUMBER_TYPES} aria-label="Number type" />
                        </Field>
                        <Field label="Calls">
                            <Select value={r.direction} onChange={setReq("direction")} options={DIRECTIONS} aria-label="Calls" />
                        </Field>
                    </div>
                    <Field label="Anything else we should know (optional)">
                        <Textarea value={r.notes} onChange={setReq("notes")} rows={2} maxLength={500} />
                    </Field>
                    <Callout tone="amber" title="Maqsam's charges, paid to Maqsam">
                        $50 per month for each phone number. $300 monthly commitment. Calls are charged per minute by country (see the rate table), plus $0.02 per minute for connecting the number to the voice agent. If less than $300 is used in a month, the unused part is lost; if you load more than $300, the amount above it carries forward to the next month. Maqsam is one account paid in advance, so it is a monthly commitment, while Vapi is separate and pay as you go: the more calls your agent makes, the more you pay Vapi. By sending this request you agree to these charges.
                    </Callout>
                    <Callout tone="blue">Do not attach or paste your licence here. We e-mail you and you reply with a copy.</Callout>
                    {formError && <Callout tone="red">{formError}</Callout>}
                    <Button variant="primary" icon={Send} loading={sending} onClick={sendRequest}>
                        Send request to ScalePods
                    </Button>
                </div>
            )}

            <ProviderHelp provider="Maqsam" step="Get your number" category="phone_numbers" message={"Setup: Maqsam + Vapi\nStep: get my Maqsam number\nWhat do you need to know or change? (please do not write passwords or API keys here):\n"} />
        </div>
    );
}
