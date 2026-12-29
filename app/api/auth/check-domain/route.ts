import { NextRequest, NextResponse } from "next/server";
import { checkAdmission } from "@/lib/platform/domain-admission";
import { extractDomain } from "@/lib/platform/domain-restrictions";
import { enforcePersistentRateLimit } from "@/lib/email/rate-limit";
import { inputError } from '@/lib/validation/input';

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET ?email= | ?domain=   POST {email} | {domain} → may an account be created for this domain? */
async function answer(req: NextRequest, input: unknown) {
    const limited = await enforcePersistentRateLimit({ namespace: "check-domain", limit: 30, windowMs: 60_000, request: req });
    if (limited) return limited;
    const value = typeof input === "string" ? input.trim() : "";
    if (!value || value.length > 320) return NextResponse.json({ allowed: false, code: "INVALID_INPUT", reason: "Send an email or a domain." }, { status: 400 });
    const domain = extractDomain(value);
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) return NextResponse.json({ allowed: false, domain, code: "INVALID_DOMAIN", reason: "That isn't a valid email domain." }, { status: 400 });
    try {
        return NextResponse.json(await checkAdmission(`check@${domain}`), { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
        console.error("[check-domain]", (e as Error).message);
        return NextResponse.json({ allowed: false, domain, code: "UNAVAILABLE", reason: "We couldn't check that address. Please try again." }, { status: 503 });
    }
}

export async function GET(req: NextRequest) {
    const q = req.nextUrl.searchParams;
    return answer(req, q.get("email") || q.get("domain"));
}

export async function POST(req: NextRequest) {
    const b = (await req.json().catch(() => ({}))) as { email?: unknown; domain?: unknown };
    const badInput = inputError(b);
    if (badInput) return badInput;
    return answer(req, b?.email || b?.domain);
}
