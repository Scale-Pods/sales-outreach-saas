"use client";

/**
 * One-time guided onboarding for new accounts.
 *
 *  - Shown only when /api/onboarding says status = "active" (new sign-ups). Existing accounts,
 *    developer "view as" sessions and anyone who finished / skipped never see it again.
 *  - Walks the user page by page (what each page is for), then through the real setup:
 *    Vapi account + billing -> Vapi key -> Twilio account + billing -> Twilio keys -> phone number
 *    -> agent from a template -> deploy + test call -> first campaign.
 *  - Setup steps check the workspace's real state (saved keys, numbers, agents, campaigns), so
 *    "Next" unlocks once the step is actually done.
 *  - Pages not reached yet stay locked in the sidebar until the tour ends or is skipped.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { LifeBuoy, ArrowLeft, ArrowRight, Check, CheckCircle2, ChevronDown, ChevronUp, Circle, ExternalLink, Loader2, PartyPopper, Sparkles, X } from "lucide-react";
import { Checkbox, toast } from "@/components/saas/ui";
import { openHelp } from "@/components/help/help-center";
import { setGuideStep, useSetupFlags } from "@/lib/voice/guide-bus";
import type { SetupFlags } from "@/lib/voice/guide-bus";

/** null = could not be detected from the provider's API */
type Live = { aiKey: boolean; vapi: boolean; twilio: boolean; numbers: number; agents: number; deployed: number; campaigns: number; vapiCard: boolean | null; vapiAutoReload: boolean | null; twilioUpgraded: boolean | null };
type Step = {
    id: string;
    phase: "Welcome" | "Tour" | "Setup" | "Launch";
    href: string;
    hash?: string;
    /** sidebar item to point at */
    nav?: string;
    title: string;
    lines: string[];
    links?: { label: string; href: string }[];
    /** done when this returns true (Next unlocks) */
    check?: (l: Live) => boolean;
    checkLabel?: string;
    /** several detected conditions, all must be true (null = not detectable → user confirms) */
    checks?: { label: string; ok: (l: Live) => boolean | null }[];
    /** highlighted instruction box */
    callout?: { title: string; body: string };
    /** the user confirms it themselves (things no API can tell us, e.g. a card on Vapi) */
    confirm?: string;
    /** where that confirmation is saved (workspace setting shared with Agent studio) */
    flag?: keyof SetupFlags;
    /** "Skip this step" allowed */
    optional?: boolean;
    modal?: boolean;
};

const STUDIO = "/dashboard/voice/setup";

