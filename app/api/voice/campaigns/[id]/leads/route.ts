import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { getCampaign } from "@/lib/voice/campaigns/campaigns";
import { reserveLeads } from "@/lib/platform/plan";

type Ctx = { params: Promise<{ id: string }> };
type InLead = Record<string, unknown>;

const STD = new Set(["phone", "email", "first_name", "last_name", "company", "job_title", "website"]);
const MAX = 2000;

/** Excel shows long numbers as 9.19373E+11 and drops the last digits — they can't be recovered. */
const SCIENTIFIC = /^\s*\d+(\.\d+)?e\+?\d+\s*$/i;

/**
 * "+1 (415) 555-0123" → "+14155550123". Numbers without "+" get the default country code,
 * unless they already start with it and a full national number follows (919876543210 with
 * default 91 stays +919876543210 instead of becoming +91919876543210).
 */
function normalizePhone(raw: unknown, cc: string) {
    let s = String(raw ?? "").trim();
    if (!s || SCIENTIFIC.test(s)) return null;
    if (s.startsWith("00")) s = "+" + s.slice(2);
    let digits = s.replace(/\D/g, "");
    if (!s.startsWith("+")) {
        digits = digits.replace(/^0+/, "");
        const hasCc = !!cc && digits.startsWith(cc) && digits.length - cc.length >= 10;
        if (!hasCc) {
            if (!cc) return digits.length >= 11 ? `+${digits}` : null;
            digits = cc + digits;
        }
    }
    return digits.length >= 8 && digits.length <= 15 && !digits.startsWith("0") ? `+${digits}` : null;
}

/**
 * Adds leads to a campaign. Leads are upserted by email (leads without an email get a
 * placeholder <digits>@phone.invalid that can never receive mail). Adding them to the
 * campaign schedules call_1..call_N automatically (database trigger). Leads already
 * reply-tracked (a real call happened before) are added but never called again.
 */
