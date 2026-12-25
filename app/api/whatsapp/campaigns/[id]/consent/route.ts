import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { ownCampaign } from "@/lib/whatsapp/campaign-admin";
import { leadsWithoutOptIn, phonesOfLeads, recordOptIns } from "@/lib/whatsapp/opt-in";
import { isOptInSource } from "@/lib/whatsapp/opt-in-sources";
import { readInput } from '@/lib/validation/input';

/**
 * What to do about people waiting in a campaign with no record that they agreed to messages.
 *   POST { action: "record", source, note? } → saves how they agreed, as the person pressing says
 *   POST { action: "skip" }                  → leaves them out: nothing is sent to them
 */
export const dynamic = "force-dynamic";

const Body = z.discriminatedUnion("action", [
    z.object({ action: z.literal("record"), source: z.string(), note: z.string().max(300).optional() }),
    z.object({ action: z.literal("skip") }),
]);

export const POST = handle(async (req, ctx) => {
    const s = await requireWhatsAppAccess();
    const { id } = await ctx.params;
    await ownCampaign(s.workspaceId, id);
    const parsed = Body.safeParse(await readInput(req, null));
    if (!parsed.success) throw new HttpError(400, "Choose how they agreed, or leave them out.");

    const waiting: { id: string; lead_id: string }[] = [];
    for (let offset = 0; offset < 50_000; offset += 1000) {
        const page = await db.get<{ id: string; lead_id: string }[]>(`campaign_leads?campaign_id=${eq(id)}&status=eq.pending&current_step_order=eq.1&select=id,lead_id&order=id.asc&limit=1000&offset=${offset}`);
        waiting.push(...page);
        if (page.length < 1000) break;
    }
    const unrecorded = await leadsWithoutOptIn(s.workspaceId, waiting.map((w) => w.lead_id));
    if (!unrecorded.size) return { people: 0 };

    if (parsed.data.action === "record") {
        if (!isOptInSource(parsed.data.source)) throw new HttpError(400, "Choose how they agreed.");
        const phones = await phonesOfLeads(s.workspaceId, [...unrecorded]);
        await recordOptIns({ workspaceId: s.workspaceId, phones: [...phones.values()].flat(), source: parsed.data.source, note: parsed.data.note, userEmail: s.email });
    } else {
        const rows = waiting.filter((w) => unrecorded.has(w.lead_id)).map((w) => w.id);
        for (let i = 0; i < rows.length; i += 200) {
            await db.update(`campaign_leads?id=in.(${rows.slice(i, i + 200).map(encodeURIComponent).join(",")})&status=eq.pending`, { status: "failed", next_send_at: null, failure_category: "no_opt_in", last_error: "No record that they agreed to WhatsApp messages.", updated_at: new Date().toISOString() });
        }
    }
    return { people: unrecorded.size };
});
