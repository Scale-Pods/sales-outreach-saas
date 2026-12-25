import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { stepValuesForLead } from "@/lib/whatsapp/ai-variables";
import { loadAiSetup } from "@/lib/whatsapp/ai-reply";
import { CampaignAiInput, applyCampaignAi, loadCampaignAi } from "@/lib/whatsapp/campaign-ai";
import { templateProblems } from "@/lib/whatsapp/campaign-admin";
import { activeConnection } from "@/lib/whatsapp/connections";
import { WA_RATE_LIMITS, enforceWhatsAppRateLimit } from "@/lib/whatsapp/rate-limit";
import { sendWhatsApp } from "@/lib/whatsapp/send";
import { toE164 } from "@/lib/whatsapp/meta";
import { isAiParam } from "@/lib/whatsapp/variables";
import { DAILY_LIMIT_MESSAGE, takeAiTurn } from "@/lib/whatsapp/ai-limits";
import { readInput } from '@/lib/validation/input';

/**
 * POST { to, template, language, params[], lead_id?, connection_id?, campaign_id?, ai? } → sends one step
 * to your own number, filled in as it would be for that lead, so you can read it on a phone first.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const Body = z.object({
    to: z.string().min(6).max(32),
    template: z.string().min(1).max(512),
    language: z.string().max(15).default("en"),
    params: z.array(z.string().max(2000)).max(60).default([]),
    lead_id: z.string().uuid().optional(),
    connection_id: z.string().uuid().nullable().optional(),
    campaign_id: z.string().uuid().optional(),
    ai: CampaignAiInput.optional(),
});

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const limited = await enforceWhatsAppRateLimit(WA_RATE_LIMITS.testSend, s.workspaceId, req);
    if (limited) return limited;
    const parsed = Body.safeParse(await readInput(req, null));
    if (!parsed.success) throw new HttpError(400, "Choose a template and type your number.");
    const b = parsed.data;
    const to = toE164(b.to);
    if (!to) throw new HttpError(400, "Type your number with its country code, like +919876543210.");
    const conn = await activeConnection(s.workspaceId, b.connection_id);
    const problems = await templateProblems(s.workspaceId, [{ whatsapp_template: b.template, whatsapp_language: b.language }], conn?.id ?? null);
    if (problems.length) throw new HttpError(409, problems[0]);

    let values: string[] = [];
    if (b.params.length) {
        const [lead] = await db.get<any[]>(`leads?workspace_id=${eq(s.workspaceId)}${b.lead_id ? `&id=${eq(b.lead_id)}` : "&phone_e164=not.is.null&order=created_at.desc"}&select=*&limit=1`);
        if (!lead) throw new HttpError(409, "Add a lead first: the message is filled with a lead's details.");
        const [tpl] = await db.get<{ body_text: string | null }[]>(`whatsapp_templates?workspace_id=${eq(s.workspaceId)}&name=${eq(b.template)}&language=${eq(b.language)}&select=body_text&limit=1`);
        const usesAi = b.params.some(isAiParam);
        if (usesAi && !(await takeAiTurn(s.workspaceId, "assist")).ok) throw new HttpError(429, DAILY_LIMIT_MESSAGE);
        const chosen = b.ai ?? (b.campaign_id ? await loadCampaignAi(s.workspaceId, b.campaign_id) : undefined);
        const setup = usesAi ? await loadAiSetup(s.workspaceId).then((base) => (chosen ? applyCampaignAi(base, chosen, s.workspaceId) : base)) : undefined;
        const out = await stepValuesForLead({ workspaceId: s.workspaceId, lead, params: b.params, templateBody: tpl?.body_text ?? null, setup });
        if (!out.ok) throw new HttpError(409, out.error);
        values = out.values;
    }
    const res = await sendWhatsApp({ workspaceId: s.workspaceId, connectionId: conn?.id ?? null, to, template: { name: b.template, language: b.language, bodyParams: values }, meta: { sent_by: s.email, test: true } });
    if (!res.ok) throw new HttpError(res.status, res.error);
    return { ok: true };
});
