/**
 * Ticket progress e-mails for the email channel's support desk (admin ticket workbench).
 *
 * The developer team already gets the full "new ticket" e-mail from notifySupportTeam (lib/support/server.ts).
 * This adds the rest of the conversation, so nobody has to keep the admin page open:
 *  - received        → the customer who raised it gets "we have your ticket #N"
 *  - status change   → the customer hears it is being worked on / waiting on them / resolved / reopened,
 *                      and the team gets a one-line note saying who moved it
 *  - team reply      → the customer gets the reply text; the team gets a note that it was answered
 *  - customer reply  → the team gets the customer's message
 *
 * Every send is best effort and never throws: a ticket is saved and the page answers whether or not mail goes out.
 */
import { db, eq } from "@/lib/supabase/admin";
import { mailConfigured, sendMail, type Mail } from "@/lib/platform/mailer";
import { SUPPORT_TICKET_EMAILS } from "@/lib/platform/recipients";

export type TicketEvent =
    | { kind: "received" }
    | { kind: "status"; status: string; previousStatus?: string | null; by?: string | null }
    | { kind: "team_reply"; body: string; by?: string | null; status?: string | null; files?: number }
    | { kind: "customer_reply"; body: string; files?: number };

export type TicketForMail = {
    id: string;
    ticket_number: number | null;
    global_number?: number | null;
    subject: string | null;
    status?: string | null;
    priority?: string | null;
    user_email: string | null;
    workspace_id?: string | null;
    workspaces?: { name: string | null } | null;
};

export type TicketMailDeps = {
    loadTicket?: (id: string) => Promise<TicketForMail | null>;
    send?: (m: Mail) => Promise<boolean>;
    configured?: () => boolean;
    appUrl?: string;
    teamEmails?: string[];
};

const STATUS_LABEL: Record<string, string> = {
    open: "Open",
    in_progress: "Being worked on",
    waiting: "Waiting on you",
    waiting_customer: "Waiting on you",
    resolved: "Resolved",
};

export const ticketStatusLabel = (s: string | null | undefined) => STATUS_LABEL[String(s || "")] || "Open";

const esc = (v: unknown) =>
    String(v ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
const oneLine = (v: unknown, max = 160) => String(v ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, max);
const clip = (v: unknown, max = 4000) => String(v ?? "").trim().slice(0, max);
const filesLine = (n: number | undefined, where: string) =>
    n && n > 0 ? `${n} file${n === 1 ? "" : "s"} attached. Open the ticket ${where} to see ${n === 1 ? "it" : "them"}.` : "";
const withFiles = (text: string, n: number | undefined, where: string) => [text, filesLine(n, where)].filter(Boolean).join("\n\n");
const isEmail = (v: unknown): v is string => typeof v === "string" && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v.trim());

const defaultAppUrl = () => (process.env.APP_PUBLIC_URL || process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/$/, "");

const ref = (t: TicketForMail) => (t.global_number ? `SP-${t.global_number}` : `#${t.ticket_number ?? ""}`);

function shell(eyebrow: string, title: string, inner: string, button?: { href: string; label: string } | null) {
    return `<div style="font-family:Arial,Helvetica,sans-serif;background:#F5F7FA;padding:24px"><div style="max-width:620px;margin:0 auto;background:#fff;border-radius:14px;padding:28px;border:1px solid #E5E7EB"><p style="margin:0 0 4px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#7C3AED;font-weight:bold">${eyebrow}</p><h2 style="margin:0 0 14px;font-size:20px;color:#111827">${title}</h2>${inner}${
        button ? `<p style="margin:20px 0 0"><a href="${esc(button.href)}" style="background:#7C3AED;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:bold;font-size:14px">${esc(button.label)}</a></p>` : ""
    }</div></div>`;
}
const para = (html: string) => `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#374151">${html}</p>`;
const quote = (text: string) =>
    `<div style="white-space:pre-line;font-size:14px;line-height:1.6;color:#374151;background:#F9FAFB;border-radius:10px;padding:12px 14px;margin:0 0 12px">${esc(text)}</div>`;

const CUSTOMER_STATUS_TEXT: Record<string, string> = {
    in_progress: "Our team has picked up your ticket and is working on it now. We'll write here as soon as we have an update.",
    waiting: "We need a little more from you to keep going. Please open the ticket in ScalePods and reply there.",
    waiting_customer: "We need a little more from you to keep going. Please open the ticket in ScalePods and reply there.",
    resolved: "We've marked your ticket as resolved. If anything still isn't right, reply on the ticket in ScalePods and it opens again.",
    open: "Your ticket is open again and back in our queue.",
};

