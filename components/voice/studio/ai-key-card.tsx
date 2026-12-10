"use client";

import { useState } from "react";
import { Brain, Check, ExternalLink, ShieldCheck, Trash2 } from "lucide-react";
import { Badge, Button, Callout, ChoiceCard, Field, Input, SecretInput, Select, toast } from "@/components/saas/ui";
import { useCredentials } from "@/lib/saas/integrations";
import { analysisCostPerCall, usd } from "@/lib/voice/setup/cost-estimates";
import { CostEstimate } from "./cost-estimate";

type Provider = "anthropic" | "openai";

const ANTHROPIC_MODELS = [
    { value: "claude-opus-5-5", label: "Claude Opus 5.5 · most accurate (recommended)" },
    { value: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 · balanced cost and accuracy" },
    { value: "claude-haiku-5-5", label: "Claude Haiku 5.5 · lowest cost" },
];

const OPENAI_MODELS = [
    { value: "gpt-5", label: "GPT-5 · most accurate (recommended)" },
    { value: "gpt-5-mini", label: "GPT-5 mini · balanced cost and accuracy" },
    { value: "gpt-4.1-mini", label: "GPT-4.1 mini · low cost" },
    { value: "gpt-4o-mini", label: "GPT-4o mini · lowest cost" },
    { value: "custom", label: "Another model (type its name)" },
];
const OPENAI_DEFAULT = "gpt-5";

/**
 * The customer's own Anthropic / OpenAI key for call analysis. After every call the app's call analysis
 * workflow sends the transcript to this key and no other, so analysis is
 * billed to the customer's own AI account.
 */
export function AiKeyCard({ compact = false }: { compact?: boolean }) {
    const { records, connect, disconnect } = useCredentials();
    const saved: Provider | null = records.anthropic ? "anthropic" : records.openai ? "openai" : null;
    const [provider, setProvider] = useState<Provider>(saved ?? "anthropic");
    const [key, setKey] = useState("");
    const [model, setModel] = useState(provider === "openai" ? OPENAI_DEFAULT : "claude-opus-5-5");
    const [customModel, setCustomModel] = useState("");
    const finalModel = provider === "openai" && model === "custom" ? customModel.trim() : model;
    const [busy, setBusy] = useState(false);

    const save = async () => {
        setBusy(true);
        try {
            await connect(provider, { apiKey: key.trim(), model: finalModel }, provider === "anthropic" ? "Claude" : "OpenAI");
            // only one AI key is used; remove the other so it's clear which one runs
            const other: Provider = provider === "anthropic" ? "openai" : "anthropic";
            if (records[other]) await disconnect(other).catch(() => undefined);
            window.dispatchEvent(new Event("sp:server-creds"));
            setKey("");
            toast("AI key connected", { description: "Every call from now on is analysed with your key." });
        } catch (e) {
            toast("Key not saved", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    const rec = saved ? records[saved] : null;

    return (
        <div className="space-y-4">
            {!compact && (
                <div className="grid gap-3 md:grid-cols-3">
                    {[
                        [Brain, "What it does", "After every call an AI reads the transcript and decides the lead stage (e.g. Site Visit Booked), the sentiment, the 5–6 line note and the next step. That's what fills your Call logs, Leads and alert e-mails."],
                        [ShieldCheck, "Why your own key", "The analysis runs on your own AI account: you see and control the cost, your calls never wait behind other customers, and transcripts go straight from us to your provider."],
                        [Check, "What it costs", "Usually around $0.01–0.05 per analysed call, billed by Anthropic / OpenAI. Voicemails and unanswered calls are not sent to the AI, so they cost nothing."],
                    ].map(([I, t, d]) => {
                        const Icon = I as typeof Brain;
                        return (
                            <div key={t as string} className="glass-inset rounded-xl p-3.5">
                                <p className="flex items-center gap-2 text-[13px] font-semibold text-fg">
                                    <Icon size={14} className="text-[#A78BFA]" /> {t as string}
                                </p>
                                <p className="mt-1 text-[12px] leading-relaxed" style={{ color: "var(--text-3)" }}>{d as string}</p>
                            </div>
                        );
                    })}
                </div>
            )}

            {rec && (
                <div className="glass-inset flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3">
                    <div className="flex items-center gap-2.5">
                        <Badge tone="green" dot>
                            Connected
                        </Badge>
                        <span className="text-[13px] text-fg">
                            {saved === "anthropic" ? "Anthropic (Claude)" : "OpenAI"} · <span className="font-mono text-fg-2">{rec.masked?.apiKey ?? "••••"}</span>
                            {rec.masked?.model || rec.values?.model ? <span className="text-fg-3"> · {rec.values?.model ?? rec.masked?.model}</span> : null}
                        </span>
                    </div>
                    <Button
                        size="sm"
                        variant="ghost"
                        icon={Trash2}
                        onClick={() => saved && disconnect(saved).then(() => toast("AI key removed", { description: "Calls are not analysed until you add a key again.", tone: "info" }))}
                    >
                        Remove
                    </Button>
                </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
                <ChoiceCard accent="#D97757" selected={provider === "anthropic"} onClick={() => (setProvider("anthropic"), setModel("claude-opus-5-5"))}>
                    <p className="text-[13.5px] font-semibold text-fg">Anthropic (Claude)</p>
                    <p className="mt-1 text-[12px]" style={{ color: "var(--text-3)" }}>Recommended. Best at reading real phone conversations.</p>
                </ChoiceCard>
                <ChoiceCard accent="#10A37F" selected={provider === "openai"} onClick={() => (setProvider("openai"), setModel(OPENAI_DEFAULT))}>
                    <p className="text-[13.5px] font-semibold text-fg">OpenAI</p>
                    <p className="mt-1 text-[12px]" style={{ color: "var(--text-3)" }}>Use it if you already pay for OpenAI.</p>
                </ChoiceCard>
            </div>

            <div className="grid gap-3 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
                <Field label={`${provider === "anthropic" ? "Anthropic" : "OpenAI"} API key`} hint={provider === "anthropic" ? "console.anthropic.com → Settings → API keys → Create key" : "platform.openai.com → API keys → Create new secret key"}>
                    <SecretInput value={key} onChange={setKey} placeholder={provider === "anthropic" ? "sk-ant-…" : "sk-…"} />
                </Field>
                <Field label="Model">
                    {provider === "anthropic" ? (
                        <Select value={model} onChange={(e) => setModel(e.target.value)} options={ANTHROPIC_MODELS} />
                    ) : (
                        <div className="space-y-2">
                            <Select value={model} onChange={(e) => setModel(e.target.value)} options={OPENAI_MODELS} />
                            {model === "custom" && <Input mono value={customModel} onChange={(e) => setCustomModel(e.target.value.trim())} placeholder="e.g. gpt-5.1" />}
                        </div>
                    )}
                </Field>
            </div>
            {(() => {
                const per = analysisCostPerCall(finalModel);
                return per === null ? (
                    <p className="text-[12px]" style={{ color: "var(--text-3)" }}>We don&apos;t have a price for this model; check your provider&apos;s pricing page.</p>
                ) : (
                    <div className="glass-inset rounded-xl px-3.5 py-2.5 text-[12.5px]" style={{ color: "var(--text-2)" }}>
                        <b className="text-fg">Rough cost with this model:</b> ~{usd(per)} per answered call · ~{usd(per * 1000)} per 1,000 answered calls. Voicemails and unanswered calls cost nothing.
                    </div>
                );
            })()}
            {!compact && (
                <CostEstimate
                    stage="ai"
                    aiModel={finalModel}
                    onPickModel={(m) => {
                        const p: Provider = m.startsWith("claude") ? "anthropic" : "openai";
                        setProvider(p);
                        setModel(m);
                    }}
                />
            )}
            <div className="flex flex-wrap items-center gap-2">
                <Button variant="primary" icon={ShieldCheck} loading={busy} disabled={key.trim().length < 10 || !finalModel} onClick={save}>
                    Verify &amp; connect
                </Button>
                <a className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-violet2 hover:underline" href={provider === "anthropic" ? "https://console.anthropic.com/settings/keys" : "https://platform.openai.com/api-keys"} target="_blank" rel="noreferrer">
                    Get a key <ExternalLink size={12} />
                </a>
            </div>
            <Callout tone="slate">We check the key with {provider === "anthropic" ? "Anthropic" : "OpenAI"} before saving it, then store it encrypted for this workspace only. You&apos;ll also need billing (a card with credits) on that account.</Callout>
        </div>
    );
}
