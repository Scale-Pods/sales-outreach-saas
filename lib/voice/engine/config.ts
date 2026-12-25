/**
 * Voice engine settings (server only). The engine is the app's own replacement for the four
 * n8n workflows: call scheduler, live-call monitor, call analysis and knowledge base.
 *
 * Env:
 *   APP_PUBLIC_URL         public https address of this app, reachable by Vapi (https://sales.scalepods.tech)
 *   VOICE_WEBHOOK_SECRET   shared secret Vapi sends in the x-scalepods-secret header (falls back to N8N_VOICE_WEBHOOK_SECRET)
 *   VOICE_ENGINE_SECRET    protects /api/voice/engine/tick (for an external cron such as Supabase pg_cron)
 *   VOICE_ENGINE_WORKER    "on" = run the scheduler + monitor loops inside this server process
 *   (engine error e-mails go to the fixed list in lib/platform/recipients.ts)
 */
import { VOICE_ERROR_EMAILS } from "@/lib/platform/recipients";
import { getPublicLinkBase } from "@/lib/email/app-url";

const trim = (s?: string) => (s || "").trim().replace(/\/$/, "");

/** Public base URL of the app, only if Vapi can reach it (https, not localhost). */
export function publicAppUrl(): string | null {
    const u = trim(process.env.APP_PUBLIC_URL) || trim(process.env.NEXT_PUBLIC_APP_URL);
    if (!/^https:\/\//i.test(u) || /localhost|127\.0\.0\.1/i.test(u)) return null;
    return u;
}

export const webhookSecret = () => process.env.VOICE_WEBHOOK_SECRET || process.env.N8N_VOICE_WEBHOOK_SECRET || "";
export const engineSecret = () => process.env.VOICE_ENGINE_SECRET || "";
export const engineAlertEmail = () => VOICE_ERROR_EMAILS;
export const supabaseUrl = () => trim(process.env.SUPABASE_URL);

/**
 * TRANSITION ONLY. Until APP_PUBLIC_URL is set (the app is live on https), Vapi keeps posting to
 * the old n8n webhooks from the N8N_* env vars so nothing breaks during development.
 * Cutover: set APP_PUBLIC_URL, run /api/voice/engine/relink, switch the n8n workflows off and
 * delete the N8N_* env vars. From then on nothing depends on n8n.
 */
function legacyN8n(path: string): string | null {
    const u = process.env.N8N_VOICE_WEBHOOK_URL;
    if (!u) return null;
    try {
        return `${new URL(u).origin}/webhook/${path}`;
    } catch {
        return null;
    }
}
export const usingLegacyN8n = () => !publicAppUrl() && !!process.env.N8N_VOICE_WEBHOOK_URL;

/** Where Vapi posts end-of-call reports (set as the assistant's server URL). */
export const vapiEventsUrl = () => {
    const base = publicAppUrl();
    return base ? `${base}/api/voice/engine/vapi-events` : process.env.N8N_VOICE_WEBHOOK_URL || null;
};
/** Where Vapi posts search_knowledge_base tool calls. */
export const knowledgeSearchUrl = () => {
    const base = publicAppUrl();
    return base ? `${base}/api/voice/engine/knowledge-search` : process.env.N8N_KB_SEARCH_URL || legacyN8n("scalepods-kb-search");
};

export const RECORDINGS_BUCKET = "voice-recordings";
export const recordingPath = (workspaceId: string, callId: string) => `${workspaceId}/${callId}.wav`;
export const recordingPublicUrl = (path: string) => `${supabaseUrl()}/storage/v1/object/public/${RECORDINGS_BUCKET}/${path}`;

/** Only our own bucket link is ever stored; Vapi's links are private and expire. */
export const bucketUrlOnly = (url: unknown): string | null => (typeof url === "string" && url.includes(`/storage/v1/object/public/${RECORDINGS_BUCKET}/`) ? url : null);

/**
 * The link people are given for a stored recording. The bucket is private: this address plays it only for
 * someone signed in to the call's workspace. The stored value never leaves the server.
 * `base` is the app's address, needed for links used outside the app (e-mail, webhooks, sheets).
 */
export function recordingLink(stored: unknown, base = ""): string | null {
    const file = bucketUrlOnly(stored)?.split(`/${RECORDINGS_BUCKET}/`)[1];
    const callId = file?.match(/^[\w-]+\/([\w-]{8,64})\.wav$/)?.[1];
    return callId ? `${base}/api/voice/recordings/${callId}` : null;
}

/** The same, as a full address for places outside the app; null if the app has no public address. */
export const sharedRecordingLink = (stored: unknown): string | null => {
    const base = getPublicLinkBase();
    return base.reachable ? recordingLink(stored, base.origin) : null;
};

/** Engine timing (same as the n8n workflows). */
export const ENGINE_TIMING = {
    schedulerEveryMs: 10_000,
    monitorEveryMs: 5_000,
    recoveryEveryMs: 60_000,
    claimBatch: 50,
    dialConcurrency: 5,
    monitorConcurrency: 10,
    crawlConcurrency: 4,
};

/** Constant-time compare of a shared secret header. */
export function secretMatches(given: string | null | undefined, expected: string): boolean {
    if (!expected) return false;
    const a = Buffer.from(String(given ?? ""));
    const b = Buffer.from(expected);
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
    return diff === 0;
}
