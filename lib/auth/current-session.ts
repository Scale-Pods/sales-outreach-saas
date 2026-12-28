/** The sign-in this request belongs to. Server only (reads the request's cookies). */
import { cookies } from "next/headers";
import { jwtVerify } from "jose";
import { getJwtSecretKey } from "@/lib/auth/jwt-secret";
import { endSession, sessionAllowed } from "@/lib/auth/sessions";

export async function currentClaims(): Promise<Record<string, unknown> | null> {
    const token = (await cookies()).get("auth_token")?.value;
    if (!token) return null;
    try {
        const claims = (await jwtVerify(token, getJwtSecretKey())).payload as Record<string, unknown>;
        return (await sessionAllowed(claims)) ? claims : null;
    } catch {
        return null;
    }
}

export async function currentSessionId(): Promise<string | null> {
    const sid = (await currentClaims())?.sid;
    return typeof sid === "string" ? sid : null;
}

/** For "sign out": ends the record of this device too. Never stops the sign-out. */
export async function endThisDevice() {
    const claims = await currentClaims();
    if (typeof claims?.userId === "string" && typeof claims.sid === "string") await endSession(claims.userId, claims.sid).catch(() => undefined);
}
