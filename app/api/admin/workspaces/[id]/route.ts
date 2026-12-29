import { trashWorkspaceSheets } from "@/lib/voice/sheets/workspace";
import { HttpError, handle } from "@/lib/platform/api";
import { SupabaseError, auth, db, eq, storage } from "@/lib/supabase/admin";
import { mask, maskSecrets } from "@/lib/admin/server";
import { requirePortalAdmin } from "@/lib/admin/portal-auth";

type Ctx = { params: Promise<{ id: string }> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function workspace(ctx: Ctx) {
    const id = (await ctx.params).id;
    if (!UUID.test(id)) throw new HttpError(404, "Workspace not found");
    const w = (await db.get<any[]>(`workspaces?id=${eq(id)}&select=*`))[0];
    if (!w) throw new HttpError(404, "Workspace not found");
    return w;
}

/** Everything about one workspace: members, keys (masked), settings, agents, campaigns, recent calls and errors. */
export const GET = handle(async (_req, ctx: Ctx) => {
    await requirePortalAdmin();
    const w = await workspace(ctx);
    const q = (path: string) => db.get<any[]>(path).catch(() => []);
    const week = encodeURIComponent(new Date(Date.now() - 7 * 864e5).toISOString());
    const ws = `workspace_id=${eq(w.id)}`;
    const n = (path: string) => db.count(path).catch(() => 0);
    const [members, users, settings, creds, agents, campaigns, calls, attempts, kb, appSettings, runs, tickets, twNumbers, twBundles, audit, inboxes, emailSteps, sent7, replies7, bounced7, unread] = await Promise.all([
        q(`workspace_members?workspace_id=${eq(w.id)}&select=user_id,role,created_at`),
        auth.listUsers().catch(() => []),
        q(`workspace_voice_settings?workspace_id=${eq(w.id)}&select=*`),
        q(`workspace_credentials?workspace_id=${eq(w.id)}&select=provider,label,status,verified_at,last_error,updated_at`),
        q(`voice_agents?workspace_id=${eq(w.id)}&select=id,name,status,step,vapi_assistant_id,phone_number_id,ring_timeout_seconds,variables,deployed_at,last_error,updated_at&order=updated_at.desc`),
        q(`campaigns?workspace_id=${eq(w.id)}&select=id,name,status,voice_enabled,voice_assistant_id,voice_phone_number_id,created_at,updated_at&order=created_at.desc&limit=100`),
        q(`voice_call_log?workspace_id=${eq(w.id)}&select=call_id,campaign_name,lead_name,phone,call_no,source,agent_name,status,attempt_outcome,ended_reason,sentiment,lead_status,duration_seconds,cost_usd,analysis_status,started_at&order=started_at.desc&limit=30`),
        q(`voice_call_attempts?workspace_id=${eq(w.id)}&select=id,campaign_id,call_no,status,scheduled_for,attempts,vapi_call_id,error,updated_at&order=updated_at.desc&limit=40`),
        q(`voice_kb_sources?workspace_id=${eq(w.id)}&select=id,agent_id,kind,title,url,status,pages,chunks,error,updated_at&order=updated_at.desc&limit=50`),
        q(`workspace_settings?workspace_id=${eq(w.id)}&select=key,value,updated_at&order=key.asc`),
        q(`voice_workflow_runs?workspace_id=${eq(w.id)}&select=workflow,event,status,call_id,summary,created_at&order=created_at.desc&limit=40`),
        q(`support_tickets?workspace_id=${eq(w.id)}&select=id,ticket_number,global_number,subject,status,priority,user_email,source,created_at&order=created_at.desc&limit=50`).then((r) =>
            r.length ? r : q(`support_tickets?workspace_id=${eq(w.id)}&select=id,ticket_number,subject,status,priority,user_email,source,created_at&order=created_at.desc&limit=50`),
        ),
        q(`twilio_phone_numbers?workspace_id=${eq(w.id)}&select=phone_number,country,number_type,purchased_via,status,bundle_sid,vapi_phone_id,purchased_at,last_seen_at&order=created_at.desc&limit=100`),
        q(`twilio_compliance_bundles?workspace_id=${eq(w.id)}&select=bundle_sid,friendly_name,country,number_type,end_user_type,status,documents,problems,created_via,submitted_at,updated_at&order=updated_at.desc&limit=50`),
        q(`audit_logs?${ws}&select=id,actor_email,action,resource_type,resource_id,created_at&order=created_at.desc&limit=60`),
        q(`email_accounts?${ws}&select=id,email,display_name,provider,is_active,status,connection_status,daily_send_limit,emails_sent_today,last_error,updated_at&order=created_at.asc`),
        q(`campaign_steps?${ws}&select=campaign_id`),
        n(`messages?${ws}&direction=eq.outbound&created_at=gte.${week}`),
        n(`messages?${ws}&direction=eq.inbound&created_at=gte.${week}`),
        n(`campaign_leads?${ws}&bounced_at=gte.${week}`),
        n(`messages?${ws}&direction=eq.inbound&is_read=eq.false`),
    ]);
    const emailCampaignIds = new Set(emailSteps.map((x: any) => x.campaign_id));
    const guides = new Map(users.map((u: any) => [u.id, (u.user_metadata?.voice_guide as { status?: string; stepId?: string } | undefined) ?? null]));
    const email = new Map(users.map((u) => [u.id, u.email]));
    const keys = await Promise.all(
        creds.map(async (c) => ({
            ...c,
            values: maskSecrets(await db.rpc<Record<string, unknown> | null>("voice_get_credential", { p_workspace_id: w.id, p_provider: c.provider, p_label: c.label ?? "default" }).catch(() => null)),
        })),
    );
    const s = settings[0] ?? null;
    return {
        workspace: { ...w, owner_email: email.get(w.owner_id) ?? null },
        members: members.map((m) => ({ ...m, email: email.get(m.user_id) ?? null, guide: guides.get(m.user_id) ?? null })),
        settings: s ? { ...s, webhook_token: s.webhook_token ? mask(String(s.webhook_token)) : null } : null,
        credentials: keys,
        agents,
        campaigns: campaigns.map((c) => ({ ...c, email: emailCampaignIds.has(c.id) })),
        calls,
        attempts,
        kb,
        appSettings: appSettings.map((r) => ({ ...r, value: maskSecrets(r.value) })),
        runs,
        tickets,
        twNumbers,
        twBundles,
        audit,
        email: { inboxes, campaigns: emailCampaignIds.size, sent7, replies7, bounced7, unread },
    };
});

/** { name?, voice: { enabled?, paused? } } — the plan is changed at ./plan. */
export const PATCH = handle(async (req, ctx: Ctx) => {
    await requirePortalAdmin();
    const w = await workspace(ctx);
    const b = (await req.json().catch(() => ({}))) as { name?: string; voice?: { enabled?: boolean; paused?: boolean } };
    const patch: Record<string, unknown> = {};
    if (typeof b.name === "string" && b.name.trim()) patch.name = b.name.trim().slice(0, 80);
    if (Object.keys(patch).length) await db.update(`workspaces?id=${eq(w.id)}`, patch);
    const v: Record<string, unknown> = {};
    if (typeof b.voice?.enabled === "boolean") v.enabled = b.voice.enabled;
    if (typeof b.voice?.paused === "boolean") v.paused = b.voice.paused;
    if (Object.keys(v).length) await db.update(`workspace_voice_settings?workspace_id=${eq(w.id)}`, v);
    return { ok: true };
});

/**
 * Permanently deletes the workspace and all its data (+ recordings, + Vault keys).
 * ?users=1 also deletes the logins that belong to no other workspace.
 */
export const DELETE = handle(async (req, ctx: Ctx) => {
    const admin = await requirePortalAdmin();
    const w = await workspace(ctx);
    if (w.id === admin.homeWorkspaceId || w.id === admin.workspaceId) throw new HttpError(400, "You can't delete the workspace you are signed in to (or viewing). Switch back first.");
    const alsoUsers = new URL(req.url).searchParams.get("users") === "1";

    const members = await db.get<{ user_id: string }[]>(`workspace_members?workspace_id=${eq(w.id)}&select=user_id`).catch(() => []);
    const recordings = await storage.removeFolder("voice-recordings", w.id).catch(() => 0);
    await storage.removeFolder("whatsapp-chat-media", w.id).catch(() => 0);
    const sheetsTrashed = await trashWorkspaceSheets(w.id).catch(() => 0);
    let result: { ok: boolean; deleted?: Record<string, number>; error?: string };
    try {
        result = await db.rpc("platform_delete_workspace", { p_workspace_id: w.id });
    } catch (e) {
        if (e instanceof SupabaseError && /platform_delete_workspace|schema cache|does not exist/i.test(e.message))
            throw new HttpError(503, "Run supabase/migrations/shared/20261128_platform_admin.sql in the Supabase SQL editor first.");
        throw e;
    }
    if (!result?.ok) throw new HttpError(400, result?.error || "Could not delete the workspace");

    let usersDeleted = 0;
    if (alsoUsers) {
        for (const m of members) {
            if (m.user_id === admin.userId) continue;
            const other = await db.get<any[]>(`workspace_members?user_id=${eq(m.user_id)}&select=workspace_id&limit=1`).catch(() => [1]);
            if (other.length) continue;
            const owns = await db.get<any[]>(`workspaces?owner_id=${eq(m.user_id)}&select=id&limit=1`).catch(() => [1]);
            if (owns.length) continue;
            await auth.deleteUser(m.user_id).then(() => usersDeleted++).catch(() => {});
        }
    }
    return { ok: true, deleted: result.deleted ?? {}, recordings, sheetsTrashed, usersDeleted };
});
