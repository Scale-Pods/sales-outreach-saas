/**
 * Support tickets: saved in Supabase (support_tickets) and e-mailed to the developer team by the
 * platform mailer (n8n Gmail webhook or SMTP, see lib/platform/mailer.ts). Developers answer from Developer admin → Support.
 */
import { HttpError } from "@/lib/platform/api";
import { SupabaseError, db, eq } from "@/lib/supabase/admin";
import { mailConfigured, sendMail } from "@/lib/platform/mailer";
import { legacySupportWebhook, webhookSecret } from "@/lib/voice/engine/config";

const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Same layout as the old n8n Gmail template. */
function ticketHtml(t: Record<string, any>) {
    const row = (k: string, v: string) => `<tr><td style="padding:5px 0;color:#6B7280;width:150px">${k}</td><td>${v}</td></tr>`;
    return `<div style="font-family:Arial,Helvetica,sans-serif;background:#F5F7FA;padding:24px"><div style="max-width:620px;margin:0 auto;background:#fff;border-radius:14px;padding:28px;border:1px solid #E5E7EB"><p style="margin:0 0 4px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#7C3AED;font-weight:bold">New support ticket #${esc(t.ticket_number)} · ${esc(t.category)} · ${esc(t.priority)}</p><h2 style="margin:0 0 14px;font-size:20px;color:#111827">${esc(t.subject)}</h2><table style="width:100%;font-size:14px;color:#374151;border-collapse:collapse">${row("Customer", esc(t.user_email))}${row("Workspace", `${esc(t.workspace_name)} <span style="color:#9CA3AF">(${esc(t.workspace_id)})</span>`)}${row("Page", esc(t.page))}${row("Setup step", esc(t.guide_step || "—"))}${row("Source", esc(t.source))}</table><p style="margin:18px 0 6px;font-size:13px;font-weight:bold;color:#111827">Message</p><div style="white-space:pre-line;font-size:14px;line-height:1.6;color:#374151;background:#F9FAFB;border-radius:10px;padding:12px 14px">${esc(t.message)}</div><p style="margin:18px 0 6px;font-size:13px;font-weight:bold;color:#111827">Workspace state when sent</p><pre style="white-space:pre-wrap;font-size:12px;color:#374151;background:#F9FAFB;border-radius:10px;padding:12px 14px">${esc(JSON.stringify(t.context || {}, null, 2))}</pre>${t.admin_url ? `<p style="margin:18px 0 0"><a href="${esc(t.admin_url)}" style="background:#7C3AED;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:bold;font-size:14px">Open in Developer admin</a></p>` : ""}</div></div>`;
}

export const SUPPORT_EMAIL = process.env.SUPPORT_EMAIL || "abeer@scalepods.tech";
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
    let row: { id: string; ticket_number: number; created_at: string };
    try {
        [row] = await db.insert<{ id: string; ticket_number: number; created_at: string }[]>("support_tickets", {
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

    // e-mail the developer team (best effort — the ticket is saved either way)
    let emailed = false;
    const app = (process.env.APP_PUBLIC_URL || process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/$/, "");
    const hook = legacySupportWebhook();
    if (mailConfigured()) {
        emailed = await sendMail({
            to: SUPPORT_EMAIL,
            subject: `[Ticket #${row.ticket_number ?? ""}] ${priority === "urgent" ? "URGENT · " : ""}${subject || "Support request"} · ${context.workspace_name ?? ""}`,
            html: ticketHtml({
                ticket_number: row.ticket_number,
                subject,
                message,
                category,
                priority,
                source: t.source ?? "help_page",
                page: t.page ?? null,
                guide_step: t.guideStep ?? null,
                user_email: s.email,
                workspace_id: s.workspaceId,
                workspace_name: context.workspace_name,
                context,
                admin_url: app ? `${app}/dashboard/admin?support=${row.id}` : null,
            }),
            replyTo: s.email || undefined,
            fromName: "ScalePods Support",
        });
    } else if (hook) {
        // transition only (no mailer configured): the old n8n support webhook
        const secret = webhookSecret();
        try {
            const r = await fetch(hook, {
                method: "POST",
                headers: { "Content-Type": "application/json", ...(secret ? { "x-scalepods-secret": secret } : {}) },
                body: JSON.stringify({
                    to: SUPPORT_EMAIL,
                    ticket_id: row.id,
                    ticket_number: row.ticket_number,
                    subject,
                    message,
                    category,
                    priority,
                    source: t.source ?? "help_page",
                    page: t.page ?? null,
                    guide_step: t.guideStep ?? null,
                    user_email: s.email,
                    workspace_id: s.workspaceId,
                    workspace_name: context.workspace_name,
                    context,
                    admin_url: app ? `${app}/dashboard/admin?support=${row.id}` : null,
                }),
                signal: AbortSignal.timeout(10_000),
            });
            emailed = r.ok;
        } catch {
            emailed = false;
        }
    }
    if (emailed) await db.update(`support_tickets?id=${eq(row.id)}`, { emailed_at: new Date().toISOString() }).catch(() => undefined);
    return { id: row.id, number: row.ticket_number, emailed };
}
