import { handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";

/** Where the workspace stands on each WhatsApp setup step, for the getting-started guide. Read-only. */
export const dynamic = "force-dynamic";

const safe = <T,>(p: Promise<T>, fallback: T) => p.catch(() => fallback);

export const GET = handle(async () => {
    const s = await requireWhatsAppAccess();
    const ws = eq(s.workspaceId);
    const [conns, approved, settings, phoneLeads, campaigns, inbound, docs] = await Promise.all([
        safe(db.get<{ status: string; payment: Record<string, any> | null }[]>(`whatsapp_connections?workspace_id=${ws}&select=status,payment`), []),
        safe(db.count(`whatsapp_templates?workspace_id=${ws}&status=eq.APPROVED`), 0),
        safe(db.get<{ key: string; value: any }[]>(`workspace_settings?workspace_id=${ws}&key=in.(whatsapp.ai,whatsapp.kb,whatsapp.notify,whatsapp.guide)&select=key,value`), []),
        safe(db.count(`leads?workspace_id=${ws}&phone_e164=not.is.null`), 0),
        safe(db.count(`campaigns?workspace_id=${ws}&channel=eq.whatsapp`), 0),
        safe(db.count(`channel_messages?workspace_id=${ws}&channel=eq.whatsapp&direction=eq.inbound`), 0),
        safe(db.count(`whatsapp_knowledge_files?workspace_id=${ws}`), 0),
    ]);
    const has = (k: string) => settings.some((r) => r.key === k);
    const kb = settings.find((r) => r.key === "whatsapp.kb")?.value;
    return {
        dismissed: settings.find((r) => r.key === "whatsapp.guide")?.value?.dismissed === true,
        steps: {
            connect: conns.some((c) => c.status === "active"),
            // Meta needs the business's own payment method for template messages; it can be added any time
            payment: conns.some((c) => c.status === "active" && c.payment?.has_payment_method === true),
            templates: approved > 0,
            knowledge: docs > 0 || Boolean(kb && (String(kb.companyBrief || "").trim() || (kb.faqs || []).length)),
            ai: has("whatsapp.ai"),
            alerts: has("whatsapp.notify"),
            leads: phoneLeads > 0,
            campaign: campaigns > 0,
            conversation: inbound > 0,
        },
    };
});
