import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { FaEnvelope, FaPhoneAlt, FaWhatsapp } from "react-icons/fa";
import {
    Activity,
    ArrowRight,
    ArrowUpRight,
    BookOpen,
    Check,
    Clock,
    GitBranch,
    KeyRound,
    LifeBuoy,
    Rocket,
    Sparkles,
    Terminal,
    Webhook,
    Workflow,
} from "lucide-react";
import { PublicShell } from "@/components/marketing/public-shell";

const BLUE = "#0066FF";
const GREEN = "#00C48C";

const CONTENTS = [
    { id: "overview", label: "Overview" },
    { id: "quickstart", label: "Quickstart" },
    { id: "channels", label: "Channel setup" },
    { id: "automation", label: "Automation concepts" },
    { id: "api", label: "API & webhooks" },
    { id: "help", label: "Need help?" },
];

const QUICKSTART = [
    {
        title: "Create your workspace",
        body: "Sign in from the home page and name your workspace. Invite teammates from Settings so everyone works from the same leads, sequences and inbox.",
    },
    {
        title: "Connect your first channel",
        body: "Start with an email mailbox, then add WhatsApp or a voice agent when you are ready. Settings → Channels shows connection health and sending limits.",
    },
    {
        title: "Bring in your leads",
        body: "Import a CSV with name, email and company fields, or add contacts one by one. Every lead gets a profile with its full conversation history.",
    },
    {
        title: "Build a sequence",
        body: "Add steps with delays, personalisation tokens and a clear goal. A simple first sequence is: email → wait two days → WhatsApp → wait → AI follow-up call.",
    },
    {
        title: "Launch and review",
        body: "Enroll your leads, watch replies land in the shared inbox, and use the analytics views to see opens, replies, bookings and channel performance.",
    },
];

const CHANNELS: { icon: any; color: string; name: string; steps: string[]; note: string }[] = [
    {
        icon: FaEnvelope,
        color: BLUE,
        name: "Email",
        steps: [
            "Connect Google Workspace or any SMTP mailbox in Settings → Channels.",
            "Verify your sending domain with SPF, DKIM and DMARC records.",
            "Let the mailbox warm up before sending at full volume.",
            "Set a daily send limit that matches your domain reputation.",
        ],
        note: "Opens, clicks and replies are tracked automatically and written back to the lead profile.",
    },
    {
        icon: FaWhatsapp,
        color: GREEN,
        name: "WhatsApp",
        steps: [
            "Link a verified Meta Business account through the Cloud API.",
            "Submit message templates for approval before broadcasting.",
            "Import only opted-in contacts with a valid international number.",
            "Reply to conversations from the unified inbox within the 24-hour window.",
        ],
        note: "Broadcasts are best used for warm leads; every reply opens a normal two-way conversation.",
    },
    {
        icon: FaPhoneAlt,
        color: "#38BDF8",
        name: "Voice",
        steps: [
            "Create an AI agent in Settings → Voice and choose its goal.",
            "Attach a phone number and a short script with qualifying questions.",
            "Add a booking link so the agent can schedule meetings live.",
            "Review call logs and transcripts from Voice → Logs.",
        ],
        note: "Voice agents use Vapi under the hood, so calls, transcripts and outcomes sync to the lead record.",
    },
];

const CONCEPTS: { icon: LucideIcon; title: string; body: string }[] = [
    {
        icon: Workflow,
        title: "Sequences",
        body: "An ordered set of touches across channels. Each step has a delay, a message and a condition that decides whether to continue.",
    },
    {
        icon: GitBranch,
        title: "Triggers & conditions",
        body: "Start a sequence when a lead is imported, a form is submitted or a deal changes stage. Branch on replies, tags or custom fields.",
    },
    {
        icon: Clock,
        title: "Smart timing",
        body: "Delays respect business hours and local time zones so follow-ups land when a prospect is actually at their desk.",
    },
    {
        icon: Sparkles,
        title: "AI follow-ups",
        body: "Summarise a conversation, draft the next message or let an agent place a call when a lead goes quiet for too long.",
    },
];

function SectionTitle({ id, eyebrow, icon: Icon, title, intro }: { id: string; eyebrow: string; icon: any; title: string; intro: string }) {
    return (
        <div id={id} className="scroll-mt-24">
            <div className="mb-3 inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: GREEN }}>
                <Icon size={13} /> {eyebrow}
            </div>
            <h2 className="text-[26px] font-semibold tracking-[-0.035em] sm:text-[30px]">{title}</h2>
            <p className="mt-2 max-w-2xl text-[14px] leading-relaxed" style={{ color: "rgba(235,238,245,0.50)" }}>{intro}</p>
        </div>
    );
}

