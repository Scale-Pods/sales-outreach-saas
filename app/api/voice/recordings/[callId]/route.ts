import { NextResponse } from "next/server";
import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { storedCredential, vapi } from "@/lib/voice/vapi/server";
import { db, eq, storage } from "@/lib/supabase/admin";
import { recordingPublicUrl } from "@/lib/voice/engine/config";
import { archiveRecording } from "@/lib/voice/engine/recording-archive";
import { isDialnexaCall } from "@/lib/voice/stack";

const BUCKET = "voice-recordings";

/**
 * Plays a call recording: <audio src="/api/voice/recordings/<callId>">.
 * Vapi recordings are private (presigned links that expire), so the first time a recording is
 * played it is copied from Vapi into our Supabase Storage bucket (<workspace>/<call>.wav).
 * The engine also archives every ended call; this is the fallback. Redirects to a 1-hour signed URL.
 */
export const GET = handle(async (_req, ctx: { params: Promise<{ callId: string }> }) => {
    const s = await requireRealWorkspace();
    const { callId } = await ctx.params;
    if (!/^[\w-]{8,64}$/.test(callId)) throw new HttpError(400, "Invalid call id");
    const row = (await db.get<any[]>(`voice_calls?call_id=${eq(callId)}&workspace_id=${eq(s.workspaceId)}&select=*`))[0];
    if (!row) throw new HttpError(404, "Call not found");

    const path = row.recording_path || `${s.workspaceId}/${callId}.wav`;
    if (row.recording_path) return NextResponse.redirect(await storage.signedUrl(BUCKET, path), 302);

    if (isDialnexaCall(callId)) {
        if (!(await archiveRecording({ callId, workspaceId: s.workspaceId }))) throw new HttpError(404, "No recording for this call (not answered, or not ready yet).");
        return NextResponse.redirect(await storage.signedUrl(BUCKET, path), 302);
    }

    const key = (await storedCredential(s.workspaceId, "vapi"))?.apiKey;
    if (!key) throw new HttpError(400, "Connect Vapi to load recordings");
    const call = await vapi<any>(key, `/call/${callId}`);
    const art = call.artifact ?? {};
    const src = art.presignedMonoUrl || art.recording?.mono?.combinedUrl || art.recordingUrl || call.recordingUrl;
    if (!src) throw new HttpError(404, "No recording for this call (recording off, or the call was not answered).");

    const audio = await fetch(src, { signal: AbortSignal.timeout(45_000) });
    if (!audio.ok) throw new HttpError(502, "Vapi did not return the recording file");
    const bytes = await audio.arrayBuffer();
    try {
        await storage.upload(BUCKET, path, bytes, audio.headers.get("content-type") || "audio/wav");
        await db.update(`voice_calls?call_id=${eq(callId)}&workspace_id=${eq(s.workspaceId)}`, { recording_path: path, recording_url: recordingPublicUrl(path), recording_archived_at: new Date().toISOString() }).catch(() => undefined);
        return NextResponse.redirect(await storage.signedUrl(BUCKET, path), 302);
    } catch {
        // bucket / column missing: still play it
        return new Response(bytes, { headers: { "Content-Type": audio.headers.get("content-type") || "audio/wav", "Cache-Control": "private, max-age=3600" } });
    }
});
