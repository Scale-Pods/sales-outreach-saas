import { db, eq, storage } from "@/lib/supabase/admin";
import { RECORDINGS_BUCKET, recordingPath, recordingPublicUrl } from "./config";
import { httpJson } from "./shared";
import { dialnexaKey, getDialnexaCall } from "@/lib/voice/dialnexa/server";
import { isDialnexaCall } from "@/lib/voice/stack";

/**
 * Copies a call recording from Vapi (temporary, expiring link) into Supabase Storage
 * voice-recordings/<workspace>/<call>.wav and saves the permanent link on voice_calls
 * (recording_path, recording_url, recording_archived_at). Every view reads recording_url.
 * Returns true when the file is in the bucket.
 */
export async function archiveRecording(o: { callId: string; workspaceId: string; sourceUrl?: string | null; vapiKey?: string | null }): Promise<boolean> {
    let src = o.sourceUrl || null;
    if (!src && isDialnexaCall(o.callId)) {
        const key = await dialnexaKey(o.workspaceId);
        src = (key && (await getDialnexaCall(key, o.callId))?.recording_sas_url) || null;
    } else if (!src) {
        if (!o.vapiKey) return false;
        // fresh call object from Vapi with the workspace's own key → presigned link
        const r = await httpJson(`https://api.vapi.ai/call/${encodeURIComponent(o.callId)}`, { headers: { Authorization: `Bearer ${o.vapiKey}` }, timeoutMs: 20_000 });
        const art = r.body?.artifact;
        src = (art && (art.presignedMonoUrl || art.recording?.mono?.combinedUrl || art.recordingUrl)) || null;
    }
    if (!src) return false;

    const res = await fetch(src, { signal: AbortSignal.timeout(60_000) }).catch(() => null);
    if (!res || !res.ok) return false;
    const bytes = await res.arrayBuffer();
    if (!bytes.byteLength) return false;

    const path = recordingPath(o.workspaceId, o.callId);
    await storage.upload(RECORDINGS_BUCKET, path, bytes, "audio/wav");
    await db.update(`voice_calls?call_id=${eq(o.callId)}&select=call_id`, {
        recording_path: path,
        recording_url: recordingPublicUrl(path),
        recording_archived_at: new Date().toISOString(),
    });
    return true;
}
