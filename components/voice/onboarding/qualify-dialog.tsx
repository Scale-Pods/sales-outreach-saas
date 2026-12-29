"use client";

import { useEffect, useState } from "react";
import { ArrowRight, FileText } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button, Callout, Field, Input, Select, toast } from "@/components/saas/ui";
import { setProfile, useVoiceProfile } from "@/lib/voice/use-profile";
import { DIRECTIONS, INDUSTRIES, MARKETS, STACKS, USE_CASES, VOLUMES, stackFor, type VoiceProfile, type VoiceStack } from "@/lib/voice/stack";
import { cn } from "@/lib/utils";
import { GUIDES } from "@/lib/voice/guides";

const OPEN_EVENT = "sp:voice-qualify";
/** Opens the questions again, so the answers (and the setup) can be changed. */
export const openQualify = () => window.dispatchEvent(new Event(OPEN_EVENT));

const EMPTY = { company: "", contactName: "", contactPhone: "", website: "", industry: "", market: "", useCase: "", volume: "", direction: "outbound" };
type Form = typeof EMPTY;

/**
 * The qualifying questions of the voice panel. A new workspace must answer them before setting
 * anything up; the answers build its customer profile and pick the calling setup. A workspace that
 * already connected its accounts is only invited to answer.
 */
export function VoiceQualification() {
    const { loaded, profile, existing, failed } = useVoiceProfile();
    const [asked, setAsked] = useState(false);
    useEffect(() => {
        const on = () => setAsked(true);
        window.addEventListener(OPEN_EVENT, on);
        return () => window.removeEventListener(OPEN_EVENT, on);
    }, []);
    const unanswered = loaded && !profile && !failed;
    const required = unanswered && !existing;
    const open = required || asked;

    return (
        <>
            {unanswered && existing && (
                <div className="mx-auto mb-4 flex max-w-6xl flex-wrap items-center justify-between gap-3">
                    <p className="text-[13px] text-fg-2">Tell us who you call, so we can check you are on the right calling setup.</p>
                    <Button size="sm" variant="secondary" onClick={() => setAsked(true)}>
                        Answer 8 questions
                    </Button>
                </div>
            )}
            {open && <QuestionsDialog key={profile?.completedAt ?? "new"} initial={profile} required={required} onClose={() => setAsked(false)} />}
        </>
    );
}

