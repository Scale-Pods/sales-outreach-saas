"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, CreditCard, KeyRound, PhoneCall, Rocket, ShieldCheck, Wallet, Waves } from "lucide-react";
import { Badge, Button, Callout, Field, SecretInput, toast } from "@/components/saas/ui";
import { confirmDialog } from "@/components/platform/dialogs";
import { useVoiceApi, type VapiNumber } from "@/lib/voice/vapi/client";
import { useGuideStep, useSetupFlags } from "@/lib/voice/setup/guide-bus";
import { useCredentials } from "@/lib/saas/integrations";
import { AiKeyCard } from "./ai-key-card";
import { DialnexaNumbers } from "./dialnexa-numbers";
import { ProviderHelp } from "./provider-help";
import { A, Step, Steps } from "./vapi-setup";

/** setup-guide step id → the card on this page it is about */
const CARD: Record<string, number> = { "dialnexa-account": 1, "dialnexa-key": 2, "dialnexa-wallet": 3, "dialnexa-number": 4, "ai-key": 5, template: 6, deploy: 6 };
const guideIds = (n: number) => Object.keys(CARD).filter((k) => CARD[k] === n).join(" ");

/** below this the wallet is close to empty for a campaign (rupees) */
const LOW_BALANCE_INR = 500;
const inr = (n: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(n);

type WalletInfo = { balanceInr: number; expiringSoonInr: number; nextExpiryAt: string | null };

/** The wallet is read from Dialnexa; topping it up happens on Dialnexa's own site. */
function WalletStatus({ connected, refreshKey }: { connected: boolean; refreshKey: number }) {
    const [wallet, setWallet] = useState<WalletInfo | null | undefined>(undefined);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);

    const load = useCallback(() => {
        if (!connected) return;
        setLoading(true);
        setError(null);
        fetch("/api/voice/dialnexa/wallet", { cache: "no-store" })
            .then(async (r) => {
                const d = await r.json().catch(() => ({}));
                if (!r.ok) throw new Error(d?.error || `Request failed (${r.status})`);
                setWallet(d.wallet ?? null);
            })
            .catch((e) => setError((e as Error).message))
            .finally(() => setLoading(false));
    }, [connected]);
    useEffect(load, [load, refreshKey]);

    if (!connected) return <Callout tone="amber">Connect your API key first (step 2). Then we can read your wallet.</Callout>;
    return (
        <div className="space-y-2">
            {error && <Callout tone="red">{error}</Callout>}
            {wallet === undefined && !error && <p className="text-[13px] text-fg-3">Reading your wallet…</p>}
            {wallet === null && <Callout tone="amber">Dialnexa has no wallet on this account yet. Add balance in Dialnexa, then check again.</Callout>}
            {wallet && (
                <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={wallet.balanceInr <= 0 ? "red" : wallet.balanceInr < LOW_BALANCE_INR ? "amber" : "green"} dot>
                        Balance {inr(wallet.balanceInr)}
                    </Badge>
                    {wallet.expiringSoonInr > 0 && <Badge tone="amber">{inr(wallet.expiringSoonInr)} expires soon</Badge>}
                </div>
            )}
            {wallet && wallet.balanceInr <= 0 && <Callout tone="red">Your balance is empty. Calls and number purchases will fail. Add balance in Dialnexa first.</Callout>}
            {wallet && wallet.balanceInr > 0 && wallet.balanceInr < LOW_BALANCE_INR && <Callout tone="amber">Your balance is low. Add more in Dialnexa so campaigns do not stop halfway.</Callout>}
            <Button size="sm" variant="secondary" loading={loading} onClick={load}>
                Check again
            </Button>
        </div>
    );
}

