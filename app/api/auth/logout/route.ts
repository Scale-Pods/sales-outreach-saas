import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { endSupabaseSession } from "@/lib/platform/supabase-session";
import { endThisDevice } from "@/lib/auth/current-session";

export const dynamic = "force-dynamic";

/**
 * Signs out of everything: the app session (auth_token, including a developer "enter workspace" session)
 * and the e-mail channel's Supabase session. POST from the sign-out button; always succeeds.
 */
export async function POST() {
    await endThisDevice().catch(() => undefined);
    await endSupabaseSession().catch(() => undefined);
    const store = await cookies();
    store.delete("auth_token");
    store.delete("sp_email_session_tried");
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