export const STEPS: Step[] = [
    {
        id: "welcome",
        phase: "Welcome",
        href: "/dashboard",
        modal: true,
        title: "Welcome to ScalePods",
        lines: [
            "In about 15 minutes you'll have an AI voice agent calling your leads, with every call recorded, transcribed and sorted by outcome.",
            "I'll show you what each page is for, then set everything up with you step by step.",
        ],
    },
    {
        id: "dashboard",
        phase: "Tour",
        href: "/dashboard",
        nav: "/dashboard",
        title: "Your dashboard",
        lines: ["This is home: your setup checklist and your calls at a glance (connected calls, voicemails, positive leads, minutes and cost).", "Come back here any time to see how your AI caller is doing."],
    },
    {
        id: "leads",
        phase: "Tour",
        href: "/dashboard/leads",
        nav: "/dashboard/leads",
        title: "Leads",
        lines: ["All your contacts live here, with their status after each call (Interested, Meeting booked, Voicemail…).", "You upload new leads inside a campaign, so you don't need to do anything on this page yet."],
    },
    {
        id: "voice",
        phase: "Tour",
        href: "/dashboard/voice",
        nav: "/dashboard/voice",
        title: "Voice overview",
        lines: ["The voice control room: live calls right now, today's calls, answer rate and positive outcomes.", "Once your campaign runs, this is where you watch it."],
    },
    {
        id: "studio",
        phase: "Tour",
        href: STUDIO,
        nav: STUDIO,
        title: "Agent studio",
        lines: [
            "Everything for your AI caller is built here: connecting Vapi and Twilio, phone numbers, and your agents.",
            "There are 20 ready-made agents (sales, real estate, HR, clinics, collections…). Pick one and it comes with a full script, voice, voicemail handling and call analysis.",
        ],
    },
    {
        id: "campaigns",
        phase: "Tour",
        href: "/dashboard/voice/campaigns",
        nav: "/dashboard/voice/campaigns",
        title: "Campaigns",
        lines: ["A campaign is a list of leads + an agent + a phone number + when to call (days, hours, retries).", "Press Launch and calls go out by themselves, up to 4 at the same time."],
    },
    {
        id: "logs",
        phase: "Tour",
        href: "/dashboard/voice/logs",
        nav: "/dashboard/voice/logs",
        title: "Call logs",
        lines: ["Every call with its recording, transcript, summary, sentiment and the lead status the AI picked.", "Voicemails, gatekeepers and AI call screeners are detected and labelled for you."],
    },
    {
        id: "analytics",
        phase: "Tour",
        href: "/dashboard/voice/analytics",
        nav: "/dashboard/voice/analytics",
        title: "Analytics",
        lines: ["Charts for your calls: outcomes, answer rate, best hours to call and cost per positive lead."],
    },
    {
        id: "credentials",
        phase: "Tour",
        href: "/dashboard/credentials",
        nav: "/dashboard/credentials",
        title: "Credentials",
        lines: ["Your connected accounts. Keys are stored encrypted for your workspace only, and you can disconnect them here.", "That's the tour. Now let's set up your first AI agent together."],
    },
    {
        id: "vapi-account",
        phase: "Setup",
        href: STUDIO,
        hash: "setup",
        nav: STUDIO,
        title: "1. Create your Vapi account",
        lines: [
            "Vapi is the AI voice engine your agent runs on. You pay Vapi directly for call minutes (roughly $0.05 to $0.15 per minute).",
            "Sign up for free. We'll add the card in step 3, once your account is connected.",
        ],
        links: [{ label: "Sign up on Vapi", href: "https://dashboard.vapi.ai" }],
        check: (l) => l.vapi,
        confirm: "I've created my Vapi account",
        flag: "accountCreated",
    },
    {
        id: "vapi-key",
        phase: "Setup",
        href: STUDIO,
        hash: "setup",
        nav: STUDIO,
        title: "2. Connect your Vapi private key",
        lines: [
            "In Vapi, open Organization → API Keys and copy the Private key (not the public one).",
            "Paste it into “Connect your Vapi private API key” on this page and press Connect.",
        ],
        links: [{ label: "Open Vapi API keys", href: "https://dashboard.vapi.ai/org/api-keys" }],
        check: (l) => l.vapi,
        checkLabel: "Vapi connected",
    },
    {
        id: "vapi-billing",
        phase: "Setup",
        href: STUDIO,
        hash: "setup",
        nav: STUDIO,
        title: "3. Add a card on Vapi and turn on auto-recharge",
        lines: ["In Vapi open Billing, add your card and buy some credits ($10 is plenty to start)."],
        callout: {
            title: "Important: turn on auto-recharge",
            body: "On the same Billing page enable Auto-reload: when the balance drops below $5, recharge $10. Without it, calls stop the moment your credits run out.",
        },
        links: [{ label: "Open Vapi billing", href: "https://dashboard.vapi.ai/org/billing" }],
        confirm: "I've added my card and turned on auto-recharge ($5 → $10)",
        flag: "billingConfirmed",
    },
    {
        id: "twilio-account",
        phase: "Setup",
        href: STUDIO,
        hash: "setup",
        nav: STUDIO,
        title: "4. Create your Twilio account",
        lines: ["Twilio gives you the phone number your agent calls from. Sign up for free; you'll add a card in step 6."],
        links: [{ label: "Sign up on Twilio", href: "https://www.twilio.com/try-twilio" }],
        check: (l) => l.twilio,
        confirm: "I've created my Twilio account",
        flag: "twilioCreated",
    },
    {
        id: "twilio-key",
        phase: "Setup",
        href: STUDIO,
        hash: "setup",
        nav: STUDIO,
        title: "5. Connect Twilio",
        lines: ["On the Twilio Console home page, copy the Account SID and the Auth Token.", "Paste both into “Connect Twilio” on this page."],
        links: [{ label: "Open Twilio Console", href: "https://console.twilio.com" }],
        check: (l) => l.twilio,
        checkLabel: "Twilio connected",
    },
    {
        id: "twilio-billing",
        phase: "Setup",
        href: STUDIO,
        hash: "setup",
        nav: STUDIO,
        title: "6. Upgrade Twilio (add a card)",
        lines: ["A free Twilio trial can only call numbers you verify. Upgrade the account by adding a card so your agent can call real leads."],
        callout: {
            title: "Recommended: auto-recharge on Twilio too",
            body: "In Twilio Billing turn on Auto-recharge (for example: when the balance falls below $5, add $10) so your number never stops working.",
        },
        links: [
            { label: "Upgrade Twilio", href: "https://console.twilio.com/us1/billing/manage-billing/upgrade" },
            { label: "Twilio billing", href: "https://console.twilio.com/us1/billing/manage-billing/billing-overview" },
        ],
        checks: [{ label: "Twilio account upgraded (card added)", ok: (l) => l.twilioUpgraded }],
        confirm: "I've added my card on Twilio",
        flag: "twilioBillingConfirmed",
    },
    {
        id: "number",
        phase: "Setup",
        href: STUDIO,
        hash: "setup",
        nav: STUDIO,
        title: "7. Get a phone number",
        lines: [
            "Under “Connect your phone number to Vapi”, buy a number in any country (US local ≈ $1.15/month; prices vary by country) or import one you already own.",
            "We add it to Vapi for you, so it's ready to call from.",
        ],
        check: (l) => l.numbers > 0,
        checkLabel: "Phone number connected to Vapi",
    },
    {
        id: "ai-key",
        phase: "Setup",
        href: STUDIO,
        hash: "setup",
        nav: STUDIO,
        title: "8. Connect your AI key for call analysis",
        lines: [
            "After every call an AI reads the transcript and decides the lead stage, the sentiment and writes the short note you see in Call logs. It also decides who gets an alert e-mail.",
            "Add your own Anthropic (recommended) or OpenAI key so this runs on your account: usually $0.01–0.05 per answered call; voicemails and unanswered calls cost nothing.",
        ],
        callout: { title: "Where to get the key", body: "Anthropic: console.anthropic.com → Settings → API keys (add billing under Plans & Billing). OpenAI: platform.openai.com → API keys. Paste it in “Connect your AI key” on this page; we test it before saving." },
        links: [
            { label: "Anthropic API keys", href: "https://console.anthropic.com/settings/keys" },
            { label: "OpenAI API keys", href: "https://platform.openai.com/api-keys" },
        ],
        check: (l) => l.aiKey,
        checkLabel: "AI key connected",
    },
    {
        id: "template",
        phase: "Setup",
        href: STUDIO,
        hash: "templates",
        nav: STUDIO,
        title: "9. Pick your agent template",
        lines: [
            "Choose the template closest to your business and press “Use template”.",
            "It comes with a full script, voice, gatekeeper and voicemail handling, and the matching call-analysis statuses.",
        ],
        check: (l) => l.agents > 0,
        checkLabel: "Agent created",
    },
    {
        id: "deploy",
        phase: "Setup",
        href: STUDIO,
        hash: "agents",
        nav: STUDIO,
        title: "10. Make it yours and deploy",
        lines: [
            "Go through the builder steps: put in your company name, read the script, choose a voice, add your website to the knowledge base, and pick your phone number.",
            "Then press “Deploy to Vapi” on the last step. This creates the agent in your Vapi account, and the guide moves on by itself.",
        ],
        check: (l) => l.deployed > 0,
        checkLabel: "Agent deployed to Vapi",
    },
    {
        id: "test",
        phase: "Setup",
        href: STUDIO,
        hash: "agents",
        nav: STUDIO,
        title: "11. Call yourself",
        lines: [
            "In the builder's last step (Deploy & test) type your own mobile number and press “Call me”. Listen to how it sounds and tweak the script or voice if you like.",
            "When you're happy, press the green “Finish” button in the builder. The guide moves on by itself.",
        ],
        confirm: "I placed a test call",
        flag: "testCallPlaced",
        optional: true,
    },
    {
        id: "campaign",
        phase: "Launch",
        href: "/dashboard/voice/campaigns",
        nav: "/dashboard/voice/campaigns",
        title: "12. Create your first campaign",
        lines: [
            "Press New campaign. Download the CSV template, fill in your leads and upload it.",
            "Pick your agent and phone number, choose calling days and hours, then Launch.",
        ],
        check: (l) => l.campaigns > 0,
        checkLabel: "Campaign created",
    },
    {
        id: "results",
        phase: "Launch",
        href: "/dashboard/voice/logs",
        nav: "/dashboard/voice/logs",
        title: "13. Watch the results",
        lines: ["As calls finish they appear here with the recording, transcript and lead status. Positive leads are flagged so you can follow up fast."],
    },
    {
        id: "done",
        phase: "Launch",
        href: "/dashboard/voice",
        modal: true,
        title: "You're all set!",
        lines: ["Your workspace is ready. Every page is unlocked now. You can find help any time under Help & support."],
    },
];