/** Setup for India: Dialnexa runs the agent and the phone line. */
export function DialnexaSetup({ onGoToBuilder, deployed }: { onGoToBuilder: () => void; deployed: number }) {
    const api = useVoiceApi();
    const [flags, patchFlags] = useSetupFlags();
    const guideStep = useGuideStep();
    const [key, setKey] = useState("");
    const [busy, setBusy] = useState(false);
    const [numbers, setNumbers] = useState<VapiNumber[] | null>(null);
    const [webhook, setWebhook] = useState<boolean | null>(null);
    const [walletKey, setWalletKey] = useState(0);
    const { records } = useCredentials();
    const connected = api.vapiConnected;

    const loadNumbers = () => {
        if (!connected) return;
        api.listNumbers()
            .then((r) => setNumbers(r.numbers))
            .catch((e) => toast("Could not load numbers", { description: (e as Error).message, tone: "error" }));
    };
    useEffect(() => {
        loadNumbers();
        fetch("/api/voice/credentials", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => setWebhook(d?.credentials?.dialnexa?.public_meta?.webhook ?? null))
            .catch(() => undefined);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [connected]);

    const hasNumbers = !!numbers?.length;
    const s1 = connected || flags.dialnexaCreated;
    const s2 = connected;
    const s3 = connected && (flags.dialnexaKyc || hasNumbers);
    const s4 = hasNumbers;
    const s5 = !!(records.anthropic || records.openai);
    const s6 = deployed > 0;
    const done = [s1, s2, s3, s4, s5, s6];
    const current = (guideStep && CARD[guideStep]) || done.findIndex((d) => !d) + 1 || 7;
    const count = done.filter(Boolean).length;

    const connect = async () => {
        setBusy(true);
        try {
            await api.connect("dialnexa", { apiKey: key.trim() });
            patchFlags({ dialnexaCreated: true });
            setKey("");
            setWalletKey((n) => n + 1);
            fetch("/api/voice/credentials", { cache: "no-store" })
                .then((r) => (r.ok ? r.json() : null))
                .then((d) => setWebhook(d?.credentials?.dialnexa?.public_meta?.webhook ?? null))
                .catch(() => undefined);
            toast("Dialnexa connected");
        } catch (e) {
            toast("Dialnexa key rejected", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };
    const [hooking, setHooking] = useState(false);
    const setupWebhook = async () => {
        setHooking(true);
        try {
            const r = await fetch("/api/voice/dialnexa/webhook", { method: "POST" });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d?.error || `Request failed (${r.status})`);
            setWebhook(true);
            toast("Call data link is on");
        } catch (e) {
            toast("Could not set it up", { description: (e as Error).message, tone: "error" });
        } finally {
            setHooking(false);
        }
    };
    const disconnect = async () => {
        if (!(await confirmDialog({ title: "Disconnect Dialnexa?", description: "Campaigns stop calling until you connect again. Your agents and numbers stay in Dialnexa.", confirmLabel: "Disconnect", danger: true }))) return;
        try {
            await api.disconnect("dialnexa");
            setNumbers(null);
        } catch (e) {
            toast("Could not disconnect", { description: (e as Error).message, tone: "error" });
        }
    };

    return (
        <div className="space-y-4">
            <div className="glass rounded-2xl p-5">
                <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                    <div>
                        <p className="sp-eyebrow mb-1">India setup</p>
                        <p className="text-[18px] font-semibold tracking-[-0.02em] text-fg">Connect Dialnexa and place your first AI call</p>
                        <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-fg-2">Your agents, numbers and call balance live in your own Dialnexa account. ScalePods builds the agents, runs the campaigns and analyses every call.</p>
                    </div>
                    <div className="shrink-0 text-right">
                        <p className="text-[28px] font-semibold tabular-nums text-fg">{count}/6</p>
                        <p className="text-[12px] text-fg-3">steps complete</p>
                    </div>
                </div>
                <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-tint/10">
                    <div className="h-full rounded-full transition-all" style={{ width: `${(count / 6) * 100}%`, background: "rgb(var(--brand))" }} />
                </div>
            </div>

            <Step n={1} guide={guideIds(1)} title="Create your Dialnexa account and start KYC" done={s1} active={current === 1} icon={CreditCard}>
                <div className="space-y-3">
                    <Callout tone="blue">Dialnexa does not let other apps create accounts, send KYC documents or add money. These three things happen on Dialnexa&apos;s site. Everything after them is done here.</Callout>
                    <Steps
                        items={[
                            <>Sign up at <A href="https://app.dialnexa.com">app.dialnexa.com</A> with your work e-mail.</>,
                            <>Start KYC straight away, because approval takes time (usually one business day). Open <b>Workspace settings → Telephony → KYC</b>, or press <b>Start Verification</b> on the Phone Numbers page. Have these ready: your company&apos;s legal name, a registration proof (certificate of incorporation or Udyam), and a tax proof (GST certificate or business PAN). Each one as a PDF, PNG or JPG up to 5 MB.</>,
                            <>Add balance to the wallet. Calls stop when it runs out, so turn on low-balance alerts under <b>Billing → Balance alerts</b>.</>,
                        ]}
                    />
                    <Button variant={s1 ? "secondary" : "primary"} icon={Check} onClick={() => patchFlags({ dialnexaCreated: true })}>
                        {s1 ? "Account ready" : "I've created my account and started KYC"}
                    </Button>
                </div>
            <ProviderHelp provider="Dialnexa" step="Create account and start KYC" message={"Setup: Dialnexa\nStep: account and KYC\nWhere are you stuck (sign-up, KYC documents, adding balance)?\n"} />
            </Step>

            <Step n={2} guide={guideIds(2)} title="Connect your Dialnexa API key" done={s2} active={current === 2} icon={KeyRound}>
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                    <Steps
                        items={[
                            <>In Dialnexa open <b>Settings → API Keys</b> and create a key.</>,
                            <>Copy the whole key (it looks like <span className="mono">key_id:secret</span>). It is shown once.</>,
                            <>Paste it here. We check it with Dialnexa before saving, and store it encrypted.</>,
                        ]}
                    />
                    <div className="space-y-3">
                        {s2 ? (
                            <div className="glass-inset space-y-2 rounded-xl p-4">
                                <div className="flex items-center justify-between gap-2">
                                    <Badge tone="green" dot>
                                        Dialnexa connected
                                    </Badge>
                                    <Button size="sm" variant="ghost" onClick={disconnect}>
                                        Disconnect
                                    </Button>
                                </div>
                                {webhook === false && (
                                    <Callout tone="amber">
                                        <span className="block">Call transcripts are not coming back yet, so sentiment and notes cannot be written. This sets up the link with Dialnexa.</span>
                                        <Button className="mt-2" size="sm" variant="secondary" loading={hooking} onClick={setupWebhook}>
                                            Set up call data
                                        </Button>
                                    </Callout>
                                )}
                                {webhook === true && <p className="text-[12px] text-fg-3">Call data link is on: transcripts and summaries come back after every call.</p>}
                            </div>
                        ) : (
                            <>
                                <Field label="Dialnexa API key">
                                    <SecretInput value={key} onChange={setKey} placeholder="key_id:secret" />
                                </Field>
                                <Button variant="primary" icon={ShieldCheck} loading={busy} disabled={key.trim().length < 10} onClick={connect}>
                                    Verify & connect
                                </Button>
                            </>
                        )}
                    </div>
                </div>
            <ProviderHelp provider="Dialnexa" step="Connect API key" />
            </Step>

            <Step n={3} guide={guideIds(3)} title="Check your balance and KYC" done={s3} active={current === 3} icon={Wallet}>
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                    <div className="space-y-3">
                        <p className="text-[13px] font-semibold text-fg">Wallet</p>
                        <WalletStatus connected={connected} refreshKey={walletKey} />
                    </div>
                    <div className="space-y-3">
                        <p className="text-[13px] font-semibold text-fg">KYC</p>
                        <p className="text-[13px] leading-relaxed text-fg-2">Dialnexa does not share KYC status with other apps, so tell us when it is approved. You will see it on Dialnexa&apos;s Phone Numbers page. Until then you cannot buy a number, and calls to anyone but you are blocked.</p>
                        <Button variant={s3 ? "secondary" : "primary"} icon={Check} disabled={!connected} onClick={() => patchFlags({ dialnexaKyc: true })}>
                            {s3 ? "KYC approved" : "My KYC is approved"}
                        </Button>
                    </div>
                </div>
            <ProviderHelp provider="Dialnexa" step="Balance and KYC" message={"Setup: Dialnexa\nStep: balance and KYC\nKYC status shown in Dialnexa (not requested / pending review / rejected):\nAnything else we should know:\n"} />
            </Step>

            <Step n={4} guide={guideIds(4)} title="Get your phone number" done={s4} active={current === 4} icon={PhoneCall}>
                <div className="space-y-3">
                    {!connected ? (
                        <Callout tone="amber">Connect your API key first (step 2).</Callout>
                    ) : (
                        <>
                            {!hasNumbers ? (
                                <p className="text-[13px] text-fg-3">{numbers ? "No numbers in this Dialnexa account yet." : "Loading…"}</p>
                            ) : (
                                <div className="flex flex-wrap gap-2">
                                    {numbers!.map((n) => (
                                        <Badge key={n.id} tone={n.status === "pending" ? "amber" : "green"} dot>
                                            {n.number}
                                            {n.status === "pending" ? " · activating" : n.assistantId ? " · agent attached" : ""}
                                        </Badge>
                                    ))}
                                </div>
                            )}
                            <p className="text-[12px] leading-relaxed text-fg-3">Pick a number of your own if the agent should answer calls too. Shared numbers can only call out.</p>
                            <Button size="sm" variant="secondary" onClick={loadNumbers}>
                                Refresh
                            </Button>
                            <DialnexaNumbers
                                kycConfirmed={s3}
                                onBought={() => {
                                    loadNumbers();
                                    setWalletKey((n) => n + 1);
                                }}
                            />
                        </>
                    )}
                </div>
            <ProviderHelp provider="Dialnexa" step="Phone number" category="phone_numbers" message={"Setup: Dialnexa\nStep: phone number\nCountry and number type you need (mobile / local / toll-free):\nThe error you saw, if any:\n"} />
            </Step>

            <Step n={5} guide={guideIds(5)} title="Connect your AI key for call analysis" done={s5} active={current === 5} icon={ShieldCheck}>
                <AiKeyCard />
            <ProviderHelp provider="Dialnexa" step="AI key" />
            </Step>

            <Step n={6} guide={guideIds(6)} title="Build and deploy your agent" done={s6} active={current === 6} icon={Rocket}>
                <div className="space-y-4">
                    <Steps
                        items={[
                            <>Open <b>Agents</b> and create one, or use a template. Pick a Dialnexa voice and language.</>,
                            <>On the last step press <b>Deploy to Dialnexa</b>, then <b>Call me</b> to hear it.</>,
                            <>Create a campaign with that agent and your number.</>,
                        ]}
                    />
                    <Button variant="primary" icon={Waves} onClick={onGoToBuilder}>
                        Go to Agents
                    </Button>
                </div>
            <ProviderHelp provider="Dialnexa" step="Build and deploy agent" />
            </Step>
        </div>
    );
}
