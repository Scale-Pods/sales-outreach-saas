import { z } from "zod";
import { NextResponse } from "next/server";
import { leadsWithoutOptIn, sendingRules } from "@/lib/whatsapp/opt-in";
import { versionB } from "@/lib/whatsapp/step-options";
import { HttpError, handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { removeCampaignAi, saveCampaignAi } from "@/lib/whatsapp/campaign-ai";
import { reconsiderWaiting, removeCampaignSchedule, saveCampaignSchedule } from "@/lib/whatsapp/campaign-schedule";
import { CampaignInput, connectionPatch, ownCampaign, replaceSteps, saveCampaignNumber, templateProblems, validTimezone } from "@/lib/whatsapp/campaign-admin";
import { checkMissingVariableCoverage } from "@/lib/whatsapp/variables";
import { readInput } from '@/lib/validation/input';
import { plainIssue } from '@/lib/validation/limits';

/**
 *   PATCH { status: "active" | "paused" }  → launch, pause or resume (launch checks the templates are approved
 *                                             and, unless turned off, that everyone waiting agreed to messages)
 *   PATCH { keep: { step_order, version } } → end a step's A/B test: everyone still to get it gets that version
 *   PATCH { ...campaign fields, steps }     → edit a draft or paused campaign
 *   DELETE                                  → delete a draft, paused or completed campaign
 */
export const dynamic = "force-dynamic";

const StatusBody = z.object({ status: z.enum(["active", "paused"]) });
const KeepBody = z.object({ keep: z.object({ step_order: z.number().int().min(1).max(10), version: z.enum(["a", "b"]) }) });

/** People still waiting for their first message. */
async function waitingForFirst(campaignId: string): Promise<string[]> {
    const ids: string[] = [];
    for (let offset = 0; offset < 50_000; offset += 1000) {
        const page = await db.get<{ lead_id: string }[]>(`campaign_leads?campaign_id=${eq(campaignId)}&status=eq.pending&current_step_order=eq.1&select=lead_id&order=id.asc&limit=1000&offset=${offset}`);
        ids.push(...page.map((r) => r.lead_id));
        if (page.length < 1000) break;
    }
    return ids;
}

export const PATCH = handle(async (req, ctx) => {
    const s = await requireWhatsAppAccess();
    const { id } = await ctx.params;
    const camp = await ownCampaign(s.workspaceId, id);
    const body = await readInput(req, null, { names: { name: 'Campaign name' } });
    const now = new Date().toISOString();

    const keep = KeepBody.safeParse(body);
    if (keep.success) {
        const { step_order, version } = keep.data.keep;
        const [step] = await db.get<any[]>(`campaign_steps?campaign_id=${eq(id)}&step_order=eq.${step_order}&select=*&limit=1`);
        const b = versionB(step?.variants);
        if (!step || !b) throw new HttpError(409, "That step isn't comparing two messages.");
        await db.update(`campaign_steps?id=${eq(step.id)}`, { ...(version === "b" ? { whatsapp_template: b.template, whatsapp_language: b.language, whatsapp_params: b.params } : {}), variants: [] });
        return { ok: true };
    }

    const st = StatusBody.safeParse(body);
    if (st.success) {
        if (camp.status === "completed") throw new HttpError(409, "This campaign has finished.");
        let warnings: string[] = [];
        if (st.data.status === "active") {
            const steps = await db.get<any[]>(`campaign_steps?campaign_id=${eq(id)}&select=step_order,whatsapp_template,whatsapp_language,whatsapp_params,variants`);
            if (!steps.length) throw new HttpError(409, "Add at least one step first.");
            const problems = await templateProblems(s.workspaceId, steps, camp.whatsapp_connection_id ?? null);
            if (problems.length) throw new HttpError(409, `Can't start yet: ${problems.join(" ")}`);
            const enrolled = await db.get<{ lead_id: string }[]>(`campaign_leads?campaign_id=${eq(id)}&select=lead_id&limit=1000`);
            if (!enrolled.length) throw new HttpError(409, "Add leads with a WhatsApp number first.");
            const leadRows = await db
                .get<any[]>(
                    `leads?workspace_id=${eq(s.workspaceId)}&id=in.(${[...new Set(enrolled.map((e) => e.lead_id))].slice(0, 200).map(encodeURIComponent).join(",")})&select=first_name,last_name,company,job_title,email,website,city,state,country,custom_fields,custom_variables`,
                )
                .catch(() => []);
            const versions = steps.flatMap((x) => {
                const b = versionB(x.variants);
                return b ? [x, { ...x, whatsapp_template: b.template, whatsapp_language: b.language, whatsapp_params: b.params }] : [x];
            });
            const coverage = checkMissingVariableCoverage(versions, leadRows);
            if (coverage.blocking.length) {
                throw new HttpError(409, `Can't start yet: ${coverage.blocking.join(" ")}`);
            }
            warnings = coverage.warnings;
            if ((await sendingRules(s.workspaceId)).requireOptIn) {
                const unrecorded = await leadsWithoutOptIn(s.workspaceId, await waitingForFirst(id));
                if (unrecorded.size) {
                    const n = unrecorded.size;
                    // the campaign list offers to record it; other screens show the sentence
                    return NextResponse.json({ error: `${n.toLocaleString()} ${n === 1 ? "person in this campaign has" : "people in this campaign have"} no record that they agreed to get WhatsApp messages. Press ${camp.status === "paused" ? "Resume" : "Start"} on the campaign list to record how they agreed.`, code: "needs_opt_in", count: n }, { status: 409 });
                }
            }
        }
        const [updated] = await db.update<any[]>(`campaigns?id=${eq(id)}`, { status: st.data.status, updated_at: now });
        return { campaign: updated, warnings };
    }

    if (camp.status === "active") throw new HttpError(409, "Pause the campaign before editing it.");
    const parsed = CampaignInput.safeParse(body);
    if (!parsed.success) throw new HttpError(400, plainIssue(parsed.error, "Check the campaign details."));
    const c = parsed.data;
    if (!validTimezone(c.timezone)) throw new HttpError(400, "That time zone isn't recognised.");
    if (c.send_window_start === c.send_window_end) throw new HttpError(400, "The sending hours can't start and end at the same time.");
    const numberPatch = await connectionPatch(s.workspaceId, c.connection_id);
    const [updated] = await db.update<any[]>(`campaigns?id=${eq(id)}`, {
        name: c.name,
        timezone: c.timezone,
        send_days: c.send_days,
        send_window_start: c.send_window_start,
        send_window_end: c.send_window_end,
        stop_on_reply: c.stop_on_reply,
        updated_at: now,
    });
    await replaceSteps(s.workspaceId, id, c.steps);
    await saveCampaignNumber(id, numberPatch);
    if (c.ai) await saveCampaignAi(s.workspaceId, id, c.ai, s.userId);
    if (c.schedule) await saveCampaignSchedule(s.workspaceId, id, c.schedule, s.userId);
    await reconsiderWaiting(id, c.steps.map((st, i) => ({ ...st, step_order: i + 1 })));
    return { campaign: { ...updated, ...numberPatch } };
});

export const DELETE = handle(async (_req, ctx) => {
    const s = await requireWhatsAppAccess();
    const { id } = await ctx.params;
    const camp = await ownCampaign(s.workspaceId, id);
    if (camp.status === "active") throw new HttpError(409, "Pause the campaign before deleting it.");
    await db.remove(`campaigns?id=${eq(id)}`);
    await removeCampaignAi(s.workspaceId, id);
    await removeCampaignSchedule(s.workspaceId, id);
    return { ok: true };
});
