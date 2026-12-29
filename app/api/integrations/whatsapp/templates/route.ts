import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { WA_RATE_LIMITS, enforceWhatsAppRateLimit } from "@/lib/whatsapp/rate-limit";
import { activeConnectionWithToken } from "@/lib/whatsapp/connections";
import { editBuiltTemplate, readTemplateForEdit, submitBuiltTemplate } from "@/lib/whatsapp/template-builder";
import { orderButtons } from "@/lib/whatsapp/meta-template";
import { clickBase } from "@/lib/whatsapp/clicks";
import { saveTemplates } from "@/lib/whatsapp/connect";
import {
    SALES_TEMPLATE_PREFIX,
    createCustomWhatsAppTemplate,
    fetchWabaTemplateStatuses,
    provisionWhatsAppTemplates,
    validateCustomTemplateInput,
} from "@/lib/whatsapp/templates";
import { readInput } from '@/lib/validation/input';
import { plainIssue } from '@/lib/validation/limits';

/**
 * Sales templates on the connected WABA. Template approvals go to the shared Meta app's main webhook
 * (the HR app's), so this app reads their status from Meta instead.
 *   GET ?refresh=1                → stored list; refresh=1 reads Meta first
 *   POST { action: "provision" }  → creates any missing default sales templates
 *   POST { name, category, language, bodyText, exampleValues } → a custom template (name gets "sales_")
 */
export const dynamic = "force-dynamic";

async function connWithToken(workspaceId: string, connectionId?: string | null) {
    const found = await activeConnectionWithToken(workspaceId, connectionId);
    if (!found) throw new HttpError(409, "Connect a WhatsApp number first, or connect it again if its login can't be read.");
    return found;
}

const list = (workspaceId: string) =>
    db.get<any[]>(`whatsapp_templates?workspace_id=${eq(workspaceId)}&select=*&order=name.asc`).then((rows) =>
        rows.map((r) => ({
            id: r.id,
            meta_id: r.meta_template_id ?? null,
            connection_id: r.connection_id,
            name: r.name,
            language: r.language,
            category: r.category,
            status: r.status,
            rejected_reason: r.rejected_reason,
            is_custom: r.is_custom,
            body_text: r.body_text,
            header_format: r.header_format ?? null,
            components: r.components ?? null,
            parameter_format: r.parameter_format ?? null,
            sub_category: r.sub_category ?? null,
            variable_bindings: r.variable_bindings ?? null,
            tracked_links: r.tracked_links ?? null,
            synced_at: r.synced_at,
        })),
    );