/** Pages that never lock. */
const ALWAYS_OPEN = ["/dashboard/support"];

type Ctx = {
    active: boolean;
    highlight: string | null;
    isLocked: (href: string) => boolean;
};
const OnboardingCtx = createContext<Ctx>({ active: false, highlight: null, isLocked: () => false });
export const useOnboarding = () => useContext(OnboardingCtx);

const save = (body: Record<string, unknown>) =>
    fetch("/api/onboarding", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => undefined);

const pathMatches = (pathname: string, href: string) => pathname === href || (href !== "/dashboard" && pathname.startsWith(href + "/"));

export function OnboardingProvider({ children }: { children: ReactNode }) {
    const [state, setState] = useState<{ active: boolean; step: number; maxStep: number; name: string } | null>(null);
    useEffect(() => {
        fetch("/api/onboarding", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => setState(d?.show ? { active: true, step: Math.min(d.step ?? 0, STEPS.length - 1), maxStep: d.maxStep ?? d.step ?? 0, name: d.name ?? "" } : { active: false, step: 0, maxStep: 0, name: "" }))
            .catch(() => setState({ active: false, step: 0, maxStep: 0, name: "" }));
    }, []);

    const active = !!state?.active;
    const step = state ? STEPS[state.step] : null;

    const unlocked = useMemo(() => {
        if (!state) return new Set<string>();
        const s = new Set<string>(ALWAYS_OPEN);
        STEPS.slice(0, Math.max(state.step, state.maxStep) + 1).forEach((x) => s.add(x.href));
        return s;
    }, [state]);

    const isLocked = useCallback((href: string) => active && ![...unlocked].some((u) => pathMatches(href, u) || href === u), [active, unlocked]);

    const ctx = useMemo<Ctx>(() => ({ active, highlight: active && step ? step.nav ?? null : null, isLocked }), [active, step, isLocked]);

    return (
        <OnboardingCtx.Provider value={ctx}>
            {children}
            {active && state && <Coach state={state} setState={setState} unlocked={unlocked} />}
        </OnboardingCtx.Provider>
    );
}

