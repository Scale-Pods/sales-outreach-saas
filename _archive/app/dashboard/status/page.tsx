import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { FaEnvelope, FaPhoneAlt, FaWhatsapp } from "react-icons/fa";
import {
    Activity,
    AlertTriangle,
    CheckCircle2,
    Clock,
    LayoutDashboard,
    Radio,
    Server,
    ShieldCheck,
    Webhook,
} from "lucide-react";

const BLUE = "#0066FF";
const GREEN = "#00C48C";

type Service = {
    name: string;
    icon: any;
    color: string;
    description: string;
    uptime: string;
    issueDay?: number;
};

const SERVICES: Service[] = [
    { name: "API", icon: Server, color: BLUE, description: "Core REST API and authentication", uptime: "100.00%" },
    { name: "Email", icon: FaEnvelope, color: BLUE, description: "Sending, tracking and inbound parsing", uptime: "99.97%", issueDay: 17 },
    { name: "WhatsApp", icon: FaWhatsapp, color: GREEN, description: "Meta Cloud API delivery and inbox", uptime: "99.93%", issueDay: 9 },
    { name: "Voice / Vapi", icon: FaPhoneAlt, color: "#38BDF8", description: "AI agents, calls and transcripts", uptime: "99.95%", issueDay: 24 },
    { name: "Dashboard", icon: LayoutDashboard, color: "#A78BFA", description: "Web app, analytics and reporting", uptime: "100.00%" },
    { name: "Webhooks", icon: Webhook, color: "#F59E0B", description: "Event delivery and retries", uptime: "99.99%", issueDay: 26 },
];

type Incident = {
    date: string;
    service: string;
    title: string;
    duration: string;
    detail: string;
};

const INCIDENTS: Incident[] = [
    {
        date: "Nov 14, 2026",
        service: "WhatsApp",
        title: "Delayed template deliveries",
        duration: "18 min",
        detail: "A Meta delivery queue backlog delayed some broadcasts. All queued messages were delivered and no action was needed.",
    },
    {
        date: "Oct 28, 2026",
        service: "Voice / Vapi",
        title: "Elevated call connect latency",
        duration: "42 min",
        detail: "Some outbound calls took longer to connect than usual. The upstream provider recovered and calls resumed normally.",
    },
    {
        date: "Sep 09, 2026",
        service: "Webhooks",
        title: "Retry backlog on event delivery",
        duration: "11 min",
        detail: "A subset of webhook deliveries were retried later than expected. No events were lost and all endpoints recovered.",
    },
];

function UptimeBars({ issueDay }: { issueDay?: number }) {
    return (
        <div className="flex w-full max-w-[240px] items-end gap-[3px]" aria-hidden="true">
            {Array.from({ length: 30 }, (_, index) => {
                const degraded = issueDay === index;
                return (
                    <span
                        key={index}
                        className="h-7 min-w-0 flex-1 rounded-[3px]"
                        style={{
                            background: degraded ? "rgba(0,196,140,0.32)" : GREEN,
                            boxShadow: degraded ? "none" : "0 0 6px rgba(0,196,140,0.22)",
                        }}
                        title={`Day ${index + 1}: ${degraded ? "partial" : "operational"}`}
                    />
                );
            })}
        </div>
    );
}

