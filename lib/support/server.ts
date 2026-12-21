/**
 * Support tickets: saved in Supabase (support_tickets) and e-mailed to the developer team by the
 * platform mailer (n8n Gmail webhook or SMTP, see lib/platform/mailer.ts). Developers answer from Developer admin → Support.
 */
import { HttpError } from "@/lib/platform/api";
import { SupabaseError, db, eq } from "@/lib/supabase/admin";
import { mailConfigured, sendMail } from "@/lib/platform/mailer";
import { SUPPORT_TICKET_EMAILS } from "@/lib/platform/recipients";
import { createAdminClient } from "@/lib/email/supabase/admin";
import { attachTicketDiagnosis, contextWithoutDiagnosis, diagnosisEmailHtml, readTicketDiagnosis } from "@/lib/email/admin/ticket-diagnosis";

const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Same layout as the old n8n Gmail template. */
export function ticketHtml(t: Record<string, any>) {
    const row = (k: string, v: string) => `<tr><td style="padding:5px 0;color:#6B7280;width:150px">${k}</td><td>${v}</td></tr>`;
    return `<div style="font-family:Arial,Helvetica,sans-serif;background:#F5F7FA;padding:24px"><div style="max-width:620px;margin:0 auto;background:#fff;border-radius:14px;padding:28px;border:1px solid #E5E7EB"><p style="margin:0 0 4px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#7C3AED;font-weight:bold">Ticket #${esc(t.ticket_number)} for ${esc(t.workspace_name || "this workspace")} · ref ${esc(t.ref || "")} · ${esc(t.category)} · ${esc(t.priority)}</p><h2 style="margin:0 0 14px;font-size:20px;color:#111827">${esc(t.subject)}</h2><table style="width:100%;font-size:14px;color:#374151;border-collapse:collapse">${row("Ticket", `#${esc(t.ticket_number)} (number within this workspace) · ref ${esc(t.ref || "")}`)}${row("Customer", t.user_email ? `<a href="mailto:${esc(t.user_email)}">${esc(t.user_email)}</a> · reply to this e-mail to answer them` : "—")}${row("Sent", esc(t.created_at ? new Date(t.created_at).toUTCString() : ""))}${row("Workspace", `${esc(t.workspace_name)} <span style="color:#9CA3AF">(${esc(t.workspace_id)})</span>`)}${row("Page", esc(t.page))}${row("Setup step", esc(t.guide_step || "—"))}${row("Source", esc(t.source))}</table><p style="margin:18px 0 6px;font-size:13px;font-weight:bold;color:#111827">Message</p><div style="white-space:pre-line;font-size:14px;line-height:1.6;color:#374151;background:#F9FAFB;border-radius:10px;padding:12px 14px">${esc(t.message)}</div><p style="margin:18px 0 6px;font-size:13px;font-weight:bold;color:#111827">Workspace state when sent</p><pre style="white-space:pre-wrap;font-size:12px;color:#374151;background:#F9FAFB;border-radius:10px;padding:12px 14px">${esc(JSON.stringify(t.context || {}, null, 2))}</pre>${t.diagnosis_html || ""}${t.admin_url ? `<p style="margin:18px 0 0"><a href="${esc(t.admin_url)}" style="background:#7C3AED;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:bold;font-size:14px">Open ticket in Developer admin</a>${t.workbench_url ? ` &nbsp; <a href="${esc(t.workbench_url)}" style="color:#7C3AED;font-weight:bold;font-size:14px">Open in ticket workbench</a>` : ""}</p>` : ""}</div></div>`;
}

export const SUPPORT_EMAIL = SUPPORT_TICKET_EMAILS;
export const CATEGORIES = ["setup", "vapi", "twilio", "phone_numbers", "agent", "campaign", "calls", "billing", "bug", "other"] as const;

export type NewTicket = {
    subject: string;
    message: string;
    category?: string;
    priority?: string;
    source?: "guide" | "chat" | "help_page";
    page?: string;
    guideStep?: string | null;
};

const MIGRATION = "Run supabase/migrations/shared/20261202_support_runs_ai_key.sql in Supabase so tickets can be saved.";

/** The setup state attached to a ticket so the developer sees the situation without asking (no secrets). */
async function snapshot(workspaceId: string) {
    const ws = eq(workspaceId);
    const q = <T,>(p: string) => db.get<T[]>(p).catch(() => [] as T[]);
    const [creds, agents, campaigns, attempts, w] = await Promise.all([
        q<{ provider: string; status: string }>(`workspace_credentials?workspace_id=${ws}&select=provider,status`),
        q<{ name: string; status: string; vapi_assistant_id: string | null; last_error: string | null }>(`voice_agents?workspace_id=${ws}&select=name,status,vapi_assistant_id,last_error`),
        q<{ name: string; status: string }>(`campaigns?workspace_id=${ws}&voice_enabled=is.true&select=name,status`),
        q<{ call_no: number; status: string; error: string | null }>(`voice_call_attempts?workspace_id=${ws}&select=call_no,status,error&order=updated_at.desc&limit=5`),
        q<{ name: string }>(`workspaces?id=${ws}&select=name`),
    ]);
    return {
        workspace_name: w[0]?.name ?? null,
        connected: creds.map((c) => `${c.provider}:${c.status}`),
        agents: agents.map((a) => ({ name: a.name, status: a.status, deployed: !!a.vapi_assistant_id, error: a.last_error })),
        campaigns,
        recent_calls: attempts,
    };
}

