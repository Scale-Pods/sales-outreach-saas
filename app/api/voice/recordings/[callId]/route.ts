import { NextResponse } from "next/server";
import { HttpError, belongsTo, handle, requireRealWorkspace } from "@/lib/platform/api";
import { storedCredential, vapi } from "@/lib/voice/vapi/server";
import { db, eq, storage } from "@/lib/supabase/admin";
import { RECORDINGS_BUCKET, publicAppUrl, recordingPath, recordingPublicUrl } from "@/lib/voice/engine/config";
import { archiveRecording } from "@/lib/voice/engine/recording-archive";
import { isDialnexaCall } from "@/lib/voice/stack";

/** How long the storage link behind a play lasts. Only a signed-in member is ever given a fresh one. */
const SIGNED_SECONDS = 15 * 60;

async function toFile(path: string) {
    const res = NextResponse.redirect(await storage.signedUrl(RECORDINGS_BUCKET, path, SIGNED_SECONDS), 302);
    res.headers.set("Cache-Control", "private, no-store");
    return res;
}

/**
 * Plays a call recording: <audio src="/api/voice/recordings/<callId>">. This is also the link in alert
 * e-mails, webhooks and sheets, so it plays only for someone signed in to the call's workspace.
 * Vapi recordings are private (presigned links that expire), so the first time a recording is
 * played it is copied from Vapi into our private Storage bucket (<workspace>/<call>.wav).
 * The engine also archives every ended call; this is the fallback. Redirects to a short-lived signed URL.
 */
const play = handle(async (_req, ctx: { params: Promise<{ callId: string }> }) => {
    const s = await requireRealWorkspace();
    const { callId } = await ctx.params;
    if (!/^[\w-]{8,64}$/.test(callId)) throw new HttpError(400, "Invalid call id");
    const row = (await db.get<any[]>(`voice_calls?call_id=${eq(callId)}&select=workspace_id,recording_path&limit=1`))[0];
    // A link can be opened while another of the person's workspaces is the active one.
    const ws: string | null = row?.workspace_id ?? null;
    if (!ws || (ws !== s.workspaceId && !(await belongsTo(s.userId, ws)))) {
        throw new HttpError(404, "Call not found. Sign in with an account that belongs to its workspace.");
    }

    // Always the call's own folder, whatever is stored in the row.
    const path = recordingPath(ws, callId);
    if (row.recording_path) return toFile(path);

    if (isDialnexaCall(callId)) {
        if (!(await archiveRecording({ callId, workspaceId: ws }))) throw new HttpError(404, "No recording for this call (not answered, or not ready yet).");
        return toFile(path);
    }

    const key = (await storedCredential(ws, "vapi"))?.apiKey;
    if (!key) throw new HttpError(400, "Connect Vapi to load recordings");
    const call = await vapi<any>(key, `/call/${callId}`);
    const art = call.artifact ?? {};
    const src = art.presignedMonoUrl || art.recording?.mono?.combinedUrl || art.recordingUrl || call.recordingUrl;
    if (!src) throw new HttpError(404, "No recording for this call (recording off, or the call was not answered).");

    const audio = await fetch(src, { signal: AbortSignal.timeout(45_000) });
    if (!audio.ok) throw new HttpError(502, "Vapi did not return the recording file");
    const bytes = await audio.arrayBuffer();
    try {
        await storage.upload(RECORDINGS_BUCKET, path, bytes, audio.headers.get("content-type") || "audio/wav");
        await db.update(`voice_calls?call_id=${eq(callId)}&workspace_id=${eq(ws)}`, { recording_path: path, recording_url: recordingPublicUrl(path), recording_archived_at: new Date().toISOString() }).catch(() => undefined);
        return toFile(path);
    } catch {
        // bucket / column missing: still play it
        return new Response(bytes, { headers: { "Content-Type": audio.headers.get("content-type") || "audio/wav", "Cache-Control": "private, max-age=3600" } });
    }
});

/** Someone who clicks a link while signed out is sent to sign in, and comes back to the recording. */
export async function GET(req: Request, ctx: { params: Promise<{ callId: string }> }) {
    const res = await play(req, ctx);
    const opened = req.headers.get("sec-fetch-dest") === "document";
    if (res.status !== 401 || !opened) return res;
    const url = new URL(req.url);
    return NextResponse.redirect(new URL(`/?next=${encodeURIComponent(url.pathname)}`, publicAppUrl() || url.origin), 302);
}
