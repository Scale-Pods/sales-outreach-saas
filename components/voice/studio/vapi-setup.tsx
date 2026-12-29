"use client";

import { MaqsamRates } from "@/components/voice/costs/maqsam-rates";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ArrowUpRight, Check, CreditCard, KeyRound, PhoneCall, PhoneOutgoing, Rocket, ShieldCheck, Waves } from "lucide-react";
import { TbBrandTwilio } from "react-icons/tb";
import { Badge, Button, Callout, Field, Input, SecretInput, Select, cx, toast } from "@/components/saas/ui";
import { useVoiceApi } from "@/lib/voice/vapi/client";
import type { VapiNumber } from "@/lib/voice/vapi/client";
import { usePersistentState } from "@/lib/saas/store";
import type { VoiceAgent } from "@/lib/voice/agents/templates";
import { TwilioBuy, TwilioConnect, TwilioImport } from "./twilio-flow";
import { useNumbersChanged } from "./twilio-numbers";
import { useGuideStep, useSetupFlags } from "@/lib/voice/setup/guide-bus";
import { useCredentials } from "@/lib/saas/integrations";
import { AiKeyCard } from "./ai-key-card";
import { CostEstimate } from "./cost-estimate";
import { MaqsamConnect } from "./maqsam-setup";

/** setup-guide step id → the card(s) on this page it is about (the guide spotlights them) */
const GUIDE_CARD: Record<string, number[]> = {
    "vapi-account": [1],
    "vapi-key": [2],
    "twilio-account": [3],
    "twilio-key": [3],
    "twilio-billing": [3],
    "maqsam-request": [3],
    "maqsam-line": [3],
    number: [3, 4],
    "ai-key": [5],
    template: [6],
    deploy: [6],
};
// these steps point at one part of card 3 rather than the whole card, so the page moves with each of them
const OWN_TARGET = ["twilio-key", "twilio-billing", "number"];
const guideIds = (n: number) => Object.keys(GUIDE_CARD).filter((k) => GUIDE_CARD[k].includes(n) && !(n === 3 && OWN_TARGET.includes(k))).join(" ");

const ACCENT = "#8B5CF6";

export function Step({ n, shown = n, guide, title, done, active, scroll = true, icon: Icon, children, aside }: { n: number; shown?: number; guide?: string; title: string; done: boolean; active: boolean; scroll?: boolean; icon: any; children: ReactNode; aside?: ReactNode }) {
    const [open, setOpen] = useState(active);
    const ref = useRef<HTMLElement>(null);
    useEffect(() => {
        setOpen(active);
        if (active && scroll) setTimeout(() => ref.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 120);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active]);
    return (
        <section ref={ref} data-guide={guide ?? guideIds(n)} className={cx("glass scroll-mt-20 rounded-2xl transition-colors sm:scroll-mt-4")} style={active ? { borderColor: `${ACCENT}66`, boxShadow: `0 0 0 1px ${ACCENT}55` } : undefined}>
            <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-4 px-5 py-4 text-left">
                <span
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[13px] font-bold"
                    style={{
                        color: "#fff",
                        background: done ? "#04785A" : active ? "#1D5BD6" : "rgb(var(--tint) / 0.06)",
                        border: "1px solid rgb(var(--tint) / 0.14)",
                    }}
                >
                    {done ? <Check size={15} /> : shown}
                </span>
                <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                        <Icon size={15} style={{ color: done ? "#10B981" : ACCENT }} />
                        <span className="text-[14.5px] font-semibold text-fg">{title}</span>
                    </span>
                </span>
                {aside}
                {done ? <Badge tone="green">Done</Badge> : active ? <Badge tone="violet">Next</Badge> : <Badge tone="slate">To do</Badge>}
            </button>
            {open && <div className="border-t px-5 pb-5 pt-4" style={{ borderColor: "var(--line)" }}>{children}</div>}
        </section>
    );
}

