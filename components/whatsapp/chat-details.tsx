"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Briefcase, X } from "lucide-react";
import { crmContactHref } from "@/lib/crm/shared";
import type { Inbox, OptInInfo } from "@/components/whatsapp/chat-extras";
import type { ChatCampaign } from "@/lib/whatsapp/chat-list-data";
import { OPT_IN_SOURCES, type OptInSource } from "@/lib/whatsapp/opt-in-sources";

/** The panel beside an open chat: who the person is, which campaigns reach them and where things stand. */

export type ChatPerson = {
    contact: string;
    lead: { id: string; first_name: string | null; last_name: string | null; company: string | null; job_title: string | null; email: string | null; whatsapp_status: string | null } | null;
    campaigns: ChatCampaign[];
    stats: { inbound: number; outbound: number };
    assigned_to: string | null;
    labels: string[];
    opt_in: OptInInfo | false | null;
    clicked_at: string | null;
};

const words = (s: string) => s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

function Part({ title, children }: { title: string; children: ReactNode }) {
    return (
        <section className="border-b px-4 py-3" style={{ borderColor: "var(--line)" }}>
            <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-fg-3">{title}</h3>
            {children}
        </section>
    );
}

function Fact({ label, value }: { label: string; value: ReactNode }) {
    if (!value) return null;
    return (
        <div className="flex items-baseline justify-between gap-3 py-0.5 text-[12.5px]">
            <span className="shrink-0 text-fg-3">{label}</span>
            <span className="min-w-0 text-right text-fg [overflow-wrap:anywhere]">{value}</span>
        </div>
    );
}

export function ChatDetails({ person, inbox, onClose }: { person: ChatPerson; inbox: Inbox; onClose: () => void }) {
    const { lead, campaigns, stats } = person;
    const name = lead ? [lead.first_name, lead.last_name].filter(Boolean).join(" ") : "";
    const owner = inbox.members.find((m) => m.id === person.assigned_to);
    return (
        <aside aria-label="Details" className="sp-scroll absolute inset-y-0 right-0 z-10 w-[280px] max-w-full overflow-y-auto border-l bg-surface shadow-2xl xl:static xl:shrink-0 xl:shadow-none" style={{ borderColor: "var(--line)" }}>
            <div className="flex items-center justify-between border-b px-4 py-2" style={{ borderColor: "var(--line)" }}>
                <p className="text-[13px] font-semibold text-fg">Details</p>
                <button type="button" className="rounded p-1 text-fg-3 hover:text-fg" onClick={onClose} aria-label="Close details">
                    <X size={15} />
                </button>
            </div>
            <Part title="Lead">
                {lead ? (
                    <>
                        <Fact label="Name" value={name} />
                        <Fact label="Number" value={person.contact} />
                        <Fact label="Company" value={lead.company} />
                        <Fact label="Job" value={lead.job_title} />
                        <Fact label="E-mail" value={lead.email} />
                        <Fact label="WhatsApp" value={lead.whatsapp_status === "not_on_whatsapp" ? "Number looks unused" : null} />
                        <Link href={crmContactHref(lead.id)} className="mt-1.5 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-brand hover:underline">
                            <Briefcase size={13} /> Open in Sales CRM
                        </Link>
                    </>
                ) : (
                    <>
                        <Fact label="Number" value={person.contact} />
                        <p className="text-[12.5px] text-fg-3">Not in your leads.</p>
                    </>
                )}
            </Part>
            <Part title="Campaigns">
                {campaigns.length ? (
                    <ul className="space-y-2">
                        {campaigns.map((c) => (
                            <li key={c.id} className="text-[12.5px]">
                                <p className="text-fg [overflow-wrap:anywhere]">{c.name}</p>
                                <p className="text-[11.5px] text-fg-3">
                                    Campaign {words(c.status).toLowerCase()}
                                    {c.crm_status ? ` · CRM: ${words(c.crm_status)}` : ""}
                                </p>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className="text-[12.5px] text-fg-3">Not part of a campaign.</p>
                )}
            </Part>
            <Part title="This chat">
                <Fact label="From them" value={`${stats.inbound} message${stats.inbound === 1 ? "" : "s"}`} />
                <Fact label="From you" value={`${stats.outbound} message${stats.outbound === 1 ? "" : "s"}`} />
                <Fact label="Assigned to" value={inbox.ready ? (owner?.name ?? (person.assigned_to ? "A teammate" : "Nobody")) : null} />
                <Fact label="Labels" value={person.labels.join(", ")} />
                <Fact
                    label="Agreed to messages"
                    value={person.opt_in ? `${(OPT_IN_SOURCES[person.opt_in.source as OptInSource] ?? person.opt_in.source).toLowerCase()}, ${day(person.opt_in.opted_in_at)}` : person.opt_in === false ? "No record" : null}
                />
                <Fact label="Opened your link" value={person.clicked_at ? day(person.clicked_at) : null} />
            </Part>
        </aside>
    );
}
