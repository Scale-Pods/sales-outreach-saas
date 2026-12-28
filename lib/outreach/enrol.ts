/** Puts chosen leads into an email or WhatsApp campaign, for the Leads page and Outreach. Voice has its own upload. */
import { createAdminClient } from "@/lib/email/supabase/admin";
import { queryInChunks, writeInChunks } from "@/lib/email/chunked-supabase";
import { computeStepOneInitialNextSendAt } from "@/lib/email/scheduling";
import { stepOneNextSendAtForLead } from "@/lib/email/lead-schedule";
import { HttpError } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { enrolLeads } from "@/lib/whatsapp/campaign-admin";
import { cleanEmail } from "./person";
import { screenLeads } from "./screen";
import { clientStore } from "./store";

export const ENROL_LIMIT = 5000;

export type Enrolled = {
    added: number;
    already_in: number;
    /** no email for an email campaign, no number for a WhatsApp one */
    no_address: number;
    opted_out: number;
    /** added, though they replied to you before */
    already_replied: number;
    in_other_campaign: number;
    same_number: number;
    no_opt_in: number;
};

export type TargetCampaign = Record<string, any> & { id: string; name: string; status: string; channel: "email" | "whatsapp" };

export async function targetCampaign(workspaceId: string, id: string): Promise<TargetCampaign> {
    const [c] = await db.get<any[]>(`campaigns?id=${eq(id)}&workspace_id=${eq(workspaceId)}&select=*&limit=1`);
    if (!c || c.voice_enabled) throw new HttpError(404, "That email or WhatsApp campaign isn't in this workspace.");
    if (c.status === "completed" || c.status === "archived") throw new HttpError(409, "This campaign has finished.");
    return { ...c, channel: c.channel === "whatsapp" ? "whatsapp" : "email" };
}

export async function enrolIntoCampaign(workspaceId: string, campaign: TargetCampaign, leadIds: string[], supabase?: any): Promise<Enrolled> {
    const ids = [...new Set(leadIds)].slice(0, ENROL_LIMIT);
    const none: Enrolled = { added: 0, already_in: 0, no_address: 0, opted_out: 0, already_replied: 0, in_other_campaign: 0, same_number: 0, no_opt_in: 0 };
    if (!ids.length) return none;
    if (campaign.channel === "whatsapp") {
        const out = await enrolLeads(workspaceId, campaign.id, { lead_ids: ids });
        return { ...none, added: out.added, already_in: out.already_in, no_address: out.no_whatsapp_number, opted_out: out.opted_out, already_replied: out.already_replied, same_number: out.same_number, no_opt_in: out.no_opt_in };
    }
    return enrolEmail(supabase ?? createAdminClient(), workspaceId, campaign, ids);
}

async function enrolEmail(supabase: any, workspaceId: string, campaign: TargetCampaign, ids: string[]): Promise<Enrolled> {
    const rows = async (run: (chunk: string[]) => PromiseLike<{ data: any; error: any }>, list: string[]) =>
        queryInChunks(
            list,
            async (chunk) => {
                const { data, error } = await run(chunk);
                if (error) throw new Error(error.message);
                return (data ?? []) as any[];
            },
            { chunkSize: 200, concurrency: 4 },
        );
    const leads = await rows((c) => supabase.from("leads").select("*").eq("workspace_id", workspaceId).in("id", c), ids);
    const withEmail = leads.filter((l: any) => cleanEmail(l.email));
    const existing = new Set((await rows((c) => supabase.from("campaign_leads").select("lead_id").eq("campaign_id", campaign.id).in("lead_id", c), ids)).map((r: any) => r.lead_id));
    let candidates = withEmail.filter((l: any) => !existing.has(l.id));

    const screened = await screenLeads(clientStore(supabase), workspaceId, candidates);
    const optedOut = candidates.filter((l: any) => screened.blocked.has(l.id)).length;
    candidates = candidates.filter((l: any) => !screened.blocked.has(l.id));

    let inOther = 0;
    if (campaign.skip_if_in_other_campaign && candidates.length) {
        const busy = new Set(
            (await rows((c) => supabase.from("campaign_leads").select("lead_id").eq("workspace_id", workspaceId).neq("campaign_id", campaign.id).in("lead_id", c).in("status", ["pending", "queued", "sent"]), candidates.map((l: any) => l.id))).map((r: any) => r.lead_id),
        );
        inOther = candidates.filter((l: any) => busy.has(l.id)).length;
        candidates = candidates.filter((l: any) => !busy.has(l.id));
    }

    const { data: step1 } = await supabase.from("campaign_steps").select("*").eq("campaign_id", campaign.id).eq("step_order", 1).maybeSingle();
    const now = new Date();
    const hours = {
        timezone: campaign.timezone || "Asia/Kolkata",
        send_days: campaign.send_days || ["mon", "tue", "wed", "thu", "fri"],
        send_window_start: campaign.send_window_start || "09:00",
        send_window_end: campaign.send_window_end || "18:00",
    };
    const sameForAll = computeStepOneInitialNextSendAt(step1, hours, now);
    const enrolments = candidates.map((l: any) => ({
        workspace_id: workspaceId,
        campaign_id: campaign.id,
        lead_id: l.id,
        status: "pending",
        current_step_order: 1,
        next_send_at: campaign.send_in_lead_timezone === true ? stepOneNextSendAtForLead(step1, { ...campaign, send_window_end: hours.send_window_end } as any, l, now) : sameForAll,
    }));
    let added = 0;
    if (enrolments.length) {
        const counts = await writeInChunks(
            enrolments,
            async (chunk) => {
                const { data, error } = await supabase.from("campaign_leads").upsert(chunk, { onConflict: "campaign_id,lead_id", ignoreDuplicates: true }).select("id");
                if (error) throw new Error(error.message);
                return data?.length || 0;
            },
            { chunkSize: 500, concurrency: 2 },
        );
        added = counts.reduce((a, b) => a + b, 0);
    }
    return {
        added,
        already_in: existing.size,
        no_address: leads.length - withEmail.length,
        opted_out: optedOut,
        already_replied: candidates.filter((l: any) => screened.replied.has(l.id)).length,
        in_other_campaign: inOther,
        same_number: 0,
        no_opt_in: 0,
    };
}

/** One sentence for the person who added the leads. */
export function enrolSummary(e: Enrolled, channel: "email" | "whatsapp"): string {
    const left = [
        e.no_address ? `${e.no_address} without ${channel === "email" ? "an email" : "a WhatsApp number"}` : "",
        e.opted_out ? `${e.opted_out} opted out or blocked` : "",
        e.already_in ? `${e.already_in} already in` : "",
        e.in_other_campaign ? `${e.in_other_campaign} in another campaign` : "",
        e.same_number ? `${e.same_number} with a number that's already in` : "",
        e.no_opt_in ? `${e.no_opt_in} with no record that they agreed` : "",
    ].filter(Boolean);
    const warn = e.already_replied ? ` ${e.already_replied} of those added replied to you before.` : "";
    return `${left.length ? `Left out: ${left.join(", ")}.` : ""}${warn}`.trim();
}
