/**
 * Chat files on the server. A customer's file is fetched from Meta as soon as it arrives (Meta keeps it
 * only for a few days) and kept in the private "whatsapp-chat-media" bucket under the workspace's folder.
 */
import crypto from "node:crypto";
import { db, eq, storage } from "@/lib/supabase/admin";
import { connectionToken, type WhatsAppConnectionRow } from "./connections";
import { graph, redactSecrets } from "./meta";
import { CHAT_BUCKET, MEDIA_TYPES } from "./media-rules";

const MAX_DOWNLOAD = 50 * 1024 * 1024;
const mimeOf = (type: string | null | undefined) => String(type || "").split(";")[0].trim().toLowerCase();

/** A new private path for a file of this workspace. */
export function newMediaPath(workspaceId: string, mime: string) {
    return `${workspaceId}/${crypto.randomUUID()}.${MEDIA_TYPES[mimeOf(mime)]?.ext ?? "bin"}`;
}

/** Only this workspace's own files can be named in a send. */
export const ownsMediaPath = (workspaceId: string, path: string) => path.startsWith(`${workspaceId}/`) && /^[0-9a-f-]+\/[0-9a-f-]+\.[a-z0-9]+$/i.test(path);

/** Reads a customer's file from Meta. The address it gives is only good for five minutes. */
export async function downloadFromMeta(mediaId: string, token: string): Promise<{ bytes: ArrayBuffer; mime: string }> {
    const info = await graph<{ url?: string; mime_type?: string; file_size?: number }>(encodeURIComponent(mediaId), token);
    if (!info.url || !/^https:\/\/[^/]*\.(fbsbx\.com|facebook\.com|whatsapp\.net|fbcdn\.net)\//i.test(info.url)) throw new Error("Meta gave no address for the file.");
    if ((info.file_size ?? 0) > MAX_DOWNLOAD) throw new Error("The file is too big to keep.");
    const res = await fetch(info.url, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`Meta answered ${res.status} for the file.`);
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength > MAX_DOWNLOAD) throw new Error("The file is too big to keep.");
    return { bytes, mime: mimeOf(info.mime_type || res.headers.get("content-type")) || "application/octet-stream" };
}

/** Fetches the file of one inbound message and keeps it. Returns its path, or null when it couldn't be. */
export async function keepInboundMedia(workspaceId: string, messageId: string): Promise<string | null> {
    const [m] = await db.get<{ meta: Record<string, any> | null; connection_id: string | null }[]>(`channel_messages?workspace_id=${eq(workspaceId)}&id=${eq(messageId)}&select=meta,connection_id&limit=1`);
    if (!m?.meta) return null;
    if (m.meta.media_path) return String(m.meta.media_path);
    if (!m.meta.media_id || !m.connection_id) return null;
    const [conn] = await db.get<WhatsAppConnectionRow[]>(`whatsapp_connections?workspace_id=${eq(workspaceId)}&id=${eq(m.connection_id)}&select=*&limit=1`);
    const token = conn ? await connectionToken(conn) : null;
    if (!token) return null;
    try {
        const file = await downloadFromMeta(String(m.meta.media_id), token);
        const path = newMediaPath(workspaceId, file.mime);
        await storage.upload(CHAT_BUCKET, path, file.bytes, file.mime);
        // read again: the reply sorting may have written to meta meanwhile
        const [now] = await db.get<{ meta: Record<string, any> | null }[]>(`channel_messages?id=${eq(messageId)}&select=meta&limit=1`);
        await db.update(`channel_messages?id=${eq(messageId)}`, { meta: { ...(now?.meta ?? m.meta), media_path: path } });
        return path;
    } catch (e: any) {
        console.error("[whatsapp/media]", redactSecrets(e?.message));
        return null;
    }
}