export const POST = handle(async (req, ctx: Ctx) => {
    const s = await requireRealWorkspace();
    const { id } = await ctx.params;
    const c = await getCampaign(s.workspaceId, id);
    const body = (await req.json().catch(() => ({}))) as { leads?: InLead[]; defaultCountryCode?: string };
    const rows = Array.isArray(body.leads) ? body.leads : [];
    if (!rows.length) throw new HttpError(400, "No leads in the file");
    if (rows.length > MAX) throw new HttpError(400, `Upload at most ${MAX} leads at a time`);
    const cc = String(body.defaultCountryCode || "").replace(/\D/g, "").slice(0, 4);

    const invalid: { row: number; reason: string }[] = [];
    const byEmail = new Map<string, Record<string, unknown>>();
    const seenPhones = new Set<string>();
    rows.forEach((r, i) => {
        const phone = normalizePhone(r.phone, cc);
        if (!phone)
            return invalid.push({
                row: i + 1,
                reason: SCIENTIFIC.test(String(r.phone ?? ""))
                    ? `phone "${String(r.phone).slice(0, 20)}" was changed by Excel — format the phone column as Text and type the number with + and country code`
                    : `invalid phone "${String(r.phone ?? "").slice(0, 30)}"`,
            });
        if (seenPhones.has(phone)) return invalid.push({ row: i + 1, reason: `duplicate phone ${phone}` });
        seenPhones.add(phone);
        const emailRaw = String(r.email ?? "").trim().toLowerCase();
        const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw) ? emailRaw : `${phone.slice(1)}@phone.invalid`;
        const custom: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(r)) if (!STD.has(k) && v !== "" && v != null) custom[k.slice(0, 60)] = String(v).slice(0, 500);
        const str = (k: string) => (r[k] == null || r[k] === "" ? null : String(r[k]).trim().slice(0, 200));
        byEmail.set(email, {
            workspace_id: s.workspaceId,
            email,
            phone,
            first_name: str("first_name"),
            last_name: str("last_name"),
            company: str("company"),
            job_title: str("job_title"),
            website: str("website"),
            custom_fields: custom,
        });
    });
    const leads = [...byEmail.values()];
    // room is claimed first, so two uploads at once cannot both slip under the plan's lead allowance
    const claim = leads.length ? await reserveLeads(s.workspaceId, leads.length, s, { campaign_id: c.id }) : null;

    let added = 0;
    let alreadyInCampaign = 0;
    let replyTracked = 0;
    try {
    for (let i = 0; i < leads.length; i += 500) {
        const chunk = leads.slice(i, i + 500);
        // New leads are inserted; existing ones (same email) keep their data, only a missing phone is filled in.
        await db.insert("leads", chunk, { upsert: "workspace_id,email", ignoreDuplicates: true });
        const saved: { id: string; email: string; phone: string | null; call_reply_track: boolean; first_name: string | null; last_name: string | null; company: string | null; job_title: string | null; custom_fields: Record<string, unknown> | null }[] = [];
        for (let j = 0; j < chunk.length; j += 80) {
            const list = chunk.slice(j, j + 80).map((l) => `"${String(l.email).replace(/"/g, "")}"`).join(",");
            saved.push(
                ...(await db.get<any[]>(`leads?workspace_id=${eq(s.workspaceId)}&email=in.(${encodeURIComponent(list)})&select=id,email,phone,call_reply_track,first_name,last_name,company,job_title,custom_fields`)),
            );
        }
        // Existing leads: fill empty fields and merge the uploaded {{variable}} columns (new values win).
        for (const l of saved) {
            const up = byEmail.get(l.email) as Record<string, any> | undefined;
            if (!up) continue;
            const patch: Record<string, unknown> = {};
            for (const k of ["phone", "first_name", "last_name", "company", "job_title"] as const) if (!l[k] && up[k]) patch[k] = up[k];
            const merged = { ...(l.custom_fields ?? {}), ...(up.custom_fields ?? {}) };
            if (JSON.stringify(merged) !== JSON.stringify(l.custom_fields ?? {})) patch.custom_fields = merged;
            if (Object.keys(patch).length) await db.update(`leads?id=${eq(l.id)}&workspace_id=${eq(s.workspaceId)}`, patch);
        }
        replyTracked += saved.filter((l) => l.call_reply_track).length;
        const inserted = await db.insert<any[]>(
            "campaign_leads",
            saved.map((l) => ({ workspace_id: s.workspaceId, campaign_id: c.id, lead_id: l.id })),
            { upsert: "campaign_id,lead_id", ignoreDuplicates: true },
        );
        added += inserted.length;
        alreadyInCampaign += saved.length - inserted.length;
    }
    } catch (e) {
        await claim?.commit(added); // keep what was really added, give back the rest
        throw e;
    }
    await claim?.commit(added);
    const scheduled = await db.get<any[]>(`voice_call_attempts?campaign_id=${eq(c.id)}&status=eq.scheduled&select=id`);

    // Variables the campaign's agent uses that some uploaded leads have no value for.
    const agent = c.voice_assistant_id
        ? (await db.get<any[]>(`voice_agents?workspace_id=${eq(s.workspaceId)}&vapi_assistant_id=${eq(c.voice_assistant_id)}&select=variables`).catch(() => []))[0]
        : null;
    const needed: string[] = (agent?.variables ?? []).filter((v: string) => !["agent_name", "business_name", "call_no"].includes(v));
    const missingVariables: Record<string, number> = {};
    for (const v of needed) {
        const n = leads.filter((l: Record<string, any>) => {
            if (v === "name") return !l.first_name;
            return !(l[v] ?? l.custom_fields?.[v]);
        }).length;
        if (n) missingVariables[v] = n;
    }
    return { added, alreadyInCampaign, replyTracked, invalid, scheduledCalls: scheduled.length, missingVariables };
});