/** Real setup progress for the workspace — read on the server from Supabase, Vapi and Twilio (polled while a setup step is open). */
const EMPTY: Live = { aiKey: false, vapi: false, twilio: false, numbers: 0, agents: 0, deployed: 0, campaigns: 0, vapiCard: null, vapiAutoReload: null, twilioUpgraded: null };
function useLive(enabled: boolean) {
    const [live, setLive] = useState<Live>(EMPTY);
    const [checking, setChecking] = useState(false);
    const [ready, setReady] = useState(false);
    const refresh = useCallback(async () => {
        setChecking(true);
        const d = await fetch("/api/voice/setup-status", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null);
        if (d) {
            const b = d.vapi?.billing;
            const ar = b?.autoReload;
            setLive({
                aiKey: !!d.aiKey,
                vapi: !!d.vapi?.connected,
                twilio: !!d.twilio?.connected,
                numbers: d.numbers ?? 0,
                agents: d.agents ?? 0,
                deployed: d.deployed ?? 0,
                campaigns: d.campaigns ?? 0,
                vapiCard: b?.known ? !!b.hasCard : null,
                vapiAutoReload: ar && ar.threshold !== null && ar.amount !== null ? ar.threshold >= 5 && ar.amount >= 10 : null,
                twilioUpgraded: typeof d.twilio?.upgraded === "boolean" ? d.twilio.upgraded : null,
            });
            setReady(true);
        }
        setChecking(false);
    }, []);
    useEffect(() => {
        if (!enabled) return;
        refresh();
        const t = setInterval(refresh, 6000);
        const onCreds = () => refresh();
        window.addEventListener("sp:server-creds", onCreds);
        return () => {
            clearInterval(t);
            window.removeEventListener("sp:server-creds", onCreds);
        };
    }, [enabled, refresh]);
    return { live, checking, ready };
}

