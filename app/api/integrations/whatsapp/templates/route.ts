import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { activeConnection, decryptSecret } from "@/lib/whatsapp/connections";
import { saveTemplates } from "@/lib/whatsapp/connect";
import {
    SALES_TEMPLATE_PREFIX,
    createCustomWhatsAppTemplate,
    fetchWabaTemplateStatuses,
    provisionWhatsAppTemplates,
    validateCustomTemplateInput,
} from "@/lib/whatsapp/templates";

/**
 * Sales templates on the connected WABA. Template approvals go to the shared Meta app's main webhook
 * (the HR app's), so this app reads their status from Meta instead.
 *   GET ?refresh=1                → stored list; refresh=1 reads Meta first
 *   POST { action: "provision" }  → creates any missing default sales templates
 *   POST { name, category, language, bodyText, exampleValues } → a custom template (name gets "sales_")
 */
export const dynamic = "force-dynamic";

async function connWithToken(workspaceId: string) {
    const conn = await activeConnection(workspaceId);
    const token = conn ? decryptSecret(conn.access_token_encrypted) : null;
    if (!conn || !token) throw new HttpError(409, "Connect a WhatsApp number first.");
    return { conn, token };
}

const list = (workspaceId: string) =>
    db.get<any[]>(`whatsapp_templates?workspace_id=${eq(workspaceId)}&order=name.asc&select=id,name,language,category,status,rejected_reason,is_custom,synced_at`);

export const GET = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    if (new URL(req.url).searchParams.get("refresh")) {
        const { conn, token } = await connWithToken(s.workspaceId);
        const live = await fetchWabaTemplateStatuses({ wabaId: conn.waba_id, accessToken: token });
        await saveTemplates(s.workspaceId, conn.id, live.templates);
    }
    return { templates: await list(s.workspaceId) };
});

const Custom = z.object({
    name: z.string().min(3).max(60),
    category: z.enum(["MARKETING", "UTILITY"]),
    language: z.string().min(2).max(10).default("en"),
    bodyText: z.string().min(1).max(1024),
    exampleValues: z.array(z.string()).max(10).default([]),
});

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess({ admin: true });
    const { conn, token } = await connWithToken(s.workspaceId);
    const body = await req.json().catch(() => null);
    if (body?.action === "provision") {
        const out = await provisionWhatsAppTemplates({ wabaId: conn.waba_id, accessToken: token });
        await saveTemplates(s.workspaceId, conn.id, out.templates);
        return { created: out.created_count, templates: await list(s.workspaceId) };
    }
    const parsed = Custom.safeParse(body);
    if (!parsed.success) throw new HttpError(400, "Name, category and body are required.");
    const input = { ...parsed.data, name: parsed.data.name.toLowerCase().replace(/[^a-z0-9_]/g, "_") };
    if (!input.name.startsWith(SALES_TEMPLATE_PREFIX)) input.name = SALES_TEMPLATE_PREFIX + input.name;
    const invalid = validateCustomTemplateInput(input);
    if (invalid) throw new HttpError(400, invalid);
    const created = await createCustomWhatsAppTemplate({ wabaId: conn.waba_id, accessToken: token, input });
    await saveTemplates(s.workspaceId, conn.id, { [input.name]: { ...created, is_custom: true } });
    return { template: created, templates: await list(s.workspaceId) };
});
