import { after } from "next/server";
import { HttpError, handle } from "@/lib/platform/api";
import { auth, db, eq } from "@/lib/supabase/admin";
import { auditAdmin } from "@/lib/admin/server";
import { requirePortalAdmin } from "@/lib/admin/portal-auth";
import { crawlKnowledgeSource } from "@/lib/voice/engine/knowledge-crawler";
import { analyseCall } from "@/lib/voice/engine/call-analysis";
import { getRuntime } from "@/lib/voice/engine/call-events";
import { relinkAssistants } from "@/lib/voice/engine/assistant-links";
import { connectMaqsam, disconnectMaqsam } from "@/lib/voice/maqsam/server";
import { resetWorkspace } from "@/lib/platform/reset";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Ctx = { params: Promise<{ id: string }> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Attempts that ended without a conversation and may be dialled again. Completed calls are never re-dialled. */
const RETRYABLE = "failed,no_answer,busy,voicemail,cancelled,skipped";

type MaqsamBody = { phoneNumber?: string; sipServer?: string; sipPort?: string | number; protocol?: string; username?: string; password?: string };
type Body = { action?: string; attemptId?: string; sourceId?: string; callId?: string; agentId?: string; userId?: string; maqsam?: MaqsamBody };

/**
 * Developer admin fixes inside one client's workspace. Every action is scoped to the workspace in the URL
 * and written to audit_logs.
 *
 *   retry_attempt {attemptId}   dial a failed / unanswered call again now
 *   retry_failed                every failed call in the workspace again now
 *   cancel_attempt {attemptId}  cancel a scheduled call
 *   recrawl_kb {sourceId}       crawl a website knowledge source again
 *   reanalyse_call {callId}     run the AI call analysis again
 *   relink                      point the workspace's live Vapi assistants at this app again
 *   clear_agent_error {agentId}
 *   reset_guide {userId}        restart the voice guide for a member
 *   connect_maqsam {maqsam}     create the Maqsam SIP trunk + number in the client's Vapi account (their saved Vapi key); the SIP password is never written to the audit log
 *   disconnect_maqsam           remove that trunk and number again
 *   reset_workspace             erase all data and keys so the account starts fresh (plan and billing are kept)
 */
export const POST = handle(async (req, ctx: Ctx) => {
    const admin = await requirePortalAdmin();
    const ws = (await ctx.params).id;
    if (!UUID.test(ws)) throw new HttpError(404, "Workspace not found");
    if (!(await db.get<{ id: string }[]>(`workspaces?id=${eq(ws)}&select=id`))[0]) throw new HttpError(404, "Workspace not found");
    const b = (await req.json().catch(() => ({}))) as Body;
    const now = new Date().toISOString();
    const audit = (type: string, id: string | null, metadata: Record<string, unknown> = {}) => auditAdmin(admin, ws, `admin.${b.action}`, { type, id, metadata });
    const need = (v: string | undefined, what: string) => {
        if (!v || v.length > 200) throw new HttpError(400, `Missing ${what}`);
        return v;
    };
    const requeue = { status: "scheduled", scheduled_for: now, error: null, claimed_at: null, started_at: null, ended_at: null, vapi_call_id: null, slot_released: false, note: `re-queued by ScalePods support (${admin.email})` };

    switch (b.action) {
        case "retry_attempt": {
            const id = need(b.attemptId, "attempt");
            const rows = await db.update<any[]>(`voice_call_attempts?id=${eq(id)}&workspace_id=${eq(ws)}&status=in.(${RETRYABLE})`, requeue);
            if (!rows.length) throw new HttpError(400, "That call can't be retried (it is still queued, in progress, or connected).");
            await audit("call_attempt", id);
            return { ok: true, message: "Call re-queued. The scheduler dials it within its calling window." };
        }
        case "retry_failed": {
            const rows = await db.update<any[]>(`voice_call_attempts?workspace_id=${eq(ws)}&status=eq.failed`, requeue);
            await audit("call_attempt", null, { count: rows.length });
            return { ok: true, message: rows.length ? `${rows.length} failed call${rows.length === 1 ? "" : "s"} re-queued.` : "No failed calls to retry." };
        }
        case "cancel_attempt": {
            const id = need(b.attemptId, "attempt");
            const rows = await db.update<any[]>(`voice_call_attempts?id=${eq(id)}&workspace_id=${eq(ws)}&status=eq.scheduled`, { status: "cancelled", note: `cancelled by ScalePods support (${admin.email})` });
            if (!rows.length) throw new HttpError(400, "Only scheduled calls can be cancelled.");
            await audit("call_attempt", id);
            return { ok: true, message: "Call cancelled." };
        }
        case "recrawl_kb": {
            const id = need(b.sourceId, "knowledge source");
            const src = (await db.get<{ id: string; url: string | null; kind: string }[]>(`voice_kb_sources?id=${eq(id)}&workspace_id=${eq(ws)}&select=id,url,kind`))[0];
            if (!src) throw new HttpError(404, "Knowledge source not found");
            if (!src.url) throw new HttpError(400, "Only website sources can be crawled again. Files and text are stored as they were added.");
            await db.update(`voice_kb_sources?id=${eq(id)}`, { status: "queued", error: null });
            after(() => crawlKnowledgeSource(id));
            await audit("kb_source", id);
            return { ok: true, message: "Crawl started. Refresh in a minute to see the pages and chunks." };
        }
        case "reanalyse_call": {
            const callId = need(b.callId, "call");
            const cols = "call_id,workspace_id,assistant_id,assistant_name,customer_name,customer_phone,ended_reason,duration_seconds,transcript,recording_url,recording_path,analysis_status";
            const row = (await db.get<any[]>(`voice_calls?call_id=${eq(callId)}&workspace_id=${eq(ws)}&select=${cols}`))[0];
            if (!row) throw new HttpError(404, "Call not found in this workspace");
            await db
                .update(`voice_calls?call_id=${eq(callId)}`, { analysis_status: "pending", analysis_lease_until: null })
                .catch(() => db.update(`voice_calls?call_id=${eq(callId)}`, { analysis_status: "pending" }));
            after(async () => {
                const rt = await getRuntime(ws, row.assistant_id).catch(() => null);
                if (!rt) return;
                await analyseCall(
                    { call_id: row.call_id, agent_name: row.assistant_name, customer_name: row.customer_name, customer_phone: row.customer_phone, ended_reason: row.ended_reason, duration_seconds: row.duration_seconds != null ? Number(row.duration_seconds) : null, transcript: row.transcript || "" },
                    rt,
                    { ...row, analysis_status: "pending" },
                ).catch(() => undefined);
            });
            await audit("call", callId);
            return { ok: true, message: "Analysis started. Refresh in a few seconds." };
        }
        case "relink": {
            const r = await relinkAssistants(ws);
            await audit("workspace", ws, { result: r as unknown as Record<string, unknown> });
            return { ok: true, message: "Assistants re-linked to this app.", result: r };
        }
        case "clear_agent_error": {
            const id = need(b.agentId, "agent");
            await db.update(`voice_agents?id=${eq(id)}&workspace_id=${eq(ws)}`, { last_error: null });
            await audit("agent", id);
            return { ok: true, message: "Error cleared." };
        }
        case "reset_workspace": {
            const r = await resetWorkspace(ws);
            await audit("workspace", ws, { rows: Object.values(r.deleted).reduce((a, b) => a + b, 0), recordings: r.recordings });
            return { ok: true, message: `Workspace reset: ${Object.values(r.deleted).reduce((a, b) => a + b, 0)} rows and ${r.recordings} recordings erased. The account starts fresh.` };
        }
        case "reset_guide": {
            const userId = need(b.userId, "member");
            const member = await db.get<any[]>(`workspace_members?workspace_id=${eq(ws)}&user_id=${eq(userId)}&select=user_id`);
            if (!member.length) throw new HttpError(404, "That login is not a member of this workspace");
            await auth.patchMetadata(userId, { voice_guide: { status: "active", stepId: "welcome", maxStepId: "welcome" } });
            await audit("user", userId);
            return { ok: true, message: "The voice guide starts again on their next visit." };
        }
        case "connect_maqsam": {
            const m = b.maqsam;
            if (!m || typeof m !== "object") throw new HttpError(400, "Missing the Maqsam details");
            const r = await connectMaqsam(ws, { phoneNumber: String(m.phoneNumber ?? ""), sipServer: String(m.sipServer ?? ""), sipPort: m.sipPort, protocol: m.protocol, username: m.username, password: m.password });
            await audit("maqsam_line", null, { phoneNumber: r.phoneNumber, sipServer: String(m.sipServer ?? "").slice(0, 120), protocol: m.protocol ?? "udp", hasPassword: !!m.password });
            return { ok: true, message: `${r.phoneNumber} is now connected to the client's Vapi account. Their setup guide continues by itself.` };
        }
        case "disconnect_maqsam": {
            await disconnectMaqsam(ws);
            await audit("maqsam_line", null);
            return { ok: true, message: "The Maqsam line was removed from the client's Vapi account." };
        }
        default:
            throw new HttpError(400, "Unknown action");
    }
});
