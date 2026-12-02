/**
 * Support tickets: saved in Supabase (support_tickets) and e-mailed to the developer team through the
 * n8n webhook "scalepods-support-ticket" (Gmail). Developers answer from Developer admin → Support.
 */
import { HttpError } from "@/lib/vapi/server";
import { voiceWebhook } from "@/lib/vapi/server";
import { SupabaseError, db, eq } from "@/lib/supabase/admin";
import { n8nWebhook } from "@/lib/voice/agents-server";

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

const MIGRATION = "Run supabase/migrations/20261202_support_runs_ai_key.sql in Supabase so tickets can be saved.";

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
    const hook = n8nWebhook("scalepods-support-ticket", "N8N_SUPPORT_WEBHOOK_URL");
    if (hook) {
        const app = (process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/$/, "");
        try {
            const r = await fetch(hook, {
                method: "POST",
                headers: { "Content-Type": "application/json", ...(voiceWebhook.secret ? { "x-scalepods-secret": voiceWebhook.secret } : {}) },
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