function Coach({
    state,
    setState,
    unlocked,
}: {
    state: { active: boolean; step: number; maxStep: number; name: string };
    setState: (s: { active: boolean; step: number; maxStep: number; name: string }) => void;
    unlocked: Set<string>;
}) {
    const router = useRouter();
    const pathname = usePathname();
    const idx = state.step;
    const step = STEPS[idx];
    const isTask = !!(step.check || step.checks || step.confirm);
    const { live, checking, ready } = useLive(isTask);
    const [flags, patchFlags] = useSetupFlags();
    const confirmed = step.flag ? !!flags[step.flag] : false;
    const setConfirmed = (v: boolean) => step.flag && patchFlags({ [step.flag]: v } as Partial<SetupFlags>);
    const [minimised, setMinimised] = useState(false);
    const [askSkip, setAskSkip] = useState(false);
    const [closing, setClosing] = useState(false);

    const results = (step.checks ?? []).map((c) => c.ok(live));
    const done = step.check ? step.check(live) : step.checks ? results.every((r) => r === true) : false;
    const canNext = !isTask || done || (!!step.confirm && confirmed);

    // tell the page which step the guide is on (Agent studio opens the matching card)
    useEffect(() => {
        setGuideStep(step.id);
    }, [step.id]);
    useEffect(() => () => setGuideStep(null), []);
    useEffect(() => {
        const onFinished = () => {
            if (step.id === "test" || (step.id === "deploy" && done)) go(STEPS.findIndex((x) => x.id === "test") + (step.id === "test" ? 1 : 0) || idx + 1);
        };
        window.addEventListener("sp:agent-finished", onFinished);
        return () => window.removeEventListener("sp:agent-finished", onFinished);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [step.id, done, idx]);

    // steps the app can detect move on by themselves, so there is never a second "Next" to hunt for
    const wasDone = useRef(done);
    useEffect(() => {
        if (step.check && done && !wasDone.current) {
            const t = setTimeout(() => go(idx + 1), 1400);
            wasDone.current = done;
            return () => clearTimeout(t);
        }
        wasDone.current = done;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [done, step.id]);
    useEffect(() => {
        wasDone.current = step.check ? step.check(live) : false;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [step.id]);

    // keep the user on the page the current step is about
    const target = step.href + (step.hash ? `#${step.hash}` : "");
    const lastTarget = useRef("");
    useEffect(() => {
        if (lastTarget.current === target) return;
        lastTarget.current = target;
        if (pathname !== step.href) router.push(target);
        else if (step.hash && window.location.hash !== `#${step.hash}`) {
            window.location.hash = step.hash;
        }
        setMinimised(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [target]);
    useEffect(() => {
        // a locked page typed into the address bar → back to the current step
        if (![...unlocked].some((u) => pathMatches(pathname, u))) router.replace(target);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pathname]);

    const go = (i: number) => {
        const n = Math.max(0, Math.min(STEPS.length - 1, i));
        const next = { ...state, step: n, maxStep: Math.max(state.maxStep, n) };
        setState(next);
        save({ step: n });
    };
    const finish = async (status: "done" | "skipped") => {
        setClosing(true);
        await save({ status, step: idx });
        setState({ ...state, active: false });
        toast(status === "done" ? "Setup complete" : "Tutorial skipped", { description: "Every page is unlocked now." });
    };

    const tourSteps = STEPS.filter((s) => !s.modal);
    const pos = tourSteps.indexOf(step) + 1;
    const pct = Math.round((Math.max(0, pos) / tourSteps.length) * 100);

    if (step.modal) {
        const welcome = step.id === "welcome";
        return (
            <div className="fixed inset-0 z-[300] flex items-center justify-center p-4" style={{ background: "rgba(3,5,10,0.72)", backdropFilter: "blur(6px)" }}>
                <div className="glass w-full max-w-[520px] rounded-3xl p-7" style={{ boxShadow: "0 30px 80px rgba(0,0,0,0.55), inset 0 0 0 1px rgba(167,139,250,0.25)" }}>
                    <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl" style={{ background: "linear-gradient(135deg,#8B5CF6,#3B82F6)" }}>
                        {welcome ? <Sparkles size={22} className="text-white" /> : <PartyPopper size={22} className="text-white" />}
                    </div>
                    <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-white">
                        {welcome && state.name ? `Welcome, ${state.name.split(" ")[0]}!` : step.title}
                    </h2>
                    {step.lines.map((l) => (
                        <p key={l} className="mt-2 text-[14px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                            {l}
                        </p>
                    ))}
                    {welcome && (
                        <ol className="mt-5 space-y-2">
                            {[
                                ["Quick tour", "what every page is for", "2 min"],
                                ["Connect Vapi + Twilio", "accounts, billing and keys", "6 min"],
                                ["Build your agent", "from a ready template, then a test call", "5 min"],
                                ["Launch a campaign", "upload leads and start calling", "2 min"],
                            ].map(([t, d, m], i) => (
                                <li key={t} className="glass-inset flex items-center gap-3 rounded-xl px-3.5 py-2.5">
                                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11.5px] font-bold text-white" style={{ background: "rgba(139,92,246,0.35)" }}>
                                        {i + 1}
                                    </span>
                                    <span className="flex-1 text-[13px] text-white">
                                        <b className="font-semibold">{t}</b> <span style={{ color: "var(--text-3, rgba(255,255,255,0.5))" }}>— {d}</span>
                                    </span>
                                    <span className="text-[11.5px] text-white/40">{m}</span>
                                </li>
                            ))}
                        </ol>
                    )}
                    <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
                        {welcome ? (
                            <>
                                <button type="button" disabled={closing} onClick={() => finish("skipped")} className="text-[12.5px] font-medium text-white/45 hover:text-white/80">
                                    Skip tutorial — I'll explore on my own
                                </button>
                                <button type="button" onClick={() => go(idx + 1)} className="sp-btn sp-btn-primary">
                                    Start the guided setup <ArrowRight size={15} />
                                </button>
                            </>
                        ) : (
                            <>
                                <button type="button" onClick={() => go(idx - 1)} className="sp-btn sp-btn-ghost">
                                    <ArrowLeft size={15} /> Back
                                </button>
                                <button type="button" disabled={closing} onClick={() => finish("done")} className="sp-btn sp-btn-primary">
                                    {closing ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />} Finish
                                </button>
                            </>
                        )}
                    </div>
                </div>
            </div>
        );
    }

    const phaseColor = step.phase === "Tour" ? "#60A5FA" : step.phase === "Setup" ? "#A78BFA" : "#34D399";

    return (
        <div
            className="fixed bottom-4 left-4 right-4 z-[300] sm:bottom-auto sm:left-auto sm:right-6 sm:top-[76px] sm:w-[380px]"
            role="dialog"
            aria-label="Setup guide"
            style={{ filter: "drop-shadow(0 24px 50px rgba(0,0,0,0.55))" }}
        >
            <div className="glass overflow-hidden rounded-2xl" style={{ boxShadow: "inset 0 0 0 1px rgba(167,139,250,0.3)", background: "rgba(13,15,23,0.96)" }}>
                {/* header */}
                <div className="flex items-center gap-2.5 border-b px-4 py-3" style={{ borderColor: "var(--line)" }}>
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full" style={{ background: "linear-gradient(135deg,#8B5CF6,#3B82F6)" }}>
                        <Sparkles size={15} className="text-white" />
                    </span>
                    <div className="min-w-0 flex-1 leading-tight">
                        <p className="text-[12.5px] font-semibold text-white">Setup guide</p>
                        <p className="text-[11px]" style={{ color: phaseColor }}>
                            {step.phase} · step {pos} of {tourSteps.length}
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={() => openHelp({ tab: "chat" })}
                        className="flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-semibold text-[#C4B5FD] hover:bg-white/[0.06]"
                        title="Ask the assistant or contact support"
                    >
                        <LifeBuoy size={13} /> Need help?
                    </button>
                    <button type="button" onClick={() => setMinimised((m) => !m)} aria-label={minimised ? "Expand guide" : "Minimise guide"} className="flex h-7 w-7 items-center justify-center rounded-md text-white/50 hover:bg-white/[0.06] hover:text-white">
                        {minimised ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                    </button>
                    <button type="button" onClick={() => setAskSkip(true)} aria-label="Skip tutorial" title="Skip tutorial" className="flex h-7 w-7 items-center justify-center rounded-md text-white/50 hover:bg-white/[0.06] hover:text-white">
                        <X size={15} />
                    </button>
                </div>
                <div className="h-1 bg-white/[0.06]">
                    <div className="h-full transition-all duration-500" style={{ width: `${pct}%`, background: "linear-gradient(90deg,#8B5CF6,#3B82F6,#14B8A6)" }} />
                </div>

                {!minimised && (
                    <div className="max-h-[60vh] overflow-y-auto px-4 pb-4 pt-3.5">
                        {askSkip ? (
                            <div className="py-1">
                                <p className="text-[14px] font-semibold text-white">Skip the tutorial?</p>
                                <p className="mt-1 text-[13px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                                    Every page unlocks and the guide won't show again. You can still set everything up on your own from Agent studio.
                                </p>
                                <div className="mt-4 flex justify-end gap-2">
                                    <button type="button" onClick={() => setAskSkip(false)} className="sp-btn sp-btn-ghost sp-btn-sm">
                                        Keep going
                                    </button>
                                    <button type="button" disabled={closing} onClick={() => finish("skipped")} className="sp-btn sp-btn-danger sp-btn-sm">
                                        {closing && <Loader2 size={13} className="animate-spin" />} Yes, skip tutorial
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <>
                                <p className="text-[15px] font-semibold tracking-[-0.01em] text-white">{step.title}</p>
                                <div className="mt-2.5 space-y-2">
                                    {step.lines.map((l) => (
                                        <div key={l} className="rounded-2xl rounded-tl-md px-3.5 py-2.5 text-[13px] leading-relaxed text-white/85" style={{ background: "rgba(139,92,246,0.10)", border: "1px solid rgba(139,92,246,0.18)" }}>
                                            {l}
                                        </div>
                                    ))}
                                </div>
                                {step.links && (
                                    <div className="mt-3 flex flex-wrap gap-2">
                                        {step.links.map((k) => (
                                            <a key={k.href} href={k.href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] font-semibold text-[#C4B5FD] hover:bg-white/[0.06]" style={{ border: "1px solid rgba(167,139,250,0.3)" }}>
                                                {k.label} <ExternalLink size={12} />
                                            </a>
                                        ))}
                                    </div>
                                )}
                                {step.callout && (
                                    <div className="mt-3 rounded-xl px-3.5 py-3" style={{ background: "rgba(245,158,11,0.10)", border: "1px solid rgba(245,158,11,0.45)", boxShadow: "0 0 18px rgba(245,158,11,0.12)" }}>
                                        <p className="text-[12.5px] font-bold text-[#FCD34D]">⚡ {step.callout.title}</p>
                                        <p className="mt-1 text-[12.5px] leading-relaxed text-white/85">{step.callout.body}</p>
                                    </div>
                                )}
                                {isTask && (
                                    <div className="mt-3 space-y-2">
                                        {(step.checks ?? []).map((c, i) => {
                                            const r = results[i];
                                            if (r === null && ready) return null; // not detectable: the confirm box below is enough
                                            return (
                                                <div key={c.label} className="glass-inset flex items-center gap-2 rounded-xl px-3 py-2 text-[12.5px]">
                                                    {r === true ? <CheckCircle2 size={15} className="text-[#34D399]" /> : !ready || checking ? <Loader2 size={15} className="animate-spin text-white/40" /> : <Circle size={15} className="text-white/30" />}
                                                    <span className={r === true ? "font-semibold text-[#6EE7B7]" : "text-white/60"}>
                                                        {c.label}
                                                        {r === false && " — not yet"}
                                                    </span>
                                                </div>
                                            );
                                        })}
                                        {step.check && step.checkLabel && (
                                            <div className="glass-inset flex items-center gap-2 rounded-xl px-3 py-2 text-[12.5px]">
                                                {done ? <CheckCircle2 size={15} className="text-[#34D399]" /> : !ready || checking ? <Loader2 size={15} className="animate-spin text-white/40" /> : <Circle size={15} className="text-white/30" />}
                                                <span className={done ? "font-semibold text-[#6EE7B7]" : "text-white/60"}>{done ? step.checkLabel : `Waiting: ${step.checkLabel.toLowerCase()}`}</span>
                                            </div>
                                        )}
                                        {step.confirm && !done && (
                                            <div className="glass-inset rounded-xl px-3 py-2.5" style={confirmed ? { boxShadow: "inset 0 0 0 1px rgba(52,211,153,0.45)" } : undefined}>
                                                <Checkbox checked={confirmed} onChange={(v) => setConfirmed(v)} label={step.confirm} />
                                            </div>
                                        )}
                                    </div>
                                )}
                                <div className="mt-4 flex items-center gap-2">
                                    {idx > 1 && (
                                        <button type="button" onClick={() => go(idx - 1)} className="sp-btn sp-btn-ghost sp-btn-sm">
                                            <ArrowLeft size={14} /> Back
                                        </button>
                                    )}
                                    <div className="flex-1" />
                                    {step.optional && !canNext && (
                                        <button type="button" onClick={() => go(idx + 1)} className="text-[12px] font-medium text-white/45 hover:text-white/80">
                                            Skip this step
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        disabled={!canNext}
                                        onClick={() => go(idx + 1)}
                                        title={canNext ? undefined : "Finish this step first"}
                                        className="sp-btn sp-btn-primary sp-btn-sm disabled:cursor-not-allowed disabled:opacity-40"
                                    >
                                        Next <ArrowRight size={14} />
                                    </button>
                                </div>
                                {!canNext && (
                                    <p className="mt-2 flex items-center justify-between text-[11px] text-white/35">
                                        <button type="button" className="font-semibold text-[#C4B5FD] hover:underline" onClick={() => openHelp({ tab: "ticket", subject: `Stuck on setup: ${step.title}` })}>
                                            Stuck? Contact support
                                        </button>
                                        <span>Next unlocks when this step is done.</span>
                                    </p>
                                )}
                            </>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
