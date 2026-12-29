import { fillVariables } from "@/lib/whatsapp/template-rules";
import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { db, eq } from "@/lib/supabase/admin";
import { stepValuesForLead } from "@/lib/whatsapp/ai-variables";
import { loadAiSetup } from "@/lib/whatsapp/ai-reply";
import { CampaignAiInput, applyCampaignAi, loadCampaignAi } from "@/lib/whatsapp/campaign-ai";
import { WA_RATE_LIMITS, enforceWhatsAppRateLimit } from "@/lib/whatsapp/rate-limit";
import { isAiParam } from "@/lib/whatsapp/variables";
import { DAILY_LIMIT_MESSAGE, takeAiTurn } from "@/lib/whatsapp/ai-limits";
import { readInput } from '@/lib/validation/input';

/**
 * POST { template, language, params[], campaign_id?, lead_ids? } → how one step will read for up to
 * 3 real leads: the campaign's own leads when it has some, else the workspace's latest leads with a
 * WhatsApp number. AI values are written fresh, so the sent message can word them a little differently.
 * Sends nothing.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const Body = z.object({
    template: z.string().min(1).max(512),
    language: z.string().max(15).default("en"),
    params: z.array(z.string().max(2000)).max(60).default([]),
    campaign_id: z.string().uuid().optional(),
    lead_ids: z.array(z.string().uuid()).max(3).optional(),
    /** the knowledge chosen in the editor, saved or not */
    ai: CampaignAiInput.optional(),
});

type Lead = { id: string; first_name: string | null; last_name: string | null; company: string | null; job_title: string | null; email: string | null; custom_fields: Record<string, unknown> | null; custom_variables?: Record<string, unknown> | null };
const COLS = "id,first_name,last_name,company,job_title,email,website,city,state,country,custom_fields,custom_variables";

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const parsed = Body.safeParse(await readInput(req, null));
    if (!parsed.success) throw new HttpError(400, "Choose a template first.");
    const b = parsed.data;

    const [tpl] = await db.get<{ body_text: string | null; header_format?: string | null; components?: Record<string, unknown>[] | null }[]>(
        `whatsapp_templates?workspace_id=${eq(s.workspaceId)}&name=${eq(b.template)}&language=${eq(b.language)}&select=body_text,header_format,components&limit=1`,
    );
    if (!tpl?.body_text) throw new HttpError(404, "That template's text isn't saved here yet. Check its status on the WhatsApp settings page.");

    let leads: Lead[] = [];
    if (b.lead_ids?.length) {
        leads = await db.get<Lead[]>(`leads?workspace_id=${eq(s.workspaceId)}&id=in.(${b.lead_ids.join(",")})&select=${COLS}`);
    } else if (b.campaign_id) {
        const enrolled = await db.get<{ lead_id: string }[]>(`campaign_leads?workspace_id=${eq(s.workspaceId)}&campaign_id=${eq(b.campaign_id)}&select=lead_id&limit=3`).catch(() => []);
        if (enrolled.length) leads = await db.get<Lead[]>(`leads?workspace_id=${eq(s.workspaceId)}&id=in.(${enrolled.map((e) => e.lead_id).join(",")})&select=${COLS}`);
    }
    if (!leads.length) leads = await db.get<Lead[]>(`leads?workspace_id=${eq(s.workspaceId)}&phone_e164=not.is.null&select=${COLS}&order=created_at.desc&limit=3`);
    if (!leads.length) return { previews: [], note: "Add a lead with a WhatsApp number to see a preview with real data." };

    const usesAi = b.params.some(isAiParam);
    if (usesAi) {
        const limited = await enforceWhatsAppRateLimit(WA_RATE_LIMITS.aiDraft, s.workspaceId, req);
        if (limited) return limited;
        if (!(await takeAiTurn(s.workspaceId, "assist")).ok) throw new HttpError(429, DAILY_LIMIT_MESSAGE);
    }
    const chosen = b.ai ?? (b.campaign_id ? await loadCampaignAi(s.workspaceId, b.campaign_id) : undefined);
    const setup = usesAi ? await loadAiSetup(s.workspaceId).then((base) => (chosen ? applyCampaignAi(base, chosen, s.workspaceId) : base)) : undefined;
    const previews = [];
    for (const lead of leads.slice(0, 3)) {
        const out = await stepValuesForLead({ workspaceId: s.workspaceId, lead, params: b.params, templateBody: tpl.body_text, setup });
        previews.push({
            lead_id: lead.id,
            lead: [lead.first_name, lead.last_name].filter(Boolean).join(" ") || lead.company || "Lead",
            ...(out.ok ? { values: out.values, text: fillVariables(tpl.body_text, out.values) } : { error: out.error }),
        });
    }
    return {
        previews,
        template: {
            name: b.template,
            language: b.language,
            header_format: tpl.header_format ?? null,
            components: tpl.components ?? null,
        },
    };
});
