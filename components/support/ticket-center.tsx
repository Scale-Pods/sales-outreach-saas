"use client";

import { useEffect, useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import { usePersistentState } from "@/lib/saas/store";
import {
    AlertCircle,
    CheckCircle2,
    ChevronRight,
    Clock,
    Inbox,
    Mail,
    MessageSquare,
    Paperclip,
    Plus,
    RotateCcw,
    Search,
    Send,
    X,
} from "lucide-react";

const BLUE = "#0066FF";
const GREEN = "#00C48C";

export const SUPPORT_TICKETS_STORAGE_KEY = "scalepods_support_tickets";

const CATEGORIES = ["Billing", "Technical", "Integration", "Feature request", "Other"] as const;
const PRIORITIES = ["Low", "Medium", "High", "Urgent"] as const;
const STATUSES = ["open", "in_progress", "resolved"] as const;

type Category = (typeof CATEGORIES)[number];
type Priority = (typeof PRIORITIES)[number];
type Status = (typeof STATUSES)[number];
type StatusFilter = "all" | Status;

type TicketReply = {
    id: string;
    author: string;
    body: string;
    createdAt: string;
};

type Ticket = {
    id: string;
    name: string;
    email: string;
    category: Category;
    priority: Priority;
    subject: string;
    description: string;
    attachmentNote: string;
    status: Status;
    createdAt: string;
    updatedAt: string;
    replies: TicketReply[];
};

type FormState = {
    name: string;
    email: string;
    category: Category;
    priority: Priority;
    subject: string;
    description: string;
    attachmentNote: string;
};

type FieldErrors = Partial<Record<"name" | "email" | "subject" | "description", string>>;

const EMPTY_FORM: FormState = {
    name: "",
    email: "",
    category: "Billing",
    priority: "Medium",
    subject: "",
    description: "",
    attachmentNote: "",
};

/** Fixed timestamps keep the seeded list identical on server and client. */
const SEED_TICKETS: Ticket[] = [
    {
        id: "SP-1001",
        name: "Olivia Rahman",
        email: "olivia@northstar.ae",
        category: "Billing",
        priority: "High",
        subject: "Invoice shows two Growth seats after upgrade",
        description:
            "Hi team, we upgraded from Starter to Growth on 12 November, but the latest invoice still lists two seats. Could you check the proration and confirm the correct amount before the next renewal? Thanks!",
        attachmentNote: "invoice-2026-11-01.pdf",
        status: "open",
        createdAt: "2026-11-18T09:24:00.000Z",
        updatedAt: "2026-11-18T09:24:00.000Z",
        replies: [],
    },
    {
        id: "SP-1002",
        name: "Marcus Lee",
        email: "marcus@vertexgrowth.io",
        category: "Integration",
        priority: "Medium",
        subject: "WhatsApp template approval is still pending",
        description:
            "Our new utility template has been pending review for two days. Is there anything needed from our side to speed up approval with Meta?",
        attachmentNote: "",
        status: "in_progress",
        createdAt: "2026-11-16T14:05:00.000Z",
        updatedAt: "2026-11-17T08:30:00.000Z",
        replies: [
            {
                id: "SP-1002-R1",
                author: "ScalePods support",
                body: "Thanks for flagging this — we've escalated the template to our Meta partner and will update you within one business day.",
                createdAt: "2026-11-17T08:30:00.000Z",
            },
        ],
    },
    {
        id: "SP-1003",
        name: "Priya Kapoor",
        email: "priya@meridianco.com",
        category: "Technical",
        priority: "Low",
        subject: "Email open rates look delayed in analytics",
        description:
            "Opens from yesterday's campaign appeared in analytics about six hours later than expected. Everything else looks normal.",
        attachmentNote: "",
        status: "resolved",
        createdAt: "2026-11-10T06:45:00.000Z",
        updatedAt: "2026-11-12T11:15:00.000Z",
        replies: [
            {
                id: "SP-1003-R1",
                author: "ScalePods support",
                body: "This was a delayed webhook retry on our side. Analytics are back to real-time and we've added monitoring for the queue.",
                createdAt: "2026-11-12T11:15:00.000Z",
            },
        ],
    },
];

const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
    { value: "all", label: "All" },
    { value: "open", label: "Open" },
    { value: "in_progress", label: "In progress" },
    { value: "resolved", label: "Resolved" },
];

