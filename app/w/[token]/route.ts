import { NextResponse } from "next/server";
import { db } from "@/lib/supabase/admin";
import { isRobot } from "@/lib/whatsapp/clicks";

/** A counted WhatsApp button: notes the click and sends the person on to the page the button is for. */
export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
    const { token } = await ctx.params;
    const home = new URL("/", req.url);
    if (!/^[A-Za-z0-9_-]{8,40}$/.test(token)) return NextResponse.redirect(home, 302);
    const url = await db.rpc<string | null>("whatsapp_open_link", { p_token: token, p_count: !isRobot(req.headers.get("user-agent")) }).catch((e) => {
        console.error("[whatsapp/click]", e?.message);
        return null;
    });
    const res = NextResponse.redirect(url && /^https?:\/\//i.test(url) ? url : home, 302);
    res.headers.set("Cache-Control", "no-store");
    res.headers.set("Referrer-Policy", "no-referrer");
    return res;
}