export const GET = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const q = new URL(req.url).searchParams;
    if (q.get("refresh")) {
        const limited = await enforceWhatsAppRateLimit(WA_RATE_LIMITS.templateRefresh, s.workspaceId, req);
        if (limited) return limited;
        const { conn, token } = await connWithToken(s.workspaceId, q.get("connection_id"));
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

const text = z.string().max(40);
const Button = z.discriminatedUnion("type", [
    z.object({ type: z.literal("QUICK_REPLY"), text }),
    z.object({ type: z.literal("URL"), text, url: z.string().max(2000), sample: z.string().max(2000).optional(), count: z.boolean().optional() }),
    z.object({ type: z.literal("PHONE_NUMBER"), text, phone_number: z.string().max(20) }),
    z.object({ type: z.literal("COPY_CODE"), text, example: z.string().max(20) }),
    z.object({ type: z.literal("VOICE_CALL"), text, activeDays: z.number().int().min(1).max(30).optional() }),
    z.object({ type: z.literal("FLOW"), text, flow_id: z.string().max(40) }),
]);
/** What a built template is made of, shared by creating and editing. */
const Parts = {
    kind: z.enum(["DEFAULT", "LIMITED_TIME_OFFER", "CALL_PERMISSION"]).default("DEFAULT"),
    variableType: z.enum(["NUMBER", "NAMED"]).default("NUMBER"),
    headerFormat: z.enum(["NONE", "TEXT", "IMAGE", "VIDEO", "DOCUMENT", "LOCATION"]).default("NONE"),
    headerText: z.string().max(60).optional(),
    headerSample: z.string().max(60).optional(),
    headerMedia: z.object({ handle: z.string().min(1), path: z.string().min(1), mime: z.string().min(1) }).nullable().optional(),
    // Meta counts a variable as one character, so the raw text can be longer than 1,024; checkTemplate decides
    body: z.string().max(4096).default(""),
    samples: z.array(z.string().max(1000)).max(50).default([]),
    footer: z.string().max(60).optional(),
    buttons: z.array(Button).max(10).default([]),
    ttlSeconds: z.number().int().positive().nullable().optional(),
    offerText: z.string().max(16).optional(),
    offerExpires: z.boolean().optional(),
    linkTracking: z.boolean().optional(),
    auth: z
        .object({
            securityRecommendation: z.boolean(),
            expiryMinutes: z.number().int().min(1).max(90).nullable(),
            otpType: z.enum(["COPY_CODE", "ONE_TAP", "ZERO_TAP"]),
            buttonText: z.string().max(25),
            packageName: z.string().max(224),
            signatureHash: z.string().max(11),
            zeroTapAccepted: z.boolean(),
        })
        .optional(),
    /** which lead field or upload column fills each variable, by slot key */
    bindings: z.record(z.string().max(80), z.string().max(80)).default({}),
};
const Built = z.object({
    builder: z.literal(true),
    name: z.string().min(1).max(512),
    category: z.enum(["MARKETING", "UTILITY", "AUTHENTICATION"]),
    language: z.string().min(2).max(10).default("en"),
    ...Parts,
});

/**
 * A website button with "count who clicks" on: Meta gets our own short address in its place, and the
 * page it should open is kept here. Refused before anything goes to Meta when it couldn't work.
 */
async function withCountedLinks(req: Request, buttons: z.infer<typeof Button>[]) {
    const ordered = orderButtons(buttons);
    const links: Record<string, string> = {};
    if (!ordered.some((b) => b.type === "URL" && b.count)) return { buttons: ordered, links };
    const base = clickBase(new URL(req.url).origin);
    if (!base) throw new HttpError(409, "Counting clicks needs the app to be on an https address.");
    await db.get("whatsapp_templates?select=tracked_links&limit=1").catch(() => {
        throw new HttpError(503, "To count clicks, run 20270110_whatsapp_optin_inbox_clicks.sql in Supabase first.");
    });
    const out = ordered.map((b, i) => {
        if (b.type !== "URL" || !b.count) return b;
        if (!/^https:\/\/[^\s{}]+$/.test(b.url.trim())) throw new HttpError(400, "A button that counts clicks needs one full https:// address, without a variable.");
        links[String(i)] = b.url.trim();
        return { ...b, url: `${base}/w/{{1}}`, sample: `${base}/w/example` };
    });
    return { buttons: out, links };
}

/** Remembers the column choices. False when the database doesn't have the column for them yet. */
const saveBindings = (filter: string, bindings: Record<string, string>) =>
    db.update(`whatsapp_templates?${filter}`, { variable_bindings: bindings }).then(
        () => true,
        () => false,
    );

/** Meta's passcode templates have fixed wording; this is what the list and preview show. */
const PASSCODE_BODY = "*{{1}}* is your verification code.";

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess({ admin: true });
    const limited = await enforceWhatsAppRateLimit(WA_RATE_LIMITS.templateMutate, s.workspaceId, req);
    if (limited) return limited;
    const body = await readInput(req, null);
    // a workspace with several numbers says which one's account the template goes on; default otherwise
    const { conn, token } = await connWithToken(s.workspaceId, typeof body?.connection_id === "string" ? body.connection_id : null);
    if (body?.builder === true) {
        const parsed = Built.safeParse(body);
        if (!parsed.success) throw new HttpError(400, plainIssue(parsed.error, "Check the template."));
        const d = parsed.data;
        let name = d.name.toLowerCase().replace(/[^a-z0-9_]/g, "_");
        if (!name.startsWith(SALES_TEMPLATE_PREFIX)) name = SALES_TEMPLATE_PREFIX + name;
        if (d.headerMedia && !d.headerMedia.path.startsWith(`${s.workspaceId}/`)) throw new HttpError(400, "Upload the header file again.");
        const others = await db
            .get<{ name: string; body_text: string | null; components?: Array<Record<string, any>> | null }[]>(`whatsapp_templates?connection_id=${eq(conn.id)}&select=*`)
            .catch(() => []);
        const existing = others
            .filter((o) => o.body_text)
            .map((o) => ({ name: o.name, body: String(o.body_text), footer: String(o.components?.find((c) => String(c?.type).toUpperCase() === "FOOTER")?.text ?? "") }));
        if (name.length > 512) throw new HttpError(400, "The name is too long (512 characters at most, including sales_).");
        const counted = await withCountedLinks(req, d.buttons);
        const draft = { ...d, buttons: counted.buttons, name, headerMediaHandle: d.headerMedia?.handle ?? null, existing };
        const out = await submitBuiltTemplate({ wabaId: conn.waba_id, token, draft });
        await saveTemplates(s.workspaceId, conn.id, {
            [name]: { name, language: d.language, status: out.status as any, category: out.category, meta_id: out.metaId ?? undefined, is_custom: true, body_text: d.category === "AUTHENTICATION" ? PASSCODE_BODY : d.body, updated_at: new Date().toISOString() },
        });
        await db
            .update(`whatsapp_templates?connection_id=${eq(conn.id)}&name=${eq(name)}&language=${eq(d.language)}`, {
                components: out.components,
                header_format: d.headerFormat === "NONE" ? null : d.headerFormat,
                header_media_path: d.headerMedia?.path ?? null,
                header_media_mime: d.headerMedia?.mime ?? null,
            })
            .catch(() => undefined); // before the template-builder migration runs, the layout isn't stored
        if (Object.keys(counted.links).length) await db.update(`whatsapp_templates?connection_id=${eq(conn.id)}&name=${eq(name)}&language=${eq(d.language)}`, { tracked_links: counted.links });
        const bindingsSaved = !Object.keys(d.bindings).length || (await saveBindings(`connection_id=${eq(conn.id)}&name=${eq(name)}&language=${eq(d.language)}`, d.bindings));
        return { template: { name, status: out.status }, bindingsSaved, templates: await list(s.workspaceId) };
    }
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

const EditBuilt = z.object({
    id: z.string().uuid(),
    connection_id: z.string().uuid().nullable().optional(),
    category: z.enum(["MARKETING", "UTILITY"]),
    ...Parts,
});

export const PATCH = handle(async (req) => {
    const s = await requireWhatsAppAccess({ admin: true });
    const parsed = EditBuilt.safeParse(await readInput(req, null));
    if (!parsed.success) throw new HttpError(400, plainIssue(parsed.error, "Check the template changes."));
    const d = parsed.data;

    const [row] = await db.get<any[]>(
        `whatsapp_templates?id=${eq(d.id)}&workspace_id=${eq(s.workspaceId)}&select=*&limit=1`,
    );
    if (!row) throw new HttpError(404, "That template isn't in this workspace.");
    if (!row.meta_template_id) {
        throw new HttpError(409, "This template doesn't have a Meta ID saved yet. Click Check status first, then try editing again.");
    }
    if (d.headerMedia && !d.headerMedia.path.startsWith(`${s.workspaceId}/`)) {
        throw new HttpError(400, "Upload the header file again.");
    }
    const { conn, token } = await connWithToken(s.workspaceId, d.connection_id ?? row.connection_id ?? null);
    const others = await db
        .get<{ name: string; body_text: string | null; components?: Array<Record<string, any>> | null }[]>(
            `whatsapp_templates?connection_id=${eq(conn.id)}&select=*`,
        )
        .catch(() => []);
    const existing = others
        .filter((o) => o.body_text && o.name !== row.name)
        .map((o) => ({
            name: o.name,
            body: String(o.body_text),
            footer: String(o.components?.find((c) => String(c?.type).toUpperCase() === "FOOTER")?.text ?? ""),
        }));

    // what Meta has now, not our stored copy, decides whether this edit is safe
    const live = await readTemplateForEdit({ metaId: String(row.meta_template_id), token });
    const status = live.status || String(row.status || "").toUpperCase();
    const counted = await withCountedLinks(req, d.buttons);
    const out = await editBuiltTemplate({
        metaId: String(row.meta_template_id),
        token,
        currentStatus: status,
        draft: {
            ...d,
            buttons: counted.buttons,
            name: row.name,
            language: row.language || "en",
            category: status === "REJECTED" ? d.category : ((live.category || row.category || d.category) as "MARKETING" | "UTILITY"),
            headerMediaHandle: d.headerMedia?.handle ?? null,
            existing,
        },
    });

    await db.update(`whatsapp_templates?id=${eq(row.id)}&workspace_id=${eq(s.workspaceId)}`, {
        status: "PENDING",
        category: out.category,
        body_text: d.body,
        rejected_reason: null,
        components: out.components,
        header_format: d.headerFormat === "NONE" ? null : d.headerFormat,
        ...(d.headerMedia ? { header_media_path: d.headerMedia.path, header_media_mime: d.headerMedia.mime } : {}),
        synced_at: new Date().toISOString(),
    });
    // cleared too when counting was switched off, so an old destination can't come back
    if (Object.keys(counted.links).length || row.tracked_links) await db.update(`whatsapp_templates?id=${eq(row.id)}`, { tracked_links: Object.keys(counted.links).length ? counted.links : null });
    const bindingsSaved = await saveBindings(`id=${eq(row.id)}`, d.bindings);
    return { template: { id: row.id, name: row.name, status: "PENDING" }, bindingsSaved: bindingsSaved || !Object.keys(d.bindings).length, templates: await list(s.workspaceId) };
});
