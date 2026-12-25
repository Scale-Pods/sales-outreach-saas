import { NextResponse } from "next/server";
import { HttpError, handle } from "@/lib/platform/api";
import { db, eq, storage } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { CHAT_BUCKET } from "@/lib/whatsapp/media-rules";
import { keepInboundMedia, ownsMediaPath } from "@/lib/whatsapp/media";

/** The file of one chat message, through a link that works for a few minutes. */
export const dynamic = "force-dynamic";

export const GET = handle(async (_req, ctx) => {
    const s = await requireWhatsAppAccess();
    const { id } = await ctx.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "That file isn't here.");
    const [m] = await db.get<{ meta: Record<string, unknown> | null }[]>(`channel_messages?workspace_id=${eq(s.workspaceId)}&channel=eq.whatsapp&id=${eq(id)}&select=meta&limit=1`);
    if (!m) throw new HttpError(404, "That file isn't here.");
    // not fetched yet (it just arrived, or the first try failed): fetch it now, while Meta still has it
    const path = typeof m.meta?.media_path === "string" ? m.meta.media_path : await keepInboundMedia(s.workspaceId, id);
    if (!path || !ownsMediaPath(s.workspaceId, path)) throw new HttpError(404, "This file can't be opened any more. WhatsApp keeps a customer's file for only a few days.");
    const url = await storage.signedUrl(CHAT_BUCKET, path, 300);
    const res = NextResponse.redirect(url, 302);
    res.headers.set("Cache-Control", "private, max-age=240");
    return res;
});
