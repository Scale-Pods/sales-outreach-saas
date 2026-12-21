import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { runWhatsAppTick } from "@/lib/whatsapp/tick";

/**
 * WhatsApp's scheduled work (campaign sends, template approvals, number health). The email cron tick
 * runs it too; this address lets it run on its own schedule. Needs Authorization: Bearer CRON_SECRET.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

function authorised(header: string | null) {
    const secret = (process.env.CRON_SECRET || "").trim();
    const given = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!secret || !given) return false;
    const a = crypto.createHash("sha256").update(given).digest();
    const b = crypto.createHash("sha256").update(secret).digest();
    return crypto.timingSafeEqual(a, b);
}

async function run(req: Request) {
    if (!authorised(req.headers.get("authorization"))) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    const result = await runWhatsAppTick({ deadlineMs: Date.now() + (maxDuration - 15) * 1000 });
    return NextResponse.json({ ok: true, ...result });
}

export const GET = run;
export const POST = run;