function QuestionsDialog({ initial, required, onClose }: { initial: VoiceProfile | null; required: boolean; onClose: () => void }) {
    const [f, setF] = useState<Form>(() => (initial ? (Object.fromEntries(Object.keys(EMPTY).map((k) => [k, String(initial[k as keyof VoiceProfile] ?? "")])) as Form) : EMPTY));
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const set = (k: keyof Form) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
    // the country only recommends a setup; the customer can pick any of the three
    const [picked, setPicked] = useState<VoiceStack | null>(() => (initial && initial.stack !== stackFor(initial.market) ? initial.stack : null));
    const recommended = f.market ? stackFor(f.market) : null;
    const chosen: VoiceStack | null = picked ?? recommended;
    const changing = !!initial && !!chosen && chosen !== initial.stack;
    const complete = (Object.keys(EMPTY) as (keyof Form)[]).every((k) => k === "website" || f[k].trim());

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
            const r = await fetch("/api/voice/profile", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...f, stack: chosen }) });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || "Could not save your answers");
            setProfile(d.profile);
            toast("Your voice setup is ready", { description: STACKS[(d.profile as VoiceProfile).stack].name });
            onClose();
        } catch (err) {
            setError((err as Error).message);
        } finally {
            setBusy(false);
        }
    };

    // a required form cannot be dismissed; the sidebar stays reachable to leave the voice pages
    const block = (e: { preventDefault: () => void }) => required && e.preventDefault();

    return (
        <Dialog open onOpenChange={(o) => !o && !required && onClose()}>
            <DialogContent hideClose={required} onEscapeKeyDown={block} onInteractOutside={block} data-guide-allow className="z-[60] max-w-2xl" overlayClassName="z-[60]" style={{ background: "rgb(var(--surface))" }}>
                <DialogHeader>
                    <DialogTitle>Tell us about your calls</DialogTitle>
                    <DialogDescription>We use this to create your profile and to recommend a phone and AI setup for your country. You choose the setup you want.</DialogDescription>
                </DialogHeader>
                <form onSubmit={submit} className="space-y-4">
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Field label="Company name" required>
                            <Input value={f.company} onChange={set("company")} maxLength={120} autoComplete="organization" />
                        </Field>
                        <Field label="Your name" required>
                            <Input value={f.contactName} onChange={set("contactName")} maxLength={120} autoComplete="name" />
                        </Field>
                        <Field label="Your phone number" required>
                            <Input value={f.contactPhone} onChange={set("contactPhone")} maxLength={24} placeholder="+971501234567" inputMode="tel" autoComplete="tel" />
                        </Field>
                        <Field label="Website">
                            <Input value={f.website} onChange={set("website")} maxLength={200} placeholder="yourcompany.com" autoComplete="url" />
                        </Field>
                        <Field label="Industry" required>
                            <Select value={f.industry} onChange={set("industry")} options={INDUSTRIES} aria-label="Industry" />
                        </Field>
                        <Field label="Country you will call" required>
                            <Select value={f.market} onChange={set("market")} options={MARKETS.map((m) => ({ value: m.value, label: m.label }))} aria-label="Country you will call" />
                        </Field>
                        <Field label="What the calls are for" required>
                            <Select value={f.useCase} onChange={set("useCase")} options={USE_CASES} aria-label="What the calls are for" />
                        </Field>
                        <Field label="Calls per month" required>
                            <Select value={f.volume} onChange={set("volume")} options={VOLUMES} aria-label="Calls per month" />
                        </Field>
                        <Field label="Call direction" required className="sm:col-span-2">
                            <Select value={f.direction} onChange={set("direction")} options={DIRECTIONS} aria-label="Call direction" />
                        </Field>
                    </div>

                    {recommended && chosen && (
                        <div className="space-y-2">
                            <p className="text-[13px] font-medium text-fg">Your calling setup</p>
                            <div className="grid gap-2 md:grid-cols-3" role="radiogroup" aria-label="Calling setup">
                                {(Object.keys(STACKS) as VoiceStack[]).map((k) => (
                                    <div key={k} className={cn("flex flex-col rounded-xl border transition-colors", chosen === k ? "border-brand bg-brand/10" : "border-line hover:bg-tint/[0.05]")}>
                                        <button type="button" role="radio" aria-checked={chosen === k} onClick={() => setPicked(k === recommended ? null : k)} className="flex-1 rounded-xl p-3 text-left">
                                            <span className="flex items-center justify-between gap-2">
                                                <span className="text-[13px] font-semibold text-fg">{STACKS[k].name}</span>
                                                {k === recommended && <span className="rounded-full bg-brand/15 px-2 py-0.5 text-[10.5px] font-semibold text-brand">Recommended</span>}
                                            </span>
                                            <span className="mt-1 block text-[12px] text-fg-3">{STACKS[k].why}</span>
                                            <span className="mt-1.5 block text-[11.5px] text-fg-3">Best for: {GUIDES[k].fit[0].toLowerCase()}.</span>
                                            {GUIDES[k].charges && (
                                                <span className="mt-1.5 block rounded-lg bg-amber-500/10 px-2 py-1.5 text-[11.5px] leading-snug text-fg-2">
                                                    Maqsam charges: {GUIDES[k].charges!.join("; ")}.
                                                </span>
                                            )}
                                        </button>
                                        <a href={GUIDES[k].pdf} target="_blank" rel="noopener noreferrer" className="mx-3 mb-3 inline-flex items-center gap-1.5 text-[12px] font-semibold text-brand hover:underline">
                                            <FileText size={12} /> Read the guide (PDF)
                                        </a>
                                    </div>
                                ))}
                            </div>
                            <p className="text-[12px] text-fg-3">
                                {chosen === recommended ? `Recommended for ${MARKETS.find((m) => m.value === f.market)?.label}.` : `You chose ${STACKS[chosen].name}. We recommend ${STACKS[recommended].name} for ${MARKETS.find((m) => m.value === f.market)?.label}, but you can use any setup.`}
                            </p>
                            {changing && <Callout tone="amber" title="Changing your setup">You will need to connect the new setup's accounts and deploy your agents again before launching campaigns. Agents and numbers already made stay in their own accounts.</Callout>}
                        </div>
                    )}
                    {error && <p className="text-[13px] text-danger">{error}</p>}
                    <div className="flex justify-end">
                        <Button type="submit" variant="primary" icon={ArrowRight} loading={busy} disabled={!complete}>
                            {required ? "Continue to setup" : "Save answers"}
                        </Button>
                    </div>
                </form>
            </DialogContent>
        </Dialog>
    );
}