const STATUS_LABELS: Record<Status, string> = {
    open: "Open",
    in_progress: "In progress",
    resolved: "Resolved",
};

const CATEGORY_COLORS: Record<Category, string> = {
    Billing: "#A78BFA",
    Technical: BLUE,
    Integration: GREEN,
    "Feature request": "#38BDF8",
    Other: "rgba(235,238,245,0.60)",
};

const PRIORITY_COLORS: Record<Priority, string> = {
    Low: GREEN,
    Medium: "#38BDF8",
    High: "#FBBF24",
    Urgent: "#F87171",
};

const STATUS_COLORS: Record<Status, string> = {
    open: "#6CB0FF",
    in_progress: "#FBBF24",
    resolved: GREEN,
};

const inputClass =
    "w-full rounded-lg border border-white/[0.10] bg-[#0B0E13] px-3 py-2.5 text-[13px] text-white outline-none transition-colors placeholder:text-white/25 focus:border-[#0066FF]";
const labelClass = "mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-white/40";
const eyebrowClass = "text-[10px] font-semibold uppercase tracking-[0.10em] text-white/30";

const panelStyle: CSSProperties = {
    background: "#101319",
    border: "1px solid rgba(255,255,255,0.08)",
    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.03)",
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function badgeStyle(color: string): CSSProperties {
    return {
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        padding: "3px 8px",
        borderRadius: 999,
        fontSize: 10,
        fontWeight: 600,
        whiteSpace: "nowrap",
        color,
        background: `${color}18`,
        border: `1px solid ${color}33`,
    };
}

function CategoryBadge({ category }: { category: Category }) {
    return <span style={badgeStyle(CATEGORY_COLORS[category])}>{category}</span>;
}

function PriorityBadge({ priority }: { priority: Priority }) {
    return (
        <span style={badgeStyle(PRIORITY_COLORS[priority])}>
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: PRIORITY_COLORS[priority] }} />
            {priority}
        </span>
    );
}

function StatusBadge({ status }: { status: Status }) {
    return (
        <span style={badgeStyle(STATUS_COLORS[status])}>
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: STATUS_COLORS[status] }} />
            {STATUS_LABELS[status]}
        </span>
    );
}

function FieldError({ message }: { message?: string }) {
    if (!message) return null;
    return (
        <p className="mt-1 flex items-center gap-1 text-[11px]" style={{ color: "#F87171" }} role="alert">
            <AlertCircle size={11} /> {message}
        </p>
    );
}

function validate(form: FormState): FieldErrors {
    const errors: FieldErrors = {};
    if (!form.name.trim()) errors.name = "Please enter your name.";
    if (!form.email.trim()) errors.email = "Please enter your email address.";
    else if (!EMAIL_PATTERN.test(form.email.trim())) errors.email = "Enter a valid email address.";
    if (!form.subject.trim()) errors.subject = "Add a short subject.";
    if (!form.description.trim()) errors.description = "Tell us what's happening.";
    else if (form.description.trim().length < 10) errors.description = "Add a little more detail (at least 10 characters).";
    return errors;
}

function normalizeTicket(value: unknown): Ticket | null {
    if (!value || typeof value !== "object") return null;
    const raw = value as Partial<Ticket>;
    if (typeof raw.id !== "string" || typeof raw.subject !== "string") return null;

    const replies: TicketReply[] = Array.isArray(raw.replies)
        ? raw.replies.filter(
              (reply: unknown): reply is TicketReply => {
                  if (!reply || typeof reply !== "object") return false;
                  const item = reply as Partial<TicketReply>;
                  return (
                      typeof item.id === "string" &&
                      typeof item.author === "string" &&
                      typeof item.body === "string" &&
                      typeof item.createdAt === "string"
                  );
              },
          )
        : [];

    return {
        id: raw.id,
        name: typeof raw.name === "string" ? raw.name : "You",
        email: typeof raw.email === "string" ? raw.email : "",
        category: CATEGORIES.includes(raw.category as Category) ? (raw.category as Category) : "Other",
        priority: PRIORITIES.includes(raw.priority as Priority) ? (raw.priority as Priority) : "Medium",
        subject: raw.subject,
        description: typeof raw.description === "string" ? raw.description : "",
        attachmentNote: typeof raw.attachmentNote === "string" ? raw.attachmentNote : "",
        status: STATUSES.includes(raw.status as Status) ? (raw.status as Status) : "open",
        createdAt: typeof raw.createdAt === "string" ? raw.createdAt : SEED_TICKETS[0].createdAt,
        updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : SEED_TICKETS[0].createdAt,
        replies,
    };
}

