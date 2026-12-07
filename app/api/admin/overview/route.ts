import { handle } from "@/lib/platform/api";
import { auth, db } from "@/lib/supabase/admin";
import { requirePlatformAdmin } from "@/lib/admin/server";

const count = (v: unknown) => (Array.isArray(v) && v[0] && typeof (v[0] as any).count === "number" ? (v[0] as any).count : 0);
const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

/** Every workspace, user and recent problem across the platform (developer admins only). */
export const GET = handle(async () => {
    const admin = await requirePlatformAdmin();
    const safe = <T,>(p: Promise<T>, fb: T) => p.catch(() => fb);
    const [workspaces, users, members, live, attempts, agentErrors, kbErrors, calls24] = await Promise.all([
        db.get<any[]>(
            "workspaces?select=id,name,owner_id,plan_id,created_at,workspace_members(count),campaigns(count),leads(count),voice_agents(count),voice_calls(count),workspace_credentials(provider,status,updated_at),workspace_voice_settings(enabled,paused,max_concurrent,concurrency_unlocked,daily_cap,timezone)&order=created_at.desc&limit=1000",
        ),
        safe(auth.listUsers(), []),
        safe(db.get<{ workspace_id: string; user_id: string; role: string }[]>("workspace_members?select=workspace_id,user_id,role&limit=10000"), []),
        safe(db.get<any[]>("voice_live_counters?select=*"), []),
        safe(db.get<any[]>("voice_call_attempts?error=not.is.null&select=id,workspace_id,campaign_id,call_no,status,error,updated_at&order=updated_at.desc&limit=40"), []),
        safe(db.get<any[]>("voice_agents?last_error=not.is.null&select=id,workspace_id,name,last_error,updated_at&order=updated_at.desc&limit=20"), []),
        safe(db.get<any[]>("voice_kb_sources?status=eq.error&select=id,workspace_id,title,url,error,updated_at&order=updated_at.desc&limit=20"), []),
        safe(db.get<any[]>(`voice_calls?created_at=gte.${encodeURIComponent(new Date(Date.now() - 864e5).toISOString())}&select=workspace_id`), []),
    ]);

    const email = new Map(users.map((u) => [u.id, u.email]));
    const wsName = new Map(workspaces.map((w) => [w.id, w.name]));
    const liveBy = new Map(live.map((l) => [l.workspace_id, l]));
    const callsBy = new Map<string, number>();
    for (const c of calls24) callsBy.set(c.workspace_id, (callsBy.get(c.workspace_id) ?? 0) + 1);

    const rows = workspaces.map((w) => {
        const vs = one(w.workspace_voice_settings);
        return {
            id: w.id,
            name: w.name,
            plan: w.plan_id,
            created_at: w.created_at,
            owner_email: email.get(w.owner_id) ?? null,
            members: count(w.workspace_members),
            campaigns: count(w.campaigns),
            leads: count(w.leads),
            agents: count(w.voice_agents),
            calls: count(w.voice_calls),
            calls_24h: callsBy.get(w.id) ?? 0,
            credentials: (w.workspace_credentials ?? []).map((c: any) => c.provider),
            voice: vs,
            live: liveBy.get(w.id) ?? null,
            is_mine: w.id === admin.homeWorkspaceId,
        };
    });
    const byUser = new Map<string, { workspace_id: string; role: string }[]>();
    for (const m of members) byUser.set(m.user_id, [...(byUser.get(m.user_id) ?? []), { workspace_id: m.workspace_id, role: m.role }]);

    return {
        me: { email: admin.email, homeWorkspaceId: admin.homeWorkspaceId, viewingAs: admin.viewingAs },
        totals: {
            workspaces: rows.length,
            users: users.length,
            agents: rows.reduce((n, r) => n + r.agents, 0),
            campaigns: rows.reduce((n, r) => n + r.campaigns, 0),
            leads: rows.reduce((n, r) => n + r.leads, 0),
            calls: rows.reduce((n, r) => n + r.calls, 0),
            calls_24h: calls24.length,
            active_calls: live.reduce((n, l) => n + Number(l.active_calls || 0), 0),
        },
        workspaces: rows,
        users: users
            .map((u) => ({
                id: u.id,
                email: u.email,
                name: u.user_metadata?.name ?? null,
                created_at: u.created_at,
                last_sign_in_at: u.last_sign_in_at ?? null,
                workspaces: (byUser.get(u.id) ?? []).map((m) => ({ ...m, name: wsName.get(m.workspace_id) ?? "—" })),
            }))
            .sort((a, b) => b.created_at.localeCompare(a.created_at)),
        problems: [
            ...attempts.map((a) => ({ kind: "Call attempt", workspace_id: a.workspace_id, workspace: wsName.get(a.workspace_id) ?? "—", ref: a.id, detail: `call_${a.call_no} · ${a.status}: ${a.error}`, at: a.updated_at })),
            ...agentErrors.map((a) => ({ kind: "Agent deploy", workspace_id: a.workspace_id, workspace: wsName.get(a.workspace_id) ?? "—", ref: a.id, detail: `${a.name}: ${a.last_error}`, at: a.updated_at })),
            ...kbErrors.map((k) => ({ kind: "Knowledge base", workspace_id: k.workspace_id, workspace: wsName.get(k.workspace_id) ?? "—", ref: k.id, detail: `${k.title || k.url}: ${k.error}`, at: k.updated_at })),
        ].sort((a, b) => String(b.at).localeCompare(String(a.at))),
    };
});
