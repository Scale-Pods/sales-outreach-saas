import { handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";

/** Where the workspace stands on each WhatsApp setup step, for the getting-started guide. Read-only. */
export const dynamic = "force-dynamic";

const safe = <T,>(p: Promise<T>, fallback: T) => p.catch(() => fallback);

export const GET = handle(async () => {
    const s = await requireWhatsAppAccess();
    const ws = eq(s.workspaceId);
    const [conns, approved, settings, phoneLeads, campaigns, inbound] = await Promise.all([
        safe(db.get<{ status: string }[]>(`whatsapp_connections?workspace_id=${ws}&select=status`), []),
        safe(db.count(`whatsapp_templates?workspace_id=${ws}&status=eq.APPROVED`), 0),
        safe(db.get<{ key: string; value: any }[]>(`workspace_settings?workspace_id=${ws}&key=in.(whatsapp.ai,whatsapp.kb,whatsapp.notify,whatsapp.guide)&select=key,value`), []),
        safe(db.count(`leads?workspace_id=${ws}&phone_e164=not.is.null`), 0),
        safe(db.count(`campaigns?workspace_id=${ws}&channel=eq.whatsapp`), 0),
        safe(db.count(`channel_messages?workspace_id=${ws}&channel=eq.whatsapp&direction=eq.inbound`), 0),
    ]);
    const has = (k: string) => settings.some((r) => r.key === k);
    const kb = settings.find((r) => r.key === "whatsapp.kb")?.value;
    return {
        dismissed: settings.find((r) => r.key === "whatsapp.guide")?.value?.dismissed === true,
        steps: {
            connect: conns.some((c) => c.status === "active"),
            templates: approved > 0,
            knowledge: Boolean(kb && (String(kb.companyBrief || "").trim() || (kb.faqs || []).length)),
            ai: has("whatsapp.ai"),
            alerts: has("whatsapp.notify"),
            leads: phoneLeads > 0,
            campaign: campaigns > 0,
            conversation: inbound > 0,
        },
    };
});