function formatDate(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "—";
    return date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

function nextTicketId(tickets: Ticket[]): string {
    const highest = tickets.reduce((max, ticket) => {
        const number = Number.parseInt(ticket.id.replace(/^SP-/, ""), 10);
        return Number.isNaN(number) ? max : Math.max(max, number);
    }, 1000);
    return `SP-${highest + 1}`;
}

export function TicketCenter() {
    const [form, setForm] = useState<FormState>(EMPTY_FORM);
    const [errors, setErrors] = useState<FieldErrors>({});
    const [success, setSuccess] = useState<string | null>(null);
    const [tickets, setTickets] = useState<Ticket[]>([]);
    const [hydrated, setHydrated] = useState(false);
    const [search, setSearch] = useState("");
    const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
    const [expandedId, setExpandedId] = useState<string | null>(null);
    const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

    // tickets are saved for the workspace in Supabase (workspace_settings "support.tickets")
    const [store, , replaceStore, storeReady] = usePersistentState<{ items: unknown[] | null }>("support.tickets", { items: null });
    useEffect(() => {
        if (!storeReady) return;
        const restored = Array.isArray(store.items) ? store.items.map(normalizeTicket).filter((t): t is Ticket => t !== null) : SEED_TICKETS;
        setTickets(restored);
        setHydrated(true);
    }, [store, storeReady]);

    const saveTickets = (next: Ticket[]) => {
        setTickets(next);
        replaceStore({ items: next });
    };

    const setField = <K extends keyof FormState>(key: K, value: FormState[K]) => {
        setForm((previous) => ({ ...previous, [key]: value }));
        if (key in errors) {
            setErrors((previous) => {
                const next = { ...previous };
                delete next[key as keyof FieldErrors];
                return next;
            });
        }
    };

    const submitTicket = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const nextErrors = validate(form);
        setErrors(nextErrors);
        if (Object.keys(nextErrors).length > 0) return;

        const now = new Date().toISOString();
        const id = nextTicketId(tickets);
        const email = form.email.trim();
        const ticket: Ticket = {
            id,
            name: form.name.trim(),
            email,
            category: form.category,
            priority: form.priority,
            subject: form.subject.trim(),
            description: form.description.trim(),
            attachmentNote: form.attachmentNote.trim(),
            status: "open",
            createdAt: now,
            updatedAt: now,
            replies: [],
        };

        saveTickets([ticket, ...tickets]);
        setSuccess(`Ticket ${id} was created. We'll follow up at ${email}.`);
        setForm(EMPTY_FORM);
        setSearch("");
        setStatusFilter("all");
        setExpandedId(id);
    };

    const updateStatus = (id: string, status: Status) => {
        const now = new Date().toISOString();
        saveTickets(
            tickets.map((ticket) => (ticket.id === id ? { ...ticket, status, updatedAt: now } : ticket)),
        );
    };

    const submitReply = (event: FormEvent<HTMLFormElement>, ticketId: string) => {
        event.preventDefault();
        const body = (replyDrafts[ticketId] ?? "").trim();
        if (!body) return;

        const now = new Date().toISOString();
        saveTickets(
            tickets.map((ticket) =>
                ticket.id === ticketId
                    ? {
                          ...ticket,
                          updatedAt: now,
                          replies: [
                              ...ticket.replies,
                              {
                                  id: `${ticket.id}-R${ticket.replies.length + 1}`,
                                  author: "You",
                                  body,
                                  createdAt: now,
                              },
                          ],
                      }
                    : ticket,
            ),
        );
        setReplyDrafts((previous) => ({ ...previous, [ticketId]: "" }));
    };

    const normalizedSearch = search.trim().toLowerCase();
    const filteredTickets = tickets.filter((ticket) => {
        if (statusFilter !== "all" && ticket.status !== statusFilter) return false;
        if (!normalizedSearch) return true;
        return [ticket.id, ticket.subject, ticket.description, ticket.name, ticket.category, ticket.priority]
            .join(" ")
            .toLowerCase()
            .includes(normalizedSearch);
    });

    const counts: Record<StatusFilter, number> = {
        all: tickets.length,
        open: tickets.filter((ticket) => ticket.status === "open").length,
        in_progress: tickets.filter((ticket) => ticket.status === "in_progress").length,
        resolved: tickets.filter((ticket) => ticket.status === "resolved").length,
    };

    return (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
            {/* Create ticket */}
            <section className="rounded-2xl p-5 sm:p-6" style={panelStyle} aria-labelledby="ticket-form-heading">
                <div className="flex items-start justify-between gap-3">
                    <div>
                        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: BLUE }}>
                            <Plus size={13} /> New request
                        </div>
                        <h2 id="ticket-form-heading" className="mt-2 text-[19px] font-semibold tracking-[-0.03em] text-white">
                            Create a support ticket
                        </h2>
                        <p className="mt-1.5 text-[12px] leading-relaxed" style={{ color: "rgba(235,238,245,0.44)" }}>
                            Tell us what you need and we&apos;ll get back to you by email.
                        </p>
                    </div>
                </div>

                {success && (
                    <div
                        className="mt-4 flex items-start gap-2.5 rounded-xl px-3 py-3"
                        style={{ background: "rgba(0,196,140,0.09)", border: "1px solid rgba(0,196,140,0.25)" }}
                        role="status"
                    >
                        <CheckCircle2 size={16} className="mt-0.5 shrink-0" style={{ color: GREEN }} />
                        <p className="flex-1 text-[12px] leading-relaxed" style={{ color: "rgba(255,255,255,0.78)" }}>
                            {success}
                        </p>
                        <button
                            type="button"
                            onClick={() => setSuccess(null)}
                            aria-label="Dismiss confirmation"
                            className="shrink-0 rounded p-0.5 transition-colors hover:bg-white/[0.08]"
                            style={{ color: "rgba(255,255,255,0.45)" }}
                        >
                            <X size={13} />
                        </button>
                    </div>
                )}

                <form onSubmit={submitTicket} noValidate className="mt-5 space-y-4">
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div>
                            <label htmlFor="ticket-name" className={labelClass}>Name *</label>
                            <input
                                id="ticket-name"
                                type="text"
                                className={inputClass}
                                value={form.name}
                                onChange={(event) => setField("name", event.target.value)}
                                placeholder="Your full name"
                                aria-invalid={Boolean(errors.name)}
                            />
                            <FieldError message={errors.name} />
                        </div>
                        <div>
                            <label htmlFor="ticket-email" className={labelClass}>Email *</label>
                            <input
                                id="ticket-email"
                                type="email"
                                className={inputClass}
                                value={form.email}
                                onChange={(event) => setField("email", event.target.value)}
                                placeholder="you@company.com"
                                aria-invalid={Boolean(errors.email)}
                            />
                            <FieldError message={errors.email} />
                        </div>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div>
                            <label htmlFor="ticket-category" className={labelClass}>Category</label>
                            <select
                                id="ticket-category"
                                className={inputClass}
                                style={{ colorScheme: "dark" }}
                                value={form.category}
                                onChange={(event) => setField("category", event.target.value as Category)}
                            >
                                {CATEGORIES.map((category) => (
                                    <option key={category} value={category}>{category}</option>
                                ))}
                            </select>
                        </div>
                        <div>
                            <label htmlFor="ticket-priority" className={labelClass}>Priority</label>
                            <select
                                id="ticket-priority"
                                className={inputClass}
                                style={{ colorScheme: "dark" }}
                                value={form.priority}
                                onChange={(event) => setField("priority", event.target.value as Priority)}
                            >
                                {PRIORITIES.map((priority) => (
                                    <option key={priority} value={priority}>{priority}</option>
                                ))}
                            </select>
                        </div>
                    </div>

                    <div>
                        <label htmlFor="ticket-subject" className={labelClass}>Subject *</label>
                        <input
                            id="ticket-subject"
                            type="text"
                            className={inputClass}
                            value={form.subject}
                            onChange={(event) => setField("subject", event.target.value)}
                            placeholder="A short summary of the issue"
                            aria-invalid={Boolean(errors.subject)}
                        />
                        <FieldError message={errors.subject} />
                    </div>

                    <div>
                        <label htmlFor="ticket-description" className={labelClass}>Description *</label>
                        <textarea
                            id="ticket-description"
                            rows={5}
                            className={`${inputClass} resize-y`}
                            value={form.description}
                            onChange={(event) => setField("description", event.target.value)}
                            placeholder="What happened, what did you expect, and any steps we can take to reproduce it?"
                            aria-invalid={Boolean(errors.description)}
                        />
                        <FieldError message={errors.description} />
                    </div>

                    <div>
                        <span className={labelClass}>Attachment <span className="normal-case tracking-normal text-white/25">(optional)</span></span>
                        <label
                            className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-dashed border-white/[0.14] bg-[#0B0E13] px-3 py-2.5 transition-colors hover:border-[#0066FF]/60"
                        >
                            <input
                                type="file"
                                className="sr-only"
                                onChange={(event) => {
                                    const file = event.target.files?.[0];
                                    setField("attachmentNote", file ? file.name : "");
                                }}
                            />
                            <Paperclip size={15} style={{ color: "rgba(235,238,245,0.45)" }} />
                            <span className="min-w-0 flex-1 truncate text-[12px]" style={{ color: form.attachmentNote ? "#FFFFFF" : "rgba(235,238,245,0.38)" }}>
                                {form.attachmentNote || "Choose a file (demo only)"}
                            </span>
                            <span className="shrink-0 text-[11px] font-semibold" style={{ color: "#6CB0FF" }}>Browse</span>
                        </label>
                        <input
                            type="text"
                            className={`${inputClass} mt-2`}
                            value={form.attachmentNote}
                            onChange={(event) => setField("attachmentNote", event.target.value)}
                            placeholder="Or add a note, e.g. screenshot of the invoice"
                            aria-label="Attachment note"
                        />
                        <p className="mt-1.5 text-[10px]" style={{ color: "rgba(235,238,245,0.28)" }}>
                            Demo mode: files are not uploaded — only the name or note is saved with the ticket.
                        </p>
                    </div>

                    <button
                        type="submit"
                        className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg text-[13px] font-semibold text-white transition-all hover:opacity-90 active:scale-[0.99]"
                        style={{ background: BLUE, boxShadow: "0 4px 16px rgba(0,102,255,0.28)" }}
                    >
                        <Plus size={15} /> Submit ticket
                    </button>
                </form>

                <a
                    href="mailto:support@scalepods.co?subject=ScalePods%20support%20request"
                    className="mt-4 flex items-center justify-center gap-2 text-[12px] font-medium transition-colors hover:text-white"
                    style={{ color: "rgba(235,238,245,0.48)" }}
                >
                    <Mail size={13} /> Or email support@scalepods.co directly
                </a>
            </section>

            {/* Ticket list */}
            <section className="rounded-2xl p-5 sm:p-6" style={panelStyle} aria-labelledby="ticket-list-heading">
                <div className="flex flex-wrap items-end justify-between gap-3">
                    <div>
                        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: GREEN }}>
                            <Inbox size={13} /> Your tickets
                        </div>
                        <h2 id="ticket-list-heading" className="mt-2 text-[19px] font-semibold tracking-[-0.03em] text-white">
                            Track conversations
                        </h2>
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-[11px]" style={{ color: "rgba(235,238,245,0.38)" }}>
                        <Clock size={12} /> Replies stored locally
                    </span>
                </div>

                <div className="mt-5 space-y-3">
                    <div className="relative">
                        <Search
                            size={15}
                            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                            style={{ color: "rgba(235,238,245,0.35)" }}
                        />
                        <input
                            type="search"
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                            placeholder="Search tickets by id, subject or keyword"
                            aria-label="Search tickets"
                            className={`${inputClass} pl-9`}
                        />
                    </div>

                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter tickets by status">
                        {STATUS_FILTERS.map((filter) => {
                            const active = statusFilter === filter.value;
                            return (
                                <button
                                    key={filter.value}
                                    type="button"
                                    onClick={() => setStatusFilter(filter.value)}
                                    aria-pressed={active}
                                    className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition-colors"
                                    style={
                                        active
                                            ? { background: "rgba(0,102,255,0.16)", border: "1px solid rgba(0,102,255,0.34)", color: "#8FC5FF" }
                                            : { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.09)", color: "rgba(255,255,255,0.52)" }
                                    }
                                >
                                    {filter.label}
                                    <span style={{ opacity: 0.65 }}>{counts[filter.value]}</span>
                                </button>
                            );
                        })}
                    </div>
                </div>

                <div className="mt-4">
                    {!hydrated ? (
                        <div className="rounded-xl px-4 py-10 text-center" style={{ background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.06)" }}>
                            <p className="text-[12px]" style={{ color: "rgba(235,238,245,0.42)" }}>Loading your tickets…</p>
                        </div>
                    ) : filteredTickets.length === 0 ? (
                        <div className="rounded-xl px-4 py-10 text-center" style={{ background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.06)" }}>
                            <Inbox size={22} className="mx-auto" style={{ color: "rgba(235,238,245,0.28)" }} />
                            <p className="mt-2 text-[13px] font-medium text-white">No tickets found</p>
                            <p className="mt-1 text-[11px]" style={{ color: "rgba(235,238,245,0.38)" }}>
                                Try another search term or status filter.
                            </p>
                            <button
                                type="button"
                                onClick={() => { setSearch(""); setStatusFilter("all"); }}
                                className="mt-3 text-[11px] font-semibold"
                                style={{ color: "#6CB0FF" }}
                            >
                                Clear filters
                            </button>
                        </div>
                    ) : (
                        <div className="space-y-2.5">
                            {filteredTickets.map((ticket) => {
                                const expanded = expandedId === ticket.id;
                                return (
                                    <div
                                        key={ticket.id}
                                        className="overflow-hidden rounded-xl"
                                        style={{ background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.07)" }}
                                    >
                                        <button
                                            type="button"
                                            onClick={() => setExpandedId(expanded ? null : ticket.id)}
                                            aria-expanded={expanded}
                                            className="flex w-full items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-white/[0.03]"
                                        >
                                            <ChevronRight
                                                size={15}
                                                className="shrink-0 transition-transform"
                                                style={{ transform: expanded ? "rotate(90deg)" : "none", color: "rgba(235,238,245,0.35)" }}
                                            />
                                            <div className="min-w-0 flex-1">
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    <span className="font-mono text-[10px]" style={{ color: "rgba(235,238,245,0.38)" }}>{ticket.id}</span>
                                                    <CategoryBadge category={ticket.category} />
                                                    <PriorityBadge priority={ticket.priority} />
                                                    <StatusBadge status={ticket.status} />
                                                </div>
                                                <p className="mt-1.5 truncate text-[13px] font-medium text-white">{ticket.subject}</p>
                                                <p className="mt-0.5 text-[11px]" style={{ color: "rgba(235,238,245,0.32)" }}>
                                                    {ticket.name} · updated {formatDate(ticket.updatedAt)}
                                                </p>
                                            </div>
                                            {ticket.replies.length > 0 && (
                                                <span className="hidden shrink-0 items-center gap-1 text-[11px] sm:inline-flex" style={{ color: "rgba(235,238,245,0.35)" }}>
                                                    <MessageSquare size={12} /> {ticket.replies.length}
                                                </span>
                                            )}
                                        </button>

                                        {expanded && (
                                            <div className="border-t px-3.5 py-4" style={{ borderColor: "rgba(255,255,255,0.06)" }}>
                                                <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_230px]">
                                                    <div className="min-w-0">
                                                        <p className={eyebrowClass}>Description</p>
                                                        <p className="mt-1.5 whitespace-pre-wrap text-[12px] leading-relaxed" style={{ color: "rgba(255,255,255,0.66)" }}>
                                                            {ticket.description}
                                                        </p>
                                                        {ticket.attachmentNote && (
                                                            <div className="mt-3 inline-flex max-w-full items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px]" style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.08)", color: "rgba(255,255,255,0.62)" }}>
                                                                <Paperclip size={12} className="shrink-0" />
                                                                <span className="truncate">{ticket.attachmentNote}</span>
                                                            </div>
                                                        )}

                                                        <div className="mt-4">
                                                            <p className={eyebrowClass}>Conversation</p>
                                                            {ticket.replies.length === 0 ? (
                                                                <p className="mt-1.5 text-[11px]" style={{ color: "rgba(235,238,245,0.32)" }}>
                                                                    No replies yet — add a note below.
                                                                </p>
                                                            ) : (
                                                                <div className="mt-2 space-y-2">
                                                                    {ticket.replies.map((reply) => (
                                                                        <div
                                                                            key={reply.id}
                                                                            className="rounded-lg px-3 py-2.5"
                                                                            style={{ background: "rgba(0,102,255,0.06)", border: "1px solid rgba(0,102,255,0.14)" }}
                                                                        >
                                                                            <div className="flex flex-wrap items-center gap-2">
                                                                                <span className="text-[11px] font-semibold text-white">{reply.author}</span>
                                                                                <span className="text-[10px]" style={{ color: "rgba(235,238,245,0.30)" }}>{formatDate(reply.createdAt)}</span>
                                                                            </div>
                                                                            <p className="mt-1 whitespace-pre-wrap text-[12px] leading-relaxed" style={{ color: "rgba(255,255,255,0.66)" }}>{reply.body}</p>
                                                                        </div>
                                                                    ))}
                                                                </div>
                                                            )}

                                                            <form
                                                                onSubmit={(event) => submitReply(event, ticket.id)}
                                                                className="mt-3 flex flex-col gap-2 sm:flex-row"
                                                            >
                                                                <textarea
                                                                    rows={2}
                                                                    aria-label={`Reply to ${ticket.id}`}
                                                                    placeholder="Add a reply or note…"
                                                                    className={`${inputClass} min-h-[62px] flex-1 resize-y`}
                                                                    value={replyDrafts[ticket.id] ?? ""}
                                                                    onChange={(event) =>
                                                                        setReplyDrafts((previous) => ({ ...previous, [ticket.id]: event.target.value }))
                                                                    }
                                                                />
                                                                <button
                                                                    type="submit"
                                                                    className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg px-3.5 text-[12px] font-semibold text-white transition-opacity hover:opacity-90"
                                                                    style={{ background: BLUE }}
                                                                >
                                                                    <Send size={13} /> Reply
                                                                </button>
                                                            </form>
                                                        </div>
                                                    </div>

                                                    <div className="space-y-3">
                                                        <div className="rounded-lg px-3 py-3" style={{ background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.06)" }}>
                                                            <div className="flex items-center justify-between gap-2">
                                                                <span className={eyebrowClass}>Submitted by</span>
                                                                <span className="text-[11px] font-medium text-white">{ticket.name}</span>
                                                            </div>
                                                            {ticket.email && (
                                                                <div className="mt-2 flex items-center justify-between gap-2">
                                                                    <span className={eyebrowClass}>Email</span>
                                                                    <a href={`mailto:${ticket.email}`} className="truncate text-[11px]" style={{ color: "#6CB0FF" }}>{ticket.email}</a>
                                                                </div>
                                                            )}
                                                            <div className="mt-2 flex items-center justify-between gap-2">
                                                                <span className={eyebrowClass}>Created</span>
                                                                <span className="text-[11px]" style={{ color: "rgba(255,255,255,0.70)" }}>{formatDate(ticket.createdAt)}</span>
                                                            </div>
                                                            <div className="mt-2 flex items-center justify-between gap-2">
                                                                <span className={eyebrowClass}>Updated</span>
                                                                <span className="text-[11px]" style={{ color: "rgba(255,255,255,0.70)" }}>{formatDate(ticket.updatedAt)}</span>
                                                            </div>
                                                        </div>

                                                        <div className="flex flex-col gap-2">
                                                            {ticket.status === "open" && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => updateStatus(ticket.id, "in_progress")}
                                                                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg text-[12px] font-semibold transition-colors hover:bg-white/[0.08]"
                                                                    style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.10)", color: "rgba(255,255,255,0.76)" }}
                                                                >
                                                                    <Clock size={13} /> Mark in progress
                                                                </button>
                                                            )}
                                                            {ticket.status !== "resolved" ? (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => updateStatus(ticket.id, "resolved")}
                                                                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg text-[12px] font-semibold transition-opacity hover:opacity-90"
                                                                    style={{ background: GREEN, color: "#04120D" }}
                                                                >
                                                                    <CheckCircle2 size={13} /> Resolve ticket
                                                                </button>
                                                            ) : (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => updateStatus(ticket.id, "open")}
                                                                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg text-[12px] font-semibold transition-colors hover:bg-white/[0.08]"
                                                                    style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.10)", color: "rgba(255,255,255,0.76)" }}
                                                                >
                                                                    <RotateCcw size={13} /> Reopen ticket
                                                                </button>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            </section>
        </div>
    );
}
