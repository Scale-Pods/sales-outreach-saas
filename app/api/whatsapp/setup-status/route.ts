import { handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import type { WaSetupStatus } from "@/lib/whatsapp/guide/steps";

/** Where the workspace stands on each WhatsApp setup step, for the getting-started list and the setup guide. Read-only. */
export const dynamic = "force-dynamic";

const safe = <T,>(p: Promise<T>, fallback: T) => p.catch(() => fallback);

export const GET = handle(async () => {
    const s = await requireWhatsAppAccess();
    const ws = eq(s.workspaceId);
    const [conns, templates, settings, phoneLeads, campaigns, inbound, docs] = await Promise.all([
        safe(db.get<{ status: string; payment: Record<string, any> | null }[]>(`whatsapp_connections?workspace_id=${ws}&select=status,payment`), []),
        safe(db.get<{ status: string; is_custom: boolean | null }[]>(`whatsapp_templates?workspace_id=${ws}&select=status,is_custom&limit=1000`), []),
        safe(db.get<{ key: string; value: any }[]>(`workspace_settings?workspace_id=${ws}&key=in.(whatsapp.ai,whatsapp.kb,whatsapp.notify,whatsapp.guide)&select=key,value`), []),
        safe(db.count(`leads?workspace_id=${ws}&phone_e164=not.is.null`), 0),
        safe(db.get<{ status: string }[]>(`campaigns?workspace_id=${ws}&channel=eq.whatsapp&select=status&limit=1000`), []),
        safe(db.count(`channel_messages?workspace_id=${ws}&channel=eq.whatsapp&direction=eq.inbound`), 0),
        safe(db.count(`whatsapp_knowledge_files?workspace_id=${ws}`), 0),
    ]);
    const has = (k: string) => settings.some((r) => r.key === k);
    const kb = settings.find((r) => r.key === "whatsapp.kb")?.value;
    const live = conns.filter((c) => c.status === "active");
    const connected = live.length > 0;
    const payment = live.some((c) => c.payment?.has_payment_method === true);
    const verifications = conns.map((c) => String(c.payment?.business_verification_status || "").toLowerCase());
    const count = (...states: string[]) => templates.filter((t) => states.includes(String(t.status).toUpperCase())).length;
    const approved = count("APPROVED");

    const status: WaSetupStatus = {
        connected: live.length,
        broken: conns.length - live.length,
        payment,
        verification: verifications.includes("verified")
            ? "verified"
            : verifications.includes("pending")
              ? "pending"
              : verifications.some((v) => v === "rejected" || v === "failed")
                ? "rejected"
                : "none",
        // MISSING is a starter template that was never created on the number
        templates: { sent: templates.length - count("MISSING"), own: templates.filter((t) => t.is_custom).length, approved, pending: count("PENDING", "IN_APPEAL"), rejected: count("REJECTED") },
        leads: phoneLeads > 0,
        campaigns: campaigns.length,
        live: campaigns.some((c) => c.status !== "draft"),
        replies: inbound > 0,
    };
    return {
        status,
        dismissed: settings.find((r) => r.key === "whatsapp.guide")?.value?.dismissed === true,
        steps: {
            connect: connected,
            // Meta needs the business's own payment method for template messages; it can be added any time
            payment,
            templates: approved > 0,
            knowledge: docs > 0 || Boolean(kb && (String(kb.companyBrief || "").trim() || (kb.faqs || []).length)),
            ai: has("whatsapp.ai"),
            alerts: has("whatsapp.notify"),
            leads: phoneLeads > 0,
            campaign: campaigns.length > 0,
            conversation: inbound > 0,
        },
    };
});