/** The e-mail to the person who raised the ticket, or null when this event has none for them. */
export function buildCustomerTicketMail(t: TicketForMail, event: TicketEvent, appUrl = defaultAppUrl()) {
    if (!isEmail(t.user_email)) return null;
    const num = `#${t.ticket_number ?? ""}`;
    const subj = oneLine(t.subject, 140);
    const button = appUrl ? { href: `${appUrl}/dashboard/support`, label: "Open Help & support" } : null;
    const footer = para(`<span style="color:#6B7280;font-size:13px">To answer, reply on the ticket in ScalePods (Help &amp; support), so the whole team sees it.</span>`);
    if (event.kind === "received") {
        return {
            subject: `We've got your ticket ${num}: ${subj}`,
            html: shell(
                `Ticket ${esc(num)} · ${esc(ticketStatusLabel("open"))}`,
                esc(subj),
                para("Thanks for writing in. Your ticket reached our team and we'll get back to you here and by e-mail as it moves along.") + footer,
                button
            ),
            text: `Thanks for writing in. Your ticket ${num} (${subj}) reached our team. We'll update you as it moves along. Reply on the ticket in ScalePods Help & support.`,
        };
    }
    if (event.kind === "status") {
        if (event.previousStatus && event.previousStatus === event.status) return null;
        const body = CUSTOMER_STATUS_TEXT[event.status];
        if (!body) return null;
        const label = ticketStatusLabel(event.status);
        return {
            subject: `Ticket ${num} update: ${label}`,
            html: shell(`Ticket ${esc(num)} · ${esc(label)}`, esc(subj), para(esc(body)) + footer, button),
            text: `Ticket ${num} (${subj}): ${label}. ${body}`,
        };
    }
    if (event.kind === "team_reply") {
        const text = withFiles(clip(event.body), event.files, "in ScalePods");
        if (!text) return null;
        const label = event.status ? ticketStatusLabel(event.status) : null;
        return {
            subject: `New reply on ticket ${num}: ${subj}`,
            html: shell(
                `Ticket ${esc(num)}${label ? ` · ${esc(label)}` : ""}`,
                esc(subj),
                para("ScalePods support replied:") + quote(text) + footer,
                button
            ),
            text: `ScalePods support replied on ticket ${num} (${subj}):\n\n${text}\n\nReply on the ticket in ScalePods Help & support.`,
        };
    }
    return null;
}

/** The note to the support team, or null when this event has none for them (new tickets use notifySupportTeam). */
export function buildTeamTicketMail(t: TicketForMail, event: TicketEvent, appUrl = defaultAppUrl()) {
    const ws = oneLine(t.workspaces?.name || "Workspace", 80);
    const num = `#${t.ticket_number ?? ""}`;
    const r = ref(t);
    const subj = oneLine(t.subject, 140);
    const button = appUrl ? { href: `${appUrl}/admin/email/tickets/${t.id}`, label: "Open in ticket workbench" } : null;
    const eyebrow = `Ticket ${esc(num)} for ${esc(ws)} · ref ${esc(r)}`;
    if (event.kind === "status") {
        if (event.previousStatus && event.previousStatus === event.status) return null;
        const label = ticketStatusLabel(event.status);
        const who = event.by ? esc(oneLine(event.by, 120)) : "Someone on the team";
        return {
            subject: `[${ws} · Ticket ${num}] ${label}: ${subj} (${r})`,
            html: shell(eyebrow, esc(subj), para(`${who} moved this ticket to <b>${esc(label)}</b>${event.previousStatus ? ` (was ${esc(ticketStatusLabel(event.previousStatus))})` : ""}. The customer has been told.`), button),
            text: `${event.by || "Someone on the team"} moved ticket ${num} (${subj}) to ${label}.`,
        };
    }
    if (event.kind === "team_reply") {
        const text = withFiles(clip(event.body), event.files, "in the workbench");
        if (!text) return null;
        const who = event.by ? esc(oneLine(event.by, 120)) : "Someone on the team";
        return {
            subject: `[${ws} · Ticket ${num}] Answered: ${subj} (${r})`,
            html: shell(eyebrow, esc(subj), para(`${who} replied to the customer:`) + quote(text), button),
            text: `${event.by || "Someone on the team"} replied on ticket ${num} (${subj}):\n\n${text}`,
        };
    }
    if (event.kind === "customer_reply") {
        const text = withFiles(clip(event.body), event.files, "in the workbench");
        if (!text) return null;
        const who = isEmail(t.user_email) ? `<a href="mailto:${esc(t.user_email)}">${esc(t.user_email)}</a>` : "The customer";
        return {
            subject: `[${ws} · Ticket ${num}] Customer replied: ${subj} (${r})`,
            html: shell(eyebrow, esc(subj), para(`${who} replied on the ticket:`) + quote(text), button),
            text: `${t.user_email || "The customer"} replied on ticket ${num} (${subj}):\n\n${text}`,
            replyTo: isEmail(t.user_email) ? t.user_email.trim() : undefined,
        };
    }
    return null;
}

async function defaultLoadTicket(id: string): Promise<TicketForMail | null> {
    const rows = await db.get<TicketForMail[]>(
        `support_tickets?id=${eq(id)}&select=id,ticket_number,global_number,subject,status,priority,user_email,workspace_id,workspaces(name)`
    );
    return rows[0] ?? null;
}

/** Sends the customer and/or team e-mails for one ticket event. Never throws. */
export async function notifyTicketUpdate(ticketId: string, event: TicketEvent, deps: TicketMailDeps = {}): Promise<{ customer: boolean; team: boolean }> {
    const out = { customer: false, team: false };
    try {
        const configured = deps.configured ?? mailConfigured;
        if (!configured()) return out;
        const t = await (deps.loadTicket ?? defaultLoadTicket)(ticketId);
        if (!t) return out;
        const send = deps.send ?? sendMail;
        const appUrl = deps.appUrl ?? defaultAppUrl();
        const customer = buildCustomerTicketMail(t, event, appUrl);
        const team = buildTeamTicketMail(t, event, appUrl);
        const [c, tm] = await Promise.all([
            customer
                ? send({ to: t.user_email!.trim(), subject: customer.subject, html: customer.html, text: customer.text, fromName: "ScalePods Support" }).catch(() => false)
                : Promise.resolve(false),
            team
                ? send({ to: deps.teamEmails ?? SUPPORT_TICKET_EMAILS, subject: team.subject, html: team.html, text: team.text, fromName: "ScalePods Support", replyTo: (team as { replyTo?: string }).replyTo }).catch(() => false)
                : Promise.resolve(false),
        ]);
        out.customer = !!c;
        out.team = !!tm;
    } catch (e) {
        console.error("[support] ticket update mail", (e as Error).message);
    }
    return out;
}