export async function createTicket(s: { workspaceId: string; userId: string | null; email: string }, t: NewTicket) {
    const subject = String(t.subject || "").trim().slice(0, 200);
    const message = String(t.message || "").trim().slice(0, 8000);
    if (!subject || !message) throw new HttpError(400, "Add a short subject and describe the problem.");
    const category = (CATEGORIES as readonly string[]).includes(String(t.category)) ? String(t.category) : "other";
    const priority = ["low", "normal", "high", "urgent"].includes(String(t.priority)) ? String(t.priority) : "normal";
    const context = await snapshot(s.workspaceId);
    let row: { id: string; ticket_number: number; global_number?: number; created_at: string };
    try {
        [row] = await db.insert<{ id: string; ticket_number: number; global_number?: number; created_at: string }[]>("support_tickets", {
            workspace_id: s.workspaceId,
            user_id: s.userId,
            user_email: s.email,
            subject,
            message,
            category,
            priority,
            source: t.source ?? "help_page",
            page: t.page?.slice(0, 300) ?? null,
            context: { ...context, guide_step: t.guideStep ?? null },
        });
    } catch (e) {
        if (e instanceof SupabaseError && (e.status === 404 || e.code === "PGRST205")) throw new HttpError(503, MIGRATION);
        throw e;
    }

    // health check of the workspace as it is right now, saved on the ticket and summed up in the e-mail
    await attachDiagnosisToTicket(row.id, s.workspaceId);
    // e-mail the developer team (best effort — the ticket is saved either way)
    const emailed = await notifySupportTeam(row.id, { guideStep: t.guideStep ?? null, context });
    return { id: row.id, number: row.ticket_number, ref: ticketRef(row), emailed };
}

/**
 * Saves a workspace health check on a new ticket (context.diagnosis), so the team sees what was wrong
 * when the customer wrote in, even if it has recovered since. Best effort, bounded in time, never throws.
 */
export async function attachDiagnosisToTicket(ticketId: string, workspaceId: string | null | undefined) {
    if (!workspaceId) return null;
    try {
        const admin = createAdminClient();
        return await attachTicketDiagnosis({ db: admin as any, opsDb: admin.schema("ops") as any, ticketId, workspaceId });
    } catch (e) {
        console.warn("[support] diagnosis", (e as Error).message);
        return null;
    }
}

/* ───────── Notifying the team (every channel) ───────── */

type TicketRow = {
    id: string;
    ticket_number: number;
    global_number?: number | null;
    workspace_id: string | null;
    user_email: string | null;
    subject: string;
    message: string;
    category: string;
    priority: string;
    source: string;
    page: string | null;
    context: Record<string, unknown> | null;
    created_at: string;
    workspaces?: { name: string | null } | null;
};

const appUrl = () => (process.env.APP_PUBLIC_URL || process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/$/, "");

/** Platform-wide reference for the team ("SP-123"); the customer sees the per-workspace number (#1). */
export const ticketRef = (t: { ticket_number: number; global_number?: number | null }) => (t.global_number ? `SP-${t.global_number}` : `#${t.ticket_number}`);

/** Links in the team e-mail: Developer admin → Support (all channels) and the ticket workbench. */
export function ticketLinks(id: string) {
    const app = appUrl();
    return app ? { admin: `${app}/admin/support?ticket=${id}`, workbench: `${app}/admin/email/tickets/${id}` } : { admin: null, workbench: null };
}

/**
 * E-mails a saved ticket to SUPPORT_EMAIL with the workspace's ticket number, the platform reference,
 * the customer, the setup snapshot and direct links into the developer portal, then marks emailed_at.
 * Used by help / voice tickets (createTicket) and the email channel's support drawer, so every ticket
 * reaches the team the same way. Never throws.
 */
export async function notifySupportTeam(id: string, extra: { guideStep?: string | null; context?: Record<string, unknown> } = {}): Promise<boolean> {
    try {
        const t = (await db.get<TicketRow[]>(`support_tickets?id=${eq(id)}&select=*,workspaces(name)`))[0];
        if (!t) return false;
        const ws = t.workspaces?.name ?? (extra.context?.workspace_name as string | undefined) ?? null;
        const links = ticketLinks(t.id);
        const ref = ticketRef(t);
        const ctx = contextWithoutDiagnosis(extra.context ?? t.context ?? {});
        const diagnosis = readTicketDiagnosis(t);
        const guideStep = extra.guideStep ?? ((t.context ?? {}).guide_step as string | null | undefined) ?? null;
        let emailed = false;
        if (mailConfigured()) {
            emailed = await sendMail({
                to: SUPPORT_EMAIL,
                subject: `[${ws ?? "Workspace"} · Ticket #${t.ticket_number}] ${t.priority === "urgent" ? "URGENT · " : ""}${t.subject} (${ref})`,
                html: ticketHtml({
                    ticket_number: t.ticket_number,
                    ref,
                    subject: t.subject,
                    message: t.message,
                    category: t.category,
                    priority: t.priority,
                    source: t.source,
                    page: t.page,
                    guide_step: guideStep,
                    user_email: t.user_email,
                    workspace_id: t.workspace_id,
                    workspace_name: ws,
                    created_at: t.created_at,
                    context: ctx,
                    diagnosis_html: diagnosis ? diagnosisEmailHtml(diagnosis) : "",
                    admin_url: links.admin,
                    workbench_url: links.workbench,
                }),
                replyTo: t.user_email || undefined,
                fromName: "ScalePods Support",
            });
        }
        if (emailed) await db.update(`support_tickets?id=${eq(t.id)}`, { emailed_at: new Date().toISOString() }).catch(() => undefined);
        return emailed;
    } catch (e) {
        console.error("[support] notify", (e as Error).message);
        return false;
    }
}