export default function StatusPage() {
    return (
        <>
        <div className="mx-auto w-full max-w-6xl pb-12 pt-2">
            {/* Header */}
            <div className="max-w-2xl">
                <div
                    className="mb-5 inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.12em]"
                    style={{ color: "rgba(0,196,140,0.90)", background: "rgba(0,196,140,0.10)", border: "1px solid rgba(0,196,140,0.24)" }}
                >
                    <Radio size={13} /> Service status
                </div>
                <h1 className="text-[34px] font-semibold leading-[1.1] tracking-[-0.04em] sm:text-[46px]">System status</h1>
                <p className="mt-4 text-[15px] leading-relaxed" style={{ color: "rgba(235,238,245,0.52)" }}>
                    Live availability for every part of the ScalePods Sales OS platform. Incidents are posted here as soon as they are confirmed.
                </p>
            </div>

            {/* Overall banner */}
            <div
                className="mt-10 flex flex-col gap-4 rounded-2xl p-6 sm:flex-row sm:items-center sm:justify-between sm:p-7"
                style={{ background: "rgba(0,196,140,0.07)", border: "1px solid rgba(0,196,140,0.26)", boxShadow: "0 16px 50px rgba(0,196,140,0.08)" }}
            >
                <div className="flex items-center gap-4">
                    <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl" style={{ background: `${GREEN}1F`, color: GREEN, border: `1px solid ${GREEN}44` }}>
                        <span className="absolute h-2 w-2 rounded-full" style={{ background: GREEN, boxShadow: `0 0 0 6px ${GREEN}22` }} />
                        <CheckCircle2 size={22} />
                    </span>
                    <div>
                        <h2 className="text-[19px] font-semibold tracking-[-0.02em] sm:text-[22px]">All systems operational</h2>
                        <p className="mt-1 text-[12px]" style={{ color: "rgba(235,238,245,0.50)" }}>
                            Updated just now · 30-day uptime <span className="font-semibold" style={{ color: GREEN }}>99.98%</span>
                        </p>
                    </div>
                </div>
                <div className="flex items-center gap-2 text-[12px]" style={{ color: "rgba(235,238,245,0.45)" }}>
                    <ShieldCheck size={15} style={{ color: GREEN }} /> Monitored around the clock
                </div>
            </div>

            {/* Services */}
            <section className="mt-14">
                <div className="mb-5 flex flex-wrap items-end justify-between gap-2">
                    <div>
                        <h2 className="text-[22px] font-semibold tracking-[-0.03em]">Services</h2>
                        <p className="mt-1 text-[13px]" style={{ color: "rgba(235,238,245,0.45)" }}>Current status and the last 30 days of availability.</p>
                    </div>
                    <span className="text-[11px]" style={{ color: "rgba(235,238,245,0.32)" }}>Oct 25 – Nov 23, 2026</span>
                </div>

                <div className="overflow-hidden rounded-2xl" style={{ background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.08)" }}>
                    {SERVICES.map((service, index) => {
                        const Icon = service.icon;
                        return (
                            <div
                                key={service.name}
                                className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:p-6"
                                style={{ borderBottom: index === SERVICES.length - 1 ? "none" : "1px solid rgba(255,255,255,0.06)" }}
                            >
                                <div className="flex min-w-0 items-center gap-3">
                                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg" style={{ background: `${service.color}1A`, color: service.color, border: `1px solid ${service.color}33` }}>
                                        <Icon size={17} />
                                    </span>
                                    <div className="min-w-0">
                                        <div className="text-[14px] font-semibold">{service.name}</div>
                                        <div className="truncate text-[12px]" style={{ color: "rgba(235,238,245,0.42)" }}>{service.description}</div>
                                    </div>
                                </div>
                                <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:gap-6">
                                    <div className="flex items-center gap-2 rounded-full px-3 py-1.5 text-[11px] font-semibold" style={{ color: GREEN, background: `${GREEN}14`, border: `1px solid ${GREEN}33` }}>
                                        <span className="h-1.5 w-1.5 rounded-full" style={{ background: GREEN, boxShadow: `0 0 7px ${GREEN}` }} />
                                        Operational
                                    </div>
                                    <div className="flex items-center gap-3">
                                        <span className="w-[52px] shrink-0 text-right text-[12px] font-medium" style={{ color: "rgba(235,238,245,0.62)" }}>{service.uptime}</span>
                                        <UptimeBars issueDay={service.issueDay} />
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
                <div className="mt-3 flex items-center justify-end gap-3 text-[11px]" style={{ color: "rgba(235,238,245,0.32)" }}>
                    <span className="h-2.5 w-2.5 rounded-[2px]" style={{ background: GREEN }} /> Operational
                    <span className="h-2.5 w-2.5 rounded-[2px]" style={{ background: "rgba(0,196,140,0.32)" }} /> Partial degradation
                </div>
            </section>

            {/* Incident history */}
            <section className="mt-16">
                <div className="mb-5 flex flex-wrap items-end justify-between gap-2">
                    <div>
                        <h2 className="text-[22px] font-semibold tracking-[-0.03em]">Incident history</h2>
                        <p className="mt-1 text-[13px]" style={{ color: "rgba(235,238,245,0.45)" }}>A short record of recent resolved incidents.</p>
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-[12px]" style={{ color: GREEN }}>
                        <CheckCircle2 size={14} /> No active incidents
                    </span>
                </div>
                <div className="overflow-x-auto rounded-2xl" style={{ background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.08)" }}>
                    <table className="w-full min-w-[640px] border-collapse text-left">
                        <thead>
                            <tr style={{ borderBottom: "1px solid rgba(255,255,255,0.08)", background: "rgba(255,255,255,0.02)" }}>
                                {["Date", "Service", "Incident", "Duration", "Status"].map((heading) => (
                                    <th key={heading} className="px-5 py-4 text-[11px] font-semibold uppercase tracking-[0.12em]" style={{ color: "rgba(235,238,245,0.42)" }}>{heading}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {INCIDENTS.map((incident, index) => (
                                <tr key={incident.date} style={{ borderBottom: index === INCIDENTS.length - 1 ? "none" : "1px solid rgba(255,255,255,0.055)" }}>
                                    <td className="whitespace-nowrap px-5 py-4 text-[12px]" style={{ color: "rgba(235,238,245,0.55)" }}>{incident.date}</td>
                                    <td className="px-5 py-4 text-[12px] font-medium">{incident.service}</td>
                                    <td className="px-5 py-4">
                                        <div className="flex items-center gap-2 text-[13px] font-medium">
                                            <AlertTriangle size={14} style={{ color: "#F59E0B" }} /> {incident.title}
                                        </div>
                                        <p className="mt-1 max-w-md text-[12px] leading-relaxed" style={{ color: "rgba(235,238,245,0.42)" }}>{incident.detail}</p>
                                    </td>
                                    <td className="whitespace-nowrap px-5 py-4 text-[12px]" style={{ color: "rgba(235,238,245,0.55)" }}>
                                        <span className="inline-flex items-center gap-1.5"><Clock size={13} /> {incident.duration}</span>
                                    </td>
                                    <td className="px-5 py-4">
                                        <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold" style={{ color: GREEN, background: `${GREEN}14`, border: `1px solid ${GREEN}33` }}>
                                            <CheckCircle2 size={12} /> Resolved
                                        </span>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </section>

            {/* Footer note */}
            <div className="mt-12 flex flex-col gap-3 rounded-xl p-5 sm:flex-row sm:items-center sm:justify-between" style={{ background: `${BLUE}0D`, border: `1px solid ${BLUE}2A` }}>
                <div className="flex items-center gap-3">
                    <Activity size={17} style={{ color: BLUE }} />
                    <p className="text-[12px]" style={{ color: "rgba(235,238,245,0.55)" }}>
                        Need details about an incident or want status updates? Our support team can help.
                    </p>
                </div>
                <div className="flex items-center gap-4 text-[12px] font-medium">
                    <Link href="/dashboard/support" className="text-white hover:underline">Contact support</Link>
                    <Link href="/docs" className="hover:underline" style={{ color: "#8FC5FF" }}>Read the docs</Link>
                </div>
            </div>
            <p className="mt-4 text-center text-[11px]" style={{ color: "rgba(235,238,245,0.28)" }}>
                Demonstration status data — figures shown here are illustrative.
            </p>
        </div>
        </>
    );
}