export function Steps({ items }: { items: ReactNode[] }) {
    return (
        <ol className="space-y-2.5">
            {items.map((s, i) => (
                <li key={i} className="flex gap-3 text-[13px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10.5px] font-bold" style={{ background: `${ACCENT}22`, color: "rgb(var(--violet))" }}>
                        {i + 1}
                    </span>
                    <span className="min-w-0 [overflow-wrap:anywhere]">{s}</span>
                </li>
            ))}
        </ol>
    );
}

export const A = ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-semibold text-violet2 hover:underline">
        {children}
        <ArrowUpRight size={12} />
    </a>
);

export function VapiSetup({ agents, onGoToBuilder }: { agents: VoiceAgent[]; onGoToBuilder: () => void }) {
    const api = useVoiceApi();
    const [progress, patchProgress] = useSetupFlags();
    const guideStep = useGuideStep();
    const [key, setKey] = useState("");
    const [busy, setBusy] = useState(false);
    const [vapiInfo, setVapiInfo] = useState<{ assistants: number; phoneNumbers: number; analysisWebhookConfigured: boolean } | null>(null);
    const [numbers, setNumbers] = useState<VapiNumber[]>([]);
    const [twilioNums, setTwilioNums] = useState<string[]>([]);

    const deployed = agents.filter((a) => a.externalId);

    const refreshNumbers = async () => {
        try {
            const r = await api.listNumbers();
            setNumbers(r.numbers);
        } catch {
            /* surfaced elsewhere */
        }
    };

    useEffect(() => {
        if (!api.vapiConnected) return;
        api.verifyVapi(api.vapiKey).then(setVapiInfo).catch(() => setVapiInfo(null));
        refreshNumbers();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [api.vapiConnected]);
    useNumbersChanged(() => {
        if (api.vapiConnected) refreshNumbers();
    });

    // card + auto-recharge can't be read from Vapi (its billing API needs a dashboard login), so step 1 is the user's confirmation
    const s1 = (progress.accountCreated || api.vapiConnected) && progress.billingConfirmed;
    const s2 = api.vapiConnected;
    const maqsam = api.stack === "maqsam_vapi"; // Maqsam replaces the two Twilio cards with one
    const s3 = api.twilioConnected;
    const s4 = maqsam ? s3 : numbers.length > 0;
    const { records: creds } = useCredentials();
    const sAi = !!(creds.anthropic || creds.openai);
    const s5 = deployed.length > 0;
    const own = !(progress.accountCreated || api.vapiConnected) ? 1 : !s2 ? 2 : !s1 ? 1 : !s3 ? 3 : !s4 ? 4 : !sAi ? 5 : !s5 ? 6 : 7;
    // while the setup guide runs, the card it talks about is the open one
    const focus = guideStep && GUIDE_CARD[guideStep] ? GUIDE_CARD[guideStep] : [own];
    const current = focus[0];
    const isActive = (n: number) => focus.includes(n);
    const cards = maqsam ? [s1, s2, s3, sAi, s5] : [s1, s2, s3, s4, sAi, s5];
    const doneCount = cards.filter(Boolean).length;

    const connectVapi = async () => {
        setBusy(true);
        try {
            const info = await api.verifyVapi(key.trim());
            await api.connect("vapi", { apiKey: key.trim() }, `${info.assistants} assistants · ${info.phoneNumbers} numbers`);
            patchProgress({ accountCreated: true });
            setVapiInfo(info);
            setKey("");
            toast("Vapi connected", { description: `${info.assistants} assistants and ${info.phoneNumbers} numbers found` });
        } catch (e) {
            toast("Vapi key rejected", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="space-y-4">
            <div className="glass relative overflow-hidden rounded-2xl p-5">
                <div className="relative flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                    <div>
                        <p className="sp-eyebrow mb-1" style={{ color: ACCENT }}>
                            Go live in ~15 minutes
                        </p>
                        <p className="text-[18px] font-semibold tracking-[-0.02em] text-fg">Connect Vapi + {maqsam ? "Maqsam" : "Twilio"} and place your first AI call</p>
                        <p className="mt-1 max-w-2xl text-[13px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                            Your agents, phone numbers and call recordings live in <b>your own</b> Vapi and {maqsam ? "Maqsam" : "Twilio"} accounts — you pay them directly for minutes. ScalePods builds and manages everything through their APIs and runs sentiment analysis on every call.
                        </p>
                    </div>
                    <div className="shrink-0 text-right">
                        <p className="text-[28px] font-semibold tabular-nums text-fg">{doneCount}/{cards.length}</p>
                        <p className="text-[12px]" style={{ color: "var(--text-3)" }}>steps complete</p>
                    </div>
                </div>
                <div className="relative mt-4 h-1.5 overflow-hidden rounded-full bg-tint/10">
                    <div className="h-full rounded-full transition-all" style={{ width: `${(doneCount / cards.length) * 100}%`, background: "rgb(var(--brand))" }} />
                </div>
            </div>

            <Step n={1} title="Create your Vapi account and add billing" done={s1} active={isActive(1)} icon={CreditCard}>
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
                    <Steps
                        items={[
                            <>Go to <A href="https://dashboard.vapi.ai">dashboard.vapi.ai</A> and sign up with your work email (Google sign-in works too). Verify the email Vapi sends you.</>,
                            <>Create or name your organization when asked — use your company name.</>,
                            <>Open <A href="https://dashboard.vapi.ai/org/billing">Billing</A> → <b>Add payment method</b> → add a card, then add some credits ($10 is plenty to start).</>,
                            <>
                                <span className="rounded-md px-1.5 py-0.5 font-semibold text-warning" style={{ background: "rgba(245,158,11,0.14)", border: "1px solid rgba(245,158,11,0.4)" }}>
                                    Turn on Auto-reload: when the balance drops below $5, recharge $10.
                                </span>{" "}
                                Without it calls stop the moment your credits run out.
                            </>,
                            <>Optional: choose a paid plan if you need more than the free tier&apos;s concurrent-call limit.</>,
                        ]}
                    />
                    <div className="space-y-3">
                        <Callout tone="amber" title="Has to be done by you">
                            Vapi has no API for creating accounts or adding cards — signing up and entering card details must happen on vapi.ai. This keeps your billing private to you.
                        </Callout>
                        <Button variant={progress.accountCreated || api.vapiConnected ? "secondary" : "primary"} icon={Check} onClick={() => patchProgress({ accountCreated: true })} className="w-full">
                            {progress.accountCreated || api.vapiConnected ? "Vapi account created" : "I've created my Vapi account"}
                        </Button>
                        <Button variant={progress.billingConfirmed ? "secondary" : "primary"} icon={Check} onClick={() => patchProgress({ billingConfirmed: !progress.billingConfirmed })} className="w-full">
                            {progress.billingConfirmed ? "Card + auto-recharge added" : "I've added my card + auto-recharge ($5 → $10)"}
                        </Button>
                    </div>
                </div>
            </Step>

            <Step n={2} title="Connect your Vapi private API key" done={s2} active={isActive(2)} icon={KeyRound}>
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                    <Steps
                        items={[
                            <>In the Vapi dashboard open <b>Organization settings → API Keys</b> (or <A href="https://dashboard.vapi.ai/keys">dashboard.vapi.ai/keys</A>).</>,
                            <>Copy the <b>Private key</b>. Do <b>not</b> use the Public key — it can&apos;t create assistants or place calls.</>,
                            <>Paste it here and click <b>Verify</b>. We check it live against the Vapi API.</>,
                        ]}
                    />
                    <div className="space-y-3">
                        {s2 ? (
                            <div className="glass-inset space-y-2 rounded-xl p-4">
                                <Badge tone="green" dot>
                                    Vapi connected
                                </Badge>
                                {vapiInfo && (
                                    <p className="text-[12.5px]" style={{ color: "var(--text-2)" }}>
                                        {vapiInfo.assistants} assistants · {vapiInfo.phoneNumbers} phone numbers in your account
                                    </p>
                                )}
                                {vapiInfo && !vapiInfo.analysisWebhookConfigured && (
                                    <Callout tone="amber">Call analysis isn&apos;t connected on this server yet (APP_PUBLIC_URL is not set to the app&apos;s public https address). Agents still work; analysis starts once it&apos;s set.</Callout>
                                )}
                            </div>
                        ) : (
                            <>
                                <Field label="Vapi private API key">
                                    <SecretInput value={key} onChange={setKey} placeholder="Paste your private key" />
                                </Field>
                                <Button variant="primary" icon={ShieldCheck} loading={busy} disabled={key.trim().length < 10} onClick={connectVapi}>
                                    Verify & connect
                                </Button>
                            </>
                        )}
                    </div>
                </div>
                <div className="mt-5 max-w-xl">
                    <CostEstimate stage="vapi" />
                </div>
            </Step>

            {maqsam ? (
                <Step n={3} title="Get your Maqsam number" done={s3} active={isActive(3) || isActive(4)} icon={PhoneCall}>
                    <MaqsamConnect />
                    <div className="mt-4"><MaqsamRates compact title="What Maqsam charges per minute" /></div>
                </Step>
            ) : (
                <>
            <Step n={3} title="Connect Twilio and get a phone number" done={s3} active={isActive(3)} icon={TbBrandTwilio}>
                <div className="space-y-5">
                    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                        <div data-guide="twilio-billing">
                            <p className="sp-eyebrow mb-2">Create & upgrade your Twilio account</p>
                            <Steps
                                items={[
                                    <>Sign up at <A href="https://www.twilio.com/try-twilio">twilio.com/try-twilio</A>. Verify your email and your personal phone number (Twilio sends a code).</>,
                                    <>In the Console click <b>Upgrade account</b> (top banner): add your business profile, address and a <b>card</b>, and load a starting balance. Trial accounts can only call verified numbers.</>,
                                    <>On the Console home page find <b>Account Info</b> → copy the <b>Account SID</b> and click to reveal the <b>Auth Token</b>.</>,
                                ]}
                            />
                        </div>
                        <div>
                            <p className="sp-eyebrow mb-2">Or buy the number manually</p>
                            <Steps
                                items={[
                                    <>Console → <b>Phone Numbers → Manage → Buy a number</b>.</>,
                                    <>Country <b>United States</b>, tick <b>Voice</b>, search by area code, click <b>Buy</b>.</>,
                                    <>You can also buy it right here after connecting — same number, same Twilio account.</>,
                                ]}
                            />
                        </div>
                    </div>
                    <div data-guide={s3 ? "twilio-key twilio-billing" : "twilio-key twilio-billing number"}>
                        <TwilioConnect onVerified={(s) => setTwilioNums(s.numbers.map((n) => n.number))} />
                    </div>
                    <div className="max-w-xl">
                        <CostEstimate stage="twilio" />
                    </div>
                    {s3 && (
                        <div data-guide="number">
                            <p className="sp-eyebrow mb-2">Need a number? Buy one in any country from here</p>
                            <TwilioBuy onBought={(n) => setTwilioNums((p) => [n, ...p])} />
                        </div>
                    )}
                </div>
            </Step>

            <Step n={4} title="Connect your phone number to Vapi" done={s4} active={isActive(4)} scroll={current === 4} icon={PhoneCall}>
                <div className="space-y-4">
                    <Callout tone="blue" title="You do NOT need a SIP trunk for Twilio">
                        Vapi connects Twilio numbers through Twilio&apos;s API. When you press <b>Import into Vapi</b> below, we send your Twilio number, Account SID and Auth Token to Vapi —
                        exactly what Vapi&apos;s own <i>Phone Numbers → Create Phone Number → Import Twilio</i> screen does — and Vapi sets up the number&apos;s voice webhook in Twilio automatically.
                        The number then appears in <b>Vapi → Phone Numbers</b> and in the agent builder&apos;s <b>Phone number</b> step.
                    </Callout>
                    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                        <div>
                            <p className="sp-eyebrow mb-2">Done for you here (recommended)</p>
                            <Steps
                                items={[
                                    <>Finish step 3 (Twilio connected). Your Twilio numbers are listed below automatically.</>,
                                    <>Pick the number and press <b>Import into Vapi</b>. Leave the agent as “Assign later” — you choose the agent in the builder.</>,
                                    <>Done — the number shows as connected below and in the <b>Phone numbers</b> tab.</>,
                                ]}
                            />
                        </div>
                        <div>
                            <p className="sp-eyebrow mb-2">Or do it yourself in Vapi</p>
                            <Steps
                                items={[
                                    <>Open <A href="https://dashboard.vapi.ai/phone-numbers">dashboard.vapi.ai → Phone Numbers</A> → <b>Create Phone Number</b> → <b>Import Twilio</b>.</>,
                                    <>Twilio Phone Number: your number with country code (e.g. +14156021922). Paste the Twilio <b>Account SID</b> and <b>Auth Token</b>, add a label.</>,
                                    <>Click <b>Import from Twilio</b>, then press <b>Refresh</b> in the Phone numbers tab here.</>,
                                    <>Only for non-Twilio carriers (Plivo, Exotel, your own PBX): use Vapi&apos;s <b>BYO SIP Trunk Number</b> — that is the only case that needs a SIP trunk.</>,
                                ]}
                            />
                        </div>
                    </div>
                    {!s3 ? (
                        <Callout tone="amber">Connect Twilio in step 3 first.</Callout>
                    ) : (
                        <TwilioImport agents={[]} twilioNumbers={twilioNums.filter((n) => !numbers.some((x) => x.number === n))} onImported={refreshNumbers} />
                    )}
                    {numbers.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                            {numbers.map((n) => (
                                <Badge key={n.id} tone="green" dot>
                                    {n.number} · in Vapi{n.assistantId ? " · agent attached" : ""}
                                </Badge>
                            ))}
                        </div>
                    )}
                    <Callout tone="slate">
                        Calling outside the US (e.g. India)? In Twilio open <b>Voice → Settings → Geo permissions</b> and enable that country. Trial accounts can only call numbers you verified in Twilio.
                    </Callout>
                </div>
            </Step>
                </>
            )}

            <Step n={5} shown={maqsam ? 4 : 5} title="Connect your AI key for call analysis" done={sAi} active={isActive(5)} icon={ShieldCheck}>
                <AiKeyCard />
            </Step>

            <Step n={6} shown={maqsam ? 5 : 6} title="Build and deploy your agent" done={s5} active={isActive(6)} icon={Rocket}>
                <div className="space-y-4">
                    <Steps
                        items={[
                            <>Open <b>Agents</b> and create one (or use a template). Seven steps: basics, voice, prompt &amp; knowledge, behaviour &amp; tools, phone number, call analysis, deploy &amp; test.</>,
                            <>Everything is saved to your workspace as you go — you can leave and continue later.</>,
                            <>On the last step press <b>Deploy to Vapi</b>, then <b>Call me</b> to hear it. Then create a campaign.</>,
                        ]}
                    />
                    <Button variant="primary" icon={Waves} onClick={onGoToBuilder}>
                        Go to Agents
                    </Button>
                </div>
            </Step>

            {current === 6 && (
                <div className="glass flex items-center gap-4 rounded-2xl p-5" style={{ borderColor: "rgba(52,211,153,0.4)" }}>
                    <Rocket size={22} style={{ color: "#10B981" }} />
                    <div>
                        <p className="text-[14.5px] font-semibold text-fg">You&apos;re live</p>
                        <p className="text-[12.5px]" style={{ color: "var(--text-3)" }}>Every call is now recorded, transcribed and scored automatically.</p>
                    </div>
                </div>
            )}
        </div>
    );
}