export default function DocsPage() {
    return (
        <PublicShell>
        <div className="mx-auto max-w-7xl px-4 pb-24 pt-14 sm:px-6 sm:pt-16">
            {/* Header */}
            <div className="max-w-3xl">
                <div
                    className="mb-5 inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.12em]"
                    style={{ color: "#8FC5FF", background: "rgba(0,102,255,0.10)", border: "1px solid rgba(0,102,255,0.22)" }}
                >
                    <BookOpen size={13} /> Documentation
                </div>
                <h1 className="text-[34px] font-semibold leading-[1.1] tracking-[-0.04em] sm:text-[46px]">
                    Get started with <span style={{ color: BLUE }}>ScalePods Sales OS</span>
                </h1>
                <p className="mt-4 text-[15px] leading-relaxed" style={{ color: "rgba(235,238,245,0.52)" }}>
                    Everything you need to connect channels, launch your first sequence and keep every conversation moving in one workspace.
                </p>
                <div className="mt-6 flex flex-wrap gap-3">
                    <Link
                        href="/#login-form"
                        className="inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-[13px] font-semibold text-white transition-all hover:opacity-90 active:scale-[0.98]"
                        style={{ background: BLUE, boxShadow: "0 6px 22px rgba(0,102,255,0.28)" }}
                    >
                        Open your workspace <ArrowRight size={15} />
                    </Link>
                    <Link
                        href="/dashboard/status"
                        className="inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-[13px] font-medium text-white/80 transition-colors hover:bg-white/[0.06] hover:text-white"
                        style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.10)" }}
                    >
                        <Activity size={15} /> System status
                    </Link>
                </div>
            </div>

            {/* Two-column docs layout */}
            <div className="mt-14 grid grid-cols-1 gap-10 lg:grid-cols-[210px_minmax(0,1fr)] lg:gap-14">
                {/* On-page contents */}
                <aside className="hidden lg:block">
                    <div className="sticky top-24">
                        <div className="mb-3 text-[10px] font-semibold uppercase tracking-[0.14em]" style={{ color: "rgba(235,238,245,0.35)" }}>On this page</div>
                        <nav className="flex flex-col gap-1" style={{ borderLeft: "1px solid rgba(255,255,255,0.09)" }}>
                            {CONTENTS.map((item, index) => (
                                <a
                                    key={item.id}
                                    href={`#${item.id}`}
                                    className="-ml-px border-l-2 py-2 pl-4 text-[13px] transition-colors hover:text-white"
                                    style={{
                                        borderColor: index === 0 ? BLUE : "transparent",
                                        color: index === 0 ? "#FFFFFF" : "rgba(235,238,245,0.48)",
                                    }}
                                >
                                    {item.label}
                                </a>
                            ))}
                        </nav>
                        <div className="mt-6 rounded-xl p-4" style={{ background: "rgba(0,196,140,0.06)", border: "1px solid rgba(0,196,140,0.18)" }}>
                            <div className="mb-1.5 flex items-center gap-2 text-[12px] font-semibold" style={{ color: GREEN }}>
                                <Check size={13} /> Need a hand?
                            </div>
                            <p className="text-[12px] leading-relaxed" style={{ color: "rgba(235,238,245,0.48)" }}>
                                Our team can help you configure your first workspace.
                            </p>
                            <Link href="/dashboard/support" className="mt-2 inline-flex items-center gap-1 text-[12px] font-medium text-white hover:underline">
                                Visit support <ArrowUpRight size={12} />
                            </Link>
                        </div>
                    </div>
                </aside>

                {/* Mobile contents */}
                <div className="flex flex-wrap gap-2 lg:hidden">
                    {CONTENTS.map((item) => (
                        <a
                            key={item.id}
                            href={`#${item.id}`}
                            className="rounded-full px-3 py-1.5 text-[12px]"
                            style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.09)", color: "rgba(235,238,245,0.65)" }}
                        >
                            {item.label}
                        </a>
                    ))}
                </div>

                {/* Article */}
                <article className="min-w-0 space-y-16">
                    <section>
                        <SectionTitle
                            id="overview"
                            eyebrow="Overview"
                            icon={BookOpen}
                            title="One workspace, three channels"
                            intro="ScalePods combines email, WhatsApp and AI voice outreach with a shared lead inbox and reporting. You import leads once, build a sequence, and the platform handles the follow-up while your team focuses on conversations that convert."
                        />
                        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
                            {CHANNELS.map(({ icon: Icon, color, name }) => (
                                <div key={name} className="flex items-center gap-3 rounded-xl px-4 py-4" style={{ background: "rgba(255,255,255,0.035)", border: "1px solid rgba(255,255,255,0.08)" }}>
                                    <span className="flex h-9 w-9 items-center justify-center rounded-lg" style={{ background: `${color}1A`, color }}>
                                        <Icon size={17} />
                                    </span>
                                    <span className="text-[13px] font-medium">{name}</span>
                                </div>
                            ))}
                        </div>
                    </section>

                    <section>
                        <SectionTitle
                            id="quickstart"
                            eyebrow="Quickstart"
                            icon={Rocket}
                            title="Go live in five steps"
                            intro="Most teams send their first sequence within a few minutes of signing in. Follow this order to avoid rework later."
                        />
                        <div className="mt-6 flex flex-col gap-3">
                            {QUICKSTART.map((step, index) => (
                                <div key={step.title} className="flex gap-4 rounded-xl p-5" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)" }}>
                                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[13px] font-semibold" style={{ background: `${BLUE}1F`, color: "#8FC5FF", border: `1px solid ${BLUE}44` }}>
                                        {index + 1}
                                    </span>
                                    <div>
                                        <h3 className="text-[14px] font-semibold">{step.title}</h3>
                                        <p className="mt-1.5 text-[13px] leading-relaxed" style={{ color: "rgba(235,238,245,0.50)" }}>{step.body}</p>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </section>

                    <section>
                        <SectionTitle
                            id="channels"
                            eyebrow="Channel setup"
                            icon={FaEnvelope}
                            title="Connect your channels"
                            intro="Channels live under Settings. Each one can be enabled independently, so you can start with email and add WhatsApp or voice when your process is ready."
                        />
                        <div className="mt-6 flex flex-col gap-4">
                            {CHANNELS.map(({ icon: Icon, color, name, steps, note }) => (
                                <div key={name} className="rounded-2xl p-5 sm:p-6" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)" }}>
                                    <div className="mb-4 flex items-center gap-3">
                                        <span className="flex h-10 w-10 items-center justify-center rounded-xl" style={{ background: `${color}1A`, color, border: `1px solid ${color}33` }}>
                                            <Icon size={19} />
                                        </span>
                                        <h3 className="text-[16px] font-semibold">{name}</h3>
                                    </div>
                                    <ol className="flex flex-col gap-2.5">
                                        {steps.map((step, index) => (
                                            <li key={step} className="flex gap-3 text-[13px] leading-relaxed" style={{ color: "rgba(235,238,245,0.65)" }}>
                                                <span className="font-semibold" style={{ color }}>{String(index + 1).padStart(2, "0")}</span>
                                                {step}
                                            </li>
                                        ))}
                                    </ol>
                                    <p className="mt-4 rounded-lg px-3 py-2.5 text-[12px] leading-relaxed" style={{ background: `${color}0D`, color: "rgba(235,238,245,0.55)" }}>
                                        <span className="font-semibold text-white/80">Tip: </span>{note}
                                    </p>
                                </div>
                            ))}
                        </div>
                    </section>

                    <section>
                        <SectionTitle
                            id="automation"
                            eyebrow="Automation"
                            icon={Workflow}
                            title="How automation works"
                            intro="Automation is built from simple pieces you can combine: a trigger starts the flow, a sequence carries it forward, and conditions decide when a human should step in."
                        />
                        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
                            {CONCEPTS.map(({ icon: Icon, title, body }) => (
                                <div key={title} className="rounded-xl p-5" style={{ background: "rgba(255,255,255,0.035)", border: "1px solid rgba(255,255,255,0.08)" }}>
                                    <span className="mb-3 flex h-9 w-9 items-center justify-center rounded-lg" style={{ background: `${BLUE}1A`, color: "#8FC5FF" }}>
                                        <Icon size={17} />
                                    </span>
                                    <h3 className="text-[14px] font-semibold">{title}</h3>
                                    <p className="mt-1.5 text-[13px] leading-relaxed" style={{ color: "rgba(235,238,245,0.50)" }}>{body}</p>
                                </div>
                            ))}
                        </div>
                    </section>

                    <section>
                        <SectionTitle
                            id="api"
                            eyebrow="Developers"
                            icon={Webhook}
                            title="API & webhook notes"
                            intro="Create an API key under Settings → Credentials. Keys are scoped to your workspace and should be stored as server-side secrets, never in client code."
                        />
                        <div className="mt-6 flex flex-col gap-4">
                            <div className="rounded-2xl p-5 sm:p-6" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)" }}>
                                <div className="mb-3 flex items-center gap-2 text-[13px] font-semibold"><Terminal size={15} style={{ color: BLUE }} /> Authenticated request</div>
                                <pre
                                    className="overflow-x-auto rounded-xl p-4 text-[12px] leading-relaxed"
                                    style={{ background: "#0B0E13", border: "1px solid rgba(255,255,255,0.07)", color: "rgba(235,238,245,0.72)" }}
                                >
                                    <code>{`curl https://api.scalepods.co/v1/leads \\
  -H "Authorization: Bearer $SCALEPODS_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"name":"Ava","email":"ava@example.com"}'`}</code>
                                </pre>
                            </div>
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                <div className="rounded-xl p-5" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)" }}>
                                    <div className="mb-3 flex items-center gap-2 text-[13px] font-semibold"><KeyRound size={15} style={{ color: GREEN }} /> Common endpoints</div>
                                    <ul className="flex flex-col gap-2 text-[12px]" style={{ color: "rgba(235,238,245,0.55)" }}>
                                        <li><span className="font-semibold text-white/80">POST</span> /v1/leads</li>
                                        <li><span className="font-semibold text-white/80">POST</span> /v1/sequences/:id/enroll</li>
                                        <li><span className="font-semibold text-white/80">GET</span> /v1/campaigns/:id/metrics</li>
                                        <li><span className="font-semibold text-white/80">GET</span> /v1/webhooks</li>
                                    </ul>
                                </div>
                                <div className="rounded-xl p-5" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)" }}>
                                    <div className="mb-3 flex items-center gap-2 text-[13px] font-semibold"><Webhook size={15} style={{ color: "#38BDF8" }} /> Webhook events</div>
                                    <ul className="flex flex-col gap-2 text-[12px]" style={{ color: "rgba(235,238,245,0.55)" }}>
                                        <li>lead.created · lead.updated</li>
                                        <li>email.replied · email.bounced</li>
                                        <li>whatsapp.received</li>
                                        <li>call.completed</li>
                                    </ul>
                                </div>
                            </div>
                            <p className="rounded-xl px-5 py-4 text-[12px] leading-relaxed" style={{ background: `${BLUE}0D`, border: `1px solid ${BLUE}2A`, color: "rgba(235,238,245,0.55)" }}>
                                Verify the <span className="font-semibold text-white/80">X-ScalePods-Signature</span> header on every delivery, respond with a 2xx within 10 seconds, and make handlers idempotent — failed deliveries are retried with backoff.
                            </p>
                        </div>
                    </section>

                    <section>
                        <SectionTitle
                            id="help"
                            eyebrow="Need help?"
                            icon={LifeBuoy}
                            title="We are here when you need us"
                            intro="If something is unclear or a channel is not behaving as expected, reach out and we will help you get back to selling."
                        />
                        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <Link href="/dashboard/support" className="group flex items-center justify-between rounded-xl p-5 transition-transform hover:-translate-y-0.5" style={{ background: "rgba(255,255,255,0.035)", border: "1px solid rgba(255,255,255,0.08)" }}>
                                <div>
                                    <div className="text-[14px] font-semibold">Help center & tickets</div>
                                    <p className="mt-1 text-[12px]" style={{ color: "rgba(235,238,245,0.48)" }}>Guides, answers and a form to contact the team.</p>
                                </div>
                                <ArrowUpRight size={17} className="shrink-0 group-hover:text-white" style={{ color: BLUE }} />
                            </Link>
                            <Link href="/dashboard/status" className="group flex items-center justify-between rounded-xl p-5 transition-transform hover:-translate-y-0.5" style={{ background: "rgba(255,255,255,0.035)", border: "1px solid rgba(255,255,255,0.08)" }}>
                                <div>
                                    <div className="text-[14px] font-semibold">System status</div>
                                    <p className="mt-1 text-[12px]" style={{ color: "rgba(235,238,245,0.48)" }}>Live uptime and incident history for every service.</p>
                                </div>
                                <ArrowUpRight size={17} className="shrink-0 group-hover:text-white" style={{ color: GREEN }} />
                            </Link>
                        </div>
                    </section>
                </article>
            </div>
        </div>
        </PublicShell>
    );
}
